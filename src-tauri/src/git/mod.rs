//! Read-only Git status through the git command line.
//!
//! Git can run programs named in a repository's own config (`core.fsmonitor`,
//! clean filters), so it only runs in trusted folders, with fsmonitor forced off.

use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::State;

use crate::error::{blocking, AppResult};
use crate::workspace::{TrustStore, WorkspaceState};

const TIMEOUT: Duration = Duration::from_secs(10);
const MAX_OUTPUT: u64 = 16 * 1024 * 1024;
const MAX_FILES: usize = 5000;

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GitFile {
    /// Workspace-relative path with `/` separators.
    path: String,
    /// Porcelain status letters: `index` for staged changes, `worktree` for unstaged.
    index: char,
    worktree: char,
    /// The old path of a rename or copy, when it is inside the workspace.
    original: Option<String>,
}

#[derive(Debug, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Repository {
    /// None when HEAD is detached.
    branch: Option<String>,
    /// Short commit id; None before the first commit.
    commit: Option<String>,
    upstream: Option<String>,
    ahead: u32,
    behind: u32,
    files: Vec<GitFile>,
    truncated: bool,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum GitStatus {
    /// The folder is not trusted, so git was not run.
    Restricted,
    /// No git executable was found.
    Unavailable,
    NotRepository,
    Ready(Repository),
    Failed {
        message: String,
    },
}

pub mod ops;

enum RunError {
    Missing,
    TimedOut,
    Exit(String),
}

fn run(root: &Path, args: &[&str]) -> Result<Vec<u8>, RunError> {
    run_with(root, args, None, TIMEOUT)
}

/// Runs git with optional standard input. Pathspecs are always literal, so a path
/// such as `:(top)x` or `*.rs` names only that file.
fn run_with(
    root: &Path,
    args: &[&str],
    input: Option<&[u8]>,
    timeout: Duration,
) -> Result<Vec<u8>, RunError> {
    let mut command = Command::new("git");
    command
        .args([
            "-c",
            "core.fsmonitor=false",
            "-c",
            "core.quotepath=false",
            "--no-optional-locks",
        ])
        .args(args)
        .current_dir(root)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_LITERAL_PATHSPECS", "1")
        .stdin(if input.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = command.spawn().map_err(|err| match err.kind() {
        std::io::ErrorKind::NotFound => RunError::Missing,
        _ => RunError::Exit("git could not be started.".into()),
    })?;
    let (Some(mut stdout), Some(mut stderr)) = (child.stdout.take(), child.stderr.take()) else {
        let _ = child.kill();
        let _ = child.wait();
        return Err(RunError::Exit("git could not be started.".into()));
    };
    if let (Some(bytes), Some(mut stdin)) = (input, child.stdin.take()) {
        let bytes = bytes.to_vec();
        // Written on its own thread so a full pipe cannot block the output readers.
        std::thread::spawn(move || {
            let _ = stdin.write_all(&bytes);
        });
    }
    let out = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stdout.by_ref().take(MAX_OUTPUT).read_to_end(&mut buf);
        // Keep draining so git never blocks on a full pipe.
        let _ = std::io::copy(&mut stdout, &mut std::io::sink());
        buf
    });
    let err = std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stderr.by_ref().take(4096).read_to_end(&mut buf);
        let _ = std::io::copy(&mut stderr, &mut std::io::sink());
        buf
    });
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() < timeout => {
                std::thread::sleep(Duration::from_millis(10))
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(RunError::TimedOut);
            }
        }
    };
    let stdout = out.join().unwrap_or_default();
    let stderr = err.join().unwrap_or_default();
    if status.success() {
        Ok(stdout)
    } else {
        Err(RunError::Exit(
            String::from_utf8_lossy(&stderr).into_owned(),
        ))
    }
}

/// First line of git's error, with the folder's absolute path removed.
fn tidy(stderr: &str, root: &Path) -> String {
    let line = stderr
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("git reported an error.");
    let line = line.strip_prefix("fatal: ").unwrap_or(line);
    let root = root.to_string_lossy();
    line.replace(root.as_ref(), "this folder")
        .replace(&root.replace('\\', "/"), "this folder")
}

/// Parses `git status --porcelain=v2 --branch -z`. `prefix` is the workspace's
/// path inside the repository (from `git rev-parse --show-prefix`), ending in `/` or empty.
pub fn parse_status(output: &[u8], prefix: &str) -> Repository {
    let text = String::from_utf8_lossy(output);
    let mut fields = text.split('\0');
    let mut repo = Repository::default();
    let inside = |path: &str| -> Option<String> {
        path.strip_prefix(prefix)
            .filter(|p| !p.is_empty())
            .map(str::to_owned)
    };

    while let Some(entry) = fields.next() {
        if entry.is_empty() {
            continue;
        }
        if let Some(header) = entry.strip_prefix("# ") {
            let (key, value) = header.split_once(' ').unwrap_or((header, ""));
            match key {
                "branch.oid" if value != "(initial)" => {
                    repo.commit = Some(value.chars().take(8).collect())
                }
                "branch.head" if value != "(detached)" => repo.branch = Some(value.to_owned()),
                "branch.upstream" => repo.upstream = Some(value.to_owned()),
                "branch.ab" => {
                    for part in value.split(' ') {
                        if let Some(n) = part.strip_prefix('+') {
                            repo.ahead = n.parse().unwrap_or(0);
                        } else if let Some(n) = part.strip_prefix('-') {
                            repo.behind = n.parse().unwrap_or(0);
                        }
                    }
                }
                _ => {}
            }
            continue;
        }
        let kind = entry.chars().next().unwrap_or(' ');
        // Ordinary (1), rename/copy (2), unmerged (u) entries: fixed fields, then the path.
        let (xy, path, original) = match kind {
            '1' => (entry.get(2..4), entry.splitn(9, ' ').nth(8), None),
            '2' => {
                let path = entry.splitn(10, ' ').nth(9);
                (entry.get(2..4), path, fields.next())
            }
            'u' => (entry.get(2..4), entry.splitn(11, ' ').nth(10), None),
            '?' => (Some("??"), entry.get(2..), None),
            _ => continue,
        };
        let (Some(xy), Some(path)) = (xy, path) else {
            continue;
        };
        let Some(path) = inside(path) else { continue };
        if repo.files.len() >= MAX_FILES {
            repo.truncated = true;
            continue;
        }
        let mut letters = xy.chars();
        repo.files.push(GitFile {
            path,
            index: letters.next().unwrap_or('.'),
            worktree: letters.next().unwrap_or('.'),
            original: original.and_then(inside),
        });
    }
    repo
}

fn status_of(root: &Path) -> GitStatus {
    let prefix = match run(root, &["rev-parse", "--show-prefix"]) {
        Ok(out) => String::from_utf8_lossy(&out).trim().to_owned(),
        Err(RunError::Missing) => return GitStatus::Unavailable,
        Err(RunError::TimedOut) => {
            return GitStatus::Failed {
                message: "git took too long to respond.".into(),
            }
        }
        Err(RunError::Exit(stderr)) if stderr.contains("not a git repository") => {
            return GitStatus::NotRepository
        }
        Err(RunError::Exit(stderr)) => {
            return GitStatus::Failed {
                message: tidy(&stderr, root),
            }
        }
    };
    match run(
        root,
        &[
            "status",
            "--porcelain=v2",
            "--branch",
            "-z",
            "--untracked-files=normal",
        ],
    ) {
        Ok(out) => GitStatus::Ready(parse_status(&out, &prefix)),
        Err(RunError::Missing) => GitStatus::Unavailable,
        Err(RunError::TimedOut) => GitStatus::Failed {
            message: "git status took too long to respond.".into(),
        },
        Err(RunError::Exit(stderr)) => GitStatus::Failed {
            message: tidy(&stderr, root),
        },
    }
}

/// Branch and changed files of the open folder's repository.
#[tauri::command]
pub async fn git_status(
    state: State<'_, WorkspaceState>,
    trust: State<'_, TrustStore>,
) -> AppResult<GitStatus> {
    let ws = state.get()?;
    if !trust.is_trusted(ws.root()) {
        return Ok(GitStatus::Restricted);
    }
    blocking(move || Ok(status_of(ws.root()))).await
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = concat!(
        "# branch.oid 1234567890abcdef\0",
        "# branch.head main\0",
        "# branch.upstream origin/main\0",
        "# branch.ab +2 -1\0",
        "1 .M N... 100644 100644 100644 aaa bbb app/src/main.ts\0",
        "1 A. N... 000000 100644 100644 000 ccc app/new file.ts\0",
        "2 R. N... 100644 100644 100644 ddd eee R100 app/renamed.ts\0app/old.ts\0",
        "u UU N... 100644 100644 100644 100644 f1 f2 f3 app/conflict.rs\0",
        "? app/untracked/\0",
        "? outside.txt\0",
    );

    #[test]
    fn parses_branch_headers() {
        let repo = parse_status(SAMPLE.as_bytes(), "app/");
        assert_eq!(repo.branch.as_deref(), Some("main"));
        assert_eq!(repo.commit.as_deref(), Some("12345678"));
        assert_eq!(repo.upstream.as_deref(), Some("origin/main"));
        assert_eq!((repo.ahead, repo.behind), (2, 1));
    }

    #[test]
    fn keeps_only_files_inside_the_workspace() {
        let repo = parse_status(SAMPLE.as_bytes(), "app/");
        let paths: Vec<_> = repo.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(
            paths,
            [
                "src/main.ts",
                "new file.ts",
                "renamed.ts",
                "conflict.rs",
                "untracked/"
            ]
        );
    }

    #[test]
    fn reads_status_letters_and_renames() {
        let repo = parse_status(SAMPLE.as_bytes(), "app/");
        assert_eq!((repo.files[0].index, repo.files[0].worktree), ('.', 'M'));
        assert_eq!((repo.files[1].index, repo.files[1].worktree), ('A', '.'));
        assert_eq!(repo.files[2].original.as_deref(), Some("old.ts"));
        assert_eq!((repo.files[3].index, repo.files[3].worktree), ('U', 'U'));
        assert_eq!((repo.files[4].index, repo.files[4].worktree), ('?', '?'));
    }

    #[test]
    fn handles_detached_head_and_first_commit() {
        let repo = parse_status(b"# branch.oid (initial)\0# branch.head (detached)\0", "");
        assert_eq!(repo.branch, None);
        assert_eq!(repo.commit, None);
    }

    #[test]
    fn removes_the_folder_path_from_errors() {
        let root = Path::new("/home/me/project");
        assert_eq!(
            tidy(
                "fatal: detected dubious ownership in repository at '/home/me/project'\n",
                root
            ),
            "detected dubious ownership in repository at 'this folder'"
        );
    }

    #[test]
    fn reports_a_plain_folder_as_not_a_repository() {
        let dir = tempfile::tempdir().unwrap();
        let status = status_of(dir.path());
        assert!(
            matches!(status, GitStatus::NotRepository | GitStatus::Unavailable),
            "{status:?}"
        );
    }
}
