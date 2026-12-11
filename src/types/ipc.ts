// Shapes returned by the Rust commands in src-tauri/src. Keep in sync with the
// `#[serde(rename_all = "camelCase")]` structs there.

export type EntryKind = 'file' | 'directory';

export interface DirEntry {
  name: string;
  kind: EntryKind;
  symlink: boolean;
}

export interface DirListing {
  entries: DirEntry[];
  truncated: boolean;
  skipped: number;
}

export interface FileVersion {
  mtimeMs: number;
  size: number;
}

export type LineEnding = 'lf' | 'crlf';

export interface TextFile {
  content: string;
  version: FileVersion;
  bom: boolean;
  eol: LineEnding;
  readonly: boolean;
}

export interface WorkspaceInfo {
  name: string;
  displayPath: string;
  /** False means Restricted Mode: no language servers or assistants. */
  trusted: boolean;
}

export interface RecentWorkspace {
  name: string;
  path: string;
}

export interface SettingsLoad {
  settings: Record<string, unknown>;
  notice: string | null;
}

export type IpcErrorKind =
  | 'noWorkspace'
  | 'outsideWorkspace'
  | 'invalidPath'
  | 'notFound'
  | 'permissionDenied'
  | 'readOnly'
  | 'conflict'
  | 'binary'
  | 'tooLarge'
  | 'encoding'
  | 'isDirectory'
  | 'alreadyExists'
  | 'shellNotFound'
  | 'terminalClosed'
  | 'tooManyTerminals'
  | 'invalidSettings'
  | 'invalidPattern'
  | 'invalidUrl'
  | 'openFailed'
  | 'trashFailed'
  | 'copyIntoItself'
  | 'tooManyEntries'
  | 'restricted'
  | 'gitFailed'
  | 'languageServerMissing'
  | 'languageServerFailed'
  | 'languageServerClosed'
  | 'languageServerBusy'
  | 'tooManyLanguageServers'
  | 'io'
  | 'internal'
  | 'unavailable'
  | 'unknown';

export type LanguageServerId = 'typescript' | 'rust' | 'python';

export interface DetectedServer {
  server: LanguageServerId;
  /** The installed program's file name; null when none is installed. */
  program: string | null;
}

export interface LspStarted {
  id: number;
  rootUri: string;
  program: string;
}

export type LspEvent = { type: 'log'; text: string } | { type: 'exit'; code: number | null };

export interface ThemeFileEntry {
  fileName: string;
  content: string | null;
  error: string | null;
}

export interface TerminalInfo {
  id: number;
  shell: string;
  profile: string;
}

export interface TerminalProfile {
  id: string;
  name: string;
  path: string;
}

/** Where a path printed in a terminal points; workspace paths are relative. */
export type ResolvedPath =
  | { kind: 'workspace'; path: string; directory: boolean }
  | { kind: 'external'; path: string; directory: boolean };

export interface TerminalSpawnRequest {
  cols: number;
  rows: number;
  /** A profile id; null starts the first detected shell. */
  profile: string | null;
  customShell: string | null;
  /** Workspace-relative folder to start in; null means the workspace root. */
  cwd?: string | null;
}

export interface TerminalExit {
  code: number | null;
}

export interface GitFile {
  /** Workspace-relative path; untracked folders end with `/`. */
  path: string;
  /** Porcelain status letters; `.` means unchanged, `?` untracked. */
  index: string;
  worktree: string;
  original: string | null;
}

export interface GitRepository {
  branch: string | null;
  commit: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: GitFile[];
  truncated: boolean;
}

export type GitStatus =
  | { state: 'restricted' }
  | { state: 'unavailable' }
  | { state: 'notRepository' }
  | ({ state: 'ready' } & GitRepository)
  | { state: 'failed'; message: string };

export interface SearchRequest {
  query: string;
  regex: boolean;
  caseSensitive: boolean;
  wholeWord: boolean;
  /** Comma-separated globs. */
  include: string;
  exclude: string;
  /** Asks for each match's replacement too. In regex mode `$1` and `${name}` insert groups. */
  replacement?: string;
}

export interface LineMatch {
  line: number;
  preview: string;
  /** Highlight ranges in `preview`, in UTF-16 code units. */
  ranges: [number, number][];
  column: number;
  /** The replacement for each range, present when the search asked for one. */
  replacements?: string[];
}

export interface FileMatches {
  path: string;
  /** The file as searched; a replace skips the file if it changed since. */
  version: FileVersion;
  matches: LineMatch[];
}

export interface ReplaceTarget {
  path: string;
  version: FileVersion;
  /** 1-based lines whose matches are replaced. */
  lines: number[];
}

export type ReplaceSkipReason = 'changed' | 'readOnly' | 'notText' | 'failed';

export interface ReplaceSummary {
  files: number;
  replacements: number;
  skipped: { path: string; reason: ReplaceSkipReason }[];
}

export interface SearchSummary {
  files: number;
  matches: number;
  truncated: boolean;
  cancelled: boolean;
}

export interface FileList {
  paths: string[];
  truncated: boolean;
}
