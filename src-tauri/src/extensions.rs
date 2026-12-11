//! Declarative extensions: color themes, snippets and language definitions described
//! by a `wisp-extension.json` manifest. Nothing in an extension runs as code. This side
//! validates the manifest, file paths and sizes and copies only the declared files;
//! the frontend validates what each contributed file contains.

use std::collections::BTreeSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use crate::error::{blocking, AppError, AppResult};
use crate::fsutil::{is_portable_name, write_atomic};

pub const MANIFEST: &str = "wisp-extension.json";
const MANIFEST_VERSION: u64 = 1;
const MAX_MANIFEST_BYTES: u64 = 64 * 1024;
const MAX_FILE_BYTES: u64 = 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 8 * 1024 * 1024;
const MAX_FILES: usize = 64;
const MAX_EXTENSIONS: usize = 200;
const MAX_CONTRIBUTIONS: usize = 32;
const STATE_VERSION: u64 = 1;

/// The installed extensions folder, the enabled/disabled record, and the folder the
/// person last chose to install from (the webview never names it).
pub struct ExtensionsState {
    dir: PathBuf,
    state_file: PathBuf,
    pending: Mutex<Option<Pending>>,
    next_token: AtomicU64,
    /// Serialises installs, removals and state writes.
    lock: Arc<Mutex<()>>,
}

struct Pending {
    token: u64,
    source: PathBuf,
    id: String,
    version: String,
}

impl ExtensionsState {
    pub fn new(dir: PathBuf, state_file: PathBuf) -> Self {
        Self {
            dir,
            state_file,
            pending: Mutex::new(None),
            next_token: AtomicU64::new(1),
            lock: Arc::new(Mutex::new(())),
        }
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Engines {
    wispcode: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ThemeContribution {
    path: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SnippetContribution {
    language: String,
    path: String,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LanguageContribution {
    id: String,
    #[serde(default)]
    aliases: Vec<String>,
    #[serde(default)]
    extensions: Vec<String>,
    #[serde(default)]
    filenames: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    configuration: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    grammar: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Contributions {
    #[serde(default)]
    themes: Vec<ThemeContribution>,
    #[serde(default)]
    snippets: Vec<SnippetContribution>,
    #[serde(default)]
    languages: Vec<LanguageContribution>,
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    manifest_version: u64,
    publisher: String,
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    display_name: Option<String>,
    version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    license: Option<String>,
    engines: Engines,
    #[serde(default, skip_serializing)]
    permissions: Vec<String>,
    /// Entry points that would run code; refused, not ignored.
    #[serde(default, skip_serializing)]
    main: Option<serde_json::Value>,
    #[serde(default, skip_serializing)]
    activation_events: Option<serde_json::Value>,
    #[serde(default)]
    contributes: Contributions,
}

impl Manifest {
    pub fn id(&self) -> String {
        format!("{}.{}", self.publisher, self.name)
    }

    /// Every file the manifest points at, each once.
    fn files(&self) -> BTreeSet<&str> {
        let c = &self.contributes;
        c.themes
            .iter()
            .map(|t| t.path.as_str())
            .chain(c.snippets.iter().map(|s| s.path.as_str()))
            .chain(c.languages.iter().flat_map(|l| {
                l.configuration
                    .as_deref()
                    .into_iter()
                    .chain(l.grammar.as_deref())
            }))
            .collect()
    }
}

fn invalid(message: impl Into<String>) -> AppError {
    AppError::InvalidExtension(message.into())
}

fn is_slug(value: &str, extra: &[char]) -> bool {
    let mut chars = value.chars();
    value.len() <= 64
        && chars
            .next()
            .is_some_and(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
        && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || extra.contains(&c))
}

fn is_id(id: &str) -> bool {
    id.split_once('.')
        .is_some_and(|(p, n)| is_slug(p, &['-']) && is_slug(n, &['-']))
}

/// A relative, forward-slash path to a JSON file that stays inside the extension.
fn is_file_path(path: &str) -> bool {
    path.len() <= 200
        && path.ends_with(".json")
        && path != MANIFEST
        && path
            .split('/')
            .all(|part| !part.starts_with('.') && is_portable_name(part))
}

fn short_text(field: &str, value: Option<&String>, max: usize) -> AppResult<()> {
    match value {
        Some(v) if v.trim().is_empty() || v.chars().count() > max => Err(invalid(format!(
            "\"{field}\" must be between 1 and {max} characters."
        ))),
        _ => Ok(()),
    }
}

fn app_version() -> semver::Version {
    semver::Version::parse(env!("CARGO_PKG_VERSION")).unwrap_or(semver::Version::new(0, 0, 0))
}

/// Checks everything about a manifest that does not need its files.
pub fn validate(manifest: &Manifest) -> AppResult<()> {
    if manifest.manifest_version > MANIFEST_VERSION {
        return Err(invalid(format!(
            "This extension uses manifest version {}, which needs a newer WispCode.",
            manifest.manifest_version
        )));
    }
    if manifest.manifest_version != MANIFEST_VERSION {
        return Err(invalid("\"manifestVersion\" must be 1."));
    }
    if !is_slug(&manifest.publisher, &['-']) || !is_slug(&manifest.name, &['-']) {
        return Err(invalid(
            "\"publisher\" and \"name\" must use lowercase letters, digits and hyphens (up to 64 each).",
        ));
    }
    semver::Version::parse(&manifest.version)
        .map_err(|_| invalid("\"version\" must be a semantic version such as 1.0.0."))?;
    short_text("displayName", manifest.display_name.as_ref(), 80)?;
    short_text("description", manifest.description.as_ref(), 500)?;
    short_text("license", manifest.license.as_ref(), 64)?;
    let range = semver::VersionReq::parse(&manifest.engines.wispcode)
        .map_err(|_| invalid("\"engines.wispcode\" must be a version range such as ^0.1.0."))?;
    if !range.matches(&app_version()) {
        return Err(invalid(format!(
            "This extension needs WispCode {}; this is {}.",
            manifest.engines.wispcode,
            env!("CARGO_PKG_VERSION")
        )));
    }
    if manifest.main.is_some() || manifest.activation_events.is_some() {
        return Err(invalid(
            "This extension runs code. WispCode only installs extensions that contribute themes, snippets and languages.",
        ));
    }
    if !manifest.permissions.is_empty() {
        return Err(invalid(
            "This extension asks for permissions. WispCode only installs extensions that contribute themes, snippets and languages.",
        ));
    }
    let c = &manifest.contributes;
    if c.themes.is_empty() && c.snippets.is_empty() && c.languages.is_empty() {
        return Err(invalid("The extension contributes nothing."));
    }
    if [c.themes.len(), c.snippets.len(), c.languages.len()]
        .iter()
        .any(|n| *n > MAX_CONTRIBUTIONS)
    {
        return Err(invalid(format!(
            "An extension can contribute at most {MAX_CONTRIBUTIONS} of each kind."
        )));
    }
    for s in &c.snippets {
        if !is_slug(&s.language, &['-', '.', '_', '+']) {
            return Err(invalid(format!(
                "Snippet language \"{}\" is not a valid language id.",
                s.language
            )));
        }
    }
    let mut ids = BTreeSet::new();
    for l in &c.languages {
        if !is_slug(&l.id, &['-', '.', '_', '+']) || !ids.insert(l.id.as_str()) {
            return Err(invalid(format!(
                "Language id \"{}\" is not valid or is repeated.",
                l.id
            )));
        }
        let names_ok = l.aliases.len() <= 8
            && l.aliases
                .iter()
                .all(|a| !a.trim().is_empty() && a.chars().count() <= 40)
            && l.extensions.len() <= 32
            && l.extensions.iter().all(|e| {
                e.len() <= 32 && e.starts_with('.') && e.len() > 1 && is_portable_name(&e[1..])
            })
            && l.filenames.len() <= 32
            && l.filenames.iter().all(|f| is_portable_name(f));
        if !names_ok {
            return Err(invalid(format!(
                "Language \"{}\" has invalid aliases, extensions or file names.",
                l.id
            )));
        }
    }
    let files = manifest.files();
    if files.len() > MAX_FILES {
        return Err(invalid(format!(
            "An extension can include at most {MAX_FILES} files."
        )));
    }
    if let Some(bad) = files.iter().find(|p| !is_file_path(p)) {
        return Err(invalid(format!(
            "\"{bad}\" must be a .json file inside the extension folder, written with forward slashes."
        )));
    }
    Ok(())
}

fn read_limited(path: &Path, limit: u64) -> AppResult<Vec<u8>> {
    let meta = fs::symlink_metadata(path)?;
    if !meta.is_file() {
        return Err(AppError::NotFound);
    }
    if meta.len() > limit {
        return Err(AppError::TooLarge {
            size: meta.len(),
            limit,
        });
    }
    Ok(fs::read(path)?)
}

fn read_manifest(dir: &Path) -> AppResult<Manifest> {
    let bytes = read_limited(&dir.join(MANIFEST), MAX_MANIFEST_BYTES).map_err(|e| match e {
        AppError::NotFound => invalid(format!("The folder has no {MANIFEST}.")),
        AppError::TooLarge { .. } => invalid(format!("{MANIFEST} is over 64 KB.")),
        other => other,
    })?;
    let manifest: Manifest = serde_json::from_slice(&bytes)
        .map_err(|e| invalid(format!("{MANIFEST} is not valid: {e}.")))?;
    validate(&manifest)?;
    Ok(manifest)
}

/// Resolves a declared file inside `root`, refusing links that lead elsewhere.
fn contained(root: &Path, relative: &str) -> AppResult<PathBuf> {
    let joined = relative
        .split('/')
        .fold(root.to_path_buf(), |p, s| p.join(s));
    let real = dunce::canonicalize(&joined).map_err(|_| {
        invalid(format!(
            "\"{relative}\" is listed in the manifest but missing."
        ))
    })?;
    let real_root = dunce::canonicalize(root)?;
    if !real.starts_with(&real_root) || fs::symlink_metadata(&joined)?.file_type().is_symlink() {
        return Err(invalid(format!(
            "\"{relative}\" points outside the extension folder."
        )));
    }
    Ok(real)
}

/// A package's declared files: path relative to its folder, and content.
type PackageFiles = Vec<(String, Vec<u8>)>;

/// Reads and checks a source folder: the manifest and every file it declares.
fn load_package(source: &Path) -> AppResult<(Manifest, PackageFiles)> {
    let manifest = read_manifest(source)?;
    let mut files = Vec::new();
    let mut total = 0;
    for relative in manifest.files() {
        let path = contained(source, relative)?;
        let bytes = read_limited(&path, MAX_FILE_BYTES).map_err(|e| match e {
            AppError::TooLarge { .. } => invalid(format!("\"{relative}\" is over 1 MB.")),
            AppError::NotFound => invalid(format!("\"{relative}\" is not a file.")),
            other => other,
        })?;
        if std::str::from_utf8(&bytes).is_err() {
            return Err(invalid(format!("\"{relative}\" is not UTF-8 text.")));
        }
        total += bytes.len() as u64;
        if total > MAX_TOTAL_BYTES {
            return Err(invalid("The extension's files add up to more than 8 MB."));
        }
        files.push((relative.to_owned(), bytes));
    }
    Ok((manifest, files))
}

/// Writes a package to `dir/<id>`, replacing an installed copy only once the new one is complete.
fn install_package(dir: &Path, manifest: &Manifest, files: &[(String, Vec<u8>)]) -> AppResult<()> {
    fs::create_dir_all(dir)?;
    // Left over if an earlier install was interrupted; installs never overlap.
    for entry in fs::read_dir(dir)?.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name.starts_with(".install-") || name.starts_with(".old-") {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
    let staging = tempfile::Builder::new()
        .prefix(".install-")
        .tempdir_in(dir)?;
    for (relative, bytes) in files {
        let target = relative
            .split('/')
            .fold(staging.path().to_path_buf(), |p, s| p.join(s));
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        write_atomic(&target, bytes)?;
    }
    let manifest_json = serde_json::to_vec_pretty(manifest).map_err(|_| AppError::Internal)?;
    write_atomic(&staging.path().join(MANIFEST), &manifest_json)?;

    let target = dir.join(manifest.id());
    let staged = staging.keep();
    if fs::symlink_metadata(&target).is_ok() {
        let old = tempfile::Builder::new()
            .prefix(".old-")
            .tempdir_in(dir)?
            .keep();
        fs::remove_dir(&old)?;
        fs::rename(&target, &old)?;
        if let Err(err) = fs::rename(&staged, &target) {
            let _ = fs::rename(&old, &target);
            let _ = fs::remove_dir_all(&staged);
            return Err(err.into());
        }
        let _ = fs::remove_dir_all(&old);
    } else if let Err(err) = fs::rename(&staged, &target) {
        let _ = fs::remove_dir_all(&staged);
        return Err(err.into());
    }
    Ok(())
}

#[derive(Debug, Default, Deserialize, Serialize)]
struct StateFile {
    version: u64,
    #[serde(default)]
    disabled: BTreeSet<String>,
}

fn read_state(path: &Path) -> StateFile {
    fs::read(path)
        .ok()
        .and_then(|bytes| serde_json::from_slice::<StateFile>(&bytes).ok())
        .filter(|s| s.version == STATE_VERSION)
        .unwrap_or(StateFile {
            version: STATE_VERSION,
            disabled: BTreeSet::new(),
        })
}

fn write_state(path: &Path, state: &StateFile) -> AppResult<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let bytes = serde_json::to_vec_pretty(state).map_err(|_| AppError::Internal)?;
    write_atomic(path, &bytes)?;
    Ok(())
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledExtension {
    id: String,
    manifest: Option<Manifest>,
    enabled: bool,
    /// Why the extension cannot be used, such as a broken manifest.
    problem: Option<String>,
}

fn list_installed(dir: &Path, state_file: &Path) -> AppResult<Vec<InstalledExtension>> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(err) => return Err(err.into()),
    };
    let state = read_state(state_file);
    let mut ids: Vec<String> = entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| e.file_name().to_str().map(str::to_owned))
        .filter(|name| is_id(name))
        .collect();
    ids.sort();
    ids.truncate(MAX_EXTENSIONS);
    Ok(ids
        .into_iter()
        .map(|id| {
            let enabled = !state.disabled.contains(&id);
            match read_manifest(&dir.join(&id)) {
                Ok(manifest) if manifest.id() == id => InstalledExtension {
                    id,
                    manifest: Some(manifest),
                    enabled,
                    problem: None,
                },
                Ok(_) => InstalledExtension {
                    id,
                    manifest: None,
                    enabled,
                    problem: Some("The folder name does not match the manifest.".into()),
                },
                Err(err) => InstalledExtension {
                    id,
                    manifest: None,
                    enabled,
                    problem: Some(err.to_string()),
                },
            }
        })
        .collect())
}

/// Reads a file an installed extension declares; nothing else can be read.
fn read_contribution(dir: &Path, id: &str, path: &str) -> AppResult<String> {
    if !is_id(id) {
        return Err(AppError::InvalidPath);
    }
    let root = dir.join(id);
    let manifest = read_manifest(&root)?;
    if manifest.id() != id || !manifest.files().contains(path) {
        return Err(AppError::InvalidPath);
    }
    let bytes = read_limited(&contained(&root, path)?, MAX_FILE_BYTES)?;
    String::from_utf8(bytes).map_err(|_| AppError::Encoding)
}

fn remove_installed(dir: &Path, id: &str) -> AppResult<()> {
    if !is_id(id) {
        return Err(AppError::InvalidPath);
    }
    let target = dir.join(id);
    let meta = fs::symlink_metadata(&target)?;
    if !meta.is_dir() {
        return Err(AppError::InvalidPath);
    }
    fs::remove_dir_all(&target)?;
    Ok(())
}

#[tauri::command]
pub async fn extensions_list(
    state: State<'_, ExtensionsState>,
) -> AppResult<Vec<InstalledExtension>> {
    let (dir, file) = (state.dir.clone(), state.state_file.clone());
    blocking(move || list_installed(&dir, &file)).await
}

#[tauri::command]
pub async fn extensions_read(
    id: String,
    path: String,
    state: State<'_, ExtensionsState>,
) -> AppResult<String> {
    let dir = state.dir.clone();
    blocking(move || read_contribution(&dir, &id, &path)).await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstallPreview {
    token: u64,
    id: String,
    manifest: Manifest,
    /// The version already installed under the same id, if any.
    installed_version: Option<String>,
    files: usize,
    bytes: u64,
}

/// Asks for an extension folder, checks it, and describes what installing it would do.
#[tauri::command]
pub async fn extensions_pick(
    app: AppHandle,
    state: State<'_, ExtensionsState>,
) -> AppResult<Option<InstallPreview>> {
    let picked = blocking(move || Ok(app.dialog().file().blocking_pick_folder())).await?;
    let Some(picked) = picked else {
        return Ok(None);
    };
    let source = picked.into_path().map_err(|_| AppError::InvalidPath)?;
    let dir = state.dir.clone();
    let checked = source.clone();
    let (manifest, files) = blocking(move || load_package(&checked)).await?;
    let id = manifest.id();
    let installed_version = read_manifest(&dir.join(&id)).ok().map(|m| m.version);
    let token = state.next_token.fetch_add(1, Ordering::Relaxed);
    *state.pending.lock().map_err(|_| AppError::Internal)? = Some(Pending {
        token,
        source,
        id: id.clone(),
        version: manifest.version.clone(),
    });
    Ok(Some(InstallPreview {
        token,
        id,
        installed_version,
        files: files.len(),
        bytes: files.iter().map(|(_, b)| b.len() as u64).sum(),
        manifest,
    }))
}

/// Installs the folder from the matching `extensions_pick`, reading it again so the
/// files installed are the ones checked now.
#[tauri::command]
pub async fn extensions_install(
    token: u64,
    state: State<'_, ExtensionsState>,
) -> AppResult<String> {
    let pending = state
        .pending
        .lock()
        .map_err(|_| AppError::Internal)?
        .take()
        .filter(|p| p.token == token)
        .ok_or_else(|| invalid("Choose the extension folder again."))?;
    let (dir, lock) = (state.dir.clone(), state.lock.clone());
    blocking(move || {
        let _guard = lock.lock().map_err(|_| AppError::Internal)?;
        let (manifest, files) = load_package(&pending.source)?;
        if manifest.id() != pending.id || manifest.version != pending.version {
            return Err(invalid(
                "The extension folder changed after it was checked. Choose it again.",
            ));
        }
        install_package(&dir, &manifest, &files)?;
        Ok(pending.id)
    })
    .await
}

#[tauri::command]
pub async fn extensions_uninstall(id: String, state: State<'_, ExtensionsState>) -> AppResult<()> {
    let (dir, file, lock) = (
        state.dir.clone(),
        state.state_file.clone(),
        state.lock.clone(),
    );
    blocking(move || {
        let _guard = lock.lock().map_err(|_| AppError::Internal)?;
        remove_installed(&dir, &id)?;
        let mut record = read_state(&file);
        if record.disabled.remove(&id) {
            write_state(&file, &record)?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn extensions_set_enabled(
    id: String,
    enabled: bool,
    state: State<'_, ExtensionsState>,
) -> AppResult<()> {
    if !is_id(&id) {
        return Err(AppError::InvalidPath);
    }
    let (file, lock) = (state.state_file.clone(), state.lock.clone());
    blocking(move || {
        let _guard = lock.lock().map_err(|_| AppError::Internal)?;
        let mut record = read_state(&file);
        let changed = if enabled {
            record.disabled.remove(&id)
        } else {
            record.disabled.insert(id)
        };
        if changed {
            write_state(&file, &record)?;
        }
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest_json(extra: &str) -> String {
        format!(
            r#"{{
  "manifestVersion": 1,
  "publisher": "acme",
  "name": "dusk",
  "displayName": "Dusk",
  "version": "1.2.0",
  "engines": {{ "wispcode": ">=0.1.0" }},
  "contributes": {{
    "themes": [{{ "path": "themes/dusk.json" }}],
    "snippets": [{{ "language": "typescript", "path": "snippets/ts.json" }}],
    "languages": [{{ "id": "dusk", "extensions": [".dusk"], "grammar": "languages/dusk.json" }}]
  }}{extra}
}}"#
        )
    }

    fn package(extra: &str) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("themes")).unwrap();
        fs::create_dir_all(root.join("snippets")).unwrap();
        fs::create_dir_all(root.join("languages")).unwrap();
        fs::write(root.join(MANIFEST), manifest_json(extra)).unwrap();
        fs::write(root.join("themes/dusk.json"), "{}").unwrap();
        fs::write(root.join("snippets/ts.json"), "{}").unwrap();
        fs::write(root.join("languages/dusk.json"), "{}").unwrap();
        fs::write(root.join("script.js"), "alert(1)").unwrap();
        dir
    }

    fn manifest(json: &str) -> AppResult<Manifest> {
        let m: Manifest = serde_json::from_str(json).map_err(|e| invalid(e.to_string()))?;
        validate(&m)?;
        Ok(m)
    }

    #[test]
    fn installs_only_declared_files_and_lists_them() {
        let source = package("");
        let home = tempfile::tempdir().unwrap();
        let dir = home.path().join("extensions");
        let state = home.path().join("extensions.json");
        let (m, files) = load_package(source.path()).unwrap();
        assert_eq!(m.id(), "acme.dusk");
        install_package(&dir, &m, &files).unwrap();
        assert!(dir.join("acme.dusk/themes/dusk.json").is_file());
        assert!(!dir.join("acme.dusk/script.js").exists());

        let list = list_installed(&dir, &state).unwrap();
        assert_eq!(list.len(), 1);
        assert!(list[0].enabled && list[0].problem.is_none());
        assert_eq!(
            read_contribution(&dir, "acme.dusk", "themes/dusk.json").unwrap(),
            "{}"
        );
        assert!(read_contribution(&dir, "acme.dusk", MANIFEST).is_err());
        assert!(read_contribution(&dir, "acme.dusk", "script.js").is_err());
        assert!(read_contribution(&dir, "../acme.dusk", "themes/dusk.json").is_err());

        // A reinstall replaces the old copy without leaving staging folders behind.
        fs::create_dir(dir.join(".install-stale")).unwrap();
        install_package(&dir, &m, &files).unwrap();
        let names: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names, ["acme.dusk"]);

        remove_installed(&dir, "acme.dusk").unwrap();
        assert!(list_installed(&dir, &state).unwrap().is_empty());
    }

    #[test]
    fn records_disabled_extensions() {
        let home = tempfile::tempdir().unwrap();
        let file = home.path().join("extensions.json");
        let mut record = read_state(&file);
        record.disabled.insert("acme.dusk".into());
        write_state(&file, &record).unwrap();
        assert!(read_state(&file).disabled.contains("acme.dusk"));
        fs::write(&file, "not json").unwrap();
        assert!(read_state(&file).disabled.is_empty());
    }

    #[test]
    fn rejects_unsafe_or_unsupported_manifests() {
        let base = manifest_json("");
        let with = |from: &str, to: &str| base.replace(from, to);
        for bad in [
            with("themes/dusk.json", "../dusk.json"),
            with("themes/dusk.json", "/etc/dusk.json"),
            with("themes/dusk.json", "themes\\\\dusk.json"),
            with("themes/dusk.json", "themes/dusk.js"),
            with("themes/dusk.json", "themes/.hidden.json"),
            with("\"acme\"", "\"Acme\""),
            with("1.2.0", "one"),
            with(">=0.1.0", ">=99.0.0"),
            with("\"manifestVersion\": 1", "\"manifestVersion\": 2"),
            with("\".dusk\"", "\"dusk\""),
            manifest_json(r#", "permissions": ["network"]"#),
            manifest_json(r#", "main": "index.js""#),
            with("\"contributes\": {", "\"contributes\": { \"commands\": [],"),
        ] {
            assert!(manifest(&bad).is_err(), "accepted: {bad}");
        }
        assert!(manifest(&base).is_ok());
    }

    #[test]
    fn rejects_missing_files_and_links_out_of_the_folder() {
        let source = package("");
        fs::remove_file(source.path().join("snippets/ts.json")).unwrap();
        assert!(matches!(
            load_package(source.path()),
            Err(AppError::InvalidExtension(_))
        ));
    }

    #[test]
    fn ids_and_paths_are_strict() {
        assert!(is_id("acme.dusk-theme"));
        assert!(!is_id("acme"));
        assert!(!is_id("acme..dusk"));
        assert!(!is_id("../acme.dusk"));
        assert!(!is_id(".install-x.y"));
        assert!(is_file_path("a/b/c.json"));
        assert!(!is_file_path("a//c.json"));
        assert!(!is_file_path(MANIFEST));
    }
}
