use crate::system::system_directory;
use serde::{Deserialize, Serialize};
use std::{os::windows::process::CommandExt, process::Command};
use windows::{
    core::{w, PCWSTR},
    Win32::{
        Graphics::Gdi::{EnumDisplayDevicesW, DISPLAY_DEVICEW, DISPLAY_DEVICE_ATTACHED_TO_DESKTOP},
        System::Registry::{RegGetValueW, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ},
    },
};

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Change {
    Limit,
    Full,
    Eco,
    Standard,
}

#[derive(Deserialize, Serialize)]
pub struct Laptop {
    model: String,
    gpus: Vec<String>,
    limit: Option<u8>,
    eco: Option<bool>,
}

fn bios_property(key: PCWSTR) -> String {
    let mut value = [0u16; 256];
    let mut len = std::mem::size_of_val(&value) as u32;
    let status = unsafe {
        RegGetValueW(
            HKEY_LOCAL_MACHINE,
            w!(r"HARDWARE\DESCRIPTION\System\BIOS"),
            key,
            RRF_RT_REG_SZ,
            None,
            Some(value.as_mut_ptr().cast()),
            Some(&mut len),
        )
    };
    if status.is_err() {
        return String::new();
    }
    String::from_utf16_lossy(&value)
        .trim_end_matches('\0')
        .trim()
        .to_owned()
}

fn hardware() -> Laptop {
    let model = [
        bios_property(w!("SystemManufacturer")),
        bios_property(w!("SystemProductName")),
    ]
    .join(" ");
    let mut gpus = Vec::new();
    for index in 0..32 {
        let mut display = DISPLAY_DEVICEW {
            cb: std::mem::size_of::<DISPLAY_DEVICEW>() as u32,
            ..Default::default()
        };
        if !unsafe { EnumDisplayDevicesW(None, index, &mut display, 0) }.as_bool() {
            break;
        }
        if !display
            .StateFlags
            .contains(DISPLAY_DEVICE_ATTACHED_TO_DESKTOP)
        {
            continue;
        }
        let name = String::from_utf16_lossy(&display.DeviceString)
            .trim_end_matches('\0')
            .to_owned();
        if !gpus.contains(&name) {
            gpus.push(name);
        }
    }
    Laptop {
        model: model.trim().to_owned(),
        gpus,
        limit: None,
        eco: None,
    }
}

#[tauri::command]
pub async fn laptop_info(change: Option<Change>) -> Result<Laptop, String> {
    let info = hardware();
    if !info.model.is_empty() && !info.model.to_uppercase().contains("ASUS") {
        return if change.is_none() {
            Ok(info)
        } else {
            Err("unsupported".into())
        };
    }
    let powershell = system_directory()
        .ok_or("unavailable")?
        .join(r"WindowsPowerShell\v1.0\powershell.exe");
    let action = match change {
        Some(Change::Limit) => "limit",
        Some(Change::Full) => "full",
        Some(Change::Eco) => "eco",
        Some(Change::Standard) => "standard",
        None => "read",
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        // Only the compiled adapter and enum are executed. No user-supplied script or paths.
        let script = format!("$action = '{action}'\n{}", include_str!("asus.ps1"));
        let result = Command::new(powershell)
            .args([
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                &script,
            ])
            .creation_flags(0x08000000)
            .output()
            .map_err(|_| "unavailable")?;
        if !result.status.success() {
            return Err("unverified".to_owned());
        }
        serde_json::from_slice(&result.stdout).map_err(|_| "unavailable".into())
    })
    .await
    .map_err(|_| "unavailable")?;
    if result.is_err() && action == "read" {
        return Ok(info);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hardware_fallback_never_announces_an_unverified_switch() {
        let info = hardware();
        assert!(info.limit.is_none() && info.eco.is_none());
        assert!(serde_json::from_str::<Change>("\"arbitrary\"").is_err());
    }
}
