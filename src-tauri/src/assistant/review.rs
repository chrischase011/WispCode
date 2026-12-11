//! File changes and commands an assistant proposes wait here for the person's
//! decision. An accepted file change keeps its text before and after, so it can be
//! undone while the file still holds exactly what was accepted.

use std::collections::{HashMap, VecDeque};
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, SyncSender};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;

use crate::error::{AppError, AppResult};
use crate::filesystem::{read_text, trash_entry, write_text};
use crate::workspace::Workspace;

/// Larger files are refused: a change nobody can review is not offered.
pub const MAX_REVIEW_BYTES: u64 = 2 * 1024 * 1024;
/// An unanswered proposal is declined after this long.
pub const DECISION_TIMEOUT: Duration = Duration::from_secs(30 * 60);
/// Accepted changes remembered for undo; older ones are forgotten.
const MAX_KEPT: usize = 100;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ProposedFile {
    /// Folder-relative, with `/` separators.
    pub path: String,
    /// None for a new file.
    pub before: Option<String>,
    /// The expected result; None when only the provider's patch is known.
    pub after: Option<String>,
    /// A unified diff from the provider.
    pub patch: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Proposal {
    Files {
        files: Vec<ProposedFile>,
        /// Always asks, even with auto-approve on, because it cannot be previewed.
        risky: bool,
    },
    #[serde(rename_all = "camelCase")]
    Command {
        command: String,
        reason: Option<String>,
        /// Asks for more than the sandbox allows, such as network access.
        risky: bool,
    },
}

/// One file as it was when the change was proposed, and as it should be after.
#[derive(Debug, Clone, PartialEq)]
pub struct Snapshot {
    pub path: String,
    pub before: Option<String>,
    pub bom: bool,
    pub after: Option<String>,
}

struct Waiting {
    run: u64,
    answer: SyncSender<bool>,
    files: Vec<Snapshot>,
}

struct Accepted {
    id: u64,
    root: PathBuf,
    files: Vec<Snapshot>,
}

pub struct Reviews {
    next: AtomicU64,
    waiting: Mutex<HashMap<u64, Waiting>>,
    accepted: Mutex<VecDeque<Accepted>>,
}

impl Default for Reviews {
    fn default() -> Self {
        Self {
            next: AtomicU64::new(1),
            waiting: Mutex::new(HashMap::new()),
            accepted: Mutex::new(VecDeque::new()),
        }
    }
}

impl Reviews {
    /// Registers a proposal; the receiver yields the decision.
    pub fn ask(&self, run: u64, files: Vec<Snapshot>) -> (u64, Receiver<bool>) {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (answer, decision) = mpsc::sync_channel(1);
        if let Ok(mut waiting) = self.waiting.lock() {
            waiting.insert(id, Waiting { run, answer, files });
        }
        (id, decision)
    }

    /// Waits for the decision; no answer in time, or a stopped run, declines.
    pub fn wait(&self, id: u64, decision: &Receiver<bool>) -> bool {
        let accepted = decision.recv_timeout(DECISION_TIMEOUT).unwrap_or(false);
        if let Ok(mut waiting) = self.waiting.lock() {
            waiting.remove(&id);
        }
        accepted
    }

    /// Returns false when the proposal is no longer waiting.
    pub fn decide(&self, id: u64, accept: bool, root: &Path) -> bool {
        let Some(waiting) = self.waiting.lock().ok().and_then(|mut w| w.remove(&id)) else {
            return false;
        };
        if accept && !waiting.files.is_empty() {
            if let Ok(mut kept) = self.accepted.lock() {
                if kept.len() == MAX_KEPT {
                    kept.pop_front();
                }
                kept.push_back(Accepted {
                    id,
                    root: root.to_path_buf(),
                    files: waiting.files,
                });
            }
        }
        waiting.answer.send(accept).is_ok()
    }

    /// Declines everything a run still waits for.
    pub fn cancel_run(&self, run: u64) {
        let Ok(mut waiting) = self.waiting.lock() else {
            return;
        };
        let ids: Vec<u64> = waiting
            .iter()
            .filter(|(_, w)| w.run == run)
            .map(|(id, _)| *id)
            .collect();
        for id in ids {
            if let Some(w) = waiting.remove(&id) {
                let _ = w.answer.send(false);
            }
        }
    }

    /// Records what an accepted change actually wrote, once the provider has applied it.
    pub fn record_after(&self, id: u64, root: &Path) {
        let Ok(mut kept) = self.accepted.lock() else {
            return;
        };
        if let Some(change) = kept.iter_mut().find(|c| c.id == id) {
            for file in &mut change.files {
                file.after = read_snapshot(root, &file.path).map(|(text, _)| text);
            }
        }
    }

    /// Puts the files back as they were, if each still holds what was accepted.
    pub fn undo(&self, id: u64, ws: &Workspace) -> AppResult<()> {
        let mut kept = self.accepted.lock().map_err(|_| AppError::Internal)?;
        let index = kept
            .iter()
            .position(|c| c.id == id)
            .ok_or(AppError::NotFound)?;
        let change = &kept[index];
        if change.root != ws.root() {
            return Err(AppError::NotFound);
        }
        for file in &change.files {
            let current = read_snapshot(ws.root(), &file.path).map(|(text, _)| text);
            if !same_text(current.as_deref(), file.after.as_deref()) {
                return Err(AppError::Conflict);
            }
        }
        for file in &change.files {
            match &file.before {
                Some(text) => {
                    write_text(&ws.resolve_for_write(&file.path)?, text, file.bom, None)?;
                }
                None => {
                    if ws.resolve_existing(&file.path).is_ok() {
                        trash_entry(ws, &file.path, None)?;
                    }
                }
            }
        }
        kept.remove(index);
        Ok(())
    }
}

/// Compares file text ignoring line-ending style, which providers may normalize.
fn same_text(a: Option<&str>, b: Option<&str>) -> bool {
    match (a, b) {
        (Some(a), Some(b)) => a.replace("\r\n", "\n") == b.replace("\r\n", "\n"),
        (None, None) => true,
        _ => false,
    }
}

/// Reads a folder file as text, or None when it does not exist.
fn read_snapshot(root: &Path, path: &str) -> Option<(String, bool)> {
    let full = root.join(path);
    let file = read_text(&full).ok()?;
    Some((file.content().to_owned(), file.bom()))
}

/// Resolves a path the provider named, absolute or folder-relative, to a
/// folder-relative path. The nearest existing ancestor is resolved through any
/// links and must be inside the folder.
pub fn relative_in(root: &Path, raw: &str) -> Option<(PathBuf, String)> {
    let given = Path::new(raw);
    let full = if given.is_absolute() {
        given.to_path_buf()
    } else {
        root.join(given)
    };
    if full
        .components()
        .any(|c| matches!(c, Component::ParentDir | Component::CurDir))
    {
        return None;
    }
    let mut existing = full.as_path();
    while !existing.exists() {
        existing = existing.parent()?;
    }
    let real = dunce::canonicalize(existing).ok()?;
    let rest = full.strip_prefix(existing).ok()?;
    // Joining an empty rest would add a trailing separator.
    let resolved = if rest.as_os_str().is_empty() {
        real
    } else {
        real.join(rest)
    };
    let relative = resolved.strip_prefix(root).ok()?;
    if relative.as_os_str().is_empty() {
        return None;
    }
    let text = relative.to_str()?.replace('\\', "/");
    Some((resolved, text))
}

/// The file's current text, for a proposal. Err holds a reason for the assistant.
pub fn current_text(full: &Path) -> Result<Option<(String, bool)>, String> {
    match fs::metadata(full) {
        Ok(meta) if meta.is_dir() => Err("That path is a folder.".into()),
        Ok(meta) if meta.len() > MAX_REVIEW_BYTES => {
            Err("The file is too large to review in WispCode.".into())
        }
        Ok(_) => read_text(full)
            .map(|f| Some((f.content().to_owned(), f.bom())))
            .map_err(|_| "Only UTF-8 text files can be changed here.".into()),
        Err(err) if err.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(_) => Err("The file could not be read.".into()),
    }
}

/// Applies a Claude Code `Edit` to `before`, keeping the file's line endings.
pub fn apply_edit(before: &str, old: &str, new: &str, all: bool) -> Result<String, String> {
    let crlf = before.contains("\r\n");
    let text = before.replace("\r\n", "\n");
    let old = old.replace("\r\n", "\n");
    let new = new.replace("\r\n", "\n");
    if old.is_empty() {
        return Err("The text to replace is empty.".into());
    }
    match text.matches(old.as_str()).count() {
        0 => return Err("The text to replace was not found in the file.".into()),
        n if n > 1 && !all => {
            return Err("The text to replace appears more than once in the file.".into())
        }
        _ => {}
    }
    let out = if all {
        text.replace(old.as_str(), &new)
    } else {
        text.replacen(old.as_str(), &new, 1)
    };
    Ok(if crlf { out.replace('\n', "\r\n") } else { out })
}

/// Builds the proposal for a Claude Code `Edit` or `Write` call.
pub fn claude_change(
    root: &Path,
    tool: &str,
    input: &serde_json::Value,
) -> Result<(ProposedFile, Snapshot), String> {
    let raw = input["file_path"]
        .as_str()
        .ok_or("The file path is missing.")?;
    let (full, path) =
        relative_in(root, raw).ok_or("Only files inside the open folder can be changed.")?;
    let current = current_text(&full)?;
    let (before, bom) = match current {
        Some((text, bom)) => (Some(text), bom),
        None => (None, false),
    };
    let after = match tool {
        "Write" => input["content"]
            .as_str()
            .ok_or("The new file content is missing.")?
            .to_owned(),
        "Edit" => {
            let old = input["old_string"].as_str().unwrap_or_default();
            let new = input["new_string"].as_str().unwrap_or_default();
            let all = input["replace_all"].as_bool().unwrap_or(false);
            match &before {
                Some(text) => apply_edit(text, old, new, all)?,
                None if old.is_empty() => new.to_owned(),
                None => return Err("The file does not exist.".into()),
            }
        }
        _ => return Err(format!("{tool} is not allowed.")),
    };
    if after.len() as u64 > MAX_REVIEW_BYTES {
        return Err("The new content is too large to review in WispCode.".into());
    }
    Ok((
        ProposedFile {
            path: path.clone(),
            before: before.clone(),
            after: Some(after.clone()),
            patch: None,
        },
        Snapshot {
            path,
            before,
            bom,
            after: Some(after),
        },
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn applies_edits_like_claude_code() {
        assert_eq!(apply_edit("a b a", "b", "c", false).unwrap(), "a c a");
        assert!(apply_edit("a b a", "a", "c", false).is_err());
        assert_eq!(apply_edit("a b a", "a", "c", true).unwrap(), "c b c");
        assert!(apply_edit("abc", "x", "y", false).is_err());
        assert_eq!(
            apply_edit("one\r\ntwo\r\n", "one\ntwo", "1\n2", false).unwrap(),
            "1\r\n2\r\n"
        );
    }

    #[test]
    fn keeps_paths_inside_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        fs::create_dir_all(root.join("src")).unwrap();
        let (_, rel) = relative_in(&root, root.join("src/new/a.ts").to_str().unwrap()).unwrap();
        assert_eq!(rel, "src/new/a.ts");
        assert_eq!(relative_in(&root, "src/b.ts").unwrap().1, "src/b.ts");
        assert!(relative_in(&root, "../outside.txt").is_none());
        assert!(relative_in(
            &root,
            root.parent().unwrap().join("x.txt").to_str().unwrap()
        )
        .is_none());
        assert!(relative_in(&root, root.to_str().unwrap()).is_none());
    }

    #[test]
    fn proposes_and_undoes_a_change() {
        let dir = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        fs::write(root.join("a.txt"), "hello world\n").unwrap();
        let ws = Workspace::open(&root).unwrap();
        let input =
            json!({"file_path": root.join("a.txt"), "old_string": "world", "new_string": "there"});
        let (file, snapshot) = claude_change(&root, "Edit", &input).unwrap();
        assert_eq!(file.path, "a.txt");
        assert_eq!(file.after.as_deref(), Some("hello there\n"));

        let reviews = Reviews::default();
        let (id, decision) = reviews.ask(1, vec![snapshot]);
        assert!(reviews.decide(id, true, &root));
        assert!(decision.recv().unwrap());

        // Not applied yet: the file does not hold the accepted text, so undo refuses.
        assert!(matches!(reviews.undo(id, &ws), Err(AppError::Conflict)));
        fs::write(root.join("a.txt"), "hello there\n").unwrap();
        reviews.undo(id, &ws).unwrap();
        assert_eq!(
            fs::read_to_string(root.join("a.txt")).unwrap(),
            "hello world\n"
        );
        assert!(matches!(reviews.undo(id, &ws), Err(AppError::NotFound)));
    }

    #[test]
    fn declines_what_a_stopped_run_waited_for() {
        let reviews = Reviews::default();
        let (id, decision) = reviews.ask(7, Vec::new());
        reviews.cancel_run(7);
        assert!(!reviews.wait(id, &decision));
        assert!(!reviews.decide(id, true, Path::new("/")));
    }

    #[test]
    fn refuses_unreadable_or_outside_changes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        assert!(claude_change(
            &root,
            "Write",
            &json!({"file_path": "../x", "content": "x"})
        )
        .is_err());
        assert!(claude_change(&root, "Bash", &json!({"file_path": "a", "command": "x"})).is_err());
        let (file, _) = claude_change(
            &root,
            "Write",
            &json!({"file_path": "new.txt", "content": "x"}),
        )
        .unwrap();
        assert_eq!(file.before, None);
    }
}
