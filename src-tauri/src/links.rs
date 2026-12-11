use std::path::Path;

use serde::Serialize;
use tauri::State;
use url::Url;

use crate::error::{blocking, AppError, AppResult};
use crate::fsutil::show_in_file_manager;
use crate::terminal::home_dir;
use crate::workspace::WorkspaceState;

const MAX_URL_LEN: usize = 2048;
const MAX_PATH_LEN: usize = 1024;
const MAX_CANDIDATES: usize = 32;

/// Where a path printed in a terminal points.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ResolvedPath {
    /// Inside the open folder; `path` is relative with forward slashes.
    Workspace { path: String, directory: bool },
    /// Elsewhere on a local disk; `path` is absolute.
    External { path: String, directory: bool },
}

/// True for absolute paths on a local drive. Network paths are refused so that
/// hovering text a program printed never makes the OS contact a remote host.
fn is_local(path: &Path) -> bool {
    #[cfg(windows)]
    {
        use std::path::{Component, Prefix};
        matches!(
            path.components().next(),
            Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
        )
    }
    #[cfg(not(windows))]
    {
        path.is_absolute()
    }
}

fn looks_remote(raw: &str) -> bool {
    raw.starts_with("\\\\") || raw.starts_with("//")
}

/// Resolves `candidate` against `base`; None when it does not exist or is not local.
pub fn resolve(root: Option<&Path>, base: &Path, candidate: &str) -> Option<ResolvedPath> {
    if candidate.is_empty()
        || candidate.len() > MAX_PATH_LEN
        || candidate.contains('\0')
        || looks_remote(candidate)
    {
        return None;
    }
    let joined = base.join(candidate);
    if !is_local(&joined) {
        return None;
    }
    let real = dunce::canonicalize(&joined).ok()?;
    if !is_local(&real) {
        return None;
    }
    let directory = real.is_dir();
    if let Some(relative) = root.and_then(|r| real.strip_prefix(r).ok()) {
        let parts = relative
            .components()
            .map(|c| c.as_os_str().to_str())
            .collect::<Option<Vec<_>>>()?;
        return Some(ResolvedPath::Workspace {
            path: parts.join("/"),
            directory,
        });
    }
    Some(ResolvedPath::External {
        path: real.display().to_string(),
        directory,
    })
}

/// Checks which paths printed in a terminal exist. Relative paths start from
/// `base`, a workspace folder, or the workspace root, or home without a folder.
#[tauri::command]
pub async fn terminal_resolve_paths(
    base: Option<String>,
    candidates: Vec<String>,
    workspace: State<'_, WorkspaceState>,
) -> AppResult<Vec<Option<ResolvedPath>>> {
    if candidates.len() > MAX_CANDIDATES {
        return Err(AppError::InvalidPath);
    }
    let ws = workspace.get().ok();
    blocking(move || {
        let start = match (&ws, base.as_deref()) {
            (Some(w), Some(b)) if !b.is_empty() => w
                .resolve_existing(b)
                .unwrap_or_else(|_| w.root().to_path_buf()),
            (Some(w), _) => w.root().to_path_buf(),
            (None, _) => home_dir().ok_or(AppError::NotFound)?,
        };
        let root = ws.as_ref().map(|w| w.root());
        Ok(candidates
            .iter()
            .map(|c| resolve(root, &start, c))
            .collect())
    })
    .await
}

/// Shows a local file or folder selected in the OS file manager. It is never opened.
#[tauri::command]
pub async fn reveal_path(path: String) -> AppResult<()> {
    blocking(move || {
        if path.len() > MAX_PATH_LEN || looks_remote(&path) || !is_local(Path::new(&path)) {
            return Err(AppError::InvalidPath);
        }
        let real = dunce::canonicalize(&path)?;
        if !is_local(&real) {
            return Err(AppError::InvalidPath);
        }
        show_in_file_manager(&real, true)?;
        Ok(())
    })
    .await
}

/// Accepts only absolute http(s) URLs and returns them normalized, so the OS
/// handler never sees a file path, a custom scheme or a command-line switch.
pub fn web_url(raw: &str) -> AppResult<String> {
    if raw.len() > MAX_URL_LEN {
        return Err(AppError::InvalidUrl);
    }
    let url = Url::parse(raw.trim()).map_err(|_| AppError::InvalidUrl)?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() {
        return Err(AppError::InvalidUrl);
    }
    Ok(url.into())
}

/// Opens a web link in the user's default browser.
#[tauri::command]
pub async fn open_url(url: String) -> AppResult<()> {
    let url = web_url(&url)?;
    blocking(move || launch(&url)).await
}

#[cfg(windows)]
fn launch(url: &str) -> AppResult<()> {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let wide = |s: &str| {
        s.encode_utf16()
            .chain(std::iter::once(0))
            .collect::<Vec<u16>>()
    };
    let (verb, file) = (wide("open"), wide(url));
    // SAFETY: both strings are NUL-terminated and outlive the call; the optional
    // window, parameters and directory arguments may be null.
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            verb.as_ptr(),
            file.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            SW_SHOWNORMAL,
        )
    };
    // ShellExecuteW reports success with a value above 32.
    if result as isize > 32 {
        Ok(())
    } else {
        Err(AppError::OpenFailed)
    }
}

#[cfg(not(windows))]
fn launch(url: &str) -> AppResult<()> {
    use std::process::{Command, Stdio};

    let program = if cfg!(target_os = "macos") {
        "open"
    } else {
        "xdg-open"
    };
    let mut child = Command::new(program)
        .arg(url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| AppError::OpenFailed)?;
    std::thread::spawn(move || {
        let _ = child.wait();
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_workspace_and_outside_paths() {
        let outer = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(outer.path()).unwrap().join("ws");
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(root.join("src/main.ts"), "").unwrap();
        std::fs::write(root.parent().unwrap().join("notes.txt"), "").unwrap();

        assert_eq!(
            resolve(Some(&root), &root, "src/main.ts"),
            Some(ResolvedPath::Workspace {
                path: "src/main.ts".into(),
                directory: false
            })
        );
        assert_eq!(
            resolve(Some(&root), &root.join("src"), "./main.ts"),
            Some(ResolvedPath::Workspace {
                path: "src/main.ts".into(),
                directory: false
            })
        );
        let absolute = root.join("src").display().to_string();
        assert_eq!(
            resolve(Some(&root), &root, &absolute),
            Some(ResolvedPath::Workspace {
                path: "src".into(),
                directory: true
            })
        );
        assert!(matches!(
            resolve(Some(&root), &root, "../notes.txt"),
            Some(ResolvedPath::External {
                directory: false,
                ..
            })
        ));
        assert_eq!(resolve(Some(&root), &root, "missing.ts"), None);
        assert_eq!(
            resolve(Some(&root), &root, "\\\\server\\share\\x.txt"),
            None
        );
        assert_eq!(resolve(Some(&root), &root, "//server/share/x.txt"), None);
    }

    #[test]
    fn accepts_web_links() {
        assert_eq!(
            web_url("http://localhost:3000/").unwrap(),
            "http://localhost:3000/"
        );
        assert_eq!(
            web_url("https://example.com/a b").unwrap(),
            "https://example.com/a%20b"
        );
    }

    #[test]
    fn refuses_everything_else() {
        for raw in [
            "file:///C:/Windows/System32/calc.exe",
            "C:\\Windows\\System32\\calc.exe",
            "javascript:alert(1)",
            "ms-settings:privacy",
            "vscode://open",
            "http://",
            "",
        ] {
            assert!(matches!(web_url(raw), Err(AppError::InvalidUrl)), "{raw}");
        }
        let long = format!("https://example.com/{}", "a".repeat(MAX_URL_LEN));
        assert!(matches!(web_url(&long), Err(AppError::InvalidUrl)));
    }
}
