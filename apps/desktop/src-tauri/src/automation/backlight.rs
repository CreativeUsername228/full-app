// Laptop panel fallback for systems without a primary DDC/CI endpoint.
// https://learn.microsoft.com/windows/win32/wmicoreprov/wmimonitorbrightnessmethods
use crate::system::Apartment;
use windows::{
    core::{w, BSTR, PCWSTR},
    Win32::System::{
        Com::{
            CoCreateInstance, CoSetProxyBlanket, CLSCTX_INPROC_SERVER, EOAC_NONE,
            RPC_C_AUTHN_LEVEL_CALL, RPC_C_IMP_LEVEL_IMPERSONATE,
        },
        Rpc::{RPC_C_AUTHN_WINNT, RPC_C_AUTHZ_NONE},
        Variant::VARIANT,
        Wmi::{
            IWbemClassObject, IWbemLocator, IWbemServices, WbemLocator,
            WBEM_FLAG_CONNECT_USE_MAX_WAIT, WBEM_FLAG_ENSURE_LOCATABLE, WBEM_FLAG_FORWARD_ONLY,
            WBEM_FLAG_RETURN_IMMEDIATELY, WBEM_FLAG_RETURN_WBEM_COMPLETE,
        },
    },
};

fn connect() -> Option<IWbemServices> {
    unsafe {
        let provider: IWbemLocator =
            CoCreateInstance(&WbemLocator, None, CLSCTX_INPROC_SERVER).ok()?;
        let empty = BSTR::new();
        let service = provider
            .ConnectServer(
                &BSTR::from(r"ROOT\WMI"),
                &empty,
                &empty,
                &empty,
                WBEM_FLAG_CONNECT_USE_MAX_WAIT.0,
                &empty,
                None,
            )
            .ok()?;
        CoSetProxyBlanket(
            &service,
            RPC_C_AUTHN_WINNT,
            RPC_C_AUTHZ_NONE,
            PCWSTR::null(),
            RPC_C_AUTHN_LEVEL_CALL,
            RPC_C_IMP_LEVEL_IMPERSONATE,
            None,
            EOAC_NONE,
        )
        .ok()?;
        Some(service)
    }
}

fn one(service: &IWbemServices, query: &str) -> Option<IWbemClassObject> {
    unsafe {
        let list = service
            .ExecQuery(
                &BSTR::from("WQL"),
                &BSTR::from(query),
                WBEM_FLAG_RETURN_IMMEDIATELY | WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_ENSURE_LOCATABLE,
                None,
            )
            .ok()?;
        let mut items = [None, None];
        let mut count = 0;
        // Don't change anything if the laptop exposes multiple active panel controllers.
        list.Next(1000, &mut items, &mut count).ok().ok()?;
        if count != 1 {
            return None;
        }
        items[0].take()
    }
}

fn property(item: &IWbemClassObject, name: PCWSTR) -> Option<VARIANT> {
    let mut value = VARIANT::default();
    unsafe {
        item.Get(name, 0, &mut value, None, None).ok()?;
    }
    Some(value)
}

fn instance(item: &IWbemClassObject) -> Option<BSTR> {
    BSTR::try_from(&property(item, w!("InstanceName"))?).ok()
}

fn panel(service: &IWbemServices) -> Option<(BSTR, u8)> {
    let item = one(
        service,
        "SELECT * FROM WmiMonitorBrightness WHERE Active = TRUE",
    )?;
    let value = u32::try_from(&property(&item, w!("CurrentBrightness"))?).ok()?;
    if value > 100 {
        return None;
    }
    Some((instance(&item)?, value as u8))
}

pub fn read() -> Option<(String, u8)> {
    let _com = Apartment::enter().ok()?;
    let service = connect()?;
    let (name, value) = panel(&service)?;
    let control = one(
        &service,
        "SELECT * FROM WmiMonitorBrightnessMethods WHERE Active = TRUE",
    )?;
    (instance(&control)? == name).then(|| (name.to_string(), value))
}

pub fn write(expected_panel: &str, value: u8) -> Option<()> {
    if value > 100 {
        return None;
    }
    let _com = Apartment::enter().ok()?;
    let service = connect()?;
    let control = one(
        &service,
        "SELECT * FROM WmiMonitorBrightnessMethods WHERE Active = TRUE",
    )?;
    let name = instance(&control)?;
    if name.to_string() != expected_panel {
        return None;
    }
    let path = BSTR::try_from(&property(&control, w!("__PATH"))?).ok()?;
    unsafe {
        let mut class = None;
        service
            .GetObject(
                &BSTR::from("WmiMonitorBrightnessMethods"),
                WBEM_FLAG_RETURN_WBEM_COMPLETE,
                None,
                Some(&mut class),
                None,
            )
            .ok()?;
        let mut params = None;
        class?
            .GetMethod(w!("WmiSetBrightness"), 0, &mut params, std::ptr::null_mut())
            .ok()?;
        let input = params?.SpawnInstance(0).ok()?;
        input.Put(w!("Timeout"), 0, &VARIANT::from(0i32), 0).ok()?;
        input
            .Put(w!("Brightness"), 0, &VARIANT::from(value), 0)
            .ok()?;
        let mut output = None;
        service
            .ExecMethod(
                &path,
                &BSTR::from("WmiSetBrightness"),
                WBEM_FLAG_RETURN_WBEM_COMPLETE,
                None,
                &input,
                Some(&mut output),
                None,
            )
            .ok()?;
        if u32::try_from(&property(&output?, w!("ReturnValue"))?).ok()? != 0 {
            return None;
        }
    }
    for _ in 0..3 {
        let (current, actual) = panel(&service)?;
        if current == name && value == actual {
            return Some(());
        }
        std::thread::sleep(std::time::Duration::from_millis(60));
    }
    None
}

#[cfg(test)]
mod tests {
    #[test]
    fn panel_detection_is_read_only_and_optional() {
        if let Some((name, level)) = super::read() {
            assert!(!name.is_empty());
            assert!(level <= 100);
        }
    }
}
