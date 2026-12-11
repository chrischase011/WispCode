//! Language servers WispCode knows how to start, found on the person's PATH.
//! Nothing is downloaded or installed here.

use std::env;
use std::path::{Path, PathBuf};

pub struct Candidate {
    pub program: &'static str,
    pub args: &'static [&'static str],
}

/// Server ids the frontend may ask for, each with its programs in order of preference.
const SERVERS: &[(&str, &[Candidate])] = &[
    (
        "typescript",
        &[
            Candidate {
                program: "typescript-language-server",
                args: &["--stdio"],
            },
            Candidate {
                program: "vtsls",
                args: &["--stdio"],
            },
        ],
    ),
    (
        "rust",
        &[Candidate {
            program: "rust-analyzer",
            args: &[],
        }],
    ),
    (
        "python",
        &[
            Candidate {
                program: "pyright-langserver",
                args: &["--stdio"],
            },
            Candidate {
                program: "basedpyright-langserver",
                args: &["--stdio"],
            },
            Candidate {
                program: "pylsp",
                args: &[],
            },
        ],
    ),
];

pub fn ids() -> impl Iterator<Item = &'static str> {
    SERVERS.iter().map(|(id, _)| *id)
}

pub fn is_known(id: &str) -> bool {
    SERVERS.iter().any(|(known, _)| *known == id)
}

/// The first installed program for `id`, with its arguments.
pub fn find(id: &str) -> Option<(PathBuf, &'static Candidate)> {
    let (_, candidates) = SERVERS.iter().find(|(known, _)| *known == id)?;
    let path = env::var_os("PATH")?;
    let dirs: Vec<PathBuf> = env::split_paths(&path)
        .filter(|dir| dir.is_absolute())
        .collect();
    candidates
        .iter()
        .find_map(|c| locate(&dirs, c.program).map(|p| (p, c)))
}

/// Any installed program on PATH, using the same rules as language servers.
pub(crate) fn find_program(program: &str) -> Option<PathBuf> {
    let path = env::var_os("PATH")?;
    let dirs: Vec<PathBuf> = env::split_paths(&path)
        .filter(|dir| dir.is_absolute())
        .collect();
    locate(&dirs, program)
}

fn locate(dirs: &[PathBuf], program: &str) -> Option<PathBuf> {
    dirs.iter().find_map(|dir| executable_in(dir, program))
}

// npm installs an extensionless shell script next to the .cmd shim on Windows, so only
// real Windows executables are considered there.
#[cfg(windows)]
fn executable_in(dir: &Path, program: &str) -> Option<PathBuf> {
    ["exe", "cmd", "bat"]
        .iter()
        .map(|ext| dir.join(format!("{program}.{ext}")))
        .find(|candidate| candidate.is_file())
}

#[cfg(not(windows))]
fn executable_in(dir: &Path, program: &str) -> Option<PathBuf> {
    use std::os::unix::fs::PermissionsExt;
    let candidate = dir.join(program);
    let meta = candidate.metadata().ok()?;
    (meta.is_file() && meta.permissions().mode() & 0o111 != 0).then_some(candidate)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_only_listed_servers() {
        assert!(is_known("rust"));
        assert!(!is_known("../rust"));
        assert_eq!(ids().count(), 3);
    }

    #[test]
    fn locates_programs_in_order() {
        let dir = tempfile::tempdir().unwrap();
        let name = if cfg!(windows) {
            "fake-ls.cmd"
        } else {
            "fake-ls"
        };
        let file = dir.path().join(name);
        std::fs::write(&file, "").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let dirs = vec![dir.path().to_path_buf()];
        assert_eq!(locate(&dirs, "fake-ls"), Some(file));
        assert_eq!(locate(&dirs, "missing-ls"), None);
    }

    #[cfg(windows)]
    #[test]
    fn ignores_extensionless_scripts_on_windows() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("fake-ls"), "").unwrap();
        assert_eq!(locate(&[dir.path().to_path_buf()], "fake-ls"), None);
    }
}
