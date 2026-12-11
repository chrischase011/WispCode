//! Project search, replace and the file list for Go to File, built on ripgrep's
//! library crates. All honour .gitignore and .ignore files and never leave the workspace.

use std::collections::HashSet;
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use grep_matcher::{Captures, LineTerminator, Matcher};
use grep_regex::{RegexCaptures, RegexMatcher, RegexMatcherBuilder};
use grep_searcher::{sinks::Lossy, BinaryDetection, Searcher, SearcherBuilder};
use ignore::overrides::OverrideBuilder;
use ignore::{WalkBuilder, WalkState};
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::State;

use crate::error::{blocking, AppError, AppResult};
use crate::filesystem::{write_text, FileVersion};
use crate::workspace::{Workspace, WorkspaceState};

const MAX_MATCHES: usize = 5000;
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_LIST: usize = 50_000;
const PREVIEW_CHARS: usize = 240;
const BATCH_INTERVAL: Duration = Duration::from_millis(80);
const MAX_REPLACE_FILES: usize = MAX_MATCHES;
const UTF8_BOM: &[u8] = &[0xEF, 0xBB, 0xBF];

/// The search that is allowed to run; starting or cancelling one changes it.
#[derive(Default)]
pub struct SearchState {
    current: Arc<AtomicU64>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchRequest {
    query: String,
    regex: bool,
    case_sensitive: bool,
    whole_word: bool,
    /// Comma-separated globs; empty means every file.
    include: String,
    exclude: String,
    /// When set, each match also reports the text it would be replaced with. In
    /// regex mode `$1` and `${name}` insert capture groups and `$` a dollar sign.
    #[serde(default)]
    replacement: Option<String>,
}

#[derive(Debug, Serialize, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LineMatch {
    line: u64,
    /// The line, shortened around the first match when it is long.
    preview: String,
    /// Match ranges in `preview`, in UTF-16 code units.
    ranges: Vec<(u32, u32)>,
    /// 1-based UTF-16 column of the first match in the full line.
    column: u32,
    /// The replacement for each range, when the search asked for one.
    #[serde(skip_serializing_if = "Option::is_none")]
    replacements: Option<Vec<String>>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FileMatches {
    path: String,
    /// The file as it was searched; a replace refuses a file that changed since.
    version: FileVersion,
    matches: Vec<LineMatch>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchSummary {
    files: usize,
    matches: usize,
    truncated: bool,
    cancelled: bool,
}

fn utf16_len(text: &str) -> u32 {
    u32::try_from(text.encode_utf16().count()).unwrap_or(u32::MAX)
}

/// Turns user globs into ignore overrides: `src` matches that folder anywhere.
fn add_globs(builder: &mut OverrideBuilder, list: &str, negate: bool) -> AppResult<usize> {
    let mut count = 0;
    for raw in list.split(',').map(str::trim).filter(|g| !g.is_empty()) {
        let glob = raw.trim_start_matches("./").trim_end_matches('/');
        let plain = !glob.contains(['*', '?', '[', '{', '/']);
        let patterns = if plain {
            vec![format!("**/{glob}"), format!("**/{glob}/**")]
        } else {
            vec![glob.to_owned()]
        };
        for pattern in patterns {
            let pattern = if negate {
                format!("!{pattern}")
            } else {
                pattern
            };
            builder
                .add(&pattern)
                .map_err(|e| AppError::InvalidPattern(e.to_string()))?;
        }
        count += 1;
    }
    Ok(count)
}

fn walker(root: &Path, include: &str, exclude: &str) -> AppResult<WalkBuilder> {
    let mut overrides = OverrideBuilder::new(root);
    add_globs(&mut overrides, include, false)?;
    add_globs(&mut overrides, exclude, true)?;
    let overrides = overrides
        .build()
        .map_err(|e| AppError::InvalidPattern(e.to_string()))?;
    let mut builder = WalkBuilder::new(root);
    builder
        .hidden(false)
        .require_git(false)
        .follow_links(false)
        .overrides(overrides)
        .filter_entry(|entry| entry.file_name() != ".git");
    Ok(builder)
}

fn relative(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    let parts: Vec<_> = rel
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect();
    (!parts.is_empty()).then(|| parts.join("/"))
}

fn matcher(request: &SearchRequest) -> AppResult<RegexMatcher> {
    RegexMatcherBuilder::new()
        .case_insensitive(!request.case_sensitive)
        .word(request.whole_word)
        .fixed_strings(!request.regex)
        // Lines may end in CRLF; `^` and `$` match at either kind of line end.
        .multi_line(true)
        .crlf(true)
        .build(&request.query)
        .map_err(|e| {
            AppError::InvalidPattern(
                e.to_string()
                    .lines()
                    .last()
                    .unwrap_or("invalid pattern")
                    .trim()
                    .to_owned(),
            )
        })
}

/// A match as byte offsets in its line, with its replacement when one was asked for.
type Span = (usize, usize, Option<String>);

/// The non-empty matches in one line. Search and replace both use this, so a
/// replace changes exactly what the search showed.
fn line_spans(
    matcher: &RegexMatcher,
    caps: &mut RegexCaptures,
    line: &[u8],
    request: &SearchRequest,
) -> Vec<Span> {
    let mut spans = Vec::new();
    let _ = matcher.captures_iter(line, caps, |caps| {
        let Some(m) = caps.get(0) else { return true };
        if m.start() < m.end() {
            let text = request.replacement.as_deref().map(|r| {
                if request.regex {
                    let mut dst = Vec::new();
                    caps.interpolate(
                        |name| matcher.capture_index(name),
                        line,
                        r.as_bytes(),
                        &mut dst,
                    );
                    String::from_utf8_lossy(&dst).into_owned()
                } else {
                    r.to_owned()
                }
            });
            spans.push((m.start(), m.end(), text));
        }
        true
    });
    spans
}

/// Builds the shown line and its highlight ranges from byte ranges in `line`.
fn preview(line: &str, spans: &[Span]) -> LineMatch {
    let line = line.trim_end_matches(['\r', '\n']);
    let first = spans.first().map_or(0, |s| s.0).min(line.len());
    let column = utf16_len(&line[..first]) + 1;
    // Long lines start a little before the first match.
    let mut start = 0;
    if line.chars().count() > PREVIEW_CHARS {
        let lead = line[..first]
            .char_indices()
            .rev()
            .nth(40)
            .map_or(0, |(i, _)| i);
        start = lead;
    }
    let end = line[start..]
        .char_indices()
        .nth(PREVIEW_CHARS)
        .map_or(line.len(), |(i, _)| start + i);
    let shown = &line[start..end];
    let lead_trim = shown.len() - shown.trim_start().len();
    let text = &shown[lead_trim..];
    let origin = start + lead_trim;
    let kept: Vec<_> = spans
        .iter()
        .filter(|(s, e, _)| *s >= origin && *e <= end)
        .collect();
    let ranges = kept
        .iter()
        .map(|(s, e, _)| (utf16_len(&line[origin..*s]), utf16_len(&line[origin..*e])))
        .collect();
    let replacements = spans.first().and_then(|s| s.2.as_ref()).map(|_| {
        kept.iter()
            .map(|(_, _, r)| r.clone().unwrap_or_default())
            .collect()
    });
    LineMatch {
        line: 0,
        preview: text.to_owned(),
        ranges,
        column,
        replacements,
    }
}

fn search_file(
    searcher: &mut Searcher,
    matcher: &RegexMatcher,
    caps: &mut RegexCaptures,
    request: &SearchRequest,
    path: &Path,
    budget: usize,
) -> Vec<LineMatch> {
    let mut found = Vec::new();
    let _ = searcher.search_path(
        matcher,
        path,
        Lossy(|number, line| {
            let spans = line_spans(matcher, caps, line.as_bytes(), request);
            if !spans.is_empty() {
                let mut entry = preview(line, &spans);
                entry.line = number;
                found.push(entry);
            }
            Ok(found.len() < budget)
        }),
    );
    found
}

fn run_search(
    root: &Path,
    request: &SearchRequest,
    alive: &dyn Fn() -> bool,
    emit: &mut dyn FnMut(Vec<FileMatches>),
) -> AppResult<SearchSummary> {
    let matcher = matcher(request)?;
    let mut caps = matcher.new_captures().map_err(|_| AppError::Internal)?;
    let mut searcher = SearcherBuilder::new()
        .binary_detection(BinaryDetection::quit(0))
        .line_terminator(LineTerminator::crlf())
        .line_number(true)
        .build();
    let mut summary = SearchSummary {
        files: 0,
        matches: 0,
        truncated: false,
        cancelled: false,
    };
    let mut pending = Vec::new();
    let mut last_send = Instant::now();
    for entry in walker(root, &request.include, &request.exclude)?.build() {
        if !alive() {
            summary.cancelled = true;
            break;
        }
        let Ok(entry) = entry else { continue };
        if !entry.file_type().is_some_and(|t| t.is_file()) {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        if meta.len() > MAX_FILE_BYTES {
            continue;
        }
        let Some(path) = relative(root, entry.path()) else {
            continue;
        };
        let budget = MAX_MATCHES - summary.matches;
        let matches = search_file(
            &mut searcher,
            &matcher,
            &mut caps,
            request,
            entry.path(),
            budget,
        );
        if !matches.is_empty() {
            summary.files += 1;
            summary.matches += matches.len();
            pending.push(FileMatches {
                path,
                version: FileVersion::of(&meta),
                matches,
            });
        }
        if summary.matches >= MAX_MATCHES {
            summary.truncated = true;
            break;
        }
        if !pending.is_empty() && last_send.elapsed() >= BATCH_INTERVAL {
            emit(std::mem::take(&mut pending));
            last_send = Instant::now();
        }
    }
    if !pending.is_empty() && !summary.cancelled {
        emit(pending);
    }
    Ok(summary)
}

/// Searches file contents in the open folder. Results stream to `on_batch` in
/// small groups; a newer search or `search_cancel` stops this one.
#[tauri::command]
pub async fn search_text(
    request: SearchRequest,
    on_batch: Channel<Vec<FileMatches>>,
    state: State<'_, WorkspaceState>,
    search: State<'_, SearchState>,
) -> AppResult<SearchSummary> {
    let ws = state.get()?;
    if request.query.is_empty() {
        return Ok(SearchSummary {
            files: 0,
            matches: 0,
            truncated: false,
            cancelled: false,
        });
    }
    let current = search.current.clone();
    let id = current.fetch_add(1, Ordering::SeqCst) + 1;
    blocking(move || {
        let alive = || current.load(Ordering::SeqCst) == id;
        let mut emit = |batch: Vec<FileMatches>| {
            if alive() {
                let _ = on_batch.send(batch);
            }
        };
        run_search(ws.root(), &request, &alive, &mut emit)
    })
    .await
}

#[tauri::command]
pub fn search_cancel(search: State<'_, SearchState>) {
    search.current.fetch_add(1, Ordering::SeqCst);
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceTarget {
    path: String,
    /// The version the search saw; a file that changed since is left alone.
    version: FileVersion,
    /// 1-based lines whose matches are replaced. Other lines are left as they are.
    lines: Vec<u64>,
}

#[derive(Debug, Serialize, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum SkipReason {
    Changed,
    ReadOnly,
    NotText,
    Failed,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkippedFile {
    path: String,
    reason: SkipReason,
}

#[derive(Debug, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceSummary {
    files: usize,
    replacements: usize,
    skipped: Vec<SkippedFile>,
}

/// Replaces the matches on the listed lines of one file. Returns how many were
/// replaced; 0 means the lines no longer match and the file was not written.
fn replace_in_file(
    path: &Path,
    target: &ReplaceTarget,
    matcher: &RegexMatcher,
    caps: &mut RegexCaptures,
    request: &SearchRequest,
) -> Result<usize, SkipReason> {
    let meta = fs::metadata(path).map_err(|_| SkipReason::Failed)?;
    if FileVersion::of(&meta) != target.version || meta.len() > MAX_FILE_BYTES {
        return Err(SkipReason::Changed);
    }
    if meta.permissions().readonly() {
        return Err(SkipReason::ReadOnly);
    }
    let bytes = fs::read(path).map_err(|_| SkipReason::Failed)?;
    let (bom, body) = match bytes.strip_prefix(UTF8_BOM) {
        Some(rest) => (true, rest),
        None => (false, &bytes[..]),
    };
    if body.contains(&0) || std::str::from_utf8(body).is_err() {
        return Err(SkipReason::NotText);
    }
    let lines: HashSet<u64> = target.lines.iter().copied().collect();
    let mut out = Vec::with_capacity(body.len());
    let mut count = 0;
    for (number, line) in (1u64..).zip(body.split_inclusive(|b| *b == b'\n')) {
        if !lines.contains(&number) {
            out.extend_from_slice(line);
            continue;
        }
        let mut at = 0;
        for (start, end, text) in line_spans(matcher, caps, line, request) {
            out.extend_from_slice(&line[at..start]);
            out.extend_from_slice(text.unwrap_or_default().as_bytes());
            at = end;
            count += 1;
        }
        out.extend_from_slice(&line[at..]);
    }
    if count == 0 {
        return Ok(0);
    }
    let content = String::from_utf8(out).map_err(|_| SkipReason::NotText)?;
    write_text(path, &content, bom, Some(target.version)).map_err(|e| match e {
        AppError::Conflict => SkipReason::Changed,
        AppError::ReadOnly | AppError::PermissionDenied => SkipReason::ReadOnly,
        _ => SkipReason::Failed,
    })?;
    Ok(count)
}

fn run_replace(
    ws: &Workspace,
    request: &SearchRequest,
    targets: &[ReplaceTarget],
) -> AppResult<ReplaceSummary> {
    let matcher = matcher(request)?;
    let mut caps = matcher.new_captures().map_err(|_| AppError::Internal)?;
    let mut summary = ReplaceSummary::default();
    for target in targets {
        let result = ws
            .resolve_existing(&target.path)
            .map_err(|_| SkipReason::Failed)
            .and_then(|path| replace_in_file(&path, target, &matcher, &mut caps, request));
        match result {
            Ok(0) => summary.skipped.push(SkippedFile {
                path: target.path.clone(),
                reason: SkipReason::Changed,
            }),
            Ok(n) => {
                summary.files += 1;
                summary.replacements += n;
            }
            Err(reason) => summary.skipped.push(SkippedFile {
                path: target.path.clone(),
                reason,
            }),
        }
    }
    Ok(summary)
}

/// Replaces matches of `request` on the given lines of the given files, writing
/// each file atomically. Files that changed since the search are skipped.
#[tauri::command]
pub async fn search_replace(
    request: SearchRequest,
    targets: Vec<ReplaceTarget>,
    state: State<'_, WorkspaceState>,
) -> AppResult<ReplaceSummary> {
    let ws = state.get()?;
    if request.query.is_empty()
        || request.replacement.is_none()
        || targets.len() > MAX_REPLACE_FILES
    {
        return Err(AppError::Internal);
    }
    blocking(move || run_replace(&ws, &request, &targets)).await
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileList {
    paths: Vec<String>,
    truncated: bool,
}

fn list_files(root: &Path) -> AppResult<FileList> {
    let paths = Arc::new(std::sync::Mutex::new(Vec::new()));
    let truncated = Arc::new(std::sync::atomic::AtomicBool::new(false));
    walker(root, "", "")?.build_parallel().run(|| {
        let paths = paths.clone();
        let truncated = truncated.clone();
        Box::new(move |entry| {
            let Ok(entry) = entry else {
                return WalkState::Continue;
            };
            if !entry.file_type().is_some_and(|t| t.is_file()) {
                return WalkState::Continue;
            }
            let Some(path) = relative(root, entry.path()) else {
                return WalkState::Continue;
            };
            let Ok(mut list) = paths.lock() else {
                return WalkState::Quit;
            };
            if list.len() >= MAX_LIST {
                truncated.store(true, Ordering::Relaxed);
                return WalkState::Quit;
            }
            list.push(path);
            WalkState::Continue
        })
    });
    let mut paths = std::mem::take(&mut *paths.lock().map_err(|_| AppError::Internal)?);
    paths.sort_unstable();
    Ok(FileList {
        paths,
        truncated: truncated.load(Ordering::Relaxed),
    })
}

/// Every file in the open folder that is not ignored, for Go to File.
#[tauri::command]
pub async fn search_files(state: State<'_, WorkspaceState>) -> AppResult<FileList> {
    let ws = state.get()?;
    blocking(move || list_files(ws.root())).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn request(query: &str) -> SearchRequest {
        SearchRequest {
            query: query.into(),
            regex: false,
            case_sensitive: false,
            whole_word: false,
            include: String::new(),
            exclude: String::new(),
            replacement: None,
        }
    }

    fn fixture() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("src")).unwrap();
        fs::create_dir_all(dir.path().join("target")).unwrap();
        fs::write(dir.path().join(".gitignore"), "target/\n").unwrap();
        fs::write(
            dir.path().join("src/main.rs"),
            "fn main() {\n    let wisp = 1; // Wisp\n}\n",
        )
        .unwrap();
        fs::write(dir.path().join("src/notes.md"), "wispy\n").unwrap();
        fs::write(dir.path().join("target/out.rs"), "wisp\n").unwrap();
        fs::write(dir.path().join("blob.bin"), b"wisp\0\x01\x02").unwrap();
        dir
    }

    fn search(dir: &Path, request: &SearchRequest) -> (SearchSummary, Vec<FileMatches>) {
        let mut all = Vec::new();
        let summary = run_search(dir, request, &|| true, &mut |batch| all.extend(batch)).unwrap();
        all.sort_by(|a, b| a.path.cmp(&b.path));
        (summary, all)
    }

    #[test]
    fn finds_matches_and_skips_ignored_and_binary_files() {
        let dir = fixture();
        let (summary, files) = search(dir.path(), &request("wisp"));
        let paths: Vec<_> = files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["src/main.rs", "src/notes.md"]);
        assert_eq!(summary.matches, 2);
        let line = &files[0].matches[0];
        assert_eq!(line.line, 2);
        assert_eq!(line.preview, "let wisp = 1; // Wisp");
        assert_eq!(line.ranges, vec![(4, 8), (17, 21)]);
        assert_eq!(line.column, 9);
    }

    #[test]
    fn honours_case_whole_word_and_globs() {
        let dir = fixture();
        let mut r = request("Wisp");
        r.case_sensitive = true;
        assert_eq!(search(dir.path(), &r).0.matches, 1);
        let mut r = request("wisp");
        r.whole_word = true;
        assert_eq!(search(dir.path(), &r).1.len(), 1);
        let mut r = request("wisp");
        r.include = "*.md".into();
        assert_eq!(search(dir.path(), &r).1[0].path, "src/notes.md");
        let mut r = request("wisp");
        r.exclude = "src".into();
        assert!(search(dir.path(), &r).1.is_empty());
    }

    #[test]
    fn rejects_an_invalid_regex() {
        let dir = fixture();
        let mut r = request("(unclosed");
        r.regex = true;
        assert!(matches!(
            run_search(dir.path(), &r, &|| true, &mut |_| {}),
            Err(AppError::InvalidPattern(_))
        ));
    }

    #[test]
    fn stops_when_cancelled() {
        let dir = fixture();
        let (summary, files) = {
            let mut all = Vec::new();
            let s = run_search(dir.path(), &request("wisp"), &|| false, &mut |b| {
                all.extend(b)
            })
            .unwrap();
            (s, all)
        };
        assert!(summary.cancelled);
        assert!(files.is_empty());
    }

    #[test]
    fn shortens_long_lines_around_the_match() {
        let line = format!("{}needle{}", "a".repeat(300), "b".repeat(300));
        let m = preview(&line, &[(300, 306, None)]);
        assert!(m.preview.chars().count() <= PREVIEW_CHARS);
        let (s, e) = m.ranges[0];
        let units: Vec<u16> = m.preview.encode_utf16().collect();
        assert_eq!(
            String::from_utf16(&units[s as usize..e as usize]).unwrap(),
            "needle"
        );
        assert_eq!(m.column, 301);
    }

    #[test]
    fn lists_files_without_ignored_ones() {
        let dir = fixture();
        let list = list_files(dir.path()).unwrap();
        assert_eq!(
            list.paths,
            [".gitignore", "blob.bin", "src/main.rs", "src/notes.md"]
        );
    }

    fn replace_request(query: &str, replacement: &str) -> SearchRequest {
        let mut r = request(query);
        r.replacement = Some(replacement.into());
        r
    }

    fn targets(dir: &Path, r: &SearchRequest) -> Vec<ReplaceTarget> {
        search(dir, r)
            .1
            .into_iter()
            .map(|f| ReplaceTarget {
                path: f.path,
                version: f.version,
                lines: f.matches.iter().map(|m| m.line).collect(),
            })
            .collect()
    }

    #[test]
    fn previews_replacements_with_capture_groups() {
        let dir = fixture();
        let mut r = replace_request("(w)isp", "${1}ill-$1$$");
        r.regex = true;
        let (_, files) = search(dir.path(), &r);
        assert_eq!(
            files[0].matches[0].replacements,
            Some(vec!["will-w$".to_owned(), "Will-W$".to_owned()])
        );
        let mut r = replace_request("Wisp$", "x");
        r.regex = true;
        r.case_sensitive = true;
        assert_eq!(search(dir.path(), &r).0.matches, 1);
        let mut r = replace_request("wisp", "$1");
        r.whole_word = true;
        let (_, files) = search(dir.path(), &r);
        assert_eq!(
            files[0].matches[0].replacements,
            Some(vec!["$1".to_owned(); 2])
        );
        assert_eq!(
            search(dir.path(), &request("wisp")).1[0].matches[0].replacements,
            None
        );
    }

    #[test]
    fn replaces_only_the_listed_lines_and_keeps_line_endings_and_bom() {
        let dir = fixture();
        let file = dir.path().join("src/crlf.txt");
        fs::write(
            &file,
            b"\xEF\xBB\xBFone wisp\r\ntwo wisp wisp\r\nthree wisp",
        )
        .unwrap();
        let ws = Workspace::open(dir.path()).unwrap();
        let r = replace_request("wisp", "will");
        let mut all = targets(ws.root(), &r);
        let crlf = all.iter_mut().find(|t| t.path == "src/crlf.txt").unwrap();
        assert_eq!(crlf.lines, [1, 2, 3]);
        crlf.lines = vec![2, 3];
        let crlf = all.into_iter().find(|t| t.path == "src/crlf.txt").unwrap();
        let summary = run_replace(&ws, &r, &[crlf]).unwrap();
        assert_eq!((summary.files, summary.replacements), (1, 3));
        assert_eq!(
            fs::read(&file).unwrap(),
            b"\xEF\xBB\xBFone wisp\r\ntwo will will\r\nthree will"
        );
        let mut r = replace_request("wisp$", "end");
        r.regex = true;
        let anchored: Vec<_> = targets(ws.root(), &r)
            .into_iter()
            .filter(|t| t.path == "src/crlf.txt")
            .collect();
        assert_eq!(anchored[0].lines, [1]);
        run_replace(&ws, &r, &anchored).unwrap();
        assert_eq!(
            fs::read(&file).unwrap(),
            b"\xEF\xBB\xBFone end\r\ntwo will will\r\nthree will"
        );
    }

    #[test]
    fn skips_files_that_changed_since_the_search() {
        let dir = fixture();
        let ws = Workspace::open(dir.path()).unwrap();
        let r = replace_request("wisp", "will");
        let mut all = targets(ws.root(), &r);
        all.retain(|t| t.path == "src/notes.md");
        fs::write(dir.path().join("src/notes.md"), "wispy, edited\n").unwrap();
        let summary = run_replace(&ws, &r, &all).unwrap();
        assert_eq!(summary.files, 0);
        assert_eq!(
            summary.skipped,
            [SkippedFile {
                path: "src/notes.md".into(),
                reason: SkipReason::Changed
            }]
        );
        assert_eq!(
            fs::read_to_string(dir.path().join("src/notes.md")).unwrap(),
            "wispy, edited\n"
        );
    }

    #[test]
    fn refuses_paths_outside_the_folder() {
        let dir = fixture();
        let ws = Workspace::open(&dir.path().join("src")).unwrap();
        let version = FileVersion::of(&fs::metadata(dir.path().join(".gitignore")).unwrap());
        let summary = run_replace(
            &ws,
            &replace_request("target", "x"),
            &[ReplaceTarget {
                path: "../.gitignore".into(),
                version,
                lines: vec![1],
            }],
        )
        .unwrap();
        assert_eq!(summary.skipped[0].reason, SkipReason::Failed);
        assert_eq!(
            fs::read_to_string(dir.path().join(".gitignore")).unwrap(),
            "target/\n"
        );
    }
}
