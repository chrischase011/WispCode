use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::fsutil::write_atomic;

const TRUST_VERSION: u32 = 1;
const MAX_TRUSTED: usize = 500;

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrustFile {
    version: u32,
    /// Canonical folder paths; each also trusts everything below it.
    folders: Vec<PathBuf>,
}

/// Folders the person trusts to run language servers and assistants. Only the backend
/// writes it, and only for the open folder, so the frontend cannot trust arbitrary paths.
pub struct TrustStore {
    file: PathBuf,
    data: Mutex<TrustFile>,
}

impl TrustStore {
    /// A missing or unreadable file trusts nothing: failing closed is the safe default.
    pub fn load(file: PathBuf) -> Self {
        let data = fs::read(&file)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<TrustFile>(&bytes).ok())
            .filter(|f| f.version == TRUST_VERSION)
            .unwrap_or(TrustFile {
                version: TRUST_VERSION,
                folders: Vec::new(),
            });
        Self {
            file,
            data: Mutex::new(data),
        }
    }

    pub fn is_trusted(&self, root: &Path) -> bool {
        self.data
            .lock()
            .map(|d| d.folders.iter().any(|f| root.starts_with(f)))
            .unwrap_or(false)
    }

    pub fn list(&self) -> Vec<PathBuf> {
        self.data
            .lock()
            .map(|d| d.folders.clone())
            .unwrap_or_default()
    }

    pub fn trust(&self, root: &Path) -> AppResult<()> {
        self.update(|d| {
            if !d.folders.iter().any(|f| root.starts_with(f)) {
                d.folders.insert(0, root.to_path_buf());
                d.folders.truncate(MAX_TRUSTED);
            }
        })
    }

    /// Removes every entry that covers `root`, including a trusted parent folder.
    pub fn untrust(&self, root: &Path) -> AppResult<()> {
        self.update(|d| d.folders.retain(|f| !root.starts_with(f)))
    }

    /// Removes one listed entry; paths that are not listed are ignored.
    pub fn remove(&self, folder: &Path) -> AppResult<()> {
        self.update(|d| d.folders.retain(|f| f != folder))
    }

    fn update(&self, change: impl FnOnce(&mut TrustFile)) -> AppResult<()> {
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
    fn trust_covers_subfolders_and_persists() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("trust.json");
        let parent = dir.path().join("code");
        let child = parent.join("app");
        let sibling = dir.path().join("code-other");

        let store = TrustStore::load(file.clone());
        assert!(!store.is_trusted(&child));
        store.trust(&parent).unwrap();
        assert!(store.is_trusted(&child));
        assert!(!store.is_trusted(&sibling));
        store.trust(&child).unwrap();
        assert_eq!(store.list(), vec![parent.clone()]);

        let reloaded = TrustStore::load(file);
        assert!(reloaded.is_trusted(&child));
        reloaded.untrust(&child).unwrap();
        assert!(!reloaded.is_trusted(&parent));
    }

    #[test]
    fn unreadable_file_trusts_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("trust.json");
        fs::write(&file, b"{ not json").unwrap();
        let store = TrustStore::load(file);
        assert!(store.list().is_empty());
    }
}
