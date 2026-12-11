mod session;
mod shell;
pub(crate) mod tree;

use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

use crate::error::{blocking, AppError, AppResult};
use crate::workspace::WorkspaceState;
use session::{Registry, Session};

const MAX_SESSIONS: usize = 16;
const MAX_WRITE_BYTES: usize = 1024 * 1024;

#[derive(Default)]
pub struct TerminalState {
    sessions: Registry,
    next_id: AtomicU32,
}

impl TerminalState {
    fn get(&self, id: u32) -> AppResult<Arc<Session>> {
        self.sessions
            .lock()
            .map_err(|_| AppError::Internal)?
            .get(&id)
            .cloned()
            .ok_or(AppError::TerminalClosed)
    }

    pub fn kill_all(&self) {
        let sessions: Vec<_> = match self.sessions.lock() {
            Ok(mut map) => map.drain().map(|(_, s)| s).collect(),
            Err(_) => return,
        };
        for session in sessions {
            session.kill();
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalInfo {
    id: u32,
    shell: String,
    profile: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalExit {
    code: Option<u32>,
}

pub(crate) fn home_dir() -> Option<PathBuf> {
    let var = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    std::env::var_os(var)
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnRequest {
    cols: u16,
    rows: u16,
    /// A profile id from `terminal_profiles`; empty means the first detected shell.
    profile: Option<String>,
    /// The `terminal.shell` setting, used only by the `custom` profile.
    custom_shell: Option<String>,
    /// A workspace-relative folder to start in; empty or absent means the root.
    #[serde(default)]
    cwd: Option<String>,
}

#[tauri::command]
pub async fn terminal_spawn(
    request: SpawnRequest,
    on_output: Channel<InvokeResponseBody>,
    on_exit: Channel<TerminalExit>,
    terminals: State<'_, TerminalState>,
    workspace: State<'_, WorkspaceState>,
) -> AppResult<TerminalInfo> {
    if terminals
        .sessions
        .lock()
        .map_err(|_| AppError::Internal)?
        .len()
        >= MAX_SESSIONS
    {
        return Err(AppError::TooManyTerminals);
    }
    let cwd = match (workspace.get(), request.cwd.as_deref()) {
        (Ok(ws), Some(folder)) if !folder.is_empty() => {
            let path = ws.resolve_existing(folder)?;
            if !path.is_dir() {
                return Err(AppError::InvalidPath);
            }
            path
        }
        (Ok(ws), _) => ws.root().to_path_buf(),
        (Err(_), _) => home_dir().ok_or(AppError::NotFound)?,
    };
    let id = terminals.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    let registry = Arc::clone(&terminals.sessions);
    blocking(move || {
        let shell = shell::resolve(request.profile.as_deref(), request.custom_shell.as_deref())?;
        session::spawn(
            id,
            &shell,
            &cwd,
            session::size(request.cols, request.rows),
            registry,
            move |bytes| on_output.send(InvokeResponseBody::Raw(bytes)).is_ok(),
            move |code| {
                let _ = on_exit.send(TerminalExit { code });
            },
        )?;
        Ok(TerminalInfo {
            id,
            shell: shell.name,
            profile: shell.id,
        })
    })
    .await
}

#[tauri::command]
pub async fn terminal_write(
    id: u32,
    data: String,
    terminals: State<'_, TerminalState>,
) -> AppResult<()> {
    if data.len() > MAX_WRITE_BYTES {
        return Err(AppError::TooLarge {
            size: data.len() as u64,
            limit: MAX_WRITE_BYTES as u64,
        });
    }
    let session = terminals.get(id)?;
    blocking(move || session.write(data.as_bytes())).await
}

#[tauri::command]
pub fn terminal_resize(
    id: u32,
    cols: u16,
    rows: u16,
    terminals: State<'_, TerminalState>,
) -> AppResult<()> {
    terminals.get(id)?.resize(session::size(cols, rows))
}

#[tauri::command]
pub fn terminal_ack(id: u32, bytes: usize, terminals: State<'_, TerminalState>) -> AppResult<()> {
    // A session that already ended needs no ack.
    if let Ok(session) = terminals.get(id) {
        session.ack(bytes);
    }
    Ok(())
}

#[tauri::command]
pub fn terminal_kill(id: u32, terminals: State<'_, TerminalState>) -> AppResult<()> {
    if let Ok(session) = terminals.get(id) {
        session.kill();
    }
    Ok(())
}

/// Ends every shell; the frontend calls it on load so a reloaded webview never leaves orphans.
#[tauri::command]
pub fn terminal_kill_all(terminals: State<'_, TerminalState>) {
    terminals.kill_all();
}

/// Shells this machine can start, preferred first.
#[tauri::command]
pub async fn terminal_profiles(custom_shell: Option<String>) -> AppResult<Vec<shell::ProfileInfo>> {
    blocking(move || {
        Ok(shell::available(custom_shell.as_deref())
            .iter()
            .map(shell::ProfileInfo::from)
            .collect())
    })
    .await
}
