use serde::{Deserialize, Serialize};
use std::mem::size_of;
use windows::{
    core::PCWSTR,
    Win32::{
        Devices::Display::{
            DestroyPhysicalMonitors, GetMonitorBrightness, GetNumberOfPhysicalMonitorsFromHMONITOR,
            GetPhysicalMonitorsFromHMONITOR, SetMonitorBrightness, PHYSICAL_MONITOR,
        },
        Foundation::POINT,
        Graphics::Gdi::{
            ChangeDisplaySettingsW, EnumDisplaySettingsW, GetDC, MonitorFromPoint, ReleaseDC,
            CDS_FULLSCREEN, CDS_TEST, DEVMODEW, DISP_CHANGE_SUCCESSFUL, DM_DISPLAYFREQUENCY,
            DM_PELSHEIGHT, DM_PELSWIDTH, ENUM_CURRENT_SETTINGS, ENUM_DISPLAY_SETTINGS_MODE,
            MONITOR_DEFAULTTOPRIMARY,
        },
        UI::ColorSystem::{GetDeviceGammaRamp, SetDeviceGammaRamp},
    },
};

#[derive(Clone, Copy, Debug, Eq, PartialEq, Ord, PartialOrd, Serialize, Deserialize)]
pub struct Mode {
    width: u32,
    height: u32,
    hz: u32,
}

fn read(index: ENUM_DISPLAY_SETTINGS_MODE) -> Option<DEVMODEW> {
    let mut raw = DEVMODEW {
        dmSize: size_of::<DEVMODEW>() as u16,
        ..Default::default()
    };
    unsafe {
        EnumDisplaySettingsW(PCWSTR::null(), index, &mut raw)
            .as_bool()
            .then_some(raw)
    }
}

impl From<DEVMODEW> for Mode {
    fn from(raw: DEVMODEW) -> Self {
        Self {
            width: raw.dmPelsWidth,
            height: raw.dmPelsHeight,
            hz: raw.dmDisplayFrequency,
        }
    }
}

pub fn current() -> Option<Mode> {
    read(ENUM_CURRENT_SETTINGS).map(Mode::from)
}

pub fn supported() -> Vec<Mode> {
    let Some(now) = read(ENUM_CURRENT_SETTINGS) else {
        return Vec::new();
    };
    let mut modes: Vec<_> = (0..4096)
        .map_while(|index| read(ENUM_DISPLAY_SETTINGS_MODE(index)))
        .filter(|item| item.dmBitsPerPel == now.dmBitsPerPel && item.dmDisplayFrequency > 1)
        .map(Mode::from)
        .collect();
    modes.push(now.into());
    modes.sort_unstable_by(|left, right| right.cmp(left));
    modes.dedup();
    modes
}

pub fn apply(mode: Mode) -> Result<(), &'static str> {
    if current() == Some(mode) {
        return Ok(());
    }
    if !supported().contains(&mode) {
        return Err("display");
    }
    let raw = DEVMODEW {
        dmSize: size_of::<DEVMODEW>() as u16,
        dmFields: DM_PELSWIDTH | DM_PELSHEIGHT | DM_DISPLAYFREQUENCY,
        dmPelsWidth: mode.width,
        dmPelsHeight: mode.height,
        dmDisplayFrequency: mode.hz,
        ..Default::default()
    };
    unsafe {
        if ChangeDisplaySettingsW(Some(&raw), CDS_TEST) == DISP_CHANGE_SUCCESSFUL
            && ChangeDisplaySettingsW(Some(&raw), CDS_FULLSCREEN) == DISP_CHANGE_SUCCESSFUL
            && current() == Some(mode)
        {
            return Ok(());
        }
    }
    Err("display")
}

pub struct Brightness {
    pub level: u8,
    pub panel: Option<String>,
}

impl Brightness {
    pub fn read() -> Option<Self> {
        if let Ok(level) = ddc(None) {
            return Some(Self { level, panel: None });
        }
        let (name, level) = super::backlight::read()?;
        Some(Self {
            level,
            panel: Some(name),
        })
    }

    // Always undo through the same provider even if the external monitor has disconnected.
    pub fn apply(&self, level: u8) -> Result<(), &'static str> {
        if let Some(name) = &self.panel {
            super::backlight::write(name, level).ok_or("brightness")
        } else {
            ddc(Some(level)).map(|_| ())
        }
    }
}

// DDC/CI on the primary display only. Don't guess which monitor to change on mirrored desktops.
fn ddc(set: Option<u8>) -> Result<u8, &'static str> {
    unsafe {
        let primary = MonitorFromPoint(POINT::default(), MONITOR_DEFAULTTOPRIMARY);
        let mut count = 0;
        GetNumberOfPhysicalMonitorsFromHMONITOR(primary, &mut count).map_err(|_| "brightness")?;
        if count != 1 || set.is_some_and(|n| n > 100) {
            return Err("brightness");
        }
        let mut devices = [PHYSICAL_MONITOR::default()];
        GetPhysicalMonitorsFromHMONITOR(primary, &mut devices).map_err(|_| "brightness")?;
        let device = devices[0].hPhysicalMonitor;
        let (mut min, mut level, mut max) = (0, 0, 0);
        let result = (|| {
            if GetMonitorBrightness(device, &mut min, &mut level, &mut max) == 0
                || max <= min
                || !(min..=max).contains(&level)
            {
                return Err("brightness");
            }
            if let Some(value) = set {
                let requested = min + (((max - min) as u64 * value as u64 + 50) / 100) as u32;
                if SetMonitorBrightness(device, requested) == 0
                    || GetMonitorBrightness(device, &mut min, &mut level, &mut max) == 0
                    || level != requested
                    || max <= min
                    || !(min..=max).contains(&level)
                {
                    return Err("brightness");
                }
            }
            Ok((((level - min) as u64 * 100 + (max - min) as u64 / 2) / (max - min) as u64) as u8)
        })();
        let _ = DestroyPhysicalMonitors(&devices);
        result
    }
}

// Reversible colour adjustment relative to the user's calibration, independent of Windows Night Light.
pub type Gamma = Box<[[u16; 256]; 3]>;

pub fn gamma(set: Option<&Gamma>) -> Result<Gamma, &'static str> {
    let mut ramp = Box::new([[0u16; 256]; 3]);
    unsafe {
        let dc = GetDC(None);
        if dc.is_invalid() {
            return Err("gamma");
        }
        let ok = GetDeviceGammaRamp(dc, ramp.as_mut_ptr().cast()).as_bool()
            && set.is_none_or(|r| SetDeviceGammaRamp(dc, r.as_ptr().cast()).as_bool());
        ReleaseDC(None, dc);
        if !ok {
            return Err("gamma");
        }
    }
    Ok(ramp)
}

pub fn warm(ramp: &Gamma, strength: u8) -> Gamma {
    let mut next = ramp.clone();
    let amount = f32::from(strength.min(100)) / 100.;
    for (channel, reduction) in next.iter_mut().zip([0., 0.12, 0.36]) {
        for value in channel {
            *value = (f32::from(*value) * (1. - amount * reduction)).round() as u16;
        }
    }
    next
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn enumerated_modes_include_desktop_and_reject_invalid_requests() {
        let modes = supported();
        if let Some(now) = current() {
            assert!(modes.contains(&now));
        }
        assert!(modes.windows(2).all(|pair| pair[0] > pair[1]));
        assert_eq!(
            apply(Mode {
                width: 1,
                height: 1,
                hz: 33333
            }),
            Err("display")
        );
    }
    #[test]
    fn warm_filter_preserves_original_calibration() {
        let original = Box::new([[60000u16; 256]; 3]);
        let next = warm(&original, 90);
        assert_eq!(next[0], original[0]);
        assert!(next[0][0] > next[1][0] && next[1][0] > next[2][0]);
        assert_eq!(warm(&original, 0), original);
    }
}
