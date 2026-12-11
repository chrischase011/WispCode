use std::fs::{self, File, Metadata};
use std::io::{self, Read};
use std::path::Path;
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};
use crate::fsutil::write_atomic;

/// Files above this size are not opened in the editor.
pub const MAX_TEXT_BYTES: u64 = 16 * 1024 * 1024;
/// How much of the file is inspected for NUL bytes when detecting binary content.
const BINARY_SNIFF_BYTES: usize = 8 * 1024;
const UTF8_BOM: [u8; 3] = [0xEF, 0xBB, 0xBF];

/// Identifies the state of a file on disk so a save can detect outside changes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileVersion {
    mtime_ms: u64,
    size: u64,
}

impl FileVersion {
    pub fn of(meta: &Metadata) -> Self {
        let mtime_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
            .unwrap_or(0);
        Self {
            mtime_ms,
            size: meta.len(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum LineEnding {
    Lf,
    Crlf,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextFile {
    content: String,
    version: FileVersion,
    bom: bool,
    eol: LineEnding,
    readonly: bool,
}

impl TextFile {
    pub fn content(&self) -> &str {
        &self.content
    }

    pub fn bom(&self) -> bool {
        self.bom
    }
}

pub fn read_text(path: &Path) -> AppResult<TextFile> {
    let mut file = File::open(path)?;
    let meta = file.metadata()?;
    if meta.is_dir() {
        return Err(AppError::IsDirectory);
    }
    if meta.len() > MAX_TEXT_BYTES {
        return Err(AppError::TooLarge {
            size: meta.len(),
            limit: MAX_TEXT_BYTES,
        });
    }
    let mut bytes = Vec::with_capacity(usize::try_from(meta.len()).unwrap_or(0));
    file.read_to_end(&mut bytes)?;
    decode(bytes, FileVersion::of(&meta), meta.permissions().readonly())
}

fn decode(mut bytes: Vec<u8>, version: FileVersion, readonly: bool) -> AppResult<TextFile> {
    let bom = bytes.starts_with(&UTF8_BOM);
    if bom {
        bytes.drain(..UTF8_BOM.len());
    }
    let sniff = &bytes[..bytes.len().min(BINARY_SNIFF_BYTES)];
    if sniff.contains(&0) {
        return Err(AppError::Binary);
    }
    let content = String::from_utf8(bytes).map_err(|_| AppError::Encoding)?;
    let eol = detect_eol(&content);
    Ok(TextFile {
        content,
        version,
        bom,
        eol,
        readonly,
    })
}

/// Uses the first line break in the file. Files without one default to LF.
fn detect_eol(content: &str) -> LineEnding {
    match content.find('\n') {
        Some(i) if i > 0 && content.as_bytes()[i - 1] == b'\r' => LineEnding::Crlf,
        _ => LineEnding::Lf,
    }
}

pub fn write_text(
    target: &Path,
    content: &str,
    bom: bool,
    expected: Option<FileVersion>,
) -> AppResult<FileVersion> {
    match fs::metadata(target) {
        Ok(meta) => {
            if meta.is_dir() {
                return Err(AppError::IsDirectory);
            }
            if meta.permissions().readonly() {
                return Err(AppError::ReadOnly);
            }
            if expected.is_some_and(|v| v != FileVersion::of(&meta)) {
                return Err(AppError::Conflict);
            }
        }
        // The file was deleted after it was opened; recreating it needs consent.
        Err(err) if err.kind() == io::ErrorKind::NotFound && expected.is_some() => {
            return Err(AppError::Conflict);
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {}
        Err(err) => return Err(err.into()),
    }

    let mut bytes = Vec::with_capacity(content.len() + UTF8_BOM.len());
    if bom {
        bytes.extend_from_slice(&UTF8_BOM);
    }
    bytes.extend_from_slice(content.as_bytes());
    write_atomic(target, &bytes)?;
    Ok(FileVersion::of(&fs::metadata(target)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_utf8_with_bom_and_crlf() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.txt");
        fs::write(&path, b"\xEF\xBB\xBFline1\r\nline2").unwrap();
        let file = read_text(&path).unwrap();
        assert!(file.bom);
        assert_eq!(file.eol, LineEnding::Crlf);
        assert_eq!(file.content, "line1\r\nline2");
    }

    #[test]
    fn rejects_binary_and_invalid_utf8() {
        let dir = tempfile::tempdir().unwrap();
        let bin = dir.path().join("a.bin");
        fs::write(&bin, [0x89, b'P', b'N', b'G', 0, 0, 1]).unwrap();
        assert!(matches!(read_text(&bin), Err(AppError::Binary)));

        let latin1 = dir.path().join("b.txt");
        fs::write(&latin1, [b'c', b'a', b'f', 0xE9]).unwrap();
        assert!(matches!(read_text(&latin1), Err(AppError::Encoding)));
    }

    #[test]
    fn rejects_oversized_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("big.txt");
        let file = File::create(&path).unwrap();
        file.set_len(MAX_TEXT_BYTES + 1).unwrap();
        assert!(matches!(read_text(&path), Err(AppError::TooLarge { .. })));
    }

    #[test]
    fn save_round_trip_preserves_bom() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.txt");
        fs::write(&path, "old").unwrap();
        let loaded = read_text(&path).unwrap();

        write_text(&path, "new", true, Some(loaded.version)).unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"\xEF\xBB\xBFnew");
    }

    #[test]
    fn save_detects_outside_change() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.txt");
        fs::write(&path, "old").unwrap();
        let loaded = read_text(&path).unwrap();
        fs::write(&path, "changed elsewhere").unwrap();

        let result = write_text(&path, "mine", false, Some(loaded.version));
        assert!(matches!(result, Err(AppError::Conflict)));
        assert_eq!(fs::read_to_string(&path).unwrap(), "changed elsewhere");

        // Overwriting after the person confirms.
        write_text(&path, "mine", false, None).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "mine");
    }

    #[test]
    fn save_after_outside_delete_is_a_conflict() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.txt");
        fs::write(&path, "old").unwrap();
        let loaded = read_text(&path).unwrap();
        fs::remove_file(&path).unwrap();
        assert!(matches!(
            write_text(&path, "x", false, Some(loaded.version)),
            Err(AppError::Conflict)
        ));
    }

    #[test]
    fn save_refuses_read_only_files() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.txt");
        fs::write(&path, "old").unwrap();
        let mut perms = fs::metadata(&path).unwrap().permissions();
        perms.set_readonly(true);
        fs::set_permissions(&path, perms.clone()).unwrap();

        assert!(matches!(
            write_text(&path, "x", false, None),
            Err(AppError::ReadOnly)
        ));

        #[allow(clippy::permissions_set_readonly_false)]
        perms.set_readonly(false);
        fs::set_permissions(&path, perms).unwrap();
    }
}
