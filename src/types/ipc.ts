// Shapes returned by the Rust commands in src-tauri/src. Keep in sync with the
// `#[serde(rename_all = "camelCase")]` structs there.

export type EntryKind = 'file' | 'directory';

export interface DirEntry {
  name: string;
  kind: EntryKind;
  symlink: boolean;
  /** Matched by a .gitignore file or .git/info/exclude. */
  ignored: boolean;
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
  | 'invalidExtension'
  | 'assistantMissing'
  | 'assistantRestricted'
  | 'assistantFailed'
  | 'assistantBusy'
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

export type AssistantProvider = 'claude' | 'codex';

/** attach: only attached files. read: list and read the open folder (Claude). edit: also change it, each change approved. */
export type AssistantAccess = 'attach' | 'read' | 'edit';

export interface ProposedFile {
  /** Folder-relative, with / separators. */
  path: string;
  /** Null for a new file. */
  before: string | null;
  /** The expected result; null when only the provider's patch is known. */
  after: string | null;
  patch: string | null;
}

/** risky: always asks, even with auto-approve on. */
export type AssistantProposal =
  | { kind: 'files'; files: ProposedFile[]; risky: boolean }
  | { kind: 'command'; command: string; reason: string | null; risky: boolean };

export interface DetectedAssistant {
  provider: AssistantProvider;
  /** The program's file name, such as `claude.cmd`. */
  program: string;
}

export interface AssistantRequest {
  provider: AssistantProvider;
  /** Continues an earlier conversation with the same provider. */
  session: string | null;
  prompt: string;
  access: AssistantAccess;
  /** Null uses the provider's own default. */
  model: string | null;
}

export interface AssistantUsage {
  inputTokens: number | null;
  outputTokens: number | null;
  costUsd: number | null;
}

export type AssistantEvent =
  | { type: 'session'; id: string }
  | { type: 'model'; name: string }
  | { type: 'delta'; text: string }
  | { type: 'message'; text: string }
  /** agent: the helper agent that did it, or null for the main conversation. */
  | { type: 'activity'; label: string; agent: string | null }
  /** A helper agent started (Claude); its activities carry this id. */
  | { type: 'agent'; id: string; label: string }
  | { type: 'agentDone'; id: string; failed: boolean }
  | { type: 'done'; usage: AssistantUsage }
  | { type: 'failed'; message: string }
  | { type: 'approval'; id: number; proposal: AssistantProposal };

export interface ExtensionLanguage {
  id: string;
  aliases: string[];
  extensions: string[];
  filenames: string[];
  configuration?: string;
  grammar?: string;
}

/** A checked `wisp-extension.json`. Paths are relative to the extension folder. */
export interface ExtensionManifest {
  manifestVersion: number;
  publisher: string;
  name: string;
  displayName?: string;
  version: string;
  description?: string;
  license?: string;
  engines: { wispcode: string };
  contributes: {
    themes: { path: string }[];
    snippets: { language: string; path: string }[];
    languages: ExtensionLanguage[];
  };
}

export interface InstalledExtension {
  /** `publisher.name` */
  id: string;
  /** Null when the manifest could not be read; `problem` says why. */
  manifest: ExtensionManifest | null;
  enabled: boolean;
  problem: string | null;
}

export interface InstallPreview {
  token: number;
  id: string;
  manifest: ExtensionManifest;
  installedVersion: string | null;
  files: number;
  bytes: number;
}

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
