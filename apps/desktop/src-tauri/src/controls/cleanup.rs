//! Preview and recover old regular files from this user's local Temp. Keep the
//! list of source paths in Rust. The webview can only approve a preview ID.
use serde::Serialize;
use std::{
    fs::{self, File, OpenOptions},
    mem::size_of,
    os::windows::{
        fs::{MetadataExt, OpenOptionsExt},
        io::AsRawHandle,
    },
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;
use windows::{
    core::HSTRING,
    Win32::{
        Foundation::{CloseHandle, GetLastError, ERROR_SUCCESS, HANDLE, LUID},
        Security::{
            AdjustTokenPrivileges, LookupPrivilegeValueW, LUID_AND_ATTRIBUTES,
            SE_PRIVILEGE_ENABLED, SE_PROF_SINGLE_PROCESS_NAME, TOKEN_ADJUST_PRIVILEGES,
            TOKEN_PRIVILEGES, TOKEN_QUERY,
        },
        Storage::FileSystem::*,
        System::{
            Ioctl::FSCTL_SET_COMPRESSION,
            SystemInformation::{GetSystemInfo, SYSTEM_INFO},
            Threading::{GetCurrentProcess, OpenProcessToken},
            IO::DeviceIoControl,
        },
    },
};

const MAX_FILES: usize = 500;
const MAX_BYTES: u64 = 1 << 30;
const BUSY: &str = "busy";
const INVALID: &str = "invalid_preview";
const INACCESSIBLE: &str = "folder_unavailable";

#[derive(Default, Clone)]
pub struct Cleanup(Arc<Mutex<Cache>>);

#[derive(Default)]
struct Cache {
    preview: Option<Preview>,
    history: Vec<Preview>,
    serial: u64,
}

#[derive(Clone, Serialize)]
struct Entry {
    name: String,
    bytes: u64,
    #[serde(skip)]
    stamp: Stamp,
}

#[derive(PartialEq, Clone)]
struct Stamp {
    created: u64,
    modified: u64,
    number: u64,
    volume: u32,
}

#[derive(Clone, Serialize)]
pub struct Preview {
    id: u64,
    root: PathBuf,
    recovery: PathBuf,
    files: Vec<Entry>,
    skipped: usize,
}

#[derive(Serialize)]
pub struct Outcome {
    completed: usize,
    skipped: usize,
    saved: u64,
    recovery: Option<PathBuf>,
}

fn regular_folder(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .is_ok_and(|m| m.is_dir() && m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 == 0)
}

fn is_candidate(meta: &fs::Metadata, days: u8) -> bool {
    let excluded = FILE_ATTRIBUTE_SYSTEM.0
        | FILE_ATTRIBUTE_HIDDEN.0
        | FILE_ATTRIBUTE_REPARSE_POINT.0
        | FILE_ATTRIBUTE_READONLY.0
        | FILE_ATTRIBUTE_OFFLINE.0
        | FILE_ATTRIBUTE_SPARSE_FILE.0
        | FILE_ATTRIBUTE_ENCRYPTED.0
        | FILE_ATTRIBUTE_COMPRESSED.0;
    let old = |time: std::io::Result<SystemTime>| {
        time.ok()
            .and_then(|t| t.elapsed().ok())
            .is_some_and(|age| age >= Duration::from_secs(days as u64 * 86400))
    };
    meta.is_file()
        && meta.file_attributes() & excluded == 0
        && (1..=MAX_BYTES).contains(&meta.len())
        && old(meta.created())
        && old(meta.modified())
}

fn handle(file: &File) -> HANDLE {
    HANDLE(file.as_raw_handle())
}

fn open_entry(path: &Path, writable: bool) -> Option<(File, Entry)> {
    let file = OpenOptions::new()
        .read(true)
        .write(writable)
        .share_mode(FILE_SHARE_DELETE.0)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT.0)
        .open(path)
        .ok()?;
    let meta = file.metadata().ok()?;
    if !meta.is_file() || meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 != 0 {
        return None;
    }
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    unsafe {
        GetFileInformationByHandle(handle(&file), &mut info).ok()?;
    }
    if info.nNumberOfLinks != 1 {
        return None;
    }
    let stamp = Stamp {
        created: meta.creation_time(),
        modified: meta.last_write_time(),
        number: ((info.nFileIndexHigh as u64) << 32) | info.nFileIndexLow as u64,
        volume: info.dwVolumeSerialNumber,
    };
    Some((
        file,
        Entry {
            name: path.file_name()?.to_str()?.to_owned(),
            bytes: meta.len(),
            stamp,
        },
    ))
}

fn scan(root: PathBuf, recovery: PathBuf, id: u64, days: u8) -> Result<Preview, String> {
    let mut files = Vec::new();
    let mut skipped = 0;
    let mut budget = MAX_BYTES;
    for dir_entry in fs::read_dir(&root).map_err(|_| INACCESSIBLE)?.take(10_000) {
        let candidate = dir_entry.ok().and_then(|item| {
            let meta = item.metadata().ok()?;
            if files.len() >= MAX_FILES || meta.len() > budget || !is_candidate(&meta, days) {
                return None;
            }
            let (file, entry) = open_entry(&item.path(), false)?;
            if entry.bytes > budget || !is_candidate(&file.metadata().ok()?, days) {
                return None;
            }
            Some(entry)
        });
        if let Some(entry) = candidate {
            budget -= entry.bytes;
            files.push(entry);
        } else {
            skipped += 1;
        }
    }
    files.sort_by_key(|entry| std::cmp::Reverse(entry.bytes));
    Ok(Preview {
        id,
        root,
        recovery,
        files,
        skipped,
    })
}

fn allocated(file: &File) -> Option<u64> {
    let mut info = FILE_STANDARD_INFO::default();
    unsafe {
        GetFileInformationByHandleEx(
            handle(file),
            FileStandardInfo,
            (&mut info as *mut FILE_STANDARD_INFO).cast(),
            size_of::<FILE_STANDARD_INFO>() as u32,
        )
        .ok()?;
    }
    info.AllocationSize.try_into().ok()
}

fn compression(file: &File, enabled: bool) -> u64 {
    let before = allocated(file);
    let format = if enabled {
        COMPRESSION_FORMAT_DEFAULT
    } else {
        COMPRESSION_FORMAT_NONE
    }
    .0;
    let mut returned = 0;
    // NTFS can decline compression. The move is still recoverable with zero savings.
    unsafe {
        if DeviceIoControl(
            handle(file),
            FSCTL_SET_COMPRESSION,
            Some((&format as *const u16).cast()),
            size_of::<u16>() as u32,
            None,
            0,
            Some(&mut returned),
            None,
        )
        .is_err()
        {
            return 0;
        }
    }
    before
        .zip(allocated(file))
        .map_or(0, |(a, b)| a.saturating_sub(b))
}

fn move_entry(from: &Path, to: &Path, entry: &Entry, undo: bool) -> Option<u64> {
    if !regular_folder(from) || !regular_folder(to) {
        return None;
    }
    let source = from.join(&entry.name);
    let target = to.join(&entry.name);
    let (file, current) = open_entry(&source, true)?;
    if current.stamp != entry.stamp || current.bytes != entry.bytes {
        return None;
    }
    // No replacement or copy fallback, even if a destination appears after the preview.
    unsafe {
        MoveFileExW(
            &HSTRING::from(source.as_os_str()),
            &HSTRING::from(target.as_os_str()),
            MOVE_FILE_FLAGS(0),
        )
        .ok()?;
    }
    Some(compression(&file, !undo))
}

fn apply(cache: &mut Cache, id: u64) -> Result<Outcome, String> {
    let mut plan = cache
        .preview
        .take()
        .filter(|p| p.id == id && !p.files.is_empty())
        .ok_or(INVALID)?;
    let parent = plan.recovery.parent().ok_or(INVALID)?;
    if !regular_folder(parent) || !regular_folder(&plan.root) {
        return Err(INVALID.into());
    }
    fs::create_dir(&plan.recovery).map_err(|_| INACCESSIBLE)?;
    let total = plan.files.len();
    let mut saved = 0;
    plan.files.retain(|entry| {
        let Some(delta) = move_entry(&plan.root, &plan.recovery, entry, false) else {
            return false;
        };
        saved += delta;
        true
    });
    let completed = plan.files.len();
    if completed > 0 {
        cache.history.push(plan);
    }
    Ok(Outcome {
        completed,
        skipped: total - completed,
        saved,
        recovery: cache.history.last().map(|p| p.recovery.clone()),
    })
}

fn restore(cache: &mut Cache, check: bool) -> Outcome {
    let (mut completed, mut skipped) = (0, 0);
    if let Some(plan) = cache.history.last_mut().filter(|_| !check) {
        let total = plan.files.len();
        plan.files
            .retain(|entry| move_entry(&plan.recovery, &plan.root, entry, true).is_none());
        skipped = plan.files.len();
        completed = total - skipped;
        if skipped == 0 {
            cache.history.pop();
        }
    }
    Outcome {
        completed,
        skipped,
        saved: 0,
        recovery: cache.history.last().map(|p| p.recovery.clone()),
    }
}

#[tauri::command]
pub async fn preview_temp(
    app: tauri::AppHandle,
    state: tauri::State<'_, Cleanup>,
    days: u8,
) -> Result<Preview, String> {
    if !(1..=90).contains(&days) {
        return Err(INVALID.into());
    }
    let shared = state.0.clone();
    let local = app.path().local_data_dir().map_err(|_| INACCESSIBLE)?;
    tauri::async_runtime::spawn_blocking(move || {
        // Reject %TEMP% overrides pointing at unrelated folders, network paths and junctions.
        let root = local.join("Temp");
        let expected = std::env::temp_dir()
            .canonicalize()
            .map_err(|_| INACCESSIBLE)?;
        if !regular_folder(&root)
            || !regular_folder(&local)
            || !root.is_absolute()
            || root.to_string_lossy().starts_with(r"\\")
            || root.canonicalize().map_err(|_| INACCESSIBLE)? != expected
        {
            return Err(INACCESSIBLE.into());
        }
        let serial = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| INVALID)?
            .as_millis();
        let recovery = local.join(format!("NEXUS-Recovery-{serial}"));
        let mut cache = shared.try_lock().map_err(|_| BUSY)?;
        cache.serial += 1;
        let plan = scan(root, recovery, cache.serial, days)?;
        cache.preview = Some(plan.clone());
        Ok(plan)
    })
    .await
    .map_err(|_| BUSY)?
}

#[tauri::command]
pub async fn clean_temp(state: tauri::State<'_, Cleanup>, id: u64) -> Result<Outcome, String> {
    let shared = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut cache = shared.try_lock().map_err(|_| BUSY)?;
        apply(&mut cache, id)
    })
    .await
    .map_err(|_| BUSY)?
}

#[tauri::command]
pub async fn undo_temp(state: tauri::State<'_, Cleanup>, check: bool) -> Result<Outcome, String> {
    let shared = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut cache = shared.try_lock().map_err(|_| BUSY)?;
        Ok(restore(&mut cache, check))
    })
    .await
    .map_err(|_| BUSY)?
}

// Native memory-list information (ntdll). The standby pages are already counted
// as available RAM, so report the measured change to the standby list itself.
const SYSTEM_MEMORY_LIST: u32 = 80;
#[repr(C)]
#[derive(Default)]
struct MemoryList {
    zero: usize,
    free: usize,
    modified: usize,
    modified_no_write: usize,
    bad: usize,
    standby: [usize; 8],
    repurposed: [usize; 8],
    modified_pagefile: usize,
}
#[link(name = "ntdll")]
extern "system" {
    fn NtQuerySystemInformation(
        class: u32,
        data: *mut MemoryList,
        length: u32,
        returned: *mut u32,
    ) -> i32;
    fn NtSetSystemInformation(class: u32, data: *const u32, length: u32) -> i32;
}

fn standby() -> Option<u64> {
    let mut pages = MemoryList::default();
    let mut system = SYSTEM_INFO::default();
    unsafe {
        GetSystemInfo(&mut system);
        if NtQuerySystemInformation(
            SYSTEM_MEMORY_LIST,
            &mut pages,
            size_of::<MemoryList>() as u32,
            std::ptr::null_mut(),
        ) != 0
        {
            return None;
        }
    }
    Some(pages.standby.iter().sum::<usize>() as u64 * system.dwPageSize as u64)
}

#[tauri::command]
pub fn purge_standby() -> Result<u64, String> {
    const DENIED: &str = "standby_denied";
    const PURGE_STANDBY: u32 = 4;
    let start = standby().ok_or("unavailable")?;
    unsafe {
        let mut luid = LUID::default();
        LookupPrivilegeValueW(None, SE_PROF_SINGLE_PROCESS_NAME, &mut luid).map_err(|_| DENIED)?;
        let mut token = HANDLE::default();
        OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_QUERY | TOKEN_ADJUST_PRIVILEGES,
            &mut token,
        )
        .map_err(|_| DENIED)?;
        let required = TOKEN_PRIVILEGES {
            PrivilegeCount: 1,
            Privileges: [LUID_AND_ATTRIBUTES {
                Luid: luid,
                Attributes: SE_PRIVILEGE_ENABLED,
            }],
        };
        let mut previous = TOKEN_PRIVILEGES::default();
        let mut length = 0;
        let enabled = AdjustTokenPrivileges(
            token,
            false,
            Some(&required),
            size_of::<TOKEN_PRIVILEGES>() as u32,
            Some(&mut previous),
            Some(&mut length),
        )
        .is_ok()
            && GetLastError() == ERROR_SUCCESS;
        let ok = enabled
            && NtSetSystemInformation(SYSTEM_MEMORY_LIST, &PURGE_STANDBY, size_of::<u32>() as u32)
                == 0;
        let restored =
            !enabled || AdjustTokenPrivileges(token, false, Some(&previous), 0, None, None).is_ok();
        let _ = CloseHandle(token);
        if !ok || !restored {
            return Err(DENIED.into());
        }
    }
    Ok(start.saturating_sub(standby().ok_or("unavailable")?))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preview_move_and_undo_preserve_changed_and_colliding_files() {
        use std::io::Write;
        use std::os::windows::fs::FileTimesExt;

        // Only synthetic test files under the local build directory.
        let target = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("target");
        let root = target.join(format!(
            "nexus-cleanup-test-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&root).unwrap();
        let recovery = root.join("recovery");
        let first = root.join("old.tmp");
        let second = root.join("changed.tmp");
        let recent = root.join("recent.tmp");
        let original = vec![1u8; 256 * 1024];
        let old = SystemTime::now() - Duration::from_secs(14 * 86400);
        for name in [&first, &second] {
            let mut f = File::create_new(name).unwrap();
            f.write_all(&original).unwrap();
            f.set_times(fs::FileTimes::new().set_created(old).set_modified(old))
                .unwrap();
        }
        fs::write(&recent, b"new").unwrap();
        let plan = scan(root.clone(), recovery.clone(), 1, 7).unwrap();
        assert_eq!(plan.files.len(), 2);
        let mut cache = Cache {
            preview: Some(plan),
            ..Default::default()
        };
        fs::write(&second, b"updated").unwrap();
        let result = apply(&mut cache, 1).unwrap();
        assert_eq!((result.completed, result.skipped), (1, 1));
        assert!(!first.exists());
        assert_eq!(fs::read(&second).unwrap(), b"updated");
        assert_eq!(fs::read(&recent).unwrap(), b"new");
        assert_eq!(fs::read(recovery.join("old.tmp")).unwrap(), original);

        fs::write(&first, b"collision").unwrap();
        assert_eq!(restore(&mut cache, false).skipped, 1);
        assert_eq!(fs::read(&first).unwrap(), b"collision");
        let collision = root.join("collision.tmp");
        fs::rename(&first, &collision).unwrap();
        assert_eq!(restore(&mut cache, false).completed, 1);
        assert_eq!(fs::read(&first).unwrap(), original);
        assert!(cache.history.is_empty());

        // No recursive cleanup or access outside the test's own fixture.
        assert_eq!(root.parent(), Some(target.as_path()));
        for path in [first, second, recent, collision] {
            fs::remove_file(path).unwrap();
        }
        fs::remove_dir(recovery).unwrap();
        fs::remove_dir(root).unwrap();
    }
    #[test]
    fn stale_approval_never_applies() {
        assert!(apply(&mut Cache::default(), 0).is_err());
        assert!(restore(&mut Cache::default(), true).recovery.is_none());
    }
    #[test]
    fn read_only_standby_measurement() {
        if let Some(bytes) = standby() {
            assert_eq!(bytes % 4096, 0);
        }
    }
}
