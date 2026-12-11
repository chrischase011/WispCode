use std::fs;
use std::io::{self, Write};
use std::path::Path;
use std::thread;
use std::time::Duration;

/// Writes `bytes` to `target` so that readers see either the old or the new content,
/// never a partial file: the data goes to a temporary file in the same directory, is
/// flushed to disk, and then renamed over the target.
///
/// Limitations: replacing the file gives it a new identity, so hard links to the old
/// file keep the old content, and on Windows the creation time and any custom ACL of
/// the original are not carried over. Unix permission bits are preserved.
pub fn write_atomic(target: &Path, bytes: &[u8]) -> io::Result<()> {
    let parent = target
        .parent()
        .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidInput))?;

    let mut tmp = tempfile::Builder::new()
        .prefix(".wisp-")
        .suffix(".tmp")
        .tempfile_in(parent)?;
    tmp.write_all(bytes)?;
    tmp.as_file().sync_all()?;

    if let Ok(meta) = fs::metadata(target) {
        tmp.as_file().set_permissions(meta.permissions())?;
    }

    // On Windows, antivirus scanners and indexers can hold the target open for a
    // moment, which makes the rename fail with a sharing violation. Retry briefly.
    let mut attempts = 0;
    loop {
        match tmp.persist(target) {
            Ok(_) => return Ok(()),
            Err(err) if attempts < 4 && err.error.kind() == io::ErrorKind::PermissionDenied => {
                attempts += 1;
                tmp = err.file;
                thread::sleep(Duration::from_millis(40 * attempts));
            }
            // Dropping the temporary file here deletes it.
            Err(err) => return Err(err.error),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn replaces_existing_file_and_leaves_no_temp_files() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("a.txt");
        fs::write(&target, "old").unwrap();

        write_atomic(&target, b"new").unwrap();

        assert_eq!(fs::read_to_string(&target).unwrap(), "new");
        let names: Vec<_> = fs::read_dir(dir.path())
            .unwrap()
            .map(|e| e.unwrap().file_name())
            .collect();
        assert_eq!(names.len(), 1);
    }

    #[test]
    fn creates_missing_file() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("new.txt");
        write_atomic(&target, b"hello").unwrap();
        assert_eq!(fs::read_to_string(&target).unwrap(), "hello");
    }
}
