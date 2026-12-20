use serde::Serialize;
use std::{mem::size_of, ptr};
use windows::{
    core::GUID,
    Win32::{
        Foundation::{LocalFree, HLOCAL},
        System::Power::{
            PowerEnumerate, PowerGetActiveScheme, PowerReadFriendlyName, PowerSetActiveScheme,
            ACCESS_SCHEME,
        },
    },
};

#[derive(Serialize)]
pub struct Scheme {
    pub(crate) id: String,
    pub(crate) name: String,
    pub(crate) active: bool,
}

fn current_scheme() -> Option<GUID> {
    let mut result = ptr::null_mut();
    unsafe {
        if PowerGetActiveScheme(None, &mut result).is_err() || result.is_null() {
            return None;
        }
        let active = *result;
        let _ = LocalFree(Some(HLOCAL(result.cast())));
        Some(active)
    }
}

fn installed() -> Vec<GUID> {
    let mut plans = vec![];
    for index in 0..128 {
        let mut guid = GUID::zeroed();
        let mut size = size_of::<GUID>() as u32;
        let status = unsafe {
            PowerEnumerate(
                None,
                None,
                None,
                ACCESS_SCHEME,
                index,
                Some(ptr::from_mut(&mut guid).cast()),
                &mut size,
            )
        };
        if status.is_err() || size as usize != size_of::<GUID>() {
            break;
        }
        plans.push(guid);
    }
    plans
}

fn scheme_name(guid: &GUID) -> Option<String> {
    let mut name = [0u16; 512];
    let mut bytes = size_of::<[u16; 512]>() as u32;
    unsafe {
        PowerReadFriendlyName(
            None,
            Some(guid),
            None,
            None,
            Some(name.as_mut_ptr().cast()),
            &mut bytes,
        )
        .ok()
        .ok()?;
    }
    let length = name.iter().position(|c| *c == 0).unwrap_or(name.len());
    Some(String::from_utf16_lossy(&name[..length]))
}

#[tauri::command]
pub fn power_plans() -> Vec<Scheme> {
    let current = current_scheme();
    installed()
        .into_iter()
        .filter_map(|guid| {
            Some(Scheme {
                name: scheme_name(&guid)?,
                id: format!("{guid:?}"),
                active: current == Some(guid),
            })
        })
        .collect()
}

#[tauri::command]
pub fn switch_power(id: String) -> Result<Vec<Scheme>, String> {
    let guid = installed()
        .into_iter()
        .find(|s| format!("{s:?}") == id)
        .ok_or("Planul nu mai este instalat.")?;
    unsafe {
        PowerSetActiveScheme(None, Some(&guid))
            .ok()
            .map_err(|_| "Windows nu a permis schimbarea planului.")?;
    }
    let plans = power_plans();
    if !plans.iter().any(|p| p.id == id && p.active) {
        return Err("Planul nu s-a activat.".into());
    }
    Ok(plans)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn read_installed_plans_and_reject_invalid() {
        let plans = power_plans();
        assert!(!plans.is_empty());
        assert_eq!(plans.iter().filter(|p| p.active).count(), 1);
        assert!(switch_power("not-a-plan".to_owned()).is_err());
        assert_eq!(
            power_plans().iter().find(|p| p.active).map(|p| &p.id),
            plans.iter().find(|p| p.active).map(|p| &p.id)
        );
        println!("{} power schemes, unchanged", plans.len());
    }
}
