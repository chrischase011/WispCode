//! Language servers: found on PATH, started only for trusted folders, and stopped
//! whenever the open folder or its trust changes. The frontend speaks the protocol;
//! this side owns the processes and the message framing.

mod server;
mod servers;

pub(crate) use servers::find_program;
mod transport;

use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;

use crate::error::{blocking, AppError, AppResult};
use crate::workspace::{TrustStore, WorkspaceState};
use server::{Callbacks, Server};

const MAX_SERVERS: usize = 8;
const MAX_SEND_BYTES: usize = 64 * 1024 * 1024;

type Registry = Arc<Mutex<HashMap<u32, Arc<Server>>>>;

#[derive(Default)]
pub struct LspState {
    servers: Registry,
    next_id: AtomicU32,
}

impl LspState {
    fn get(&self, id: u32) -> AppResult<Arc<Server>> {
        self.servers
            .lock()
            .map_err(|_| AppError::Internal)?
            .get(&id)
            .cloned()
            .ok_or(AppError::LanguageServerClosed)
    }

    pub fn stop_all(&self) {
        let servers: Vec<_> = match self.servers.lock() {
            Ok(mut map) => map.drain().map(|(_, s)| s).collect(),
            Err(_) => return,
        };
        for server in servers {
            server.kill();
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedServer {
    server: &'static str,
    /// The program's file name, or None when none of the server's programs is installed.
    program: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LspStarted {
    id: u32,
    /// The open folder as a `file:` URI, which the protocol needs.
    root_uri: String,
    program: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum LspEvent {
    Log { text: String },
    Exit { code: Option<i32> },
}

fn file_name(path: &std::path::Path) -> String {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// Which known servers are installed. Reads PATH only; starts nothing.
#[tauri::command]
pub async fn lsp_detect() -> AppResult<Vec<DetectedServer>> {
    blocking(|| {
        Ok(servers::ids()
            .map(|server| DetectedServer {
                server,
                program: servers::find(server).map(|(path, _)| file_name(&path)),
            })
            .collect())
    })
    .await
}

#[tauri::command]
pub async fn lsp_start(
    server: String,
    on_message: Channel<InvokeResponseBody>,
    on_event: Channel<LspEvent>,
    state: State<'_, LspState>,
    workspace: State<'_, WorkspaceState>,
    trust: State<'_, TrustStore>,
) -> AppResult<LspStarted> {
    let ws = workspace.get()?;
    if !trust.is_trusted(ws.root()) {
        return Err(AppError::Restricted);
    }
    if !servers::is_known(&server) {
        return Err(AppError::LanguageServerMissing);
    }
    if state.servers.lock().map_err(|_| AppError::Internal)?.len() >= MAX_SERVERS {
        return Err(AppError::TooManyLanguageServers);
    }
    let root_uri = url::Url::from_directory_path(ws.root())
        .map_err(|_| AppError::InvalidPath)?
        .to_string();
    let id = state.next_id.fetch_add(1, Ordering::Relaxed) + 1;
    let registry = Arc::clone(&state.servers);
    blocking(move || {
        let (program, candidate) = servers::find(&server).ok_or(AppError::LanguageServerMissing)?;
        let log_events = on_event.clone();
        let on_exit_registry = Arc::clone(&registry);
        // Held across the spawn so an immediate exit cannot run before the server is listed.
        let mut map = registry.lock().map_err(|_| AppError::Internal)?;
        let running = Server::spawn(
            &program,
            candidate.args,
            ws.root(),
            Callbacks {
                message: Box::new(move |text| {
                    on_message.send(InvokeResponseBody::Json(text)).is_ok()
                }),
                log: Box::new(move |text| {
                    let _ = log_events.send(LspEvent::Log { text });
                }),
                exit: Box::new(move |code| {
                    if let Ok(mut map) = on_exit_registry.lock() {
                        map.remove(&id);
                    }
                    let _ = on_event.send(LspEvent::Exit { code });
                }),
            },
        )?;
        map.insert(id, running);
        Ok(LspStarted {
            id,
            root_uri,
            program: file_name(&program),
        })
    })
    .await
}

/// Sends messages in order. The frontend sends the next batch only after this returns.
#[tauri::command]
pub async fn lsp_send(id: u32, messages: Vec<String>, state: State<'_, LspState>) -> AppResult<()> {
    let total: usize = messages.iter().map(String::len).sum();
    if total > MAX_SEND_BYTES {
        return Err(AppError::TooLarge {
            size: total as u64,
            limit: MAX_SEND_BYTES as u64,
        });
    }
    let server = state.get(id)?;
    for message in messages {
        server.send(message.into_bytes())?;
    }
    Ok(())
}

#[tauri::command]
pub fn lsp_stop(id: u32, state: State<'_, LspState>) -> AppResult<()> {
    let removed = state
        .servers
        .lock()
        .map_err(|_| AppError::Internal)?
        .remove(&id);
    if let Some(server) = removed {
        server.kill();
    }
    Ok(())
}

/// Stops every server; the frontend calls it on load so a reloaded webview leaves no orphans.
#[tauri::command]
pub fn lsp_stop_all(state: State<'_, LspState>) {
    state.stop_all();
}
