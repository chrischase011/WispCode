use std::env;
use std::path::{Path, PathBuf};

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Shell {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub name: String,
}

impl Shell {
    fn new(program: PathBuf, args: &[&str]) -> Self {
        let name = program
            .file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| "shell".into());
        Self {
            program,
            args: args.iter().map(|a| (*a).to_owned()).collect(),
            name,
        }
    }
}

fn find_on_path(name: &str) -> Option<PathBuf> {
    let paths = env::var_os("PATH")?;
    env::split_paths(&paths)
        .map(|dir| dir.join(name))
        .find(|candidate| candidate.is_file())
}

/// A configured shell must be an absolute path to an existing file; otherwise the platform default is detected.
pub fn resolve(configured: Option<&str>) -> AppResult<Shell> {
    if let Some(path) = configured.map(str::trim).filter(|p| !p.is_empty()) {
        let program = Path::new(path);
        if !program.is_absolute() || !program.is_file() {
            return Err(AppError::ShellNotFound);
        }
        return Ok(Shell::new(program.to_path_buf(), &[]));
    }
    detect().ok_or(AppError::ShellNotFound)
}

#[cfg(windows)]
fn detect() -> Option<Shell> {
    if let Some(pwsh) = find_on_path("pwsh.exe") {
        return Some(Shell::new(pwsh, &["-NoLogo"]));
    }
    if let Some(powershell) = find_on_path("powershell.exe") {
        return Some(Shell::new(powershell, &["-NoLogo"]));
    }
    env::var_os("ComSpec")
        .map(PathBuf::from)
        .filter(|p| p.is_file())
        .or_else(|| find_on_path("cmd.exe"))
        .map(|cmd| Shell::new(cmd, &[]))
}

#[cfg(not(windows))]
fn detect() -> Option<Shell> {
    let from_env = env::var_os("SHELL")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute() && p.is_file());
    from_env
        .or_else(|| {
            ["/bin/bash", "/bin/zsh", "/bin/sh"]
                .iter()
                .map(PathBuf::from)
                .find(|p| p.is_file())
        })
        .map(|program| Shell::new(program, &["-l"]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_a_shell() {
        let shell = resolve(None).unwrap();
        assert!(shell.program.is_file());
        assert!(!shell.name.is_empty());
    }

    #[test]
    fn rejects_relative_or_missing_configured_shells() {
        assert!(matches!(
            resolve(Some("bash")),
            Err(AppError::ShellNotFound)
        ));
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("nope.exe");
        assert!(matches!(
            resolve(missing.to_str()),
            Err(AppError::ShellNotFound)
        ));
    }

    #[test]
    fn blank_configured_shell_means_detect() {
        assert_eq!(resolve(Some("  ")).unwrap(), resolve(None).unwrap());
    }
}
