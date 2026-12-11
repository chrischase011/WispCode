//! Git actions the person starts: stage, unstage, discard, commit, and reading a
//! file's committed or staged text for diffs. Each runs only in trusted folders.

use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

use tauri::State;

use super::{run, run_with, tidy, RunError, TIMEOUT};
use crate::error::{blocking, AppError, AppResult};
use crate::workspace::{TrustStore, Workspace, WorkspaceState};

const MAX_PATHS: usize = 5000;
const MAX_MESSAGE: usize = 64 * 1024;
/// Commit hooks can take a while; staging and reading should not.
const COMMIT_TIMEOUT: Duration = Duration::from_secs(120);
const MAX_SHOW_BYTES: usize = 8 * 1024 * 1024;

fn trusted(state: &WorkspaceState, trust: &TrustStore) -> AppResult<Arc<Workspace>> {
    let ws = state.get()?;
    if !trust.is_trusted(ws.root()) {
        return Err(AppError::Restricted);
    }
    Ok(ws)
}

/// Workspace-relative paths with `/` separators, checked so none leaves the folder.
pub(crate) fn pathspecs(paths: &[String]) -> AppResult<Vec<String>> {
    if paths.is_empty() || paths.len() > MAX_PATHS {
        return Err(AppError::InvalidPath);
    }
    paths
        .iter()
        .map(|path| {
            let path = path.trim_end_matches('/');
            let valid = !path.is_empty()
                && !path.contains('\0')
                && !path.contains('\\')
                && !path.starts_with('/')
                && path
                    .split('/')
                    .all(|part| !part.is_empty() && part != "." && part != "..");
            if valid {
                Ok(format!("./{path}"))
            } else {
                Err(AppError::InvalidPath)
            }
        })
        .collect()
}

fn failure(err: RunError, root: &Path) -> AppError {
    match err {
        RunError::Missing => {
            AppError::GitFailed("Git is not installed, or it is not on your PATH.".into())
        }
        RunError::TimedOut => AppError::GitFailed("Git took too long to respond.".into()),
        RunError::Exit(stderr) => AppError::GitFailed(tidy(&stderr, root)),
    }
}

fn with_paths<'a>(args: &[&'a str], specs: &'a [String]) -> Vec<&'a str> {
    let mut all = args.to_vec();
    all.push("--");
    all.extend(specs.iter().map(String::as_str));
    all
}

fn has_head(root: &Path) -> bool {
    run(root, &["rev-parse", "--verify", "--quiet", "HEAD"]).is_ok()
}

pub(crate) fn stage(root: &Path, specs: &[String]) -> AppResult<()> {
    run(root, &with_paths(&["add", "--all"], specs))
        .map(drop)
        .map_err(|e| failure(e, root))
}

pub(crate) fn unstage(root: &Path, specs: &[String]) -> AppResult<()> {
    // Before the first commit there is no HEAD to restore from; dropping from the index is the same.
    let args: &[&str] = if has_head(root) {
        &["restore", "--staged"]
    } else {
        &["rm", "--cached", "-r", "--quiet"]
    };
    run(root, &with_paths(args, specs))
        .map(drop)
        .map_err(|e| failure(e, root))
}

/// Puts tracked files back to their staged state. Untracked files are not touched.
pub(crate) fn discard(root: &Path, specs: &[String]) -> AppResult<()> {
    run(root, &with_paths(&["restore", "--worktree"], specs))
        .map(drop)
        .map_err(|e| failure(e, root))
}

pub(crate) fn commit(root: &Path, message: &str, amend: bool) -> AppResult<String> {
    let message = message.trim();
    if message.is_empty() {
        return Err(AppError::GitFailed("Write a commit message first.".into()));
    }
    if message.len() > MAX_MESSAGE {
        return Err(AppError::TooLarge {
            size: message.len() as u64,
            limit: MAX_MESSAGE as u64,
        });
    }
    let mut args = vec!["commit", "--quiet", "--file=-"];
    if amend {
        args.push("--amend");
    }
    run_with(root, &args, Some(message.as_bytes()), COMMIT_TIMEOUT)
        .map_err(|e| failure(e, root))?;
    let id = run(root, &["rev-parse", "--short", "HEAD"]).map_err(|e| failure(e, root))?;
    Ok(String::from_utf8_lossy(&id).trim().to_owned())
}

/// The file's text in HEAD or in the index; None when it is not there.
pub(crate) fn show(root: &Path, spec: &str, staged_side: bool) -> AppResult<Option<String>> {
    let object = if staged_side {
        format!(":{spec}")
    } else {
        format!("HEAD:{spec}")
    };
    match run_with(root, &["cat-file", "blob", &object], None, TIMEOUT) {
        Ok(bytes) => {
            if bytes.len() > MAX_SHOW_BYTES {
                return Err(AppError::TooLarge {
                    size: bytes.len() as u64,
                    limit: MAX_SHOW_BYTES as u64,
                });
            }
            if bytes.iter().take(8000).any(|&b| b == 0) {
                return Err(AppError::Binary);
            }
            String::from_utf8(bytes)
                .map(Some)
                .map_err(|_| AppError::Encoding)
        }
        Err(RunError::Exit(stderr))
            if stderr.contains("does not exist")
                || stderr.contains("exists on disk, but not in")
                || stderr.contains("invalid object name") =>
        {
            Ok(None)
        }
        Err(err) => Err(failure(err, root)),
    }
}

#[tauri::command]
pub async fn git_stage(
    paths: Vec<String>,
    state: State<'_, WorkspaceState>,
    trust: State<'_, TrustStore>,
) -> AppResult<()> {
    let ws = trusted(&state, &trust)?;
    let specs = pathspecs(&paths)?;
    blocking(move || stage(ws.root(), &specs)).await
}

#[tauri::command]
pub async fn git_unstage(
    paths: Vec<String>,
    state: State<'_, WorkspaceState>,
    trust: State<'_, TrustStore>,
) -> AppResult<()> {
    let ws = trusted(&state, &trust)?;
    let specs = pathspecs(&paths)?;
    blocking(move || unstage(ws.root(), &specs)).await
}

#[tauri::command]
pub async fn git_discard(
    paths: Vec<String>,
    state: State<'_, WorkspaceState>,
    trust: State<'_, TrustStore>,
) -> AppResult<()> {
    let ws = trusted(&state, &trust)?;
    let specs = pathspecs(&paths)?;
    blocking(move || discard(ws.root(), &specs)).await
}

#[tauri::command]
pub async fn git_commit(
    message: String,
    amend: bool,
    state: State<'_, WorkspaceState>,
    trust: State<'_, TrustStore>,
) -> AppResult<String> {
    let ws = trusted(&state, &trust)?;
    blocking(move || commit(ws.root(), &message, amend)).await
}

/// `revision` is `head` for the last commit or `index` for the staged version.
#[tauri::command]
pub async fn git_show(
    path: String,
    revision: String,
    state: State<'_, WorkspaceState>,
    trust: State<'_, TrustStore>,
) -> AppResult<Option<String>> {
    let ws = trusted(&state, &trust)?;
    let spec = pathspecs(&[path])?.remove(0);
    let staged_side = match revision.as_str() {
        "index" => true,
        "head" => false,
        _ => return Err(AppError::InvalidPath),
    };
    blocking(move || show(ws.root(), &spec, staged_side)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::process::Command;

    fn git_available() -> bool {
        Command::new("git").arg("--version").output().is_ok()
    }

    fn repo() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        for args in [
            &["init", "--quiet"][..],
            &["config", "user.name", "Test"],
            &["config", "user.email", "test@example.com"],
            &["config", "core.autocrlf", "false"],
            &["config", "commit.gpgsign", "false"],
        ] {
            run(root, args).ok().unwrap();
        }
        dir
    }

    #[test]
    fn rejects_paths_that_leave_the_folder() {
        for bad in [
            "",
            "/etc/passwd",
            "../x",
            "a/../../b",
            "a//b",
            "a\\b",
            "./a",
        ] {
            assert!(pathspecs(&[bad.to_owned()]).is_err(), "{bad}");
        }
        assert!(pathspecs(&[]).is_err());
        assert_eq!(
            pathspecs(&["src/a.ts".into(), "new folder/".into()]).unwrap(),
            vec!["./src/a.ts", "./new folder"]
        );
    }

    #[test]
    fn stages_commits_and_reads_versions() {
        if !git_available() {
            return;
        }
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("a.txt"), "one\n").unwrap();
        fs::write(root.join("[a].txt"), "literal\n").unwrap();
        let a = pathspecs(&["a.txt".into()]).unwrap();

        stage(root, &a).unwrap();
        assert_eq!(show(root, &a[0], true).unwrap().as_deref(), Some("one\n"));
        assert_eq!(show(root, &a[0], false).unwrap(), None);
        // Literal pathspecs: `[a].txt` names that file only, not the glob matching a.txt.
        let bracket = pathspecs(&["[a].txt".into()]).unwrap();
        unstage(root, &a).unwrap();
        stage(root, &bracket).unwrap();
        assert_eq!(show(root, &a[0], true).unwrap(), None);
        assert_eq!(
            show(root, &bracket[0], true).unwrap().as_deref(),
            Some("literal\n")
        );
        unstage(root, &bracket).unwrap();
        assert_eq!(show(root, &bracket[0], true).unwrap(), None);
        assert_eq!(show(root, &a[0], true).unwrap(), None);
        stage(root, &a).unwrap();

        assert!(commit(root, "   ", false).is_err());
        let id = commit(root, "First commit", false).unwrap();
        assert!(!id.is_empty());
        assert_eq!(show(root, &a[0], false).unwrap().as_deref(), Some("one\n"));

        fs::write(root.join("a.txt"), "two\n").unwrap();
        stage(root, &a).unwrap();
        fs::write(root.join("a.txt"), "three\n").unwrap();
        discard(root, &a).unwrap();
        assert_eq!(fs::read_to_string(root.join("a.txt")).unwrap(), "two\n");
        unstage(root, &a).unwrap();
        assert_eq!(show(root, &a[0], true).unwrap().as_deref(), Some("one\n"));
    }

    #[test]
    fn reports_binary_files() {
        if !git_available() {
            return;
        }
        let dir = repo();
        let root = dir.path();
        fs::write(root.join("b.bin"), [0u8, 1, 2]).unwrap();
        let b = pathspecs(&["b.bin".into()]).unwrap();
        stage(root, &b).unwrap();
        assert!(matches!(show(root, &b[0], true), Err(AppError::Binary)));
    }
}
