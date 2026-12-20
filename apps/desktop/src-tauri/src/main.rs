#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;
mod power;
mod system;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager,
};

fn raise(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

#[tauri::command]
fn hide_to_tray(window: tauri::WebviewWindow) -> Result<(), String> {
    window
        .hide()
        .map_err(|_| "Nu am putut ascunde fereastra.".into())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| raise(app)))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_opener::init())
        .manage(system::Cpu::default())
        .manage(files::Organizer::default())
        .invoke_handler(tauri::generate_handler![
            system::system_stats,
            system::pc_action,
            system::set_audio,
            system::visit,
            hide_to_tray,
            files::choose_directory,
            files::scan_files,
            files::apply_files,
            files::undo_files,
            files::undo_info,
            files::locate_file,
            power::power_plans,
            power::switch_power
        ])
        .setup(|app| {
            let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
            let show = item("show", "Deschide NEXUS")?;
            let play = item("play", "Redare / Pauză")?;
            let audio = item("audio", "Sunet")?;
            let folder = item("downloads", "Descărcări")?;
            let exit = item("exit", "Închide NEXUS")?;
            let menu = Menu::with_items(app, &[&show, &play, &audio, &folder, &exit])?;
            let mut tray = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("NEXUS")
                .show_menu_on_left_click(false);
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.on_menu_event(|app, event| match event.id.as_ref() {
                "show" => raise(app),
                "exit" => {
                    if let Some(window) = app.get_webview_window("main") {
                        let _ = window.show();
                        let _ = window.close();
                    }
                }
                key => {
                    let _ = system::pc_action(app.clone(), key.to_owned());
                }
            })
            .on_tray_icon_event(|tray, event| {
                if matches!(
                    event,
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    }
                ) {
                    raise(tray.app_handle());
                }
            })
            .build(app)?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("NEXUS failed to start");
}
