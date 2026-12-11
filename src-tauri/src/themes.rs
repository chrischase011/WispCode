use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use crate::error::{blocking, AppError, AppResult};
use crate::fsutil::write_atomic;

const MAX_THEME_BYTES: u64 = 256 * 1024;
const MAX_THEME_FILES: usize = 200;
const MAX_STEM_CHARS: usize = 80;
const SETTLE: Duration = Duration::from_millis(200);
pub const CHANGED_EVENT: &str = "themes-changed";

/// The user themes folder and its watcher. The frontend validates theme content; this side only bounds and scopes file access.
pub struct ThemesState {
    dir: PathBuf,
    watcher: Mutex<Option<RecommendedWatcher>>,
}

impl ThemesState {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            watcher: Mutex::new(None),
        }
    }
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ThemeFileEntry {
    file_name: String,
    content: Option<String>,
    error: Option<String>,
}

/// A bare `name.json` with no separators, reserved device names or trailing dots.
fn is_valid_file_name(name: &str) -> bool {
    let Some(stem) = name.strip_suffix(".json") else {
        return false;
    };
    let count = stem.chars().count();
    if count == 0 || count > MAX_STEM_CHARS || stem.starts_with('.') || stem.ends_with(['.', ' ']) {
        return false;
    }
    if stem.chars().any(|c| {
        c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
    }) {
        return false;
    }
    let upper = stem.to_ascii_uppercase();
    let device = upper.split('.').next().unwrap_or_default();
    !matches!(device, "CON" | "PRN" | "AUX" | "NUL")
        && !((device.starts_with("COM") || device.starts_with("LPT"))
            && device.len() == 4
            && device.as_bytes()[3].is_ascii_digit())
}

fn read_entry(path: &Path, file_name: String) -> ThemeFileEntry {
    let failed = |message: &str| ThemeFileEntry {
        file_name: file_name.clone(),
        content: None,
        error: Some(message.to_owned()),
    };
    // Symlinks are skipped by the caller, so this never reads outside the folder.
    match fs::metadata(path) {
        Ok(meta) if meta.len() > MAX_THEME_BYTES => return failed("The file is over 256 KB."),
        Ok(_) => {}
        Err(_) => return failed("The file could not be read."),
    }
    match fs::read(path) {
        Ok(bytes) => match String::from_utf8(bytes) {
            Ok(content) => ThemeFileEntry {
                file_name,
                content: Some(content),
                error: None,
            },
            Err(_) => failed("The file is not valid UTF-8."),
        },
        Err(_) => failed("The file could not be read."),
    }
}

pub fn list(dir: &Path) -> AppResult<Vec<ThemeFileEntry>> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(err) => return Err(err.into()),
    };
    let mut files = Vec::new();
    for entry in entries.flatten() {
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if !file_type.is_file() {
            continue;
        }
        let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
            continue;
        };
        if is_valid_file_name(&name) {
            files.push(name);
        }
    }
    files.sort_by_key(|n| n.to_lowercase());
    files.truncate(MAX_THEME_FILES);
    Ok(files
        .into_iter()
        .map(|name| read_entry(&dir.join(&name), name))
        .collect())
}

pub fn save(dir: &Path, file_name: &str, content: &str, create_new: bool) -> AppResult<()> {
    if !is_valid_file_name(file_name) {
        return Err(AppError::InvalidPath);
    }
    if content.len() as u64 > MAX_THEME_BYTES {
        return Err(AppError::TooLarge {
            size: content.len() as u64,
            limit: MAX_THEME_BYTES,
        });
    }
    fs::create_dir_all(dir)?;
    let target = dir.join(file_name);
    match fs::symlink_metadata(&target) {
        Ok(_) if create_new => return Err(AppError::AlreadyExists),
        Ok(meta) if !meta.is_file() => return Err(AppError::InvalidPath),
        _ => {}
    }
    write_atomic(&target, content.as_bytes())?;
    Ok(())
}

/// Emits once per burst of changes, after `SETTLE` of quiet. Ends when the watcher (sender) is dropped.
fn spawn_debouncer(rx: Receiver<()>, on_change: impl Fn() + Send + 'static) {
    thread::spawn(move || {
        while rx.recv().is_ok() {
            loop {
                match rx.recv_timeout(SETTLE) {
                    Ok(()) => continue,
                    Err(RecvTimeoutError::Timeout) => break,
                    Err(RecvTimeoutError::Disconnected) => return,
                }
            }
            on_change();
        }
    });
}

fn start_watcher(
    dir: &Path,
    on_change: impl Fn() + Send + 'static,
) -> notify::Result<RecommendedWatcher> {
    let (tx, rx) = mpsc::channel();
    let mut watcher = notify::recommended_watcher(move |result: notify::Result<notify::Event>| {
        let Ok(event) = result else { return };
        if matches!(event.kind, EventKind::Access(_)) {
            return;
        }
        let touches_json = event.paths.iter().any(|p| {
            p.extension()
                .is_some_and(|e| e.eq_ignore_ascii_case("json"))
        });
        if touches_json {
            let _ = tx.send(());
        }
    })?;
    watcher.watch(dir, RecursiveMode::NonRecursive)?;
    spawn_debouncer(rx, on_change);
    Ok(watcher)
}

#[tauri::command]
pub async fn themes_list(state: State<'_, ThemesState>) -> AppResult<Vec<ThemeFileEntry>> {
    let dir = state.dir.clone();
    blocking(move || list(&dir)).await
}

/// Starts watching once the folder exists. Returns whether a watch is active.
#[tauri::command]
pub fn themes_watch(app: AppHandle, state: State<'_, ThemesState>) -> AppResult<bool> {
    let mut slot = state.watcher.lock().map_err(|_| AppError::Internal)?;
    if slot.is_some() {
        return Ok(true);
    }
    if !state.dir.is_dir() {
        return Ok(false);
    }
    let watcher = start_watcher(&state.dir, move || {
        let _ = app.emit(CHANGED_EVENT, ());
    })
    .map_err(|_| AppError::Io("watch failed".into()))?;
    *slot = Some(watcher);
    Ok(true)
}

#[tauri::command]
pub async fn themes_save(
    file_name: String,
    content: String,
    create_new: bool,
    state: State<'_, ThemesState>,
) -> AppResult<()> {
    let dir = state.dir.clone();
    blocking(move || save(&dir, &file_name, &content, create_new)).await
}

#[tauri::command]
pub async fn themes_open_folder(state: State<'_, ThemesState>) -> AppResult<()> {
    let dir = state.dir.clone();
    blocking(move || {
        fs::create_dir_all(&dir)?;
        let program = if cfg!(target_os = "windows") {
            "explorer"
        } else if cfg!(target_os = "macos") {
            "open"
        } else {
            "xdg-open"
        };
        let mut child = Command::new(program).arg(&dir).spawn()?;
        // Reap the launcher; explorer exits non-zero even on success, so the status is ignored.
        thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    #[test]
    fn validates_file_names() {
        for good in ["night.json", "Night Shift 2.json", "ä-theme.json"] {
            assert!(is_valid_file_name(good), "{good}");
        }
        for bad in [
            "night.txt",
            ".json",
            ".hidden.json",
            "a/b.json",
            "..\\x.json",
            "a:b.json",
            "trail .json",
            "CON.json",
            "com1.json",
            "nul.backup.json",
            "x\u{1}.json",
        ] {
            assert!(!is_valid_file_name(bad), "{bad}");
        }
    }

    #[test]
    fn lists_only_theme_files_sorted_and_bounded() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("b.json"), "{}").unwrap();
        fs::write(dir.path().join("A.json"), "{\"x\":1}").unwrap();
        fs::write(dir.path().join("notes.txt"), "x").unwrap();
        fs::write(
            dir.path().join("big.json"),
            vec![b' '; MAX_THEME_BYTES as usize + 1],
        )
        .unwrap();
        fs::write(dir.path().join("bin.json"), [0xff, 0xfe]).unwrap();
        fs::create_dir(dir.path().join("folder.json")).unwrap();

        let files = list(dir.path()).unwrap();
        let names: Vec<_> = files.iter().map(|f| f.file_name.as_str()).collect();
        assert_eq!(names, ["A.json", "b.json", "big.json", "bin.json"]);
        assert_eq!(files[0].content.as_deref(), Some("{\"x\":1}"));
        assert!(files[2].error.as_deref().unwrap().contains("256 KB"));
        assert!(files[3].error.as_deref().unwrap().contains("UTF-8"));
    }

    #[test]
    fn missing_folder_lists_nothing() {
        let dir = tempfile::tempdir().unwrap();
        assert!(list(&dir.path().join("themes")).unwrap().is_empty());
    }

    #[test]
    fn saves_and_refuses_to_overwrite_new_files() {
        let dir = tempfile::tempdir().unwrap();
        let themes = dir.path().join("themes");
        save(&themes, "mine.json", "{}", true).unwrap();
        assert!(matches!(
            save(&themes, "mine.json", "{}", true),
            Err(AppError::AlreadyExists)
        ));
        save(&themes, "mine.json", "{\"a\":1}", false).unwrap();
        assert_eq!(
            fs::read_to_string(themes.join("mine.json")).unwrap(),
            "{\"a\":1}"
        );
        assert!(matches!(
            save(&themes, "../x.json", "{}", true),
            Err(AppError::InvalidPath)
        ));
        let big = " ".repeat(MAX_THEME_BYTES as usize + 1);
        assert!(matches!(
            save(&themes, "big.json", &big, true),
            Err(AppError::TooLarge { .. })
        ));
    }

    #[test]
    fn debouncer_coalesces_bursts() {
        let (tx, rx) = mpsc::channel();
        let count = Arc::new(AtomicUsize::new(0));
        let seen = Arc::clone(&count);
        spawn_debouncer(rx, move || {
            seen.fetch_add(1, Ordering::SeqCst);
        });
        for _ in 0..5 {
            tx.send(()).unwrap();
        }
        thread::sleep(SETTLE * 3);
        assert_eq!(count.load(Ordering::SeqCst), 1);
        tx.send(()).unwrap();
        thread::sleep(SETTLE * 3);
        assert_eq!(count.load(Ordering::SeqCst), 2);
    }

    #[test]
    fn watcher_reports_theme_edits() {
        let dir = tempfile::tempdir().unwrap();
        let count = Arc::new(AtomicUsize::new(0));
        let seen = Arc::clone(&count);
        let _watcher = start_watcher(dir.path(), move || {
            seen.fetch_add(1, Ordering::SeqCst);
        })
        .unwrap();
        fs::write(dir.path().join("notes.txt"), "ignored").unwrap();
        thread::sleep(SETTLE * 3);
        assert_eq!(count.load(Ordering::SeqCst), 0);
        save(dir.path(), "live.json", "{}", false).unwrap();
        thread::sleep(SETTLE * 4);
        assert!(count.load(Ordering::SeqCst) >= 1);
    }
}
