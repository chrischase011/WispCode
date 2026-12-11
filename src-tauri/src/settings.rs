use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::State;

use crate::error::{blocking, AppError, AppResult};
use crate::fsutil::write_atomic;

pub const SETTINGS_VERSION: u32 = 1;
/// User settings are small; anything larger is almost certainly a mistake.
const MAX_SETTINGS_BYTES: usize = 256 * 1024;

/// Location of the user settings file.
pub struct SettingsPath(pub PathBuf);

/// On-disk format. The backend checks structure only; the frontend validates and
/// normalizes each setting, because it owns the settings schema.
#[derive(Debug, Serialize, Deserialize)]
struct SettingsFile {
    version: u32,
    settings: Map<String, Value>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsLoad {
    settings: Map<String, Value>,
    /// Set when the file could not be used and defaults were loaded instead.
    notice: Option<String>,
}

pub fn load(path: &Path) -> AppResult<SettingsLoad> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == io::ErrorKind::NotFound => {
            return Ok(SettingsLoad {
                settings: Map::new(),
                notice: None,
            });
        }
        Err(err) => return Err(err.into()),
    };

    match serde_json::from_slice::<SettingsFile>(&bytes) {
        Ok(file) if file.version == SETTINGS_VERSION => Ok(SettingsLoad {
            settings: file.settings,
            notice: None,
        }),
        Ok(_) => Ok(SettingsLoad {
            settings: Map::new(),
            notice: Some(set_aside(
                path,
                "was written by a newer version of WispCode",
            )?),
        }),
        Err(_) => Ok(SettingsLoad {
            settings: Map::new(),
            notice: Some(set_aside(path, "could not be read")?),
        }),
    }
}

/// Moves an unusable settings file aside so it is not lost and not overwritten.
fn set_aside(path: &Path, reason: &str) -> AppResult<String> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let backup = path.with_file_name(format!("settings.{stamp}.bak.json"));
    fs::rename(path, &backup)?;
    let name = backup
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(format!(
        "Your settings file {reason}. Defaults are in use, and the old file was kept as {name}."
    ))
}

pub fn save(path: &Path, settings: Map<String, Value>) -> AppResult<()> {
    let file = SettingsFile {
        version: SETTINGS_VERSION,
        settings,
    };
    let bytes = serde_json::to_vec_pretty(&file).map_err(|_| AppError::Internal)?;
    if bytes.len() > MAX_SETTINGS_BYTES {
        return Err(AppError::InvalidSettings(
            "the settings are too large".into(),
        ));
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    write_atomic(path, &bytes)?;
    Ok(())
}

#[tauri::command]
pub async fn settings_load(path: State<'_, SettingsPath>) -> AppResult<SettingsLoad> {
    let path = path.0.clone();
    blocking(move || load(&path)).await
}

#[tauri::command]
pub async fn settings_save(
    settings: Map<String, Value>,
    path: State<'_, SettingsPath>,
) -> AppResult<()> {
    let path = path.0.clone();
    blocking(move || save(&path, settings)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn missing_file_loads_empty() {
        let dir = tempfile::tempdir().unwrap();
        let loaded = load(&dir.path().join("settings.json")).unwrap();
        assert!(loaded.settings.is_empty());
        assert!(loaded.notice.is_none());
    }

    #[test]
    fn round_trips() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut map = Map::new();
        map.insert("editor.fontSize".into(), json!(14));
        save(&path, map).unwrap();
        let loaded = load(&path).unwrap();
        assert_eq!(loaded.settings["editor.fontSize"], json!(14));
    }

    #[test]
    fn corrupt_file_is_kept_and_defaults_load() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        fs::write(&path, "{ broken").unwrap();
        let loaded = load(&path).unwrap();
        assert!(loaded.settings.is_empty());
        assert!(loaded.notice.is_some());
        assert!(!path.exists());
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }
}
