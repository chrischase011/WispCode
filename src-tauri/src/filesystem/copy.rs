use std::fs;
use std::io::{self, Write};
use std::path::Path;

use crate::error::{AppError, AppResult};
use crate::workspace::Workspace;

/// Folder copies stop here so pasting a dependency tree cannot run unbounded.
const MAX_COPY_ENTRIES: usize = 20_000;
const MAX_NAME_TRIES: u32 = 100;

/// Copies a workspace file or folder into `folder` under a free name and returns
/// the new entry's workspace-relative path. Never overwrites; symlinks inside a
/// copied folder are skipped.
pub fn copy_into(ws: &Workspace, source: &str, folder: &str) -> AppResult<String> {
    let name = source.rsplit('/').next().unwrap_or_default();
    if name.is_empty() {
        return Err(AppError::InvalidPath);
    }
    let from = ws.resolve_existing(source)?;
    let into = ws.resolve_existing(folder)?;
    if !into.is_dir() {
        return Err(AppError::InvalidPath);
    }
    let directory = fs::metadata(&from)?.is_dir();
    if directory {
        if into.starts_with(&from) {
            return Err(AppError::CopyIntoItself);
        }
        let mut seen = 0;
        count(&from, &mut seen)?;
    }
    for attempt in 0..MAX_NAME_TRIES {
        let candidate = copy_name(name, attempt, directory);
        let target = into.join(&candidate);
        let made = if directory {
            fs::create_dir(&target)
        } else {
            copy_file(&from, &target)
        };
        match made {
            Ok(()) => {
                if directory {
                    if let Err(err) = copy_tree(&from, &target) {
                        let _ = fs::remove_dir_all(&target);
                        return Err(err.into());
                    }
                }
                return Ok(if folder.is_empty() {
                    candidate
                } else {
                    format!("{folder}/{candidate}")
                });
            }
            Err(err) if err.kind() == io::ErrorKind::AlreadyExists => {}
            Err(err) => return Err(err.into()),
        }
    }
    Err(AppError::AlreadyExists)
}

/// `name`, then `name copy`, `name copy 2`…, keeping a file's extension last.
fn copy_name(name: &str, attempt: u32, directory: bool) -> String {
    if attempt == 0 {
        return name.to_owned();
    }
    let suffix = if attempt == 1 {
        " copy".to_owned()
    } else {
        format!(" copy {attempt}")
    };
    match name.rfind('.') {
        Some(dot) if !directory && dot > 0 => format!("{}{suffix}{}", &name[..dot], &name[dot..]),
        _ => format!("{name}{suffix}"),
    }
}

fn count(dir: &Path, seen: &mut usize) -> AppResult<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        *seen += 1;
        if *seen > MAX_COPY_ENTRIES {
            return Err(AppError::TooManyEntries {
                limit: MAX_COPY_ENTRIES,
            });
        }
        if entry.file_type()?.is_dir() {
            count(&entry.path(), seen)?;
        }
    }
    Ok(())
}

fn copy_tree(from: &Path, to: &Path) -> io::Result<()> {
    for entry in fs::read_dir(from)? {
        let entry = entry?;
        // DirEntry::file_type does not follow symlinks, so links are never traversed.
        let kind = entry.file_type()?;
        let target = to.join(entry.file_name());
        if kind.is_dir() {
            fs::create_dir(&target)?;
            copy_tree(&entry.path(), &target)?;
        } else if kind.is_file() {
            copy_file(&entry.path(), &target)?;
        }
    }
    Ok(())
}

fn copy_file(from: &Path, to: &Path) -> io::Result<()> {
    let mut source = fs::File::open(from)?;
    let permissions = source.metadata()?.permissions();
    let mut dest = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(to)?;
    let written = io::copy(&mut source, &mut dest).and_then(|_| dest.flush());
    drop(dest);
    if let Err(err) = written {
        let _ = fs::remove_file(to);
        return Err(err);
    }
    fs::set_permissions(to, permissions)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_copies_before_the_extension() {
        assert_eq!(copy_name("a.ts", 0, false), "a.ts");
        assert_eq!(copy_name("a.ts", 1, false), "a copy.ts");
        assert_eq!(copy_name("a.test.ts", 2, false), "a.test copy 2.ts");
        assert_eq!(copy_name(".env", 1, false), ".env copy");
        assert_eq!(copy_name("src.old", 1, true), "src.old copy");
    }

    #[test]
    fn copies_files_without_overwriting() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("lib")).unwrap();
        fs::write(dir.path().join("a.ts"), "one").unwrap();
        let ws = Workspace::open(dir.path()).unwrap();

        assert_eq!(copy_into(&ws, "a.ts", "lib").unwrap(), "lib/a.ts");
        assert_eq!(copy_into(&ws, "a.ts", "").unwrap(), "a copy.ts");
        assert_eq!(copy_into(&ws, "a.ts", "").unwrap(), "a copy 2.ts");
        assert_eq!(
            fs::read_to_string(dir.path().join("a copy.ts")).unwrap(),
            "one"
        );
        assert_eq!(fs::read_to_string(dir.path().join("a.ts")).unwrap(), "one");
    }

    #[test]
    fn copies_folders_recursively() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("src/nested")).unwrap();
        fs::write(dir.path().join("src/nested/x.rs"), "fn main() {}").unwrap();
        let ws = Workspace::open(dir.path()).unwrap();

        assert_eq!(copy_into(&ws, "src", "").unwrap(), "src copy");
        assert_eq!(
            fs::read_to_string(dir.path().join("src copy/nested/x.rs")).unwrap(),
            "fn main() {}"
        );
    }

    #[test]
    fn refuses_bad_targets() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("src/inner")).unwrap();
        fs::write(dir.path().join("a.ts"), "").unwrap();
        let ws = Workspace::open(dir.path()).unwrap();

        assert!(matches!(
            copy_into(&ws, "src", "src/inner"),
            Err(AppError::CopyIntoItself)
        ));
        assert!(matches!(
            copy_into(&ws, "src", "src"),
            Err(AppError::CopyIntoItself)
        ));
        assert!(matches!(
            copy_into(&ws, "a.ts", "a.ts"),
            Err(AppError::InvalidPath)
        ));
        assert!(matches!(
            copy_into(&ws, "", "src"),
            Err(AppError::InvalidPath)
        ));
        assert!(copy_into(&ws, "../outside", "").is_err());
    }
}
