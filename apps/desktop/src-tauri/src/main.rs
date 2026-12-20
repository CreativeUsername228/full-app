#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod automation;
mod controls;
mod files;
mod ping;
mod power;
mod remote;
mod shortcut;
mod system;
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager,
};

struct TrayLabels([MenuItem<tauri::Wry>; 5]);

#[tauri::command]
fn tray_language(labels: tauri::State<'_, TrayLabels>, english: bool) -> Result<(), ()> {
    let text = if english {
        ["Open NEXUS", "Play / Pause", "Mute microphone", "Downloads", "Quit NEXUS"]
    } else {
        ["Deschide NEXUS", "Redare / Pauză", "Oprește microfonul", "Descărcări", "Închide NEXUS"]
    };
    for (item, label) in labels.0.iter().zip(text) {
        item.set_text(label).map_err(|_| ())?;
    }
    Ok(())
}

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
        .manage(files::DroppedFiles::default())
        .manage(shortcut::Shortcut::default())
        .manage(remote::Remote::default())
        .on_webview_event(|webview, event| {
            if let tauri::WebviewEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                webview.state::<files::DroppedFiles>().receive(paths);
            }
        })
        .manage(automation::Engine::default())
        .manage(controls::Cleanup::default())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                window.state::<files::DroppedFiles>().receive(paths);
            }
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                automation::shutdown(&window.state::<automation::Engine>());
            }
        })
        .invoke_handler(tauri::generate_handler![
            ping::ping_host,
            remote::remote_session,
            shortcut::palette_shortcut,
            tray_language,
            automation::choose_program,
            automation::automation_heartbeat,
            automation::automation_signals,
            automation::display_options,
            automation::run_scene,
            automation::restore_scene,
            automation::scene_status,
            automation::set_display,
            automation::confirm_display,
            controls::audio_sessions,
            controls::set_session,
            controls::microphone,
            controls::now_playing,
            controls::clipboard_change,
            controls::preview_temp,
            controls::clean_temp,
            controls::undo_temp,
            controls::purge_standby,
            controls::laptop_info,
            system::system_stats,
            system::pc_action,
            system::set_audio,
            system::visit,
            hide_to_tray,
            files::choose_directory,
            files::scan_files,
            files::preview_drop,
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
            let audio = item("mic", "Mute mic")?;
            let folder = item("downloads", "Descărcări")?;
            let exit = item("exit", "Închide NEXUS")?;
            let menu = Menu::with_items(app, &[&show, &play, &audio, &folder, &exit])?;
            app.manage(TrayLabels([show, play, audio, folder, exit]));
            let mut tray = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("NEXUS")
                .show_menu_on_left_click(false);
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.on_menu_event(|app, event| match event.id.as_ref() {
                "show" => raise(app),
                "mic" => {
                    if controls::microphone(Some(true)).is_err() {
                        raise(app);
                    }
                }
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
