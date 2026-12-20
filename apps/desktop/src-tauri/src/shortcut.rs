use std::sync::{mpsc, Mutex};
use tauri::Emitter;
use windows::Win32::{
    System::Threading::GetCurrentThreadId,
    UI::{
        Input::KeyboardAndMouse::{RegisterHotKey, UnregisterHotKey, MOD_ALT, MOD_NOREPEAT, VK_SPACE},
        WindowsAndMessaging::{GetMessageW, PeekMessageW, PostThreadMessageW, MSG, PM_NOREMOVE, WM_HOTKEY, WM_QUIT},
    },
};

#[derive(Default)]
pub struct Shortcut(Mutex<Option<(u32, std::thread::JoinHandle<()>)>>);

#[tauri::command]
pub async fn palette_shortcut(app: tauri::AppHandle, state: tauri::State<'_, Shortcut>, enabled: bool) -> Result<(), ()> {
    let mut slot = state.0.lock().map_err(|_| ())?;
    if enabled == slot.is_some() {
        return Ok(());
    }
    if let Some((id, _)) = slot.as_ref() {
        unsafe { PostThreadMessageW(*id, WM_QUIT, Default::default(), Default::default()) }.map_err(|_| ())?;
        if let Some((_, thread)) = slot.take() { let _ = thread.join(); }
        return Ok(());
    }
    let (tx, rx) = mpsc::channel();
    // Thread-local registration keeps Windows' system menu untouched unless explicitly enabled.
    let thread = std::thread::spawn(move || unsafe {
        let mut msg = MSG::default();
        let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
        if RegisterHotKey(None, 1, MOD_ALT | MOD_NOREPEAT, VK_SPACE.0 as u32).is_err() {
            return;
        }
        if tx.send(GetCurrentThreadId()).is_ok() {
            while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
                if msg.message == WM_HOTKEY {
                    crate::raise(&app);
                    let _ = app.emit("open-palette", ());
                }
            }
        }
        let _ = UnregisterHotKey(None, 1);
    });
    *slot = Some((rx.recv().map_err(|_| ())?, thread));
    Ok(())
}
