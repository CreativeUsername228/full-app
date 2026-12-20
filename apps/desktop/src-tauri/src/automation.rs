mod backlight;
mod display;
mod programs;

use crate::{controls, power, system};
use display::{Gamma, Mode};
use serde::{Deserialize, Serialize};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc,
};
use std::{
    path::{Path, PathBuf},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_opener::OpenerExt;
use windows::UI::Shell::{FocusSession, FocusSessionManager};

type CommandResult<T> = Result<T, &'static str>;

#[tauri::command]
pub fn choose_program(window: WebviewWindow, english: bool) -> CommandResult<Option<PathBuf>> {
    programs::pick(window, english)
}

#[tauri::command]
pub fn automation_signals(names: Vec<String>) -> programs::Signals {
    programs::signals(names)
}

// WebView timer throttling in the tray must not postpone a rule until the window is shown again.
#[tauri::command]
pub fn automation_heartbeat(window: WebviewWindow, state: State<'_, Engine>, enabled: bool) {
    let generation = state.1.clone();
    let ticket = generation.fetch_add(1, Ordering::Relaxed) + 1;
    if enabled {
        thread::spawn(move || loop {
            thread::sleep(Duration::from_secs(3));
            if generation.load(Ordering::Relaxed) != ticket
                || window.emit("nexus-heartbeat", ()).is_err()
            {
                break;
            }
        });
    }
}

#[derive(Default, Deserialize)]
pub struct Changes {
    mode: Option<Mode>,
    brightness: Option<u8>,
    warm: Option<u8>,
    volume: Option<u8>,
    muted: Option<bool>,
    mic: Option<bool>,
    power: Option<String>,
    quiet: Option<bool>,
}

#[derive(Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "lowercase")]
enum Launch {
    Program(PathBuf),
    Steam(u32),
    Url(String),
    Action(String),
}

impl Launch {
    fn run(&self, app: &AppHandle) -> CommandResult<()> {
        match self {
            Self::Program(path) => programs::launch(app, Path::new(path)),
            Self::Steam(id) if *id != 0 => app
                .opener()
                .open_url(format!("steam://rungameid/{id}"), None::<&str>)
                .map_err(|_| "steam"),
            Self::Url(url) => system::visit(app.clone(), url.clone()).map_err(|_| "url"),
            Self::Action(key)
                if matches!(
                    key.as_str(),
                    "documents"
                        | "downloads"
                        | "desktop"
                        | "calculator"
                        | "notepad"
                        | "snipping"
                        | "taskmanager"
                        | "info"
                        | "play"
                        | "previous"
                        | "next"
                ) =>
            {
                system::pc_action(app.clone(), key.clone()).map_err(|_| "action")
            }
            _ => Err("invalid"),
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
struct Timer {
    minutes: u32,
    seconds: u32,
    end: Option<u64>,
}

#[derive(Deserialize)]
pub struct Request {
    id: String,
    owner: String,
    timer: Option<Timer>,
    changes: Changes,
    open: Vec<Launch>,
    watch: Option<String>,
    game: Option<Launch>,
    temporary: bool,
}

#[derive(Serialize, Clone)]
pub struct Status {
    id: String,
    owner: String,
    timer: Option<Timer>,
    game: bool,
    ticket: u64,
    watch: Option<String>,
    temporary: bool,
    failed: bool,
}

struct Session {
    status: Status,
    undo: Changes,
    brightness: Option<display::Brightness>,
    focus: Option<FocusSession>,
}

#[derive(Default)]
struct EngineState {
    next_ticket: u64,
    sessions: Vec<Session>,
    preview: Option<Session>,
    calibration: Option<Gamma>,
    warmth: u8,
}

#[derive(Default)]
pub struct Engine(Mutex<EngineState>, Arc<AtomicU64>);

impl Engine {
    fn lock(&self) -> CommandResult<std::sync::MutexGuard<'_, EngineState>> {
        self.0.lock().map_err(|_| "busy")
    }
}

impl EngineState {
    fn begin(
        &mut self,
        id: String,
        watch: Option<String>,
        temporary: bool,
    ) -> CommandResult<Session> {
        if self.preview.is_some()
            || self
                .sessions
                .last()
                .is_some_and(|s| s.status.temporary || s.status.failed)
        {
            return Err("busy");
        }
        self.next_ticket += 1;
        Ok(Session {
            status: Status {
                id,
                owner: String::new(),
                timer: None,
                game: false,
                ticket: self.next_ticket,
                watch,
                temporary,
                failed: false,
            },
            undo: Changes::default(),
            brightness: None,
            focus: None,
        })
    }

    fn set_warmth(&mut self, value: u8) -> CommandResult<()> {
        if value > 100 {
            return Err("gamma");
        }
        if value == self.warmth {
            return Ok(());
        }
        if self.calibration.is_none() {
            self.calibration = Some(display::gamma(None)?);
        }
        let original = self.calibration.as_ref().ok_or("gamma")?;
        display::gamma(Some(&display::warm(original, value)))?;
        self.warmth = value;
        if value == 0 {
            self.calibration = None;
        }
        Ok(())
    }

    fn apply(&mut self, s: &mut Session, changes: &Changes) -> CommandResult<()> {
        let undo = &mut s.undo;
        if let Some(mode) = changes.mode {
            let current = display::current().ok_or("display")?;
            if current != mode {
                undo.mode = Some(current);
                display::apply(mode)?;
            }
        }
        if let Some(power) = &changes.power {
            let active = power::power_plans()
                .into_iter()
                .find(|item| item.active)
                .ok_or("power")?;
            if active.id != *power {
                undo.power = Some(active.id);
                power::switch_power(power.clone()).map_err(|_| "power")?;
            }
        }
        if changes.volume.is_some() || changes.muted.is_some() {
            let old = system::set_audio(None, None).map_err(|_| "audio")?;
            undo.volume = changes.volume.map(|_| old.volume);
            undo.muted = changes.muted.map(|_| old.muted);
            system::set_audio(changes.volume, changes.muted).map_err(|_| "audio")?;
        }
        if let Some(mute) = changes.mic {
            undo.mic = Some(controls::microphone(None).map_err(|_| "mic")?);
            controls::microphone(Some(mute)).map_err(|_| "mic")?;
        }
        if let Some(level) = changes.brightness {
            let previous = display::Brightness::read().ok_or("brightness")?;
            if previous.level != level {
                s.brightness = Some(previous);
                s.brightness.as_ref().ok_or("brightness")?.apply(level)?;
            }
        }
        if let Some(warmth) = changes.warm {
            undo.warm = Some(self.warmth);
            self.set_warmth(warmth)?;
        }
        if changes.quiet == Some(true) {
            let manager = FocusSessionManager::GetDefault().map_err(|_| "focus")?;
            if !manager.IsFocusActive().map_err(|_| "focus")? {
                s.focus = Some(manager.TryStartFocusSession().map_err(|_| "focus")?);
            }
        }
        Ok(())
    }

    // Best-effort rollback. Retain only the operations that still need to be retried.
    fn rollback(&mut self, mut session: Session) -> CommandResult<()> {
        let undo = &mut session.undo;
        if let Some(mode) = undo.mode {
            if display::apply(mode).is_ok() {
                undo.mode = None;
            }
        }
        if let Some(id) = &undo.power {
            if power::switch_power(id.clone()).is_ok() {
                undo.power = None;
            }
        }
        if (undo.volume.is_some() || undo.muted.is_some())
            && system::set_audio(undo.volume, undo.muted).is_ok()
        {
            undo.volume = None;
            undo.muted = None;
        }
        if let Some(value) = undo.mic {
            if controls::microphone(Some(value)).is_ok() {
                undo.mic = None;
            }
        }
        if let Some(previous) = &session.brightness {
            if previous.apply(previous.level).is_ok() {
                session.brightness = None;
            }
        }
        if let Some(value) = undo.warm {
            if self.set_warmth(value).is_ok() {
                undo.warm = None;
            }
        }
        if let Some(focus) = &session.focus {
            if focus.End().is_ok()
                || FocusSessionManager::GetDefault().and_then(|m| m.IsFocusActive()) == Ok(false)
            {
                session.focus = None;
            }
        }
        if undo.mode.is_some()
            || undo.power.is_some()
            || undo.volume.is_some()
            || undo.muted.is_some()
            || undo.mic.is_some()
            || session.brightness.is_some()
            || undo.warm.is_some()
            || session.focus.is_some()
        {
            session.status.failed = true;
            self.sessions.push(session);
            return Err("rollback");
        }
        Ok(())
    }

    fn restore(&mut self, ticket: u64) -> CommandResult<()> {
        if self.preview.is_some() || self.sessions.last().map(|s| s.status.ticket) != Some(ticket) {
            return Err("expired");
        }
        let current = self.sessions.pop().ok_or("expired")?;
        self.rollback(current)
    }
}

// The native watcher survives WebView throttling and navigation. Ignore a single missed sample
// during launcher handoffs and allow Steam time to start the real process.
fn watch_game(app: AppHandle, ticket: u64, name: String, mut seen: bool) {
    thread::spawn(move || {
        let start = Instant::now();
        let mut missed = false;
        loop {
            thread::sleep(Duration::from_secs(1));
            let state = app.state::<Engine>();
            if !state
                .lock()
                .is_ok_and(|s| s.sessions.last().is_some_and(|r| r.status.ticket == ticket))
            {
                break;
            }
            match programs::running(&name) {
                Some(true) => {
                    seen = true;
                    missed = false;
                }
                Some(false) if seen && missed => break,
                Some(false) if seen => missed = true,
                _ if start.elapsed().as_secs() >= 120 && !seen => break,
                _ => {}
            }
        }
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Ok(mut engine) = handle.state::<Engine>().lock() {
                let _ = engine.restore(ticket);
            }
        });
    });
}

#[tauri::command]
pub fn run_scene(
    app: AppHandle,
    state: State<'_, Engine>,
    request: Request,
) -> CommandResult<Status> {
    if request.open.len() > 48
        || request.id.is_empty()
        || request.id.len() > 128
        || request
            .watch
            .as_ref()
            .is_some_and(|name| !programs::valid_name(name))
        || request.game.as_ref().is_some_and(|game| {
            request.watch.is_none() || !matches!(game, Launch::Program(_) | Launch::Steam(_))
        })
    {
        return Err("invalid");
    }

    let running = match &request.watch {
        Some(name) => programs::running(name).ok_or("process")?,
        None => false,
    };
    if request.watch.is_some() && !running && request.game.is_none() {
        return Err("process");
    }
    let mut engine = state.lock()?;
    let mut session = engine.begin(
        request.id,
        request.watch.clone(),
        request.temporary || request.watch.is_some(),
    )?;
    session.status.owner = request.owner;
    session.status.game = request.game.is_some();
    let result = (|| {
        engine.apply(&mut session, &request.changes)?;
        for item in &request.open {
            item.run(&app)?;
        }
        if let Some(game) = &request.game {
            if !running {
                game.run(&app)?;
            }
        }
        Ok(())
    })();
    if let Err(reason) = result {
        engine.rollback(session)?;
        return Err(reason);
    }
    session.status.timer = request.timer;
    let status = session.status.clone();
    // Limit undo memory during long tray sessions. Keep any active Windows Focus handle
    // until the app can end the session it owns.
    if engine.sessions.len() >= 20 {
        if let Some(index) = engine
            .sessions
            .iter()
            .position(|session| session.focus.is_none())
        {
            engine.sessions.remove(index);
        }
    }
    engine.sessions.push(session);
    if let Some(name) = request.watch {
        watch_game(app, status.ticket, name, running);
    }
    Ok(status)
}

#[tauri::command]
pub fn restore_scene(state: State<'_, Engine>, ticket: u64) -> CommandResult<()> {
    state.lock()?.restore(ticket)
}

#[tauri::command]
pub fn scene_status(state: State<'_, Engine>) -> CommandResult<Option<Status>> {
    Ok(state.lock()?.sessions.last().map(|s| s.status.clone()))
}

#[derive(Serialize)]
pub struct Options {
    current: Option<Mode>,
    modes: Vec<Mode>,
    brightness: Option<u8>,
    panel: bool,
    warm: Option<u8>,
    quiet: bool,
}

#[tauri::command]
pub fn display_options(state: State<'_, Engine>) -> CommandResult<Options> {
    let warm = state.lock()?.warmth;
    let light = display::Brightness::read();
    Ok(Options {
        current: display::current(),
        modes: display::supported(),
        panel: light.as_ref().is_some_and(|target| target.panel.is_some()),
        brightness: light.map(|target| target.level),
        warm: display::gamma(None).ok().map(|_| warm),
        quiet: FocusSessionManager::IsSupported().unwrap_or(false),
    })
}

#[tauri::command]
pub fn set_display(
    app: AppHandle,
    state: State<'_, Engine>,
    mode: Option<Mode>,
    brightness: Option<u8>,
    warm: Option<u8>,
) -> CommandResult<u64> {
    let mut engine = state.lock()?;
    let mut preview = engine.begin("display".to_owned(), None, true)?;
    let ticket = preview.status.ticket;
    if let Err(reason) = engine.apply(
        &mut preview,
        &Changes {
            mode,
            brightness,
            warm,
            ..Default::default()
        },
    ) {
        engine.rollback(preview)?;
        return Err(reason);
    }
    engine.preview = Some(preview);
    thread::spawn(move || {
        thread::sleep(Duration::from_secs(15));
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            let _ = confirm_display(handle.state::<Engine>(), ticket, false);
        });
    });
    Ok(ticket)
}

#[tauri::command]
pub fn confirm_display(state: State<'_, Engine>, ticket: u64, keep: bool) -> CommandResult<()> {
    let mut engine = state.lock()?;
    if engine.preview.as_ref().map(|s| s.status.ticket) != Some(ticket) {
        return Err("expired");
    }
    let preview = engine.preview.take().ok_or("expired")?;
    if !keep {
        engine.rollback(preview)?;
    }
    Ok(())
}

pub fn shutdown(engine: &Engine) {
    engine.1.fetch_add(1, Ordering::Relaxed);
    if let Ok(mut state) = engine.lock() {
        if let Some(preview) = state.preview.take() {
            let _ = state.rollback(preview);
        }
        for session in std::mem::take(&mut state.sessions).into_iter().rev() {
            if session.status.temporary || session.status.failed {
                let _ = state.rollback(session);
            } else if let Some(focus) = session.focus {
                let _ = focus.End();
            }
        }
        let _ = state.set_warmth(0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn stale_watchers_cannot_restore_a_new_session() {
        let mut engine = EngineState::default();
        let first = engine.begin("one".into(), None, false).unwrap();
        let stale = first.status.ticket;
        engine.sessions.push(first);
        let game = engine
            .begin("game".into(), Some("game.exe".into()), true)
            .unwrap();
        let ticket = game.status.ticket;
        engine.sessions.push(game);
        assert_eq!(engine.restore(stale), Err("expired"));
        assert!(engine.begin("conflict".into(), None, false).is_err());
        assert!(engine.restore(ticket).is_ok());
        assert!(engine.restore(stale).is_ok());
        assert!(engine.sessions.is_empty());
    }
}
