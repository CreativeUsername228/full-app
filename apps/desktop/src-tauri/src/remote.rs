use crate::{power, system};
use serde::Serialize;
use std::{
    io::{Read, Write},
    net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener, TcpStream},
    sync::{atomic::{AtomicBool, Ordering}, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use windows::{
    Security::Cryptography::CryptographicBuffer,
    Win32::NetworkManagement::IpHelper::{GetIpAddrTable, MIB_IPADDRROW_XP, MIB_IPADDRTABLE},
};

const LIFETIME: Duration = Duration::from_secs(3600);
const TIMEOUT: Duration = Duration::from_secs(2);

fn interfaces() -> Vec<(Ipv4Addr, Ipv4Addr)> {
    let mut size = 0;
    unsafe {
        GetIpAddrTable(None, &mut size, true);
        if !(4..=1024 * 1024).contains(&size) {
            return vec![];
        }
        // GetIpAddrTable writes a count and a variable number of aligned rows.
        let mut buffer = vec![0u32; (size as usize).div_ceil(4)];
        let table = buffer.as_mut_ptr().cast::<MIB_IPADDRTABLE>();
        if GetIpAddrTable(Some(table), &mut size, true) != 0 {
            return vec![];
        }
        let count = buffer[0] as usize;
        if count * size_of::<MIB_IPADDRROW_XP>() > size as usize - 4 {
            return vec![];
        }
        std::slice::from_raw_parts(buffer.as_ptr().add(1).cast::<MIB_IPADDRROW_XP>(), count)
            .iter()
            .map(|row| (Ipv4Addr::from(row.dwAddr.to_ne_bytes()), Ipv4Addr::from(row.dwMask.to_ne_bytes())))
            .filter(|(ip, mask)| ip.is_private() && !mask.is_unspecified())
            .collect()
    }
}

#[derive(Default)]
pub struct Remote(Mutex<Option<Session>>);
struct Session {
    url: String,
    expires: Instant,
    stopped: Arc<AtomicBool>,
}
impl Drop for Session {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::Release);
    }
}

#[derive(Serialize)]
pub struct Status {
    addresses: Vec<Ipv4Addr>,
    url: Option<String>,
    seconds: u64,
}

#[tauri::command]
pub fn remote_session(app: tauri::AppHandle, state: tauri::State<'_, Remote>, action: String, address: Option<Ipv4Addr>) -> Result<Status, ()> {
    let mut session = state.0.lock().map_err(|_| ())?;
    let ips = interfaces();
    if action == "stop" || session.as_ref().is_some_and(|s| Instant::now() >= s.expires || s.stopped.load(Ordering::Acquire)) {
        *session = None;
    }
    match action.as_str() {
        "start" if session.is_none() => {
            let (ip, mask) = ips.iter().find(|(ip, _)| Some(*ip) == address).copied().ok_or(())?;
            let bytes = CryptographicBuffer::GenerateRandom(16).map_err(|_| ())?;
            let token = CryptographicBuffer::EncodeToHexString(&bytes).map_err(|_| ())?.to_string();
            let listener = TcpListener::bind((ip, 0)).map_err(|_| ())?;
            listener.set_nonblocking(true).map_err(|_| ())?;
            let host = listener.local_addr().map_err(|_| ())?.to_string();
            let stopped = Arc::new(AtomicBool::new(false));
            let expires = Instant::now() + LIFETIME;
            let url = format!("http://{host}/#{token}");
            let worker_stop = stopped.clone();
            thread::Builder::new().name("nexus-remote".to_owned()).spawn(move || {
                while !worker_stop.load(Ordering::Acquire) && Instant::now() < expires {
                    match listener.accept() {
                        Ok((mut client, peer)) if local_peer(peer, ip, mask) => {
                            let request = read_request(&mut client);
                            if worker_stop.load(Ordering::Acquire) || Instant::now() >= expires { break; }
                            let route = request.as_deref().and_then(|s| authorize(s, &host, &token));
                            let response = match route {
                                Some("page") => ("200 OK", "text/html", include_str!("remote.html").to_owned()),
                                Some(cmd) => match command(&app, cmd) {
                                    Ok(json) => ("200 OK", "application/json", json),
                                    Err(_) => ("400 Bad Request", "text/plain", String::new()),
                                },
                                None => ("403 Forbidden", "text/plain", String::new()),
                            };
                            let _ = reply(&mut client, response);
                        }
                        Ok(_) => {}
                        Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => thread::sleep(Duration::from_millis(80)),
                        Err(_) => break,
                    }
                }
                worker_stop.store(true, Ordering::Release);
            }).map_err(|_| ())?;
            *session = Some(Session { url, expires, stopped });
        }
        "stop" | "status" => {}
        _ => return Err(()),
    }
    Ok(Status {
        addresses: ips.into_iter().map(|(ip, _)| ip).collect(),
        url: session.as_ref().map(|s| s.url.clone()),
        seconds: session.as_ref().map_or(0, |s| s.expires.saturating_duration_since(Instant::now()).as_secs()),
    })
}

fn local_peer(peer: SocketAddr, ip: Ipv4Addr, mask: Ipv4Addr) -> bool {
    matches!(peer.ip(), IpAddr::V4(addr) if addr.is_private() && (addr & mask) == (ip & mask))
}

// One bounded request per connection. No file paths, request bodies or CORS.
fn read_request(client: &mut TcpStream) -> Option<String> {
    client.set_write_timeout(Some(TIMEOUT)).ok()?;
    let mut data = [0u8; 8192];
    let mut n = 0;
    let deadline = Instant::now() + TIMEOUT;
    loop {
        client.set_read_timeout(Some(deadline.checked_duration_since(Instant::now())?)).ok()?;
        let len = client.read(&mut data[n..]).ok()?;
        if len == 0 { return None; }
        n += len;
        if data[..n].ends_with(b"\r\n\r\n") {
            return String::from_utf8(data[..n].to_vec()).ok();
        }
    }
}

fn authorize<'a>(input: &'a str, host: &str, token: &str) -> Option<&'a str> {
    let mut lines = input.split("\r\n");
    let route = lines.next()?;
    let (mut authority, mut origin, mut key, mut action) = (None,None,None,None);
    for header in lines.take_while(|line| !line.is_empty()) {
        let (name, value) = header.split_once(':')?;
        let slot = match name.to_ascii_lowercase().as_str() {
            "host" => &mut authority,
            "origin" => &mut origin,
            "authorization" => &mut key,
            "x-nexus-action" => &mut action,
            "transfer-encoding" => return None,
            "content-length" if value.trim() != "0" => return None,
            _ => continue,
        };
        if slot.replace(value.trim()).is_some() { return None; }
    }
    if authority? != host { return None; }
    if route == "GET / HTTP/1.1" { return Some("page"); }
    if route != "POST /control HTTP/1.1" || origin? != format!("http://{host}") ||
        key?.strip_prefix("Bearer ")? != token { return None; }
    action.filter(|s| *s != "page")
}

fn command(app: &tauri::AppHandle, action: &str) -> Result<String, ()> {
    match action {
        "read" => {}
        "mute" | "unmute" => { system::set_audio(None, Some(action == "mute")).map_err(|_| ())?; }
        "play" | "previous" | "next" => system::pc_action(app.clone(), action.to_owned()).map_err(|_| ())?,
        _ => {
            if let Some(value) = action.strip_prefix("volume/") {
                system::set_audio(Some(value.parse().map_err(|_| ())?), None).map_err(|_| ())?;
            } else if let Some(value) = action.strip_prefix("plan/") {
                power::switch_power(value.to_owned()).map_err(|_| ())?;
            } else { return Err(()); }
        }
    }
    Ok(serde_json::json!({"audio":system::set_audio(None,None).ok(), "plans":power::power_plans()}).to_string())
}

fn reply(client: &mut TcpStream, (status, mime, body): (&str, &str, String)) -> std::io::Result<()> {
    write!(client, "HTTP/1.1 {status}\r\nContent-Type: {mime}; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'\r\nConnection: close\r\n\r\n{body}", body.len())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn requires_exact_host_origin_and_token() {
        let host = "192.168.1.2:1234";
        let request = format!("POST /control HTTP/1.1\r\nHost: {host}\r\nOrigin: http://{host}\r\nAuthorization: Bearer test\r\nX-Nexus-Action: read\r\n\r\n");
        assert_eq!(authorize(&request,host,"test"),Some("read"));
        for bad in [request.replace("test","wrong"), request.replace("Origin:", "Cross:"),
            request.replace("http://","https://"), request.replace("POST", "GET"), request.replace("Host:", "Host: other\r\nHost:")] {
            assert_eq!(authorize(&bad,host,"test"),None);
        }
        assert_eq!(authorize(&request,"other","test"),None);
    }
    #[test]
    fn only_same_private_network() {
        let ip = Ipv4Addr::new(192,168,1,2);
        let mask = Ipv4Addr::new(255,255,255,0);
        assert!(local_peer("192.168.1.3:80".parse().unwrap(),ip,mask));
        assert!(!local_peer("192.168.2.3:80".parse().unwrap(),ip,mask));
        assert!(!local_peer("127.0.0.1:80".parse().unwrap(),ip,mask));
    }
}
