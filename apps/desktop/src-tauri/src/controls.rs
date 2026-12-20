use crate::system::{endpoint, Apartment};
use serde::Serialize;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::{
    collections::BTreeMap,
    path::Path,
    ptr,
    time::{SystemTime, UNIX_EPOCH},
};
use windows::{
    core::{w, Interface, Result as WinResult, PWSTR},
    Media::Control::{
        GlobalSystemMediaTransportControlsSessionManager as SessionManager,
        GlobalSystemMediaTransportControlsSessionMediaProperties as Properties,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Playback,
    },
    Security::Cryptography::CryptographicBuffer,
    Storage::Streams::{Buffer, InputStreamOptions},
    Win32::{
        Foundation::{CloseHandle, HGLOBAL, S_OK},
        Media::Audio::{
            eCapture, eMultimedia, eRender, AudioSessionStateActive, AudioSessionStateExpired,
            IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator, ISimpleAudioVolume,
            MMDeviceEnumerator,
        },
        System::{
            Com::{CoCreateInstance, CLSCTX_ALL},
            DataExchange::{
                CloseClipboard, GetClipboardData, GetClipboardSequenceNumber,
                IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW,
            },
            Memory::{GlobalLock, GlobalSize, GlobalUnlock},
            Threading::{
                OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
                PROCESS_QUERY_LIMITED_INFORMATION,
            },
            WinRT::{RoInitialize, RoUninitialize, RO_INIT_MULTITHREADED},
        },
    },
};

mod cleanup;
mod laptop;
pub use cleanup::*;
pub use laptop::*;

#[tauri::command]
pub fn microphone(muted: Option<bool>) -> Result<bool, String> {
    endpoint(eCapture, None, muted)
        .map(|state| state.muted)
        .map_err(|_| "mic_unavailable".into())
}

#[derive(Serialize)]
pub struct Session {
    id: String,
    name: String,
    active: bool,
    muted: bool,
    volume: u8,
}

fn process_path(pid: u32) -> Option<String> {
    let mut buffer = vec![0u16; 1024];
    let mut count = buffer.len() as u32;
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let result = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            PWSTR(buffer.as_mut_ptr()),
            &mut count,
        );
        let _ = CloseHandle(handle);
        result.ok()?;
    }
    String::from_utf16(&buffer[..count as usize]).ok()
}

fn identity(control: &IAudioSessionControl2) -> WinResult<(String, String)> {
    if unsafe { control.IsSystemSoundsSession() } == S_OK {
        return Ok(("system".into(), String::new()));
    }
    let pid = unsafe { control.GetProcessId()? };
    let Some(path) = process_path(pid) else {
        return Ok((format!("pid-{pid}"), format!("PID {pid}")));
    };
    let title = Path::new(&path)
        .file_stem()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    // Group browser subprocesses, keeping full executable paths out of the webview.
    let mut group = DefaultHasher::new();
    path.to_lowercase().hash(&mut group);
    Ok((format!("{:x}", group.finish()), title))
}

fn mixer(change: Option<(&str, Option<u8>, Option<bool>)>) -> WinResult<Vec<Session>> {
    let _com = Apartment::enter()?;
    let mut apps: BTreeMap<String, Session> = BTreeMap::new();
    unsafe {
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let device = devices.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
        let manager: IAudioSessionManager2 = device.Activate(CLSCTX_ALL, None)?;
        let sessions = manager.GetSessionEnumerator()?;
        for index in 0..sessions.GetCount()? {
            let Ok(control) = sessions.GetSession(index) else {
                continue;
            };
            let Ok(state) = control.GetState() else {
                continue;
            };
            if state == AudioSessionStateExpired {
                continue;
            }
            let Ok(details) = control.cast::<IAudioSessionControl2>() else {
                continue;
            };
            let Ok((id, name)) = identity(&details) else {
                continue;
            };
            let Ok(level) = control.cast::<ISimpleAudioVolume>() else {
                continue;
            };
            if let Some((_, volume, muted)) = change.filter(|(target, _, _)| *target == id) {
                if let Some(value) = volume {
                    level.SetMasterVolume(value as f32 / 100., ptr::null())?;
                }
                if let Some(value) = muted {
                    level.SetMute(value, ptr::null())?;
                }
            }
            let (Ok(volume), Ok(muted)) = (level.GetMasterVolume(), level.GetMute()) else {
                continue;
            };
            let app = apps.entry(id.clone()).or_insert(Session {
                id,
                name,
                active: false,
                muted: true,
                volume: 0,
            });
            app.active |= state == AudioSessionStateActive;
            app.muted &= muted.as_bool();
            app.volume = app.volume.max((volume * 100.).round() as u8);
        }
    }
    let mut result: Vec<_> = apps.into_values().collect();
    result.sort_by_key(|app| app.name.to_lowercase());
    Ok(result)
}

#[tauri::command]
pub fn audio_sessions() -> Result<Vec<Session>, String> {
    mixer(None).map_err(|_| "mixer_unavailable".into())
}

#[tauri::command]
pub fn set_session(
    id: String,
    volume: Option<u8>,
    muted: Option<bool>,
) -> Result<Vec<Session>, String> {
    if volume.is_some_and(|v| v > 100) || (volume.is_none() && muted.is_none()) {
        return Err("invalid_volume".into());
    }
    let sessions = mixer(Some((&id, volume, muted))).map_err(|_| "mixer_unavailable")?;
    if !sessions.iter().any(|app| app.id == id) {
        return Err("session_closed".into());
    }
    Ok(sessions)
}

#[derive(Serialize)]
pub struct Playing {
    title: String,
    artist: String,
    playing: bool,
    position: f64,
    duration: f64,
    rate: f64,
    cover: Option<String>,
}

fn cover(properties: &Properties) -> Option<String> {
    let stream = properties
        .Thumbnail()
        .ok()?
        .OpenReadAsync()
        .ok()?
        .join()
        .ok()?;
    let size = stream.Size().ok()?;
    let mime = stream.ContentType().ok()?.to_string().to_ascii_lowercase();
    if !(1..=1024 * 1024).contains(&size)
        || !matches!(
            mime.as_str(),
            "image/png" | "image/jpeg" | "image/jpg" | "image/webp"
        )
    {
        return None;
    }
    let data = stream
        .ReadAsync(
            &Buffer::Create(size as u32).ok()?,
            size as u32,
            InputStreamOptions::None,
        )
        .ok()?
        .join()
        .ok()?;
    if data.Length().ok()? as u64 != size {
        return None;
    }
    let encoded = CryptographicBuffer::EncodeToBase64String(&data).ok()?;
    Some(format!("data:{mime};base64,{encoded}"))
}

struct Runtime;
impl Drop for Runtime {
    fn drop(&mut self) {
        unsafe {
            RoUninitialize();
        }
    }
}

fn current_track(last: Option<(String, String)>) -> WinResult<Option<Playing>> {
    unsafe {
        RoInitialize(RO_INIT_MULTITHREADED)?;
    }
    let _runtime = Runtime;
    let manager = SessionManager::RequestAsync()?.join()?;
    let Ok(session) = manager.GetCurrentSession() else {
        return Ok(None);
    };
    let properties = session.TryGetMediaPropertiesAsync()?.join()?;
    let title = properties.Title()?.to_string();
    let artist = properties.Artist().unwrap_or_default().to_string();
    if title.is_empty() && artist.is_empty() {
        return Ok(None);
    }
    let status = session.GetPlaybackInfo()?;
    let playing = status.PlaybackStatus()? == Playback::Playing;
    let rate = if playing {
        status.PlaybackRate().and_then(|v| v.Value()).unwrap_or(1.)
    } else {
        0.
    };
    let mut duration = 0.;
    let mut position = 0.;
    if let Ok(timeline) = session.GetTimelineProperties() {
        let start = timeline.StartTime().unwrap_or_default().Duration;
        duration = timeline
            .EndTime()
            .unwrap_or_default()
            .Duration
            .saturating_sub(start)
            .max(0) as f64
            / 1e7;
        position = timeline
            .Position()
            .unwrap_or_default()
            .Duration
            .saturating_sub(start) as f64
            / 1e7;
        if let Ok(time) = timeline.LastUpdatedTime() {
            // The SMTC position describes the last state update. Ticks start in 1601.
            let unix = time.UniversalTime as f64 / 1e7 - 11_644_473_600.;
            if unix > 0. {
                let elapsed = SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_secs_f64()
                    - unix;
                position += elapsed.max(0.) * rate;
            }
        }
    }
    let same = last.is_some_and(|(name, singer)| name == title && singer == artist);
    let cover = if same { None } else { cover(&properties) };
    Ok(Some(Playing {
        title,
        artist,
        playing,
        position: position.clamp(0., duration),
        duration,
        rate,
        cover,
    }))
}

#[tauri::command]
pub async fn now_playing(last: Option<(String, String)>) -> Result<Option<Playing>, String> {
    tauri::async_runtime::spawn_blocking(move || current_track(last))
        .await
        .map_err(|_| "media_unavailable")?
        .map_err(|_| "media_unavailable".into())
}

#[derive(Serialize)]
pub struct ClipChange {
    sequence: u32,
    text: Option<String>,
}

fn excluded_from_history(mut present: impl FnMut(windows::core::PCWSTR) -> bool) -> bool {
    // Treat any explicit history policy as private, including malformed or
    // delayed-rendered data. Never fetch text to determine its sensitivity.
    [
        w!("ExcludeClipboardContentFromMonitorProcessing"),
        w!("CanIncludeInClipboardHistory"),
        w!("Clipboard Viewer Ignore"),
        w!("Clipboard History Exclusion"),
        w!("KeePassXC"),
    ]
    .into_iter()
    .any(&mut present)
}

fn clipboard_text() -> Option<String> {
    const UNICODE_TEXT: u32 = 13;
    unsafe {
        if excluded_from_history(|format| {
            let id = RegisterClipboardFormatW(format);
            id == 0 || IsClipboardFormatAvailable(id).is_ok()
        }) {
            return None;
        }
        let memory = HGLOBAL(GetClipboardData(UNICODE_TEXT).ok()?.0);
        let length = GlobalSize(memory) / 2;
        if !(1..=65_536).contains(&length) {
            return None;
        }
        let data = GlobalLock(memory).cast::<u16>();
        if data.is_null() {
            return None;
        }
        let content = std::slice::from_raw_parts(data, length);
        let result = content
            .iter()
            .position(|&unit| unit == 0)
            .and_then(|end| String::from_utf16(&content[..end]).ok());
        let _ = GlobalUnlock(memory);
        result
    }
}

#[tauri::command]
pub fn clipboard_change(previous: Option<u32>) -> Result<ClipChange, String> {
    unsafe {
        let sequence = GetClipboardSequenceNumber();
        if previous.is_none() || previous == Some(sequence) {
            return Ok(ClipChange {
                sequence,
                text: None,
            });
        }
        OpenClipboard(None).map_err(|_| "clipboard_busy")?;
        let text = clipboard_text();
        let sequence = GetClipboardSequenceNumber();
        let _ = CloseClipboard();
        Ok(ClipChange { sequence, text })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn clipboard_history_respects_exclusions_and_skips_preexisting_content() {
        // The first call reads only a sequence number, never clipboard text.
        assert!(clipboard_change(None).unwrap().text.is_none());
        for marker in [
            "ExcludeClipboardContentFromMonitorProcessing",
            "CanIncludeInClipboardHistory",
            "Clipboard Viewer Ignore",
        ] {
            assert!(excluded_from_history(|name| unsafe {
                name.to_string().unwrap() == marker
            }));
        }
        assert!(!excluded_from_history(|_| false));
    }
    #[test]
    fn mixer_rejects_invalid_writes_before_touching_windows() {
        assert!(set_session("system".into(), Some(101), None).is_err());
        assert!(set_session("system".into(), None, None).is_err());
    }
    #[test]
    fn read_only_core_audio_probe() {
        if let Ok(sessions) = audio_sessions() {
            assert!(sessions
                .iter()
                .all(|app| !app.id.is_empty() && app.volume <= 100));
        }
    }
}
