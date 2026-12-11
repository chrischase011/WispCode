//! Project search and the file list for Go to File, built on ripgrep's library
//! crates. Both honour .gitignore and .ignore files and never leave the workspace.

use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use grep_matcher::Matcher;
use grep_regex::{RegexMatcher, RegexMatcherBuilder};
use grep_searcher::{sinks::Lossy, BinaryDetection, Searcher, SearcherBuilder};
use ignore::overrides::OverrideBuilder;
use ignore::{WalkBuilder, WalkState};
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::State;

use crate::error::{blocking, AppError, AppResult};
use crate::workspace::WorkspaceState;

const MAX_MATCHES: usize = 5000;
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_LIST: usize = 50_000;
const PREVIEW_CHARS: usize = 240;
const BATCH_INTERVAL: Duration = Duration::from_millis(80);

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
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct FileMatches {
    path: String,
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
        .line_terminator(Some(b'\n'))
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

/// Builds the shown line and its highlight ranges from byte ranges in `line`.
fn preview(line: &str, spans: &[(usize, usize)]) -> LineMatch {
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
    let ranges = spans
        .iter()
        .filter(|(s, e)| *s >= origin && *e <= end)
        .map(|(s, e)| (utf16_len(&line[origin..*s]), utf16_len(&line[origin..*e])))
        .collect();
    LineMatch {
        line: 0,
        preview: text.to_owned(),
        ranges,
        column,
    }
}

fn search_file(
    searcher: &mut Searcher,
    matcher: &RegexMatcher,
    path: &Path,
    budget: usize,
) -> Vec<LineMatch> {
    let mut found = Vec::new();
    let _ = searcher.search_path(
        matcher,
        path,
        Lossy(|number, line| {
            let mut spans = Vec::new();
            let _ = matcher.find_iter(line.as_bytes(), |m| {
                if m.start() < m.end() {
                    spans.push((m.start(), m.end()));
                }
                true
            });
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
    let mut searcher = SearcherBuilder::new()
        .binary_detection(BinaryDetection::quit(0))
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
        if entry.metadata().map_or(true, |m| m.len() > MAX_FILE_BYTES) {
            continue;
        }
        let Some(path) = relative(root, entry.path()) else {
            continue;
        };
        let budget = MAX_MATCHES - summary.matches;
        let matches = search_file(&mut searcher, &matcher, entry.path(), budget);
        if !matches.is_empty() {
            summary.files += 1;
            summary.matches += matches.len();
            pending.push(FileMatches { path, matches });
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
        let m = preview(&line, &[(300, 306)]);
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
}
