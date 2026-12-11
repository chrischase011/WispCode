//! Optional AI assistants, run through their official command-line tools (Claude Code
//! and Codex) that the person installs and signs in to themselves. WispCode never sees
//! their credentials. Each message runs the tool once with all of its tools turned off,
//! from an empty folder WispCode owns, so project hooks, settings and instruction files
//! are not loaded and the only workspace content sent is what the person attached.

pub mod events;

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::State;

use crate::error::{AppError, AppResult};
use crate::lsp::find_program;
use crate::terminal::tree::ProcessTree;
use crate::workspace::{TrustStore, WorkspaceState};
use events::AssistantEvent;

const MAX_PROMPT_BYTES: usize = 1024 * 1024;
const MAX_LINE_BYTES: u64 = 8 * 1024 * 1024;
const MAX_STDERR_BYTES: usize = 8 * 1024;
const MAX_RUNS: usize = 4;
const INSTRUCTIONS: &str = "You are answering inside the WispCode code editor. You have no tools and cannot read or change files; the person pastes any files you need into the message. When you suggest code changes, show them as complete code blocks with the file path.";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Provider {
    Claude,
    Codex,
}

impl Provider {
    const ALL: [Provider; 2] = [Provider::Claude, Provider::Codex];

    fn program(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
        }
    }

    /// Arguments for one message. The prompt goes to standard input, never the command line.
    fn args(self, session: Option<&str>) -> Vec<String> {
        let mut args: Vec<&str> = match self {
            Self::Claude => vec![
                "-p",
                "--output-format",
                "stream-json",
                "--verbose",
                "--include-partial-messages",
                "--setting-sources",
                "user",
                "--strict-mcp-config",
                "--disable-slash-commands",
                "--append-system-prompt",
                INSTRUCTIONS,
                "--disallowedTools",
                "mcp__*",
                "--tools",
                "",
            ],
            Self::Codex => vec![
                "exec",
                "--json",
                "--skip-git-repo-check",
                "--ignore-user-config",
                "--ignore-rules",
                "--sandbox",
                "read-only",
                "-c",
                "features.shell_tool=false",
            ],
        };
        match (self, session) {
            (Self::Claude, Some(id)) => args.extend(["--resume", id]),
            (Self::Codex, Some(id)) => args.extend(["resume", id, "-"]),
            (Self::Codex, None) => args.push("-"),
            (Self::Claude, None) => {}
        }
        args.into_iter().map(str::to_owned).collect()
    }

    fn parse(self, line: &serde_json::Value) -> Vec<AssistantEvent> {
        match self {
            Self::Claude => events::claude(line),
            Self::Codex => events::codex(line),
        }
    }

    fn name(self) -> &'static str {
        match self {
            Self::Claude => "Claude Code",
            Self::Codex => "Codex",
        }
    }
}

/// Session ids come back from the provider; only plain ids are passed on as arguments.
fn is_session_id(id: &str) -> bool {
    !id.is_empty()
        && !id.starts_with('-')
        && id.len() <= 128
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

struct Run {
    child: Mutex<Child>,
    tree: ProcessTree,
    cancelled: AtomicBool,
}

impl Run {
    fn stop(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        self.tree.terminate();
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
        }
    }
}

pub struct AssistantState {
    /// The empty working folder every run starts in.
    dir: PathBuf,
    runs: Arc<Mutex<HashMap<u64, Arc<Run>>>>,
    next_id: AtomicU64,
}

impl AssistantState {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            runs: Arc::new(Mutex::new(HashMap::new())),
            next_id: AtomicU64::new(1),
        }
    }

    pub fn stop_all(&self) {
        let runs: Vec<_> = match self.runs.lock() {
            Ok(mut runs) => runs.drain().map(|(_, run)| run).collect(),
            Err(_) => return,
        };
        for run in runs {
            run.stop();
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedProvider {
    provider: Provider,
    /// The program's file name, such as `claude.cmd`.
    program: String,
}

/// Which assistant tools are installed. Nothing is started.
#[tauri::command]
pub async fn assistant_detect() -> AppResult<Vec<DetectedProvider>> {
    Ok(Provider::ALL
        .iter()
        .filter_map(|&provider| {
            let path = find_program(provider.program())?;
            let program = path.file_name()?.to_string_lossy().into_owned();
            Some(DetectedProvider { provider, program })
        })
        .collect())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistantRequest {
    provider: Provider,
    /// Continues an earlier conversation with this provider.
    session: Option<String>,
    prompt: String,
}

fn tail(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    let lines: Vec<&str> = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    lines[lines.len().saturating_sub(3)..].join(" ")
}

fn spawn(program: &Path, args: &[String], cwd: &Path) -> AppResult<Child> {
    let mut command = Command::new(program);
    command
        .args(args)
        .current_dir(cwd)
        // Started from inside a Claude Code session (such as while developing
        // WispCode), the CLI would otherwise refuse to run nested.
        .env_remove("CLAUDECODE")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    command.spawn().map_err(|_| AppError::AssistantFailed)
}

/// Sends one message and streams the reply to `on_event`. Returns an id for `assistant_cancel`.
#[tauri::command]
pub async fn assistant_send(
    request: AssistantRequest,
    on_event: Channel<AssistantEvent>,
    state: State<'_, AssistantState>,
    workspace: State<'_, WorkspaceState>,
    trust: State<'_, TrustStore>,
) -> AppResult<u64> {
    if let Ok(ws) = workspace.get() {
        if !trust.is_trusted(ws.root()) {
            return Err(AppError::AssistantRestricted);
        }
    }
    let AssistantRequest {
        provider,
        session,
        prompt,
    } = request;
    if prompt.len() > MAX_PROMPT_BYTES {
        return Err(AppError::TooLarge {
            size: prompt.len() as u64,
            limit: MAX_PROMPT_BYTES as u64,
        });
    }
    if prompt.trim().is_empty() || session.as_deref().is_some_and(|id| !is_session_id(id)) {
        return Err(AppError::Internal);
    }
    let program = find_program(provider.program()).ok_or(AppError::AssistantMissing)?;
    std::fs::create_dir_all(&state.dir)?;

    let mut runs = state.runs.lock().map_err(|_| AppError::Internal)?;
    if runs.len() >= MAX_RUNS {
        return Err(AppError::AssistantBusy);
    }
    let mut child = spawn(&program, &provider.args(session.as_deref()), &state.dir)?;
    let tree = ProcessTree::adopt(Some(child.id()));
    let (Some(mut stdin), Some(stdout), Some(mut stderr)) =
        (child.stdin.take(), child.stdout.take(), child.stderr.take())
    else {
        let _ = child.kill();
        let _ = child.wait();
        return Err(AppError::AssistantFailed);
    };
    let id = state.next_id.fetch_add(1, Ordering::Relaxed);
    let run = Arc::new(Run {
        child: Mutex::new(child),
        tree,
        cancelled: AtomicBool::new(false),
    });
    runs.insert(id, Arc::clone(&run));
    drop(runs);

    thread::spawn(move || {
        // Closing stdin tells the CLI the prompt is complete.
        let _ = stdin.write_all(prompt.as_bytes());
    });
    let errors = thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = stderr.read_to_end(&mut buffer);
        let start = buffer.len().saturating_sub(MAX_STDERR_BYTES);
        buffer.split_off(start)
    });

    let registry = Arc::clone(&state.runs);
    thread::spawn(move || {
        let mut finished = false;
        let mut reader = BufReader::new(stdout);
        let mut line = Vec::new();
        loop {
            line.clear();
            match reader
                .by_ref()
                .take(MAX_LINE_BYTES)
                .read_until(b'\n', &mut line)
            {
                Ok(0) | Err(_) => break,
                Ok(_) => {}
            }
            let Ok(value) = serde_json::from_slice::<serde_json::Value>(&line) else {
                continue;
            };
            for event in provider.parse(&value) {
                finished |= event.is_final();
                let _ = on_event.send(event);
            }
        }
        let code = wait_for_exit(&run);
        let stderr = errors.join().unwrap_or_default();
        if !finished && !run.cancelled.load(Ordering::SeqCst) {
            let detail = tail(&stderr);
            let message = if detail.is_empty() {
                format!(
                    "{} stopped without replying (exit code {}).",
                    provider.name(),
                    code.map_or_else(|| "unknown".into(), |c| c.to_string())
                )
            } else {
                format!("{} stopped: {detail}", provider.name())
            };
            let _ = on_event.send(AssistantEvent::Failed { message });
        }
        if let Ok(mut runs) = registry.lock() {
            runs.remove(&id);
        }
    });
    Ok(id)
}

/// Polls rather than blocking in `wait`, so `Run::stop` can always take the lock.
fn wait_for_exit(run: &Run) -> Option<i32> {
    loop {
        match run.child.lock().ok()?.try_wait() {
            Ok(Some(status)) => return status.code(),
            Ok(None) => {}
            Err(_) => return None,
        }
        thread::sleep(Duration::from_millis(50));
    }
}

#[tauri::command]
pub fn assistant_cancel(id: u64, state: State<'_, AssistantState>) -> AppResult<()> {
    let run = state
        .runs
        .lock()
        .map_err(|_| AppError::Internal)?
        .get(&id)
        .cloned();
    if let Some(run) = run {
        run.stop();
    }
    Ok(())
}

#[tauri::command]
pub fn assistant_cancel_all(state: State<'_, AssistantState>) {
    state.stop_all();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_arguments_without_the_prompt() {
        let claude = Provider::Claude.args(Some("abc-1"));
        let tools = claude.iter().position(|a| a == "--tools").unwrap();
        assert_eq!(claude[tools + 1], "");
        assert!(claude.contains(&"--strict-mcp-config".to_owned()));
        assert_eq!(&claude[claude.len() - 2..], ["--resume", "abc-1"]);

        let codex = Provider::Codex.args(None);
        assert!(codex.contains(&"features.shell_tool=false".to_owned()));
        assert_eq!(codex.last().map(String::as_str), Some("-"));
        let resumed = Provider::Codex.args(Some("t-1"));
        assert_eq!(&resumed[resumed.len() - 3..], ["resume", "t-1", "-"]);
    }

    #[test]
    fn accepts_only_plain_session_ids() {
        assert!(is_session_id("6f1c2d3e-aaaa-bbbb-cccc-0123456789ab"));
        assert!(!is_session_id(""));
        assert!(!is_session_id("--help"));
        assert!(!is_session_id("a b"));
        assert!(!is_session_id("a&calc"));
    }

    #[test]
    fn keeps_the_last_lines_of_errors() {
        assert_eq!(tail(b"one\n\ntwo\nthree\nfour\n"), "two three four");
    }
}
