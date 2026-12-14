//! Optional AI assistants, run through their official command-line tools (Claude Code
//! and Codex) that the person installs and signs in to themselves. WispCode never sees
//! their credentials. There are three levels of access, chosen per conversation:
//!
//! - Attach: the tool runs with all of its tools off, from an empty folder WispCode
//!   owns, so the only workspace content sent is what the person attached.
//! - Read (Claude): Claude Code runs in the open, trusted folder in restricted mode with
//!   only Read and Glob, confined to that folder, with likely secret files denied.
//! - Edit: as Read, plus file changes, each put to the person before it is written
//!   (Claude through a PreToolUse HTTP hook, Codex through its app-server approval
//!   requests). Claude never runs commands; Codex's commands run in its sandbox and
//!   are put to the person too.
//!
//! In Read and Edit, Claude may start built-in helper agents. They get only the tools of
//! the conversation, and the same hook reviews their changes and commands.

pub mod codex;
pub mod events;
pub mod hook;
pub mod review;

use std::collections::{HashMap, HashSet};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use ignore::gitignore::{Gitignore, GitignoreBuilder};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::ipc::Channel;
use tauri::State;

use crate::error::{blocking, AppError, AppResult};
use crate::lsp::find_program;
use crate::terminal::tree::ProcessTree;
use crate::workspace::{TrustStore, WorkspaceState};
use events::AssistantEvent;
use hook::{HookRun, HookServer};
use review::{Proposal, Reviews};

const MAX_PROMPT_BYTES: usize = 1024 * 1024;
const MAX_LINE_BYTES: u64 = 8 * 1024 * 1024;
const MAX_STDERR_BYTES: usize = 8 * 1024;
const MAX_RUNS: usize = 4;
const INSTRUCTIONS: &str = "You are answering inside the WispCode code editor. You have no tools and cannot read or change files; the person pastes any files you need into the message. When you suggest code changes, show them as complete code blocks with the file path.";
/// Claude Code on Windows may run commands through PowerShell instead of Bash.
const EDIT_TOOLS: &str = if cfg!(windows) {
    "Read,Glob,Edit,Write,Bash,PowerShell,Agent"
} else {
    "Read,Glob,Edit,Write,Bash,Agent"
};
const READ_TOOLS: &str = "Read,Glob,Agent";
const READ_INSTRUCTIONS: &str = "You are answering inside the WispCode code editor, in the person's project folder. You can list files with Glob and read them with Read, only inside this folder. You can start a helper agent with the Agent tool (general-purpose, Explore or Plan, in the foreground) for a broad search; it has the same tools. You cannot change files or run commands, and files that may hold secrets are blocked. When you suggest code changes, show them as complete code blocks with the file path.";
const EDIT_INSTRUCTIONS: &str = "You are working inside the WispCode code editor, in the person's project folder. You can list files with Glob, read them with Read, and change them with Edit and Write, only inside this folder. You can also run shell commands, one at a time and in the foreground. Each change and each command is shown to the person, who accepts or rejects it first; a rejected one did not happen, so do not retry it unchanged. You can start a helper agent with the Agent tool (general-purpose, Explore or Plan, in the foreground); its changes and commands are reviewed the same way. Files that may hold secrets are blocked.";
/// Files that commonly hold secrets (gitignore patterns, any depth). Denied for both
/// reading and editing. Grep is not offered at all: its deny filtering is only best effort.
const SECRET_FILES: [&str; 31] = [
    ".env",
    ".env.*",
    "*.pem",
    "*.key",
    "*.p12",
    "*.pfx",
    "*.jks",
    "*.keystore",
    "*.kdbx",
    "*.gpg",
    "*.asc",
    "*.ovpn",
    "*.tfvars",
    "*.tfstate",
    "id_rsa*",
    "id_dsa*",
    "id_ecdsa*",
    "id_ed25519*",
    "*secret*",
    "*Secret*",
    "*SECRET*",
    "*credential*",
    "*Credential*",
    ".npmrc",
    ".pypirc",
    ".netrc",
    ".git-credentials",
    "auth.json",
    ".htpasswd",
    ".git/**",
    ".ssh/**",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Provider {
    Claude,
    Codex,
}

/// How much of the open folder the assistant may use.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Access {
    #[default]
    Attach,
    Read,
    Edit,
}

fn deny_rules(tool: &str) -> impl Iterator<Item = String> + '_ {
    SECRET_FILES.iter().map(move |f| format!("{tool}({f})"))
}

/// Whether a folder-relative path matches `SECRET_FILES`. The hook checks this too,
/// because the command-line deny rules are not documented to reach helper agents.
pub fn is_secret(relative: &Path) -> bool {
    static SECRETS: OnceLock<Option<Gitignore>> = OnceLock::new();
    let secrets = SECRETS.get_or_init(|| {
        let mut builder = GitignoreBuilder::new("");
        for pattern in SECRET_FILES {
            builder.add_line(None, pattern).ok()?;
        }
        builder.build().ok()
    });
    // Unreadable patterns block everything rather than nothing.
    secrets
        .as_ref()
        .is_none_or(|s| s.matched_path_or_any_parents(relative, false).is_ignore())
}

impl Provider {
    const ALL: [Provider; 2] = [Provider::Claude, Provider::Codex];

    fn program(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
        }
    }

    /// Arguments for one message. The prompt goes to standard input, never the command
    /// line. `hook_port` is set when Claude may use the folder.
    fn args(
        self,
        session: Option<&str>,
        access: Access,
        model: Option<&str>,
        hook_port: Option<u16>,
    ) -> Vec<String> {
        let owned = |list: &[&str]| list.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>();
        let restricted = |instructions: &str, tools: &str| {
            owned(&[
                "-p",
                "--output-format",
                "stream-json",
                "--verbose",
                "--include-partial-messages",
                "--restricted",
                "--strict-mcp-config",
                "--disable-slash-commands",
                "--permission-prompts",
                "none",
                "--append-system-prompt",
                instructions,
                "--tools",
                tools,
            ])
        };
        let hook = |args: &mut Vec<String>| {
            if let Some(port) = hook_port {
                args.extend(["--settings".to_owned(), hook::settings(port)]);
            }
        };
        let mut args = match (self, access) {
            // Codex edits run through `codex app-server`; the rest is protocol.
            (Self::Codex, Access::Edit | Access::Read) => return owned(&["app-server"]),
            (Self::Claude, Access::Edit) => {
                let mut args = restricted(EDIT_INSTRUCTIONS, EDIT_TOOLS);
                hook(&mut args);
                args.extend(["--disallowedTools".to_owned(), "mcp__*".to_owned()]);
                args.extend(deny_rules("Read"));
                args.extend(deny_rules("Edit"));
                args
            }
            (Self::Claude, Access::Read) => {
                let mut args = restricted(READ_INSTRUCTIONS, READ_TOOLS);
                hook(&mut args);
                args.extend(["--disallowedTools".to_owned(), "mcp__*".to_owned()]);
                args.extend(deny_rules("Read"));
                args
            }
            (Self::Claude, Access::Attach) => owned(&[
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
            ]),
            (Self::Codex, Access::Attach) => owned(&[
                "exec",
                "--json",
                "--skip-git-repo-check",
                "--ignore-user-config",
                "--ignore-rules",
                "--sandbox",
                "read-only",
                "-c",
                "features.shell_tool=false",
            ]),
        };
        if let Some(model) = model {
            args.extend(["--model".to_owned(), model.to_owned()]);
        }
        match (self, session) {
            (Self::Claude, Some(id)) => args.extend(["--resume".to_owned(), id.to_owned()]),
            (Self::Codex, Some(id)) => args.extend(owned(&["resume", id, "-"])),
            (Self::Codex, None) => args.push("-".to_owned()),
            (Self::Claude, None) => {}
        }
        args
    }

    fn parse(
        self,
        line: &Value,
        folder: Option<&Path>,
        agents: &mut HashSet<String>,
    ) -> Vec<AssistantEvent> {
        match self {
            Self::Claude => events::claude(line, folder, agents),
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

/// A model name or alias such as `opus` or `claude-opus-5-5`; never an option.
fn is_model_name(name: &str) -> bool {
    let mut chars = name.chars();
    name.len() <= 100
        && chars.next().is_some_and(|c| c.is_ascii_alphanumeric())
        && chars.all(|c| c.is_ascii_alphanumeric() || "._:/@[]-".contains(c))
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
    /// The empty working folder attach-only runs start in.
    dir: PathBuf,
    runs: Arc<Mutex<HashMap<u64, Arc<Run>>>>,
    next_id: AtomicU64,
    reviews: Arc<Reviews>,
    hooks: Arc<HookServer>,
}

impl AssistantState {
    pub fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            runs: Arc::new(Mutex::new(HashMap::new())),
            next_id: AtomicU64::new(1),
            reviews: Arc::new(Reviews::default()),
            hooks: Arc::new(HookServer::default()),
        }
    }

    pub fn stop_all(&self) {
        let runs: Vec<_> = match self.runs.lock() {
            Ok(mut runs) => runs.drain().collect(),
            Err(_) => return,
        };
        for (id, run) in runs {
            run.stop();
            self.reviews.cancel_run(id);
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
    #[serde(default)]
    access: Access,
    /// None uses the provider's own default.
    #[serde(default)]
    model: Option<String>,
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

fn spawn(
    program: &Path,
    args: &[String],
    cwd: &Path,
    env: Option<(&str, &str)>,
) -> AppResult<Child> {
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
    if let Some((key, value)) = env {
        command.env(key, value);
    }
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

fn send_line(stdin: &Mutex<ChildStdin>, message: &Value) {
    if let Ok(mut stdin) = stdin.lock() {
        let _ = writeln!(stdin, "{message}");
        let _ = stdin.flush();
    }
}

/// Reads JSON Lines until the stream ends, calling `on_line` for each parsed line.
/// `on_line` returns true to stop early.
fn read_lines(stdout: impl Read, mut on_line: impl FnMut(&Value) -> bool) {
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
        if let Ok(value) = serde_json::from_slice::<Value>(&line) {
            if on_line(&value) {
                break;
            }
        }
    }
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
        access,
        model,
    } = request;
    if provider == Provider::Codex && access == Access::Read {
        return Err(AppError::Internal);
    }
    let folder = if access == Access::Attach {
        None
    } else {
        let ws = workspace.get().map_err(|_| AppError::NoWorkspace)?;
        if !trust.is_trusted(ws.root()) {
            return Err(AppError::AssistantRestricted);
        }
        Some(ws.root().to_path_buf())
    };
    if prompt.len() > MAX_PROMPT_BYTES {
        return Err(AppError::TooLarge {
            size: prompt.len() as u64,
            limit: MAX_PROMPT_BYTES as u64,
        });
    }
    if prompt.trim().is_empty()
        || session.as_deref().is_some_and(|id| !is_session_id(id))
        || model.as_deref().is_some_and(|m| !is_model_name(m))
    {
        return Err(AppError::Internal);
    }
    let program = find_program(provider.program()).ok_or(AppError::AssistantMissing)?;
    std::fs::create_dir_all(&state.dir)?;

    let claude_folder = provider == Provider::Claude && access != Access::Attach;
    let codex_app = provider == Provider::Codex && access == Access::Edit;
    let hook_port = if claude_folder {
        Some(state.hooks.start(Arc::clone(&state.reviews))?)
    } else {
        None
    };
    let token = hook::new_token();

    let mut runs = state.runs.lock().map_err(|_| AppError::Internal)?;
    if runs.len() >= MAX_RUNS {
        return Err(AppError::AssistantBusy);
    }
    let id = state.next_id.fetch_add(1, Ordering::Relaxed);
    let cwd = folder.as_deref().unwrap_or(&state.dir);
    let args = provider.args(session.as_deref(), access, model.as_deref(), hook_port);
    let env = claude_folder.then_some((hook::TOKEN_VAR, token.as_str()));
    let mut child = spawn(&program, &args, cwd, env)?;
    let tree = ProcessTree::adopt(Some(child.id()));
    let (Some(stdin), Some(stdout), Some(mut stderr)) =
        (child.stdin.take(), child.stdout.take(), child.stderr.take())
    else {
        let _ = child.kill();
        let _ = child.wait();
        return Err(AppError::AssistantFailed);
    };
    let run = Arc::new(Run {
        child: Mutex::new(child),
        tree,
        cancelled: AtomicBool::new(false),
    });
    runs.insert(id, Arc::clone(&run));
    drop(runs);

    if let (true, Some(root)) = (claude_folder, &folder) {
        state.hooks.register(
            token.clone(),
            HookRun {
                run: id,
                root: root.clone(),
                edits: access == Access::Edit,
                events: on_event.clone(),
            },
        );
    }
    let stdin = Arc::new(Mutex::new(stdin));
    if !codex_app {
        let stdin = Arc::clone(&stdin);
        let prompt = prompt.clone();
        thread::spawn(move || {
            // Dropping stdin afterwards tells the CLI the prompt is complete.
            if let Ok(mut stdin) = stdin.lock() {
                let _ = stdin.write_all(prompt.as_bytes());
            }
        });
    }
    let errors = thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = stderr.read_to_end(&mut buffer);
        let start = buffer.len().saturating_sub(MAX_STDERR_BYTES);
        buffer.split_off(start)
    });

    let registry = Arc::clone(&state.runs);
    let reviews = Arc::clone(&state.reviews);
    let hooks = Arc::clone(&state.hooks);
    thread::spawn(move || {
        let mut finished = false;
        if codex_app {
            let root = folder.clone().unwrap_or_default();
            let mut codex = codex::Session::new(root.clone(), session, model, prompt);
            let mut items: HashMap<String, u64> = HashMap::new();
            send_line(&stdin, &codex.initialize());
            read_lines(stdout, |line| {
                let mut stop = false;
                for action in codex.on_message(line) {
                    match action {
                        codex::Action::Send(message) => send_line(&stdin, &message),
                        codex::Action::Emit(event) => {
                            finished |= event.is_final();
                            let _ = on_event.send(event);
                        }
                        codex::Action::AskFiles {
                            request,
                            item,
                            files,
                            snapshots,
                            risky,
                        } => {
                            let (review, answer) = reviews.ask(id, snapshots);
                            items.insert(item, review);
                            let proposal = Proposal::Files { files, risky };
                            ask(
                                &reviews, &stdin, &on_event, review, answer, request, proposal,
                            );
                        }
                        codex::Action::AskCommand {
                            request,
                            command,
                            reason,
                            risky,
                        } => {
                            let (review, answer) = reviews.ask(id, Vec::new());
                            let proposal = Proposal::Command {
                                command,
                                reason,
                                risky,
                            };
                            ask(
                                &reviews, &stdin, &on_event, review, answer, request, proposal,
                            );
                        }
                        codex::Action::Applied(item) => {
                            if let Some(review) = items.get(&item) {
                                reviews.record_after(*review, &root);
                            }
                        }
                        codex::Action::Finish => stop = true,
                    }
                }
                stop
            });
            // The turn is over; the server does not exit on its own.
            run.tree.terminate();
            if let Ok(mut child) = run.child.lock() {
                let _ = child.kill();
            }
        } else {
            drop(stdin);
            let mut agents = HashSet::new();
            read_lines(stdout, |line| {
                for event in provider.parse(line, folder.as_deref(), &mut agents) {
                    finished |= event.is_final();
                    let _ = on_event.send(event);
                }
                false
            });
        }
        let code = wait_for_exit(&run);
        let stderr = errors.join().unwrap_or_default();
        hooks.unregister(&token);
        reviews.cancel_run(id);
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

/// Shows a Codex approval request and answers it once the person decides.
fn ask(
    reviews: &Arc<Reviews>,
    stdin: &Arc<Mutex<ChildStdin>>,
    on_event: &Channel<AssistantEvent>,
    review: u64,
    answer: std::sync::mpsc::Receiver<bool>,
    request: Value,
    proposal: Proposal,
) {
    let _ = on_event.send(AssistantEvent::Approval {
        id: review,
        proposal,
    });
    let reviews = Arc::clone(reviews);
    let stdin = Arc::clone(stdin);
    thread::spawn(move || {
        let accepted = reviews.wait(review, &answer);
        send_line(&stdin, &codex::decision(&request, accepted));
    });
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
    state.reviews.cancel_run(id);
    Ok(())
}

#[tauri::command]
pub fn assistant_cancel_all(state: State<'_, AssistantState>) {
    state.stop_all();
}

/// Answers a proposed change or command. False when it is no longer waiting.
#[tauri::command]
pub fn assistant_decide(
    id: u64,
    accept: bool,
    state: State<'_, AssistantState>,
    workspace: State<'_, WorkspaceState>,
) -> AppResult<bool> {
    let root = workspace.get().map(|ws| ws.root().to_path_buf());
    Ok(match root {
        Ok(root) => state.reviews.decide(id, accept, &root),
        Err(_) => state.reviews.decide(id, false, Path::new("")),
    })
}

/// Restores the files of an accepted change, if nothing else has changed them since.
#[tauri::command]
pub async fn assistant_undo(
    id: u64,
    state: State<'_, AssistantState>,
    workspace: State<'_, WorkspaceState>,
) -> AppResult<()> {
    let ws = workspace.get()?;
    let reviews = Arc::clone(&state.reviews);
    blocking(move || reviews.undo(id, &ws)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn has(args: &[String], value: &str) -> bool {
        args.iter().any(|a| a == value)
    }

    #[test]
    fn builds_arguments_without_the_prompt() {
        let claude = Provider::Claude.args(Some("abc-1"), Access::Attach, None, None);
        let tools = claude.iter().position(|a| a == "--tools").unwrap();
        assert_eq!(claude[tools + 1], "");
        assert!(has(&claude, "--strict-mcp-config"));
        assert!(!has(&claude, "--restricted"));
        assert_eq!(&claude[claude.len() - 2..], ["--resume", "abc-1"]);

        let codex = Provider::Codex.args(None, Access::Attach, None, None);
        assert!(has(&codex, "features.shell_tool=false"));
        assert_eq!(codex.last().map(String::as_str), Some("-"));
        let resumed = Provider::Codex.args(Some("t-1"), Access::Attach, Some("gpt-x"), None);
        assert_eq!(
            &resumed[resumed.len() - 5..],
            ["--model", "gpt-x", "resume", "t-1", "-"]
        );
        let chosen = Provider::Claude.args(Some("abc-1"), Access::Read, Some("opus"), None);
        assert_eq!(
            &chosen[chosen.len() - 4..],
            ["--model", "opus", "--resume", "abc-1"]
        );
        assert_eq!(
            Provider::Codex.args(Some("t"), Access::Edit, Some("m"), None),
            ["app-server"]
        );
    }

    #[test]
    fn reading_the_folder_allows_only_read_glob_and_agents() {
        let args = Provider::Claude.args(None, Access::Read, None, Some(5555));
        let tools = args.iter().position(|a| a == "--tools").unwrap();
        assert_eq!(args[tools + 1], "Read,Glob,Agent");
        let settings = args.iter().position(|a| a == "--settings").unwrap();
        assert!(args[settings + 1].contains("http://127.0.0.1:5555/pre-tool-use"));
        for flag in [
            "--restricted",
            "--strict-mcp-config",
            "--permission-prompts",
        ] {
            assert!(has(&args, flag), "{flag}");
        }
        for rule in [
            "mcp__*",
            "Read(.env)",
            "Read(.env.*)",
            "Read(*.pem)",
            "Read(.git/**)",
        ] {
            assert!(has(&args, rule), "{rule}");
        }
        assert!(!args[tools + 1].contains("Grep") && !args[tools + 1].contains("Bash"));
    }

    #[test]
    fn editing_sends_changes_through_the_hook() {
        let args = Provider::Claude.args(None, Access::Edit, None, Some(5555));
        let tools = args.iter().position(|a| a == "--tools").unwrap();
        assert_eq!(args[tools + 1], EDIT_TOOLS);
        let settings = args.iter().position(|a| a == "--settings").unwrap();
        assert!(args[settings + 1].contains("http://127.0.0.1:5555/pre-tool-use"));
        for rule in ["Edit(.env)", "Edit(.git/**)", "Read(.env)"] {
            assert!(has(&args, rule), "{rule}");
        }
        assert!(args[settings + 1].contains("Bash"));
        assert!(args[tools + 1].ends_with(",Agent"));
        assert!(!args[tools + 1].contains("Grep"));
    }

    #[test]
    fn spots_secret_files_at_any_depth() {
        for path in [
            ".env",
            "apps/api/.env.local",
            "certs/site.pem",
            ".git/config",
            "home/.ssh/id_ed25519",
            "config/client_secret.json",
            "auth.json",
        ] {
            assert!(is_secret(Path::new(path)), "{path}");
        }
        for path in ["src/main.ts", "environment.ts", "docs/keys.md", "README.md"] {
            assert!(!is_secret(Path::new(path)), "{path}");
        }
    }

    #[test]
    fn accepts_only_plain_model_names() {
        assert!(is_model_name("opus"));
        assert!(is_model_name("claude-opus-5-5"));
        assert!(is_model_name("opus[1m]"));
        assert!(!is_model_name(""));
        assert!(!is_model_name("--help"));
        assert!(!is_model_name("a b"));
        assert!(!is_model_name(&"a".repeat(101)));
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
