use std::{net::{Ipv4Addr, ToSocketAddrs}, time::Instant};
use windows::Win32::NetworkManagement::IpHelper::{
    IcmpCloseHandle, IcmpCreateFile, IcmpSendEcho, ICMP_ECHO_REPLY,
};

fn resolve(host: &str) -> Result<Ipv4Addr, &'static str> {
    if host.is_empty() || host.len() > 253 || host.split('.').any(|label| {
        label.is_empty() || label.len() > 63 || label.starts_with('-') || label.ends_with('-') ||
            !label.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
    }) {
        return Err("host");
    }
    let address = (host, 0).to_socket_addrs().map_err(|_| "dns")?
        .find_map(|addr| if let std::net::SocketAddr::V4(v) = addr { Some(*v.ip()) } else { None })
        .ok_or("dns")?;
    if address.is_multicast() || address.is_broadcast() || address.is_unspecified() {
        return Err("host");
    }
    Ok(address)
}

fn echo(ip: Ipv4Addr) -> Result<Option<u32>, &'static str> {
    let destination = u32::from_ne_bytes(ip.octets());
    let payload = b"NEXUS";
    // The echo reply includes a pointer into this buffer. Keep it aligned and large
    // enough for the header, echoed data and eight extra bytes of ICMP error data.
    let mut reply = [0u64; 64];
    unsafe {
        let handle = IcmpCreateFile().map_err(|_| "icmp")?;
        let started = Instant::now();
        let count = IcmpSendEcho(handle, destination, payload.as_ptr().cast(), payload.len() as u16,
            None, reply.as_mut_ptr().cast(), std::mem::size_of_val(&reply) as u32, 1500);
        let _ = IcmpCloseHandle(handle);
        if count == 0 {
            return if started.elapsed().as_millis() >= 1400 { Ok(None) } else { Err("icmp") };
        }
        let info = &*reply.as_ptr().cast::<ICMP_ECHO_REPLY>();
        Ok((info.Status == 0 && info.Address == destination).then_some(info.RoundTripTime))
    }
}

#[tauri::command]
pub async fn ping_host(host: String) -> Result<Option<u32>, &'static str> {
    tauri::async_runtime::spawn_blocking(move || echo(resolve(&host)?)).await.map_err(|_| "icmp")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_urls_ranges_and_broadcast() {
        for bad in ["", "https://example.org", "host:1234","0.0.0.0","224.0.0.1","255.255.255.255","host/a","*.net","a..b"] {
            assert!(resolve(bad).is_err());
        }
    }
    #[test]
    fn native_loopback_ping() {
        assert!(echo(resolve("127.0.0.1").unwrap()).unwrap().is_some());
    }
}
