mod copy;
mod text;

use std::cmp::Ordering;
use std::fs;
use std::io;

use serde::Serialize;
use tauri::State;

use crate::error::{blocking, AppError, AppResult};
use crate::fsutil::{is_portable_name, show_in_file_manager};
use crate::workspace::{Workspace, WorkspaceState};

pub use text::{FileVersion, TextFile};

/// Directory listings stop here so a huge folder cannot flood the IPC channel.
const MAX_DIR_ENTRIES: usize = 10_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum EntryKind {
    File,
    Directory,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntry {
    name: String,
    kind: EntryKind,
    symlink: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirListing {
    entries: Vec<DirEntry>,
    /// True when the folder had more than `MAX_DIR_ENTRIES` entries.
    truncated: bool,
    /// Entries left out because their names are not valid Unicode.
    skipped: usize,
}

fn compare_entries(a: &DirEntry, b: &DirEntry) -> Ordering {
    let rank = |e: &DirEntry| matches!(e.kind, EntryKind::File);
    rank(a)
        .cmp(&rank(b))
        .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        .then_with(|| a.name.cmp(&b.name))
}

pub fn list_dir(ws: &Workspace, relative: &str) -> AppResult<DirListing> {
    let dir = ws.resolve_existing(relative)?;
    if !dir.is_dir() {
        return Err(AppError::InvalidPath);
    }

    let mut entries = Vec::new();
    let mut skipped = 0;
    let mut truncated = false;
    for entry in fs::read_dir(&dir)? {
        // An entry that vanished or cannot be read is left out rather than failing
        // the whole listing.
        let Ok(entry) = entry else { continue };
        let Ok(name) = entry.file_name().into_string() else {
            skipped += 1;
            continue;
        };
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        let symlink = file_type.is_symlink();
        let is_dir = if symlink {
            fs::metadata(entry.path())
                .map(|m| m.is_dir())
                .unwrap_or(false)
        } else {
            file_type.is_dir()
        };
        if entries.len() == MAX_DIR_ENTRIES {
            truncated = true;
            break;
        }
        entries.push(DirEntry {
            name,
            kind: if is_dir {
                EntryKind::Directory
            } else {
                EntryKind::File
            },
            symlink,
        });
    }
    entries.sort_by(compare_entries);
    Ok(DirListing {
        entries,
        truncated,
        skipped,
    })
}

#[tauri::command]
pub async fn fs_list_dir(path: String, state: State<'_, WorkspaceState>) -> AppResult<DirListing> {
    let ws = state.get()?;
    blocking(move || list_dir(&ws, &path)).await
}

#[tauri::command]
pub async fn fs_read_text(path: String, state: State<'_, WorkspaceState>) -> AppResult<TextFile> {
    let ws = state.get()?;
    blocking(move || text::read_text(&ws.resolve_existing(&path)?)).await
}

/// Returns the current version of a file, or `None` if it no longer exists.
#[tauri::command]
pub async fn fs_stat(
    path: String,
    state: State<'_, WorkspaceState>,
) -> AppResult<Option<FileVersion>> {
    let ws = state.get()?;
    blocking(move || match ws.resolve_existing(&path) {
        Ok(real) => match fs::metadata(real) {
            Ok(meta) => Ok(Some(FileVersion::of(&meta))),
            Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(err) => Err(err.into()),
        },
        Err(AppError::NotFound) => Ok(None),
        Err(err) => Err(err),
    })
    .await
}

/// Saves a text file. `expected` is the version the editor loaded; if the file on
/// disk differs, the save is refused with a `conflict` error. Pass `None` only after
/// the person has chosen to overwrite.
#[tauri::command]
pub async fn fs_write_text(
    path: String,
    content: String,
    bom: bool,
    expected: Option<FileVersion>,
    state: State<'_, WorkspaceState>,
) -> AppResult<FileVersion> {
    let ws = state.get()?;
    blocking(move || {
        let target = ws.resolve_for_write(&path)?;
        text::write_text(&target, &content, bom, expected)
    })
    .await
}

/// Creates an empty file or a folder; refuses names that exist or are not portable.
pub fn create(ws: &Workspace, relative: &str, directory: bool) -> AppResult<()> {
    let name = relative.rsplit('/').next().unwrap_or_default();
    if !is_portable_name(name) {
        return Err(AppError::InvalidPath);
    }
    let target = ws.resolve_for_write(relative)?;
    let result = if directory {
        fs::create_dir(&target)
    } else {
        fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map(drop)
    };
    result.map_err(|err| match err.kind() {
        io::ErrorKind::AlreadyExists => AppError::AlreadyExists,
        _ => err.into(),
    })
}

#[tauri::command]
pub async fn fs_create(
    path: String,
    directory: bool,
    state: State<'_, WorkspaceState>,
) -> AppResult<()> {
    let ws = state.get()?;
    blocking(move || create(&ws, &path, directory)).await
}

/// Copies a workspace file or folder into `folder`; returns the new relative path.
#[tauri::command]
pub async fn fs_copy(
    source: String,
    folder: String,
    state: State<'_, WorkspaceState>,
) -> AppResult<String> {
    let ws = state.get()?;
    blocking(move || copy::copy_into(&ws, &source, &folder)).await
}

/// Shows a workspace file or folder in the OS file manager; the root opens itself.
#[tauri::command]
pub async fn fs_reveal(path: String, state: State<'_, WorkspaceState>) -> AppResult<()> {
    let ws = state.get()?;
    blocking(move || {
        let target = ws.resolve_existing(&path)?;
        show_in_file_manager(&target, !path.is_empty())?;
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_files_and_folders_once() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("src")).unwrap();
        let ws = Workspace::open(dir.path()).unwrap();

        create(&ws, "src/new.ts", false).unwrap();
        assert_eq!(fs::read(dir.path().join("src/new.ts")).unwrap(), b"");
        create(&ws, "lib", true).unwrap();
        assert!(dir.path().join("lib").is_dir());

        assert!(matches!(
            create(&ws, "src/new.ts", false),
            Err(AppError::AlreadyExists)
        ));
        assert!(matches!(
            create(&ws, "lib", true),
            Err(AppError::AlreadyExists)
        ));
        assert!(matches!(
            create(&ws, "src/CON", false),
            Err(AppError::InvalidPath)
        ));
        assert!(matches!(
            create(&ws, "../escape.txt", false),
            Err(AppError::InvalidPath)
        ));
        assert!(create(&ws, "missing/x.txt", false).is_err());
    }

    #[test]
    fn lists_folders_first_case_insensitively() {
        let dir = tempfile::tempdir().unwrap();
        for f in ["b.txt", "A.txt", "c.txt"] {
            fs::write(dir.path().join(f), "").unwrap();
        }
        fs::create_dir(dir.path().join("zeta")).unwrap();
        let ws = Workspace::open(dir.path()).unwrap();

        let listing = list_dir(&ws, "").unwrap();
        let names: Vec<_> = listing.entries.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(names, ["zeta", "A.txt", "b.txt", "c.txt"]);
        assert_eq!(listing.entries[0].kind, EntryKind::Directory);
        assert!(!listing.truncated);
    }

    #[test]
    fn listing_a_file_is_rejected() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.txt"), "").unwrap();
        let ws = Workspace::open(dir.path()).unwrap();
        assert!(list_dir(&ws, "a.txt").is_err());
    }
}
