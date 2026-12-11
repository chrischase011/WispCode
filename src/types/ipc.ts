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
  | 'io'
  | 'internal'
  | 'unavailable'
  | 'unknown';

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

export interface TerminalSpawnRequest {
  cols: number;
  rows: number;
  /** A profile id; null starts the first detected shell. */
  profile: string | null;
  customShell: string | null;
}

export interface TerminalExit {
  code: number | null;
}
