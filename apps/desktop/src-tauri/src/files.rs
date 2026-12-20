use crate::system;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Read,
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
};
use tauri::Manager;
use tauri_plugin_opener::OpenerExt;
use windows::{
    core::HSTRING,
    Win32::Storage::FileSystem::{
        MoveFileExW, FILE_ATTRIBUTE_HIDDEN, FILE_ATTRIBUTE_OFFLINE, FILE_ATTRIBUTE_REPARSE_POINT,
        FILE_ATTRIBUTE_SYSTEM, MOVE_FILE_FLAGS,
    },
};

const MAX_FILES: usize = 5000;
const HASH_BUDGET: u64 = 2 * 1024 * 1024 * 1024;
const SCAN_AGAIN: &str = "Previzualizarea nu mai este valabilă. Scanează din nou.";
const BUSY: &str = "O operație este deja în curs.";

#[derive(Default)]
struct Session {
    selected: Option<PathBuf>,
    preview: Option<Plan>,
    history: Vec<Vec<Change>>,
    serial: u64,
}

#[derive(Default, Clone)]
pub struct Organizer(Arc<Mutex<Session>>);

// Only OS drop events can grant access. Web content cannot submit paths for sorting.
#[derive(Default)]
pub struct DroppedFiles(Mutex<Vec<PathBuf>>);

impl DroppedFiles {
    pub fn receive(&self, paths: &[PathBuf]) {
        if let Ok(mut slot) = self.0.lock() {
            slot.clear();
            if paths.len() <= MAX_FILES {
                slot.extend_from_slice(paths);
            }
        }
    }
}

#[derive(Deserialize, Copy, Clone, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Sort,
    Rename,
    Duplicates,
    Size,
}

#[derive(Deserialize, Default)]
pub struct Options {
    prefix: String,
    rules: HashMap<String, String>,
    #[serde(default)]
    english: bool,
}

#[derive(Clone, Copy, PartialEq)]
struct Stamp {
    size: u64,
    created: u64,
    modified: u64,
}

#[derive(Clone)]
struct Change {
    from: PathBuf,
    to: PathBuf,
    stamp: Stamp,
}

#[derive(Serialize, Clone)]
struct Entry {
    name: String,
    size: u64,
    target: Option<String>,
    duplicate: Option<usize>,
    blocked: bool,
    #[serde(skip)]
    stamp: Stamp,
}

#[derive(Clone, Serialize)]
pub struct Plan {
    id: u64,
    directory: String,
    entries: Vec<Entry>,
    skipped: usize,
    total: usize,
    #[serde(skip)]
    root: PathBuf,
}

#[derive(Serialize)]
pub struct Outcome {
    completed: usize,
    skipped: usize,
    undo: usize,
}

fn valid_word(name: &str) -> bool {
    let upper = name.to_uppercase();
    let reserved = ["CON", "PRN", "AUX", "NUL", "COM0", "LPT0"];
    let numbered = ["LPT", "COM"].iter().any(|prefix| {
        upper
            .strip_prefix(prefix)
            .is_some_and(|n| n.len() == 1 && n.as_bytes()[0].is_ascii_digit())
    });
    !name.is_empty()
        && name.len() <= 72
        && name == name.trim()
        && !reserved.contains(&upper.as_str())
        && !numbered
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, '_' | '-' | ' '))
}

fn category(ext: &str, english: bool) -> &'static str {
    let (ro, en) = match ext {
        "pdf" | "txt" | "md" | "doc" | "docx" | "rtf" | "csv" | "xlsx" | "xls" | "ppt" | "pptx"
        | "odt" | "epub" => ("Documente", "Documents"),
        "png" | "jpg" | "jpeg" | "webp" | "avif" | "gif" | "svg" | "bmp" | "heic" | "tif"
        | "tiff" | "raw" => ("Imagini", "Images"),
        "mp4" | "mov" | "webm" | "mkv" | "avi" | "m4v" => ("Video", "Video"),
        "mp3" | "flac" | "aac" | "wav" | "ogg" | "m4a" => ("Audio", "Audio"),
        "7z" | "gz" | "zip" | "rar" | "tar" | "xz" => ("Arhive", "Archives"),
        "exe" | "msi" | "msix" | "appx" => ("Instalatoare", "Executables"),
        "psd" | "fig" | "blend" | "ai" | "sketch" | "aep" | "prproj" => ("Proiecte", "Projects"),
        _ => ("Altele", "Other"),
    };
    if english { en } else { ro }
}

fn directory_ok(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .is_ok_and(|m| m.is_dir() && m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 == 0)
}

fn checked_root(path: &Path) -> Result<PathBuf, String> {
    if !directory_ok(path) {
        return Err("Selectează un dosar local, fără legături simbolice.".into());
    }
    let canonical = path
        .canonicalize()
        .map_err(|_| "Dosarul nu este accesibil.")?;
    if canonical.parent().is_none()
        || !canonical.to_string_lossy().starts_with(r"\\?\")
        || canonical.to_string_lossy().starts_with(r"\\?\UNC\")
    {
        return Err("Alege un subdosar de pe calculator.".into());
    }
    if let Some(system) = system::system_directory().and_then(|s| s.parent()?.canonicalize().ok()) {
        if canonical
            .to_string_lossy()
            .to_lowercase()
            .starts_with(&system.to_string_lossy().to_lowercase())
        {
            return Err("Dosarele Windows nu sunt disponibile pentru organizare.".into());
        }
    }
    Ok(canonical)
}

fn stamp(path: &Path) -> Option<Stamp> {
    let info = fs::symlink_metadata(path).ok()?;
    let skip = FILE_ATTRIBUTE_HIDDEN.0
        | FILE_ATTRIBUTE_SYSTEM.0
        | FILE_ATTRIBUTE_REPARSE_POINT.0
        | FILE_ATTRIBUTE_OFFLINE.0;
    if !info.is_file() || info.file_attributes() & skip != 0 {
        return None;
    }
    Some(Stamp {
        size: info.len(),
        created: info.creation_time(),
        modified: info.last_write_time(),
    })
}

fn eligible(path: &Path) -> Option<Entry> {
    let name = path.file_name()?.to_str()?.to_owned();
    let ext = path
        .extension()
        .unwrap_or_default()
        .to_str()?
        .to_ascii_lowercase();
    if name.starts_with(['.', '~'])
        || name.ends_with([' ', '.'])
        || matches!(
            ext.as_str(),
            "part"
                | "download"
                | "crdownload"
                | "tmp"
                | "lnk"
                | "url"
                | "sys"
                | "dll"
                | "ini"
                | "cfg"
        )
    {
        return None;
    }
    let stamp = stamp(path)?;
    Some(Entry {
        name,
        size: stamp.size,
        target: None,
        duplicate: None,
        blocked: false,
        stamp,
    })
}

fn fingerprint(path: &Path, expected: Stamp) -> Option<[u8; 32]> {
    if stamp(path)? != expected {
        return None;
    }
    let mut file = fs::File::open(path).ok()?.take(expected.size + 1);
    let mut hash = Sha256::new();
    let mut buffer = vec![0; 128 * 1024];
    let mut bytes = 0;
    loop {
        let count = file.read(&mut buffer).ok()?;
        if count == 0 {
            break;
        }
        hash.update(&buffer[..count]);
        bytes += count as u64;
    }
    if bytes != expected.size || stamp(path)? != expected {
        return None;
    }
    Some(hash.finalize().into())
}

fn duplicates(root: &Path, entries: &mut Vec<Entry>) -> usize {
    let mut sizes = HashMap::new();
    for entry in entries.iter() {
        *sizes.entry(entry.size).or_insert(0usize) += 1;
    }
    let mut groups = HashMap::new();
    let mut skipped = 0;
    let mut budget = HASH_BUDGET;
    for (index, entry) in entries.iter().enumerate() {
        if sizes[&entry.size] < 2 {
            continue;
        }
        if entry.size > budget {
            skipped += 1;
            continue;
        }
        budget -= entry.size;
        match fingerprint(&root.join(&entry.name), entry.stamp) {
            Some(hash) => groups.entry(hash).or_insert_with(Vec::new).push(index),
            None => skipped += 1,
        }
    }
    for group in groups.values().filter(|group| group.len() > 1) {
        for index in group {
            entries[*index].duplicate = Some(group[0]);
        }
    }
    entries.retain(|entry| entry.duplicate.is_some());
    entries.sort_by_key(|entry| entry.duplicate);
    skipped
}

fn scan(root: &Path, id: u64, mode: Mode, options: &Options) -> Result<Plan, String> {
    scan_selection(root, id, mode, options, None)
}

fn scan_selection(root: &Path, id: u64, mode: Mode, options: &Options, selection: Option<&[PathBuf]>) -> Result<Plan, String> {
    let root = checked_root(root)?;
    if mode == Mode::Rename && !valid_word(&options.prefix) {
        return Err("Folosește un prefix scurt cu litere, cifre, spații, - sau _.".into());
    }
    if options.rules.len() > 80 || options.rules.values().any(|name| !valid_word(name)) {
        return Err("Numele dosarelor pot conține litere, cifre, spații, - și _.".into());
    }
    let mut entries = vec![];
    let mut skipped = 0;
    let files: Box<dyn Iterator<Item=Option<PathBuf>> + '_> = match selection {
        Some(paths) => Box::new(paths.iter().map(|p| p.file_name().map(|name| root.join(name)))),
        None => Box::new(fs::read_dir(&root).map_err(|_| "Nu am acces la acest dosar.")?.map(|item| item.ok().map(|f| f.path()))),
    };
    for item in files {
        if let Some(file) = item.and_then(|p| eligible(&p)) {
            if entries.len() == MAX_FILES {
                return Err("Alege un dosar cu cel mult 5 000 de fișiere.".into());
            }
            entries.push(file);
        } else {
            skipped += 1;
        }
    }
    let total = entries.len();
    entries.sort_by_cached_key(|file| file.name.to_lowercase());
    match mode {
        Mode::Duplicates => skipped += duplicates(&root, &mut entries),
        Mode::Size => entries.sort_by_key(|file| std::cmp::Reverse(file.size)),
        Mode::Rename | Mode::Sort => {
            for (i, file) in entries.iter_mut().enumerate() {
                let ext = Path::new(&file.name)
                    .extension()
                    .and_then(|s| s.to_str())
                    .unwrap_or_default();
                let dest = if mode == Mode::Sort {
                    let lower = ext.to_ascii_lowercase();
                    let folder = options
                        .rules
                        .get(&lower)
                        .map(String::as_str)
                        .unwrap_or_else(|| category(&lower, options.english));
                    let parent = root.join(folder);
                    file.blocked = parent.try_exists().unwrap_or(true) && !directory_ok(&parent);
                    Path::new(folder).join(&file.name)
                } else {
                    let mut base = format!("{}-{:03}", options.prefix, i + 1);
                    if !ext.is_empty() {
                        base.push('.');
                        base.push_str(ext);
                    }
                    PathBuf::from(base)
                };
                file.blocked |= root.join(&dest).try_exists().unwrap_or(true);
                file.target = Some(dest.to_string_lossy().into_owned());
            }
        }
    }
    Ok(Plan {
        id,
        directory: root
            .to_string_lossy()
            .trim_start_matches(r"\\?\")
            .to_owned(),
        root,
        entries,
        total,
        skipped,
    })
}

fn transfer(from: &Path, to: &Path, expected: Stamp) -> bool {
    let (Some(src), Some(dst)) = (from.parent(), to.parent()) else {
        return false;
    };
    if !directory_ok(src) || !directory_ok(dst) || stamp(from) != Some(expected) {
        return false;
    }
    // With flags = 0 Windows rejects an existing target, even after a successful preview.
    unsafe { MoveFileExW(&HSTRING::from(from), &HSTRING::from(to), MOVE_FILE_FLAGS(0)).is_ok() }
}

impl Session {
    fn count(&self) -> usize {
        self.history.last().map_or(0, Vec::len)
    }

    fn apply(&mut self, id: u64, indices: &[usize]) -> Result<Outcome, String> {
        let plan = self
            .preview
            .as_ref()
            .filter(|p| p.id == id)
            .ok_or(SCAN_AGAIN)?;
        let unique: HashSet<_> = indices.iter().copied().collect();
        if unique.is_empty()
            || unique.len() != indices.len()
            || indices.iter().any(|i| {
                plan.entries
                    .get(*i)
                    .is_none_or(|file| file.blocked || file.target.is_none())
            })
        {
            return Err("Selecția nu este validă.".into());
        }
        if checked_root(&plan.root)? != plan.root {
            return Err(SCAN_AGAIN.into());
        }
        let mut changes = vec![];
        for index in indices {
            let item = &plan.entries[*index];
            let from = plan.root.join(&item.name);
            let to = plan.root.join(item.target.as_ref().unwrap());
            let parent = to.parent().unwrap();
            if stamp(&from) != Some(item.stamp) {
                continue;
            }
            if parent != plan.root && !directory_ok(parent) && fs::create_dir(parent).is_err() {
                continue;
            }
            if transfer(&from, &to, item.stamp) {
                changes.push(Change {
                    from,
                    to,
                    stamp: item.stamp,
                });
            }
        }
        self.preview = None;
        let completed = changes.len();
        if completed > 0 {
            if self.history.len() >= 10 {
                self.history.remove(0);
            }
            self.history.push(changes);
        }
        Ok(Outcome {
            completed,
            skipped: indices.len() - completed,
            undo: self.count(),
        })
    }

    fn undo(&mut self) -> Result<Outcome, String> {
        let mut last = self.history.pop().ok_or("Nu există operații de anulat.")?;
        let total = last.len();
        last.retain(|item| !transfer(&item.to, &item.from, item.stamp));
        let skipped = last.len();
        if skipped > 0 {
            self.history.push(last);
        }
        self.preview = None;
        Ok(Outcome {
            completed: total - skipped,
            skipped,
            undo: self.count(),
        })
    }
}

#[tauri::command]
pub fn choose_directory(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, Organizer>,
) -> Result<Option<String>, String> {
    let Some(path) = system::choose_folder(&window)? else {
        return Ok(None);
    };
    let root = checked_root(&path)?;
    let label = root
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .to_owned();
    let mut session = state.0.try_lock().map_err(|_| BUSY)?;
    session.selected = Some(root);
    session.preview = None;
    Ok(Some(label))
}

#[derive(Serialize)]
pub struct UndoInfo {
    count: usize,
    folder: String,
}
#[tauri::command]
pub fn undo_info(state: tauri::State<'_, Organizer>) -> Result<UndoInfo, String> {
    let session = state.0.try_lock().map_err(|_| BUSY)?;
    let folder = session
        .history
        .last()
        .and_then(|items| items.first())
        .and_then(|item| item.from.parent())
        .map(|path| {
            path.to_string_lossy()
                .trim_start_matches(r"\\?\")
                .to_string()
        })
        .unwrap_or_default();
    Ok(UndoInfo {
        count: session.count(),
        folder,
    })
}

async fn worker<T: Send + 'static>(
    state: tauri::State<'_, Organizer>,
    task: impl FnOnce(&mut Session) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let shared = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut session = shared.try_lock().map_err(|_| BUSY)?;
        task(&mut session)
    })
    .await
    .map_err(|_| "Operația s-a oprit.")?
}

#[tauri::command]
pub async fn preview_drop(
    state: tauri::State<'_, Organizer>,
    dropped: tauri::State<'_, DroppedFiles>,
    options: Options,
) -> Result<Plan, String> {
    let paths = std::mem::take(&mut *dropped.0.lock().map_err(|_| BUSY)?);
    worker(state, move |session| {
        let invalid = if options.english { "Drop up to 5,000 local files from one folder." } else { "Trage cel mult 5 000 de fișiere locale din același dosar." };
        let root = paths.first().and_then(|p| p.parent()).ok_or(invalid)?;
        if !root.is_absolute() || root.to_string_lossy().starts_with(r"\\") ||
            paths.iter().any(|p| p.parent() != Some(root)) {
            return Err(invalid.to_owned());
        }
        session.serial += 1;
        session.preview = None;
        let plan = scan_selection(root, session.serial, Mode::Sort, &options, Some(&paths))?;
        session.preview = Some(plan.clone());
        Ok(plan)
    }).await
}

#[tauri::command]
pub async fn scan_files(
    app: tauri::AppHandle,
    state: tauri::State<'_, Organizer>,
    source: String,
    mode: Mode,
    options: Options,
) -> Result<Plan, String> {
    worker(state, move |session| {
        let root = match source.as_str() {
            "downloads" => app.path().download_dir().ok(),
            "desktop" => app.path().desktop_dir().ok(),
            "chosen" => session.selected.clone(),
            _ => None,
        }
        .ok_or("Alege mai întâi un dosar.")?;
        session.serial += 1;
        session.preview = None;
        let plan = scan(&root, session.serial, mode, &options)?;
        session.preview = Some(plan.clone());
        Ok(plan)
    })
    .await
}

#[tauri::command]
pub fn locate_file(
    app: tauri::AppHandle,
    state: tauri::State<'_, Organizer>,
    id: u64,
    index: usize,
) -> Result<(), String> {
    let session = state.0.try_lock().map_err(|_| BUSY)?;
    let plan = session
        .preview
        .as_ref()
        .filter(|p| p.id == id)
        .ok_or(SCAN_AGAIN)?;
    let item = plan.entries.get(index).ok_or(SCAN_AGAIN)?;
    app.opener()
        .reveal_item_in_dir(plan.root.join(&item.name))
        .map_err(|_| "Explorer nu a putut afișa fișierul.".into())
}

#[tauri::command]
pub async fn apply_files(
    state: tauri::State<'_, Organizer>,
    id: u64,
    indices: Vec<usize>,
) -> Result<Outcome, String> {
    worker(state, move |session| session.apply(id, &indices)).await
}

#[tauri::command]
pub async fn undo_files(state: tauri::State<'_, Organizer>) -> Result<Outcome, String> {
    worker(state, Session::undo).await
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let name = format!(
                "nexus-test-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            );
            let root = std::env::temp_dir().join(name);
            fs::create_dir(&root).unwrap();
            Self(root)
        }
        fn save(&self, name: &str, data: &str) {
            fs::write(self.0.join(name), data).unwrap();
        }
        fn session(&self, mode: Mode) -> Session {
            Session {
                preview: Some(
                    scan(
                        &self.0,
                        1,
                        mode,
                        &Options {
                            prefix: "Vacanță".into(),
                            ..Default::default()
                        },
                    )
                    .unwrap(),
                ),
                ..Default::default()
            }
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            if self.0.parent() == Some(std::env::temp_dir().as_path())
                && self
                    .0
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .starts_with("nexus-test-")
            {
                let _ = fs::remove_dir_all(&self.0);
            }
        }
    }
    #[test]
    fn drop_only_includes_dropped_files_with_collision_protection_and_undo() {
        let f = Fixture::new();
        f.save("test.zip","keep");
        f.save("img.png","move");
        f.save("other.pdf","unselected");
        let chosen = ["test.zip","img.png"].map(|name| f.0.join(name));
        let opt = Options { english: true, ..Options::default() };
        let plan = scan_selection(&f.0, 1, Mode::Sort, &opt, Some(&chosen)).unwrap();
        assert_eq!(plan.total, 2);
        let mut session = Session {preview: Some(plan), ..Session::default()};
        fs::create_dir(f.0.join("Archives")).unwrap();
        f.save("Archives/test.zip", "other");
        assert_eq!(session.apply(1,&[0,1]).unwrap().completed, 1);
        assert!(f.0.join("Images/img.png").exists());
        assert!(f.0.join("other.pdf").exists());
        assert_eq!(session.undo().unwrap().completed, 1);
        assert!(f.0.join("img.png").exists());
    }
    #[test]
    fn selected_only_and_restore() {
        let f = Fixture::new();
        f.save("A.pdf", "1");
        f.save("B.png", "2");
        f.save(".env", "ignored");
        f.save("file.part", "ignored");
        let mut state = f.session(Mode::Sort);
        assert_eq!(state.preview.as_ref().unwrap().total, 2);
        assert!(f.0.join("A.pdf").exists());
        assert!(state.apply(0, &[0]).is_err());
        assert!(state.apply(1, &[2]).is_err());
        assert!(state.apply(1, &[0, 0]).is_err());
        assert_eq!(state.apply(1, &[0]).unwrap().completed, 1);
        assert!(f.0.join("Documente/A.pdf").exists() && f.0.join("B.png").exists());
        assert!(state.apply(1, &[1]).is_err());
        assert_eq!(state.undo().unwrap().completed, 1);
        assert!(f.0.join("A.pdf").exists());
    }
    #[test]
    fn never_clobber_or_move_changed_files() {
        let f = Fixture::new();
        f.save("A.pdf", "1");
        f.save("B.pdf", "2");
        let mut state = f.session(Mode::Sort);
        fs::create_dir(f.0.join("Documente")).unwrap();
        f.save("Documente/A.pdf", "protected");
        f.save("B.pdf", "changed");
        assert_eq!(state.apply(1, &[0, 1]).unwrap().skipped, 2);
        assert_eq!(
            fs::read_to_string(f.0.join("Documente/A.pdf")).unwrap(),
            "protected"
        );
        assert!(f.0.join("B.pdf").exists());
    }
    #[test]
    fn rename_preserves_extension_and_respects_undo_collisions() {
        let f = Fixture::new();
        f.save("original.JPG", "photo");
        let mut state = f.session(Mode::Rename);
        assert_eq!(state.apply(1, &[0]).unwrap().completed, 1);
        assert!(f.0.join("Vacanță-001.JPG").exists());
        f.save("original.JPG", "new");
        assert_eq!(state.undo().unwrap().skipped, 1);
        assert_eq!(state.count(), 1);
        assert_eq!(fs::read_to_string(f.0.join("original.JPG")).unwrap(), "new");
    }
    #[test]
    fn duplicate_scan_is_read_only() {
        let f = Fixture::new();
        f.save("1.txt", "hello");
        f.save("2.txt", "world");
        f.save("3.txt", "hello");
        let mut state = f.session(Mode::Duplicates);
        let entries = &state.preview.as_ref().unwrap().entries;
        assert_eq!(entries.len(), 2);
        assert_eq!(entries[1].name, "3.txt");
        assert!(state.apply(1, &[0]).is_err());
        assert!(f.0.join("1.txt").exists());
    }
    #[test]
    fn custom_rule_cannot_escape() {
        for word in [
            "..",
            "..\\target",
            "C:\\system",
            "aux",
            "CON",
            "dir/name",
            "lpt1",
            "NUL.exe",
            "bad:dir",
            " ",
        ] {
            assert!(!valid_word(word));
        }
        let f = Fixture::new();
        f.save("x.foo", "file");
        let mut options = Options::default();
        options.rules.insert("foo".into(), "Lucru".into());
        assert_eq!(
            scan(&f.0, 1, Mode::Sort, &options).unwrap().entries[0]
                .target
                .as_deref(),
            Some("Lucru\\x.foo")
        );
        options.rules.insert("foo".into(), "..".into());
        assert!(scan(&f.0, 2, Mode::Sort, &options).is_err());
    }
}
