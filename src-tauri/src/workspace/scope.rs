use std::io;
use std::path::{Component, Path, PathBuf};

use crate::error::{AppError, AppResult};

/// An open workspace folder. Every path the frontend sends is relative to `root`
/// and is resolved here, so the webview never names an absolute path.
#[derive(Debug)]
pub struct Workspace {
    root: PathBuf,
    name: String,
}

impl Workspace {
    pub fn open(path: &Path) -> AppResult<Self> {
        let root = dunce::canonicalize(path)?;
        if !root.is_dir() {
            return Err(AppError::InvalidPath);
        }
        let name = root
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| root.to_string_lossy().into_owned());
        Ok(Self { root, name })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn name(&self) -> &str {
        &self.name
    }

    /// Resolves an existing file or folder. Symbolic links are followed, and the
    /// final target must still be inside the workspace.
    pub fn resolve_existing(&self, relative: &str) -> AppResult<PathBuf> {
        let joined = self.root.join(parse_relative(relative)?);
        let real = dunce::canonicalize(joined)?;
        self.ensure_inside(&real)?;
        Ok(real)
    }

    /// Resolves a path whose last component may not exist yet. The parent folder
    /// must exist and be inside the workspace.
    pub fn resolve_for_write(&self, relative: &str) -> AppResult<PathBuf> {
        let rel = parse_relative(relative)?;
        let file_name = rel.file_name().ok_or(AppError::InvalidPath)?.to_owned();
        let joined = self.root.join(&rel);
        match dunce::canonicalize(&joined) {
            Ok(real) => {
                self.ensure_inside(&real)?;
                Ok(real)
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                let parent = joined.parent().ok_or(AppError::InvalidPath)?;
                let real_parent = dunce::canonicalize(parent)?;
                self.ensure_inside(&real_parent)?;
                Ok(real_parent.join(file_name))
            }
            Err(err) => Err(err.into()),
        }
    }

    /// Resolves an existing entry without following a final symlink, so a rename or
    /// delete acts on the link itself. The root is refused.
    pub fn resolve_entry(&self, relative: &str) -> AppResult<PathBuf> {
        let rel = parse_relative(relative)?;
        let name = rel.file_name().ok_or(AppError::InvalidPath)?.to_owned();
        let joined = self.root.join(&rel);
        let parent = joined.parent().ok_or(AppError::InvalidPath)?;
        let real_parent = dunce::canonicalize(parent)?;
        self.ensure_inside(&real_parent)?;
        let path = real_parent.join(name);
        std::fs::symlink_metadata(&path)?;
        Ok(path)
    }

    fn ensure_inside(&self, path: &Path) -> AppResult<()> {
        // `starts_with` compares whole components, so `/work-other` is not inside `/work`.
        if path.starts_with(&self.root) {
            Ok(())
        } else {
            Err(AppError::OutsideWorkspace)
        }
    }
}

/// Parses a workspace-relative path that uses `/` separators. The empty string is the
/// workspace root. Absolute paths, `.` and `..` segments, empty segments, and (on
/// Windows) drive, stream and backslash syntax are rejected.
pub fn parse_relative(relative: &str) -> AppResult<PathBuf> {
    let mut out = PathBuf::new();
    if relative.is_empty() {
        return Ok(out);
    }
    for segment in relative.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." || segment.contains('\0') {
            return Err(AppError::InvalidPath);
        }
        #[cfg(windows)]
        if segment.contains(['\\', ':']) {
            return Err(AppError::InvalidPath);
        }
        out.push(segment);
    }
    if out.components().all(|c| matches!(c, Component::Normal(_))) {
        Ok(out)
    } else {
        Err(AppError::InvalidPath)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn workspace() -> (tempfile::TempDir, Workspace) {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("project/src")).unwrap();
        fs::write(dir.path().join("project/src/main.rs"), "fn main() {}").unwrap();
        fs::write(dir.path().join("outside.txt"), "secret").unwrap();
        let ws = Workspace::open(&dir.path().join("project")).unwrap();
        (dir, ws)
    }

    #[test]
    fn parses_valid_relative_paths() {
        assert_eq!(parse_relative("").unwrap(), PathBuf::new());
        assert_eq!(
            parse_relative("src/main.rs").unwrap(),
            PathBuf::from("src").join("main.rs")
        );
        assert!(parse_relative("données/ファイル.txt").is_ok());
    }

    #[test]
    fn rejects_traversal_and_absolute_paths() {
        for bad in [
            "..",
            "../x",
            "src/../../x",
            "./src",
            "/etc/passwd",
            "src//x",
            "src/",
            "a\0b",
        ] {
            assert!(parse_relative(bad).is_err(), "accepted {bad:?}");
        }
    }

    #[cfg(windows)]
    #[test]
    fn rejects_windows_specific_syntax() {
        for bad in ["C:/Windows", "C:", "src\\..\\..\\x", "file.txt:stream"] {
            assert!(parse_relative(bad).is_err(), "accepted {bad:?}");
        }
    }

    #[test]
    fn resolves_files_inside_workspace() {
        let (_dir, ws) = workspace();
        let path = ws.resolve_existing("src/main.rs").unwrap();
        assert!(path.ends_with(Path::new("src").join("main.rs")));
        assert_eq!(ws.name(), "project");
    }

    #[test]
    fn missing_files_report_not_found() {
        let (_dir, ws) = workspace();
        assert!(matches!(
            ws.resolve_existing("nope.txt"),
            Err(AppError::NotFound)
        ));
    }

    #[test]
    fn resolves_new_file_in_existing_folder() {
        let (_dir, ws) = workspace();
        let path = ws.resolve_for_write("src/new.rs").unwrap();
        assert!(path.starts_with(ws.root()));
        assert!(ws.resolve_for_write("missing/new.rs").is_err());
    }

    #[test]
    fn symlink_escaping_workspace_is_rejected() {
        let (dir, ws) = workspace();
        let link = ws.root().join("escape.txt");
        if !make_file_symlink(&dir.path().join("outside.txt"), &link) {
            // Creating symlinks needs Developer Mode or admin rights on Windows.
            eprintln!("skipping: cannot create symlinks on this machine");
            return;
        }
        assert!(matches!(
            ws.resolve_existing("escape.txt"),
            Err(AppError::OutsideWorkspace)
        ));
        assert!(matches!(
            ws.resolve_for_write("escape.txt"),
            Err(AppError::OutsideWorkspace)
        ));
    }

    /// Directory junctions need no special rights, so this escape check always runs
    /// on Windows even where file symlinks cannot be created.
    #[cfg(windows)]
    #[test]
    fn junction_escaping_workspace_is_rejected() {
        let (dir, ws) = workspace();
        let outside = dir.path().join("elsewhere");
        fs::create_dir(&outside).unwrap();
        fs::write(outside.join("secret.txt"), "secret").unwrap();
        let link = ws.root().join("linked");
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&link)
            .arg(&outside)
            .output()
            .unwrap()
            .status;
        assert!(status.success(), "mklink /J failed");

        assert!(matches!(
            ws.resolve_existing("linked/secret.txt"),
            Err(AppError::OutsideWorkspace)
        ));
        assert!(matches!(
            ws.resolve_for_write("linked/new.txt"),
            Err(AppError::OutsideWorkspace)
        ));
    }

    #[cfg(unix)]
    fn make_file_symlink(target: &Path, link: &Path) -> bool {
        std::os::unix::fs::symlink(target, link).is_ok()
    }

    #[cfg(windows)]
    fn make_file_symlink(target: &Path, link: &Path) -> bool {
        std::os::windows::fs::symlink_file(target, link).is_ok()
    }
}
