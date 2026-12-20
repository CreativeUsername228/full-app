use serde::Serialize;
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs,
    mem::size_of,
    os::windows::fs::MetadataExt,
    path::{Component, Path, PathBuf, Prefix},
    process::Command,
};
use tauri::{AppHandle, Manager, WebviewWindow};
use windows::{
    core::{w, Result as WinResult},
    Win32::{
        Foundation::CloseHandle,
        System::{
            Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_ALL},
            Diagnostics::ToolHelp::{
                CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
                TH32CS_SNAPPROCESS,
            },
            Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS},
        },
        UI::Shell::{
            Common::COMDLG_FILTERSPEC, FileOpenDialog, IFileOpenDialog, FOS_FILEMUSTEXIST,
            FOS_FORCEFILESYSTEM, FOS_PATHMUSTEXIST, SIGDN_FILESYSPATH,
        },
    },
};

#[derive(Serialize)]
pub struct Signals {
    battery: Option<u8>,
    plugged: Option<bool>,
    running: Option<Vec<String>>,
}

pub fn signals(names: Vec<String>) -> Signals {
    let mut power = SYSTEM_POWER_STATUS::default();
    let ok = unsafe { GetSystemPowerStatus(&mut power).is_ok() };
    Signals {
        battery: (ok && power.BatteryLifePercent <= 100 && power.BatteryFlag & 128 == 0)
            .then_some(power.BatteryLifePercent),
        plugged: (ok && power.ACLineStatus <= 1).then_some(power.ACLineStatus == 1),
        running: if names.is_empty() {
            Some(vec![])
        } else {
            processes().map(|running| {
                names
                    .into_iter()
                    .filter(|n| running.contains(&n.to_lowercase()))
                    .collect()
            })
        },
    }
}

fn processes() -> Option<HashSet<String>> {
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0).ok()?;
        let mut item = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut list = HashSet::new();
        if Process32FirstW(snapshot, &mut item).is_ok() {
            loop {
                let end = item
                    .szExeFile
                    .iter()
                    .position(|n| *n == 0)
                    .unwrap_or(item.szExeFile.len());
                list.insert(String::from_utf16_lossy(&item.szExeFile[..end]).to_lowercase());
                if Process32NextW(snapshot, &mut item).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snapshot);
        (!list.is_empty()).then_some(list)
    }
}

pub fn running(name: &str) -> Option<bool> {
    processes().map(|list| list.contains(&name.to_lowercase()))
}

pub fn valid_name(name: &str) -> bool {
    (5..=255).contains(&name.len())
        && name.to_ascii_lowercase().ends_with(".exe")
        && !name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        && !name.chars().any(char::is_control)
}

fn local_exe(path: &Path) -> bool {
    path.is_absolute()
        && matches!(path.components().next(),
        Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)))
        && path
            .file_name()
            .and_then(|s| s.to_str())
            .is_some_and(valid_name)
}

// Only a native picker can grant launch access. Updated/replaced executables require a fresh selection.
// The IPC interface never accepts arguments, command lines, shell scripts, or arbitrary URI schemes.
fn grant(app: &AppHandle, path: &Path) -> Result<(PathBuf, String), &'static str> {
    if !local_exe(path) {
        return Err("program");
    }
    let real = path.canonicalize().map_err(|_| "program")?;
    let info = real.metadata().map_err(|_| "program")?;
    if !local_exe(&real) || !info.is_file() {
        return Err("program");
    }
    let key = Sha256::digest(real.to_str().ok_or("program")?.as_bytes())
        .iter()
        .map(|n| format!("{n:02x}"))
        .collect::<String>();
    let version = format!(
        "{}:{}:{}",
        info.creation_time(),
        info.last_write_time(),
        info.file_size()
    );
    Ok((
        app.path()
            .app_local_data_dir()
            .map_err(|_| "program")?
            .join("programs")
            .join(key),
        version,
    ))
}

pub fn pick(window: WebviewWindow, english: bool) -> Result<Option<PathBuf>, &'static str> {
    let owner = window.hwnd().map_err(|_| "picker")?;
    let pick = || -> WinResult<PathBuf> {
        unsafe {
            let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_ALL)?;
            dialog.SetOptions(
                dialog.GetOptions()? | FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_FILEMUSTEXIST,
            )?;
            dialog.SetFileTypes(&[COMDLG_FILTERSPEC {
                pszName: w!("Windows (.exe)"),
                pszSpec: w!("*.exe"),
            }])?;
            dialog.SetTitle(if english {
                w!("Allow NEXUS to launch this app")
            } else {
                w!("Permite NEXUS să pornească această aplicație")
            })?;
            dialog.Show(Some(owner))?;
            let name = dialog.GetResult()?.GetDisplayName(SIGDN_FILESYSPATH)?;
            let result = name.to_string();
            CoTaskMemFree(Some(name.0.cast()));
            Ok(PathBuf::from(result?))
        }
    };
    let _apartment = crate::system::Apartment::enter().map_err(|_| "picker")?;
    let result = pick();
    match result {
        Ok(path) => {
            let (grant, version) = grant(window.app_handle(), &path)?;
            fs::create_dir_all(grant.parent().ok_or("picker")?).map_err(|_| "picker")?;
            fs::write(grant, version).map_err(|_| "picker")?;
            Ok(Some(path))
        }
        Err(e) if e.code().0 as u32 == 0x800704c7 => Ok(None),
        Err(_) => Err("picker"),
    }
}

pub fn launch(app: &AppHandle, path: &Path) -> Result<(), &'static str> {
    let (grant, version) = grant(app, path)?;
    if fs::read_to_string(grant).ok().as_ref() != Some(&version) {
        return Err("program");
    }
    Command::new(path)
        .current_dir(path.parent().ok_or("program")?)
        .spawn()
        .map(|_| ())
        .map_err(|_| "program")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_executables_only() {
        assert!(local_exe(Path::new(r"C:\Games\My App.exe")));
        for path in [
            r"\\server\share\file.exe",
            r"C:\apps\tool.cmd",
            r"relative\app.exe",
            r"C:\app.exe --flag",
        ] {
            assert!(!local_exe(Path::new(path)));
        }
        assert!(!valid_name(r"C:\games\game.exe"));
        assert!(valid_name("my game.EXE"));
    }
    #[test]
    fn process_matching_is_case_insensitive_and_scoped() {
        let name = std::env::current_exe()
            .unwrap()
            .file_name()
            .unwrap()
            .to_string_lossy()
            .to_uppercase();
        let result = signals(vec![name.clone(), "absent-xyz-000.exe".to_owned()]);
        assert_eq!(result.running, Some(vec![name]));
    }
}
