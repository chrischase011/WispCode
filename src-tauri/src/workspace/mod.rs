mod scope;
mod session;

use std::path::PathBuf;
use std::sync::{Arc, RwLock};

use serde::Serialize;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::error::{blocking, AppError, AppResult};

pub use scope::Workspace;
pub use session::SessionStore;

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
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentWorkspace {
    name: String,
    path: String,
}

fn info(ws: &Workspace) -> WorkspaceInfo {
    WorkspaceInfo {
        name: ws.name().to_owned(),
        display_path: ws.root().to_string_lossy().into_owned(),
    }
}

fn activate(
    path: PathBuf,
    state: &WorkspaceState,
    session: &SessionStore,
) -> AppResult<WorkspaceInfo> {
    let ws = Workspace::open(&path)?;
    let result = info(&ws);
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
) -> AppResult<Option<WorkspaceInfo>> {
    // The blocking picker must not run on the main thread or an async worker.
    let picked = blocking(move || Ok(app.dialog().file().blocking_pick_folder())).await?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|_| AppError::InvalidPath)?;
    activate(path, &state, &session).map(Some)
}

/// Reopens the most recent folder at startup, if it still exists.
#[tauri::command]
pub async fn workspace_restore(
    state: State<'_, WorkspaceState>,
    session: State<'_, SessionStore>,
) -> AppResult<Option<WorkspaceInfo>> {
    let Some(last) = session.recent().into_iter().next() else {
        return Ok(None);
    };
    if !last.is_dir() {
        return Ok(None);
    }
    activate(last, &state, &session).map(Some)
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
) -> AppResult<WorkspaceInfo> {
    let path = PathBuf::from(path);
    if !session.contains(&path) {
        return Err(AppError::InvalidPath);
    }
    if !path.is_dir() {
        let _ = session.remove(&path);
        return Err(AppError::NotFound);
    }
    activate(path, &state, &session)
}

#[tauri::command]
pub async fn workspace_forget_recent(
    path: String,
    session: State<'_, SessionStore>,
) -> AppResult<()> {
    session.remove(&PathBuf::from(path))
}

#[tauri::command]
pub async fn workspace_close(state: State<'_, WorkspaceState>) -> AppResult<()> {
    state.set(None)
}
