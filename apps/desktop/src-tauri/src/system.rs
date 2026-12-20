use serde::Serialize;
use std::{mem::size_of, path::PathBuf, ptr, sync::Mutex};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;
use windows::{
    core::{w, Result as WinResult, HSTRING},
    Win32::{
        Foundation::FILETIME,
        Media::Audio::{
            eMultimedia, eRender, Endpoints::IAudioEndpointVolume, IMMDeviceEnumerator,
            MMDeviceEnumerator,
        },
        Storage::FileSystem::{GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDrives},
        System::{
            Com::{
                CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
                COINIT_APARTMENTTHREADED,
            },
            Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS},
            SystemInformation::{
                GetSystemDirectoryW, GetTickCount64, GlobalMemoryStatusEx, MEMORYSTATUSEX,
            },
            Threading::GetSystemTimes,
        },
        UI::{
            Input::KeyboardAndMouse::{
                SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
                VK_MEDIA_NEXT_TRACK, VK_MEDIA_PLAY_PAUSE, VK_MEDIA_PREV_TRACK,
            },
            Shell::{
                FileOpenDialog, IFileOpenDialog, FOS_FORCEFILESYSTEM, FOS_PATHMUSTEXIST,
                FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
            },
        },
    },
};

#[derive(Default)]
pub struct Cpu(Mutex<Option<(u64, u64)>>);

#[derive(Serialize)]
pub struct Disk {
    pub name: String,
    pub free: u64,
    pub total: u64,
}

#[derive(Serialize)]
pub struct Stats {
    pub cpu: Option<f64>,
    pub memory: u64,
    pub available: u64,
    pub uptime: u64,
    pub battery: Option<u8>,
    pub disks: Vec<Disk>,
    pub audio: Option<Audio>,
}

fn ticks(t: FILETIME) -> u64 {
    ((t.dwHighDateTime as u64) << 32) | t.dwLowDateTime as u64
}

fn cpu_load(cpu: &Cpu) -> Option<f64> {
    let (mut idle, mut kernel, mut user) = (
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
    );
    unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)).ok()? };
    // Windows includes idle time in kernel time.
    let (total, idle) = (ticks(kernel) + ticks(user), ticks(idle));
    let (last, rest) = cpu.0.lock().ok()?.replace((total, idle))?;
    let elapsed = total.checked_sub(last)?;
    if elapsed == 0 {
        return None;
    }
    Some(100.0 * elapsed.saturating_sub(idle.checked_sub(rest)?) as f64 / elapsed as f64)
}

fn disks() -> Vec<Disk> {
    let mask = unsafe { GetLogicalDrives() };
    (0..26)
        .filter(|i| mask & (1 << i) != 0)
        .filter_map(|i| {
            let name = format!("{}:", (b'A' + i) as char);
            let path = HSTRING::from(format!("{name}\\"));
            // DRIVE_FIXED excludes network shares and removable drives.
            unsafe {
                if GetDriveTypeW(&path) != 3 {
                    return None;
                }
                let (mut free, mut total) = (0, 0);
                GetDiskFreeSpaceExW(&path, Some(&mut free), Some(&mut total), None).ok()?;
                Some(Disk { name, free, total })
            }
        })
        .collect()
}

// These commands run synchronously on the window thread. Release only our own COM reference.
struct Apartment;
impl Apartment {
    fn enter() -> WinResult<Self> {
        unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok()? };
        Ok(Self)
    }
}
impl Drop for Apartment {
    fn drop(&mut self) {
        unsafe { CoUninitialize() }
    }
}

#[derive(Serialize, Clone, Copy)]
pub struct Audio {
    pub volume: u8,
    pub muted: bool,
}

fn endpoint(volume: Option<u8>, muted: Option<bool>) -> WinResult<Audio> {
    let _apartment = Apartment::enter()?;
    unsafe {
        let devices: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let output = devices.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
        let control: IAudioEndpointVolume = output.Activate(CLSCTX_ALL, None)?;
        if let Some(value) = volume {
            control.SetMasterVolumeLevelScalar(value.min(100) as f32 / 100., ptr::null())?;
        }
        if let Some(value) = muted {
            control.SetMute(value, ptr::null())?;
        }
        Ok(Audio {
            volume: (control.GetMasterVolumeLevelScalar()? * 100.).round() as u8,
            muted: control.GetMute()?.as_bool(),
        })
    }
}

pub fn measure(cpu: &Cpu) -> Result<Stats, String> {
    let mut mem = MEMORYSTATUSEX {
        dwLength: size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    let mut power = SYSTEM_POWER_STATUS::default();
    unsafe {
        GlobalMemoryStatusEx(&mut mem).map_err(|_| "Memoria nu poate fi citită.")?;
        let battery = (GetSystemPowerStatus(&mut power).is_ok()
            && power.BatteryLifePercent <= 100
            && power.BatteryFlag & 128 == 0)
            .then_some(power.BatteryLifePercent);
        Ok(Stats {
            cpu: cpu_load(cpu),
            memory: mem.ullTotalPhys,
            available: mem.ullAvailPhys,
            uptime: GetTickCount64() / 1000,
            battery,
            disks: disks(),
            audio: endpoint(None, None).ok(),
        })
    }
}

#[tauri::command]
pub fn system_stats(state: tauri::State<'_, Cpu>) -> Result<Stats, String> {
    measure(&state)
}

#[tauri::command]
pub fn set_audio(volume: Option<u8>, muted: Option<bool>) -> Result<Audio, String> {
    if volume.is_some_and(|v| v > 100) {
        return Err("Volum invalid.".into());
    }
    endpoint(volume, muted).map_err(|_| "Dispozitivul audio implicit nu este disponibil.".into())
}

fn media(key: &str) -> Result<(), String> {
    let key = match key {
        "previous" => VK_MEDIA_PREV_TRACK,
        "play" => VK_MEDIA_PLAY_PAUSE,
        "next" => VK_MEDIA_NEXT_TRACK,
        _ => return Err("Comandă media necunoscută.".into()),
    };
    let event = |flags| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: key,
                dwFlags: flags,
                ..Default::default()
            },
        },
    };
    let keys = [event(Default::default()), event(KEYEVENTF_KEYUP)];
    if unsafe { SendInput(&keys, size_of::<INPUT>() as i32) } != 2 {
        return Err("Windows nu a acceptat comanda media.".into());
    }
    Ok(())
}

pub fn system_directory() -> Option<PathBuf> {
    let mut path = [0; 512];
    let length = unsafe { GetSystemDirectoryW(Some(&mut path)) } as usize;
    if length == 0 || length >= path.len() {
        return None;
    }
    Some(PathBuf::from(String::from_utf16(&path[..length]).ok()?))
}

fn app_path(id: &str) -> Option<PathBuf> {
    let program = match id {
        "calculator" => "calc.exe",
        "notepad" => "notepad.exe",
        "taskmanager" => "Taskmgr.exe",
        "snipping" => "SnippingTool.exe",
        "mixer" => "SndVol.exe",
        "info" => "msinfo32.exe",
        _ => return None,
    };
    Some(system_directory()?.join(program))
}

#[tauri::command]
pub fn pc_action(app: AppHandle, action: String) -> Result<(), String> {
    let failed = "Windows nu a putut deschide această funcție.";
    if let Some(exe) = app_path(&action) {
        return std::process::Command::new(exe)
            .spawn()
            .map(|_| ())
            .map_err(|_| failed.into());
    }
    let uri = match action.as_str() {
        "next" | "previous" | "play" => return media(&action),
        "audio" => "ms-settings:sound",
        "display" => "ms-settings:display",
        "refresh" => "ms-settings:display-advanced",
        "network" => "ms-settings:network-status",
        "startup" => "ms-settings:startupapps",
        "power" => "ms-settings:powersleep",
        "privacy" => "ms-settings:privacy",
        "storage" => "ms-settings:storagesense",
        "bluetooth" => "ms-settings:bluetooth",
        "focus" => "ms-settings:quiethours",
        "downloads" | "documents" | "desktop" => {
            let path = match action.as_str() {
                "downloads" => app.path().download_dir(),
                "documents" => app.path().document_dir(),
                _ => app.path().desktop_dir(),
            }
            .map_err(|_| failed)?;
            return app
                .opener()
                .open_path(path.to_string_lossy().to_string(), None::<&str>)
                .map_err(|_| failed.into());
        }
        _ => return Err("Acțiune necunoscută.".into()),
    };
    app.opener()
        .open_url(uri, None::<&str>)
        .map_err(|_| failed.into())
}

#[tauri::command]
pub fn visit(app: AppHandle, url: String) -> Result<(), String> {
    let parsed = tauri::Url::parse(&url).map_err(|_| "Adresă invalidă.")?;
    if !matches!(parsed.scheme(), "https" | "http")
        || parsed.host_str().is_none()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
    {
        return Err("Adresă nepermisă.".into());
    }
    app.opener()
        .open_url(parsed.to_string(), None::<&str>)
        .map_err(|_| "Browserul nu a putut fi deschis.".into())
}

pub fn choose_folder(window: &tauri::WebviewWindow) -> Result<Option<PathBuf>, String> {
    let owner = window
        .hwnd()
        .map_err(|_| "Fereastra nu este disponibilă.")?;
    let pick = || -> WinResult<PathBuf> {
        let _apartment = Apartment::enter()?;
        unsafe {
            let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_ALL)?;
            dialog.SetOptions(
                dialog.GetOptions()? | FOS_PICKFOLDERS | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST,
            )?;
            dialog.SetTitle(w!("Alege dosarul pentru NEXUS"))?;
            dialog.Show(Some(owner))?;
            let name = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
            let result = name.to_string();
            CoTaskMemFree(Some(name.0.cast()));
            Ok(PathBuf::from(result?))
        }
    };
    match pick() {
        Ok(folder) => Ok(Some(folder)),
        Err(e) if e.code().0 as u32 == 0x800704c7 => Ok(None),
        Err(_) => Err("Selectorul de dosare nu este disponibil.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn live_read_only() {
        let cpu = Cpu::default();
        let first = measure(&cpu).unwrap();
        assert!(first.cpu.is_none());
        assert!(first.memory >= first.available && first.memory > 0);
        assert!(!first.disks.is_empty());
        std::thread::sleep(std::time::Duration::from_millis(220));
        let sample = measure(&cpu).unwrap();
        assert!((0.0..=100.0).contains(&sample.cpu.unwrap()));
        if let Some(audio) = sample.audio {
            assert!(audio.volume <= 100);
        }
        println!(
            "System metrics OK, default audio available: {}",
            sample.audio.is_some()
        );
    }
    #[test]
    fn fixed_actions_only() {
        assert!(app_path("calculator").unwrap().is_absolute());
        assert!(app_path("../notepad.exe").is_none());
        assert!(app_path("cmd.exe").is_none());
        assert!(media("unknown").is_err());
    }
}
