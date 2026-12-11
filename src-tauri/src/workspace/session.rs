use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::fsutil::write_atomic;

const SESSION_VERSION: u32 = 1;
const MAX_RECENT: usize = 10;

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionFile {
    version: u32,
    /// Most recent first. Absolute paths chosen by the person through the native picker.
    recent: Vec<PathBuf>,
}

/// Remembers recently opened folders. Only the backend writes this list, so the
/// frontend can reopen a folder from it without being able to name arbitrary paths.
pub struct SessionStore {
    file: PathBuf,
    data: Mutex<SessionFile>,
}

impl SessionStore {
    /// Loads the session file. A missing or unreadable file starts an empty session;
    /// the recent list is a convenience, so losing it must not block startup.
    pub fn load(file: PathBuf) -> Self {
        let data = fs::read(&file)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<SessionFile>(&bytes).ok())
            .filter(|s| s.version == SESSION_VERSION)
            .unwrap_or(SessionFile {
                version: SESSION_VERSION,
                recent: Vec::new(),
            });
        Self {
            file,
            data: Mutex::new(data),
        }
    }

    pub fn recent(&self) -> Vec<PathBuf> {
        self.data
            .lock()
            .map(|d| d.recent.clone())
            .unwrap_or_default()
    }

    pub fn contains(&self, path: &Path) -> bool {
        self.recent().iter().any(|p| p == path)
    }

    pub fn push(&self, path: &Path) -> AppResult<()> {
        self.update(|d| {
            d.recent.retain(|p| p != path);
            d.recent.insert(0, path.to_path_buf());
            d.recent.truncate(MAX_RECENT);
        })
    }

    pub fn remove(&self, path: &Path) -> AppResult<()> {
        self.update(|d| d.recent.retain(|p| p != path))
    }

    fn update(&self, change: impl FnOnce(&mut SessionFile)) -> AppResult<()> {
        let mut data = self.data.lock().map_err(|_| AppError::Internal)?;
        change(&mut data);
        let bytes = serde_json::to_vec_pretty(&*data).map_err(|_| AppError::Internal)?;
        if let Some(parent) = self.file.parent() {
            fs::create_dir_all(parent)?;
        }
        write_atomic(&self.file, &bytes)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_most_recent_first_without_duplicates() {
        let dir = tempfile::tempdir().unwrap();
        let store = SessionStore::load(dir.path().join("session.json"));
        store.push(Path::new("/a")).unwrap();
        store.push(Path::new("/b")).unwrap();
        store.push(Path::new("/a")).unwrap();
        assert_eq!(
            store.recent(),
            vec![PathBuf::from("/a"), PathBuf::from("/b")]
        );

        let reloaded = SessionStore::load(dir.path().join("session.json"));
        assert_eq!(reloaded.recent().len(), 2);
    }

    #[test]
    fn caps_recent_list() {
        let dir = tempfile::tempdir().unwrap();
        let store = SessionStore::load(dir.path().join("session.json"));
        for i in 0..(MAX_RECENT + 5) {
            store.push(Path::new(&format!("/p{i}"))).unwrap();
        }
        assert_eq!(store.recent().len(), MAX_RECENT);
    }

    #[test]
    fn corrupt_file_starts_empty() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("session.json");
        fs::write(&file, "{not json").unwrap();
        assert!(SessionStore::load(file).recent().is_empty());
    }
}
