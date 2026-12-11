mod scope;
mod session;
mod trust;

use std::path::PathBuf;
use std::sync::{Arc, RwLock};

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::error::{blocking, AppError, AppResult};
use crate::lsp::LspState;

pub use scope::Workspace;
pub use session::SessionStore;
pub use trust::TrustStore;

/// The folder currently open in the window, if any.
#[derive(Default)]
pub struct WorkspaceState {
    current: RwLock<Option<Arc<Workspace>>>,
}

impl WorkspaceState {
    pub fn get(&self) -> AppResult<Arc<Workspace>> {
        self.current
            .read()
            .map_err(|_| AppError::Internal)?
            .clone()
            .ok_or(AppError::NoWorkspace)
    }

    fn set(&self, workspace: Option<Arc<Workspace>>) -> AppResult<()> {
        *self.current.write().map_err(|_| AppError::Internal)? = workspace;
        Ok(())
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInfo {
    name: String,
    /// Shown to the person in the title and status bar. Never sent back as an input.
    display_path: String,
    /// False means Restricted Mode: no language servers or assistants.
    trusted: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentWorkspace {
    name: String,
    path: String,
}

fn info(ws: &Workspace, trust: &TrustStore) -> WorkspaceInfo {
    WorkspaceInfo {
        name: ws.name().to_owned(),
        display_path: ws.root().to_string_lossy().into_owned(),
        trusted: trust.is_trusted(ws.root()),
    }
}

fn activate(
    path: PathBuf,
    state: &WorkspaceState,
    session: &SessionStore,
    trust: &TrustStore,
    lsp: &LspState,
) -> AppResult<WorkspaceInfo> {
    let ws = Workspace::open(&path)?;
    lsp.stop_all();
    let result = info(&ws, trust);
    // A failure to record the recent entry must not stop the folder from opening.
    let _ = session.push(ws.root());
    state.set(Some(Arc::new(ws)))?;
    Ok(result)
}

/// Shows the native folder picker and opens the chosen folder. Returns `None` when
/// the person cancels.
#[tauri::command]
pub async fn workspace_pick(
    app: AppHandle,
    state: State<'_, WorkspaceState>,
    session: State<'_, SessionStore>,
    trust: State<'_, TrustStore>,
    lsp: State<'_, LspState>,
) -> AppResult<Option<WorkspaceInfo>> {
    // The blocking picker must not run on the main thread or an async worker.
    let picked = blocking(move || Ok(app.dialog().file().blocking_pick_folder())).await?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|_| AppError::InvalidPath)?;
    activate(path, &state, &session, &trust, &lsp).map(Some)
}

/// Reopens the most recent folder at startup, if it still exists.
#[tauri::command]
pub async fn workspace_restore(
    state: State<'_, WorkspaceState>,
    session: State<'_, SessionStore>,
    trust: State<'_, TrustStore>,
    lsp: State<'_, LspState>,
) -> AppResult<Option<WorkspaceInfo>> {
    let Some(last) = session.recent().into_iter().next() else {
        return Ok(None);
    };
    if !last.is_dir() {
        return Ok(None);
    }
    activate(last, &state, &session, &trust, &lsp).map(Some)
}

#[tauri::command]
pub async fn workspace_recent(session: State<'_, SessionStore>) -> AppResult<Vec<RecentWorkspace>> {
    Ok(session
        .recent()
        .into_iter()
        .map(|p| RecentWorkspace {
            name: p
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| p.to_string_lossy().into_owned()),
            path: p.to_string_lossy().into_owned(),
        })
        .collect())
}

/// Opens a folder from the recent list. Paths that are not on the list are refused,
/// so this cannot be used to open an arbitrary location.
#[tauri::command]
pub async fn workspace_open_recent(
    path: String,
    state: State<'_, WorkspaceState>,
    session: State<'_, SessionStore>,
    trust: State<'_, TrustStore>,
    lsp: State<'_, LspState>,
) -> AppResult<WorkspaceInfo> {
    let path = PathBuf::from(path);
    if !session.contains(&path) {
        return Err(AppError::InvalidPath);
    }
    if !path.is_dir() {
        let _ = session.remove(&path);
        return Err(AppError::NotFound);
    }
    activate(path, &state, &session, &trust, &lsp)
}

#[tauri::command]
pub async fn workspace_forget_recent(
    path: String,
    session: State<'_, SessionStore>,
) -> AppResult<()> {
    session.remove(&PathBuf::from(path))
}

#[tauri::command]
pub async fn workspace_close(
    state: State<'_, WorkspaceState>,
    lsp: State<'_, LspState>,
) -> AppResult<()> {
    lsp.stop_all();
    state.set(None)
}

/// Trusts or stops trusting the open folder, and returns its updated info.
#[tauri::command]
pub async fn workspace_set_trusted(
    trusted: bool,
    state: State<'_, WorkspaceState>,
    trust: State<'_, TrustStore>,
    lsp: State<'_, LspState>,
) -> AppResult<WorkspaceInfo> {
    let ws = state.get()?;
    if trusted {
        trust.trust(ws.root())?;
    } else {
        trust.untrust(ws.root())?;
        lsp.stop_all();
    }
    Ok(info(&ws, &trust))
}

#[tauri::command]
pub async fn workspace_trusted_list(trust: State<'_, TrustStore>) -> AppResult<Vec<String>> {
    Ok(trust
        .list()
        .into_iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect())
}

/// Removes a folder from the trusted list; returns the open folder's updated info, if any.
#[tauri::command]
pub async fn workspace_remove_trusted(
    path: String,
    state: State<'_, WorkspaceState>,
    trust: State<'_, TrustStore>,
    lsp: State<'_, LspState>,
) -> AppResult<Option<WorkspaceInfo>> {
    trust.remove(&PathBuf::from(path))?;
    if let Ok(ws) = state.get() {
        if !trust.is_trusted(ws.root()) {
            lsp.stop_all();
        }
    }
    Ok(state.get().ok().map(|ws| info(&ws, &trust)))
}
