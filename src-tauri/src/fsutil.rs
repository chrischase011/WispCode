use std::fs;
use std::io::{self, Write};
use std::path::Path;
use std::thread;
use std::time::Duration;

/// Writes `bytes` to `target` so that readers see either the old or the new content,
/// never a partial file: the data goes to a temporary file in the same directory, is
/// flushed to disk, and then renamed over the target.
///
/// Limitations: replacing the file gives it a new identity, so hard links to the old
/// file keep the old content, and on Windows the creation time and any custom ACL of
/// the original are not carried over. Unix permission bits are preserved.
pub fn write_atomic(target: &Path, bytes: &[u8]) -> io::Result<()> {
    let parent = target
        .parent()
        .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))?;

    let mut tmp = tempfile::Builder::new()
        .prefix(".wisp-")
        .suffix(".tmp")
        .tempfile_in(parent)?;
    tmp.write_all(bytes)?;
    tmp.as_file().sync_all()?;

    if let Ok(meta) = fs::metadata(target) {
        tmp.as_file().set_permissions(meta.permissions())?;
    }

    // On Windows, antivirus scanners and indexers can hold the target open for a
    // moment, which makes the rename fail with a sharing violation. Retry briefly.
    let mut attempts = 0;
    loop {
        match tmp.persist(target) {
            Ok(_) => return Ok(()),
            Err(err) if attempts < 4 && err.error.kind() == io::ErrorKind::PermissionDenied => {
                attempts += 1;
                tmp = err.file;
                thread::sleep(Duration::from_millis(40 * attempts));
            }
            // Dropping the temporary file here deletes it.
            Err(err) => return Err(err.error),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_existing_file_and_leaves_no_temp_files() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("a.txt");
        fs::write(&target, "old").unwrap();

        write_atomic(&target, b"new").unwrap();

        assert_eq!(fs::read_to_string(&target).unwrap(), "new");
        let names: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names.len(), 1);
    }

    #[test]
    fn creates_missing_file() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("new.txt");
        write_atomic(&target, b"hello").unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "hello");
    }
}

/// Opens the OS file manager at `path`; with `select`, its parent opens with the item
/// highlighted where the platform supports it. Never opens or runs a file.
pub fn show_in_file_manager(path: &Path, select: bool) -> io::Result<()> {
    #[cfg(windows)]
    {
        windows_shell::show(path, select || !path.is_dir())
    }
    #[cfg(not(windows))]
    {
        let mut command = if cfg!(target_os = "macos") {
            let mut c = std::process::Command::new("open");
            if select {
                c.arg("-R");
            }
            c
        } else {
            std::process::Command::new("xdg-open")
        };
        let target = if select && !cfg!(target_os = "macos") {
            path.parent().unwrap_or(path)
        } else {
            path
        };
        let mut child = command.arg(target).spawn()?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(())
    }
}

/// Uses the shell API rather than `explorer /select,`, whose command line splits on commas.
#[cfg(windows)]
mod windows_shell {
    use std::io;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;
    use std::ptr;

    use windows_sys::Win32::System::Com::{
        CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_DISABLE_OLE1DDE,
    };
    use windows_sys::Win32::UI::Shell::Common::ITEMIDLIST;
    use windows_sys::Win32::UI::Shell::{
        ILFree, SHOpenFolderAndSelectItems, SHParseDisplayName, ShellExecuteW,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    fn wide(path: &Path) -> Vec<u16> {
        path.as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    pub fn show(path: &Path, select: bool) -> io::Result<()> {
        let name = wide(path);
        if !select {
            let verb: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();
            // SAFETY: both strings are NUL-terminated and outlive the call; optional arguments are null.
            let result = unsafe {
                ShellExecuteW(
                    ptr::null_mut(),
                    verb.as_ptr(),
                    name.as_ptr(),
                    ptr::null(),
                    ptr::null(),
                    SW_SHOWNORMAL,
                )
            };
            return if result as isize > 32 {
                Ok(())
            } else {
                Err(io::Error::other("the folder could not be shown"))
            };
        }
        // SAFETY: COM is initialised for this thread only and balanced below when it succeeded.
        let init = unsafe {
            CoInitializeEx(
                ptr::null(),
                (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
            )
        };
        let mut pidl: *mut ITEMIDLIST = ptr::null_mut();
        // SAFETY: `name` is NUL-terminated; on success `pidl` is owned here and freed with ILFree.
        let mut hr = unsafe {
            SHParseDisplayName(
                name.as_ptr(),
                ptr::null_mut(),
                &mut pidl,
                0,
                ptr::null_mut(),
            )
        };
        if hr >= 0 {
            // SAFETY: `pidl` is a valid absolute item list; zero children selects that item.
            hr = unsafe { SHOpenFolderAndSelectItems(pidl, 0, ptr::null(), 0) };
            // SAFETY: allocated by SHParseDisplayName above and not used afterwards.
            unsafe { ILFree(pidl) };
        }
        if init >= 0 {
            // SAFETY: balances the successful CoInitializeEx above on the same thread.
            unsafe { CoUninitialize() };
        }
        if hr >= 0 {
            Ok(())
        } else {
            Err(io::Error::other("the file manager could not be opened"))
        }
    }
}

/// A single file or folder name that every supported OS accepts: no separators,
/// control or reserved characters, trailing dot or space, or Windows device names.
pub fn is_portable_name(name: &str) -> bool {
    let count = name.chars().count();
    if count == 0 || count > 255 || name == "." || name == ".." || name.ends_with(['.', ' ']) {
        return false;
    }
    if name.chars().any(|c| {
        c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
    }) {
        return false;
    }
    let upper = name.to_ascii_uppercase();
    let device = upper.split('.').next().unwrap_or_default();
    !matches!(device, "CON" | "PRN" | "AUX" | "NUL")
        && !((device.starts_with("COM") || device.starts_with("LPT"))
            && device.len() == 4
            && device.as_bytes()[3].is_ascii_digit())
}

#[cfg(test)]
mod name_tests {
    use super::is_portable_name;

    #[test]
    fn accepts_ordinary_names_and_rejects_unsafe_ones() {
        for ok in ["main.rs", ".gitignore", "données", "COM10", "console.log"] {
            assert!(is_portable_name(ok), "rejected {ok:?}");
        }
        for bad in [
            "", ".", "..", "a/b", "a\\b", "x:y", "trail.", "trail ", "CON", "nul.txt", "COM1",
            "lpt9.md", "a\u{1}b",
        ] {
            assert!(!is_portable_name(bad), "accepted {bad:?}");
        }
    }
}
