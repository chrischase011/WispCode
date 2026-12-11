use std::fs;
use std::io;
use std::path::Path;

use crate::error::{AppError, AppResult};
use crate::fsutil::is_portable_name;
use crate::workspace::Workspace;

/// Renames or moves `source` to `destination`, both workspace-relative. Never
/// replaces an existing entry; a symlink is moved as a link.
pub fn move_entry(ws: &Workspace, source: &str, destination: &str) -> AppResult<()> {
    let (parent, name) = destination.rsplit_once('/').unwrap_or(("", destination));
    if !is_portable_name(name) {
        return Err(AppError::InvalidPath);
    }
    let from = ws.resolve_entry(source)?;
    let into = ws.resolve_existing(parent)?;
    if !into.is_dir() {
        return Err(AppError::InvalidPath);
    }
    let to = into.join(name);
    if to == from {
        return Ok(());
    }
    if fs::symlink_metadata(&from)?.is_dir() && to.starts_with(&from) {
        return Err(AppError::CopyIntoItself);
    }
    // A case-only rename names the same entry, which the no-replace rename would refuse.
    let lower = |p: &Path| p.file_name().map(|n| n.to_string_lossy().to_lowercase());
    let same_entry = from.parent() == to.parent()
        && lower(&from) == lower(&to)
        && matches!(
            (dunce::canonicalize(&from), dunce::canonicalize(&to)),
            (Ok(a), Ok(b)) if a == b
        );
    let result = if same_entry {
        fs::rename(&from, &to)
    } else {
        rename_no_replace(&from, &to)
    };
    result.map_err(|err| match err.kind() {
        io::ErrorKind::AlreadyExists => AppError::AlreadyExists,
        _ => err.into(),
    })
}

#[cfg(windows)]
fn rename_no_replace(from: &Path, to: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::MoveFileExW;

    let wide = |p: &Path| {
        p.as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect::<Vec<u16>>()
    };
    let (a, b) = (wide(from), wide(to));
    // SAFETY: both paths are NUL-terminated and outlive the call. Flags 0 refuse to
    // replace an existing destination.
    if unsafe { MoveFileExW(a.as_ptr(), b.as_ptr(), 0) } != 0 {
        Ok(())
    } else {
        Err(io::Error::last_os_error())
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn rename_no_replace(from: &Path, to: &Path) -> io::Result<()> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    let c = |p: &Path| {
        CString::new(p.as_os_str().as_bytes())
            .map_err(|_| io::Error::from(io::ErrorKind::InvalidInput))
    };
    let (a, b) = (c(from)?, c(to)?);
    // SAFETY: both strings are NUL-terminated and outlive the call.
    #[cfg(target_os = "linux")]
    let status = unsafe {
        libc::renameat2(
            libc::AT_FDCWD,
            a.as_ptr(),
            libc::AT_FDCWD,
            b.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    };
    // SAFETY: as above.
    #[cfg(target_os = "macos")]
    let status = unsafe { libc::renamex_np(a.as_ptr(), b.as_ptr(), libc::RENAME_EXCL) };
    if status == 0 {
        return Ok(());
    }
    let err = io::Error::last_os_error();
    // Some file systems lack the no-replace flag; fall back to a checked rename.
    if matches!(err.raw_os_error(), Some(libc::EINVAL) | Some(libc::ENOTSUP)) {
        return checked_rename(from, to);
    }
    Err(err)
}

#[cfg(not(any(windows, target_os = "linux", target_os = "macos")))]
fn rename_no_replace(from: &Path, to: &Path) -> io::Result<()> {
    checked_rename(from, to)
}

#[cfg(not(windows))]
fn checked_rename(from: &Path, to: &Path) -> io::Result<()> {
    if fs::symlink_metadata(to).is_ok() {
        return Err(io::ErrorKind::AlreadyExists.into());
    }
    fs::rename(from, to)
}

/// Moves a workspace entry to the Recycle Bin or Trash. Returns false when the
/// person cancelled a warning that it would be deleted permanently instead.
pub fn trash_entry(ws: &Workspace, relative: &str, owner: Option<isize>) -> AppResult<bool> {
    let path = ws.resolve_entry(relative)?;
    trash(&path, owner)
}

#[cfg(windows)]
fn trash(path: &Path, owner: Option<isize>) -> AppResult<bool> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };
    use windows_sys::Win32::UI::Shell::{
        SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT,
        FOF_WANTNUKEWARNING, FO_DELETE, SHFILEOPSTRUCTW,
    };

    // pFrom is a list ended by an extra NUL.
    let from: Vec<u16> = path.as_os_str().encode_wide().chain([0, 0]).collect();
    let mut op = SHFILEOPSTRUCTW {
        hwnd: owner.map_or(std::ptr::null_mut(), |h| h as *mut core::ffi::c_void),
        wFunc: FO_DELETE,
        pFrom: from.as_ptr(),
        pTo: std::ptr::null(),
        // ALLOWUNDO sends it to the Recycle Bin; NUKEWARNING asks before any permanent delete.
        fFlags: (FOF_ALLOWUNDO
            | FOF_NOCONFIRMATION
            | FOF_WANTNUKEWARNING
            | FOF_SILENT
            | FOF_NOERRORUI) as u16,
        fAnyOperationsAborted: 0,
        hNameMappings: std::ptr::null_mut(),
        lpszProgressTitle: std::ptr::null(),
    };
    // SAFETY: COM is initialised for this thread and balanced below when it succeeded.
    let init = unsafe {
        CoInitializeEx(
            std::ptr::null(),
            (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
        )
    };
    // SAFETY: `op` and the double-NUL-terminated `from` outlive the call.
    let status = unsafe { SHFileOperationW(&mut op) };
    if init >= 0 {
        // SAFETY: balances the successful CoInitializeEx above on the same thread.
        unsafe { CoUninitialize() };
    }
    if status != 0 {
        return Err(AppError::TrashFailed);
    }
    Ok(op.fAnyOperationsAborted == 0)
}

#[cfg(not(windows))]
fn trash(path: &Path, _owner: Option<isize>) -> AppResult<bool> {
    trash::delete(path).map_err(|_| AppError::TrashFailed)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> (tempfile::TempDir, Workspace) {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("src/inner")).unwrap();
        fs::write(dir.path().join("src/a.ts"), "a").unwrap();
        fs::write(dir.path().join("b.ts"), "b").unwrap();
        let ws = Workspace::open(dir.path()).unwrap();
        (dir, ws)
    }

    #[test]
    fn renames_and_moves() {
        let (dir, ws) = setup();
        move_entry(&ws, "src/a.ts", "src/c.ts").unwrap();
        assert_eq!(
            fs::read_to_string(dir.path().join("src/c.ts")).unwrap(),
            "a"
        );
        move_entry(&ws, "src/c.ts", "c.ts").unwrap();
        assert!(dir.path().join("c.ts").is_file());
        move_entry(&ws, "src/inner", "inner").unwrap();
        assert!(dir.path().join("inner").is_dir());
    }

    #[test]
    fn renames_case_only() {
        let (dir, ws) = setup();
        move_entry(&ws, "b.ts", "B.ts").unwrap();
        let names: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        assert!(names.contains(&"B.ts".to_owned()), "{names:?}");
    }

    #[test]
    fn never_replaces() {
        let (dir, ws) = setup();
        fs::write(dir.path().join("src/b.ts"), "other").unwrap();
        assert!(matches!(
            move_entry(&ws, "b.ts", "src/b.ts"),
            Err(AppError::AlreadyExists)
        ));
        assert_eq!(
            fs::read_to_string(dir.path().join("src/b.ts")).unwrap(),
            "other"
        );
        assert_eq!(fs::read_to_string(dir.path().join("b.ts")).unwrap(), "b");
    }

    #[test]
    fn refuses_bad_moves() {
        let (_dir, ws) = setup();
        assert!(matches!(
            move_entry(&ws, "src", "src/inner/src"),
            Err(AppError::CopyIntoItself)
        ));
        assert!(matches!(
            move_entry(&ws, "", "x"),
            Err(AppError::InvalidPath)
        ));
        assert!(matches!(
            move_entry(&ws, "b.ts", "../b.ts"),
            Err(AppError::InvalidPath)
        ));
        assert!(matches!(
            move_entry(&ws, "b.ts", "src/CON"),
            Err(AppError::InvalidPath)
        ));
        assert!(matches!(
            move_entry(&ws, "b.ts", "missing/b.ts"),
            Err(AppError::NotFound)
        ));
        assert!(move_entry(&ws, "nope.ts", "x.ts").is_err());
    }
}
