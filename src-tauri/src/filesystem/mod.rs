mod copy;
mod ignored;
mod ops;
mod text;

use std::cmp::Ordering;
use std::fs;
use std::io;

use serde::Serialize;
use tauri::State;

use crate::error::{blocking, AppError, AppResult};
use crate::fsutil::{is_portable_name, show_in_file_manager};
use crate::workspace::{Workspace, WorkspaceState};

pub use ops::trash_entry;
pub(crate) use text::write_text;
pub use text::{read_text, FileVersion, TextFile};

/// Binary reads (PDFs, images) stop here; larger files are refused rather than streamed.
const MAX_BINARY_BYTES: u64 = 100 * 1024 * 1024;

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
    /// Matched by a `.gitignore` file or `.git/info/exclude`.
    ignored: bool,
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

    let rules = ignored::IgnoreRules::for_dir(ws.root(), &dir);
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
            ignored: rules.is_ignored(&entry.path(), is_dir),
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

/// Reads a workspace file as raw bytes, up to `MAX_BINARY_BYTES`.
pub fn read_bytes(ws: &Workspace, relative: &str) -> AppResult<Vec<u8>> {
    let path = ws.resolve_existing(relative)?;
    let meta = fs::metadata(&path)?;
    if meta.is_dir() {
        return Err(AppError::IsDirectory);
    }
    if meta.len() > MAX_BINARY_BYTES {
        return Err(AppError::TooLarge {
            size: meta.len(),
            limit: MAX_BINARY_BYTES,
        });
    }
    Ok(fs::read(&path)?)
}

/// Returns a file's bytes as an ArrayBuffer, without JSON encoding.
#[tauri::command]
pub async fn fs_read_bytes(
    path: String,
    state: State<'_, WorkspaceState>,
) -> AppResult<tauri::ipc::Response> {
    let ws = state.get()?;
    let bytes = blocking(move || read_bytes(&ws, &path)).await?;
    Ok(tauri::ipc::Response::new(bytes))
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

/// Renames or moves a workspace file or folder; never replaces an existing one.
#[tauri::command]
pub async fn fs_move(
    source: String,
    destination: String,
    state: State<'_, WorkspaceState>,
) -> AppResult<()> {
    let ws = state.get()?;
    blocking(move || ops::move_entry(&ws, &source, &destination)).await
}

/// Moves a workspace file or folder to the Recycle Bin or Trash. Returns false
/// when the person declined a permanent delete.
#[tauri::command]
pub async fn fs_trash(
    path: String,
    window: tauri::WebviewWindow,
    state: State<'_, WorkspaceState>,
) -> AppResult<bool> {
    let ws = state.get()?;
    // Parents the permanent-delete warning to this window.
    #[cfg(windows)]
    let owner = window.hwnd().ok().map(|h| h.0 as isize);
    #[cfg(not(windows))]
    let owner = {
        let _ = &window;
        None
    };
    blocking(move || ops::trash_entry(&ws, &path, owner)).await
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
    fn reads_bytes_inside_the_workspace_only() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.pdf"), [0u8, 1, 2, 255]).unwrap();
        fs::create_dir(dir.path().join("sub")).unwrap();
        let ws = Workspace::open(dir.path()).unwrap();
        assert_eq!(read_bytes(&ws, "a.pdf").unwrap(), vec![0, 1, 2, 255]);
        assert!(matches!(read_bytes(&ws, "sub"), Err(AppError::IsDirectory)));
        assert!(read_bytes(&ws, "../a.pdf").is_err());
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
