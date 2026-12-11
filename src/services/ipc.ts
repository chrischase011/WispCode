import { invoke, type Channel } from '@tauri-apps/api/core';
import type {
  AssistantEvent,
  AssistantRequest,
  DetectedAssistant,
  DetectedServer,
  DirListing,
  FileList,
  FileMatches,
  FileVersion,
  GitStatus,
  InstalledExtension,
  InstallPreview,
  IpcErrorKind,
  LanguageServerId,
  LspEvent,
  LspStarted,
  RecentWorkspace,
  ResolvedPath,
  ReplaceSummary,
  ReplaceTarget,
  SearchRequest,
  SearchSummary,
  SettingsLoad,
  TerminalExit,
  TerminalInfo,
  TerminalProfile,
  TerminalSpawnRequest,
  TextFile,
  ThemeFileEntry,
  WorkspaceInfo,
} from '@/types/ipc';

/** A failure reported by the native backend, with a message safe to show. */
export class IpcError extends Error {
  readonly kind: IpcErrorKind;

  constructor(kind: IpcErrorKind, message: string) {
    super(message);
    this.name = 'IpcError';
    this.kind = kind;
  }
}

const KNOWN_KINDS = new Set<string>([
  'noWorkspace',
  'outsideWorkspace',
  'invalidPath',
  'notFound',
  'permissionDenied',
  'readOnly',
  'conflict',
  'binary',
  'tooLarge',
  'encoding',
  'isDirectory',
  'alreadyExists',
  'shellNotFound',
  'terminalClosed',
  'tooManyTerminals',
  'invalidSettings',
  'invalidPattern',
  'invalidUrl',
  'openFailed',
  'trashFailed',
  'copyIntoItself',
  'tooManyEntries',
  'restricted',
  'gitFailed',
  'languageServerMissing',
  'languageServerFailed',
  'languageServerClosed',
  'languageServerBusy',
  'tooManyLanguageServers',
  'invalidExtension',
  'assistantMissing',
  'assistantRestricted',
  'assistantFailed',
  'assistantBusy',
  'io',
  'internal',
]);

export function toIpcError(error: unknown): IpcError {
  if (error instanceof IpcError) return error;
  if (typeof error === 'object' && error !== null && 'kind' in error && 'message' in error) {
    const { kind, message } = error;
    if (typeof kind === 'string' && typeof message === 'string') {
      return new IpcError(KNOWN_KINDS.has(kind) ? (kind as IpcErrorKind) : 'unknown', message);
    }
  }
  return new IpcError('unknown', 'Something went wrong while talking to the app backend.');
}

/** True when running inside the Tauri webview rather than a plain browser. */
export function isDesktop(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isDesktop()) {
    throw new IpcError('unavailable', 'This action needs the WispCode desktop app.');
  }
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    throw toIpcError(error);
  }
}

export const ipc = {
  workspacePick: () => call<WorkspaceInfo | null>('workspace_pick'),
  workspaceRestore: () => call<WorkspaceInfo | null>('workspace_restore'),
  workspaceRecent: () => call<RecentWorkspace[]>('workspace_recent'),
  workspaceOpenRecent: (path: string) => call<WorkspaceInfo>('workspace_open_recent', { path }),
  workspaceForgetRecent: (path: string) => call<null>('workspace_forget_recent', { path }),
  workspaceClose: () => call<null>('workspace_close'),
  workspaceSetTrusted: (trusted: boolean) => call<WorkspaceInfo>('workspace_set_trusted', { trusted }),
  workspaceTrustedList: () => call<string[]>('workspace_trusted_list'),
  workspaceRemoveTrusted: (path: string) => call<WorkspaceInfo | null>('workspace_remove_trusted', { path }),

  listDir: (path: string) => call<DirListing>('fs_list_dir', { path }),
  readText: (path: string) => call<TextFile>('fs_read_text', { path }),
  readBytes: (path: string) => call<ArrayBuffer>('fs_read_bytes', { path }),
  stat: (path: string) => call<FileVersion | null>('fs_stat', { path }),
  writeText: (path: string, content: string, bom: boolean, expected: FileVersion | null) =>
    call<FileVersion>('fs_write_text', { path, content, bom, expected }),
  fsCreate: (path: string, directory: boolean) => call<null>('fs_create', { path, directory }),
  fsReveal: (path: string) => call<null>('fs_reveal', { path }),
  fsCopy: (source: string, folder: string) => call<string>('fs_copy', { source, folder }),
  fsMove: (source: string, destination: string) => call<null>('fs_move', { source, destination }),
  fsTrash: (path: string) => call<boolean>('fs_trash', { path }),

  settingsLoad: () => call<SettingsLoad>('settings_load'),
  settingsSave: (settings: Record<string, unknown>) => call<null>('settings_save', { settings }),

  themesList: () => call<ThemeFileEntry[]>('themes_list'),
  themesWatch: () => call<boolean>('themes_watch'),
  themesSave: (fileName: string, content: string, createNew: boolean) => call<null>('themes_save', { fileName, content, createNew }),
  themesOpenFolder: () => call<null>('themes_open_folder'),

  assistantDetect: () => call<DetectedAssistant[]>('assistant_detect'),
  assistantSend: (request: AssistantRequest, onEvent: Channel<AssistantEvent>) => call<number>('assistant_send', { request, onEvent }),
  assistantCancel: (id: number) => call<null>('assistant_cancel', { id }),
  assistantCancelAll: () => call<null>('assistant_cancel_all'),
  assistantDecide: (id: number, accept: boolean) => call<boolean>('assistant_decide', { id, accept }),
  assistantUndo: (id: number) => call<null>('assistant_undo', { id }),

  extensionsList: () => call<InstalledExtension[]>('extensions_list'),
  extensionsRead: (id: string, path: string) => call<string>('extensions_read', { id, path }),
  extensionsPick: () => call<InstallPreview | null>('extensions_pick'),
  extensionsInstall: (token: number) => call<string>('extensions_install', { token }),
  extensionsUninstall: (id: string) => call<null>('extensions_uninstall', { id }),
  extensionsSetEnabled: (id: string, enabled: boolean) => call<null>('extensions_set_enabled', { id, enabled }),

  terminalSpawn: (request: TerminalSpawnRequest, onOutput: Channel<ArrayBuffer>, onExit: Channel<TerminalExit>) =>
    call<TerminalInfo>('terminal_spawn', { request, onOutput, onExit }),
  terminalProfiles: (customShell: string | null) => call<TerminalProfile[]>('terminal_profiles', { customShell }),
  terminalWrite: (id: number, data: string) => call<null>('terminal_write', { id, data }),
  terminalResize: (id: number, cols: number, rows: number) => call<null>('terminal_resize', { id, cols, rows }),
  terminalAck: (id: number, bytes: number) => call<null>('terminal_ack', { id, bytes }),
  terminalKill: (id: number) => call<null>('terminal_kill', { id }),
  terminalResolvePaths: (base: string | null, candidates: string[]) =>
    call<(ResolvedPath | null)[]>('terminal_resolve_paths', { base, candidates }),
  openUrl: (url: string) => call<null>('open_url', { url }),
  revealPath: (path: string) => call<null>('reveal_path', { path }),
  terminalKillAll: () => call<null>('terminal_kill_all'),

  lspDetect: () => call<DetectedServer[]>('lsp_detect'),
  lspStart: (server: LanguageServerId, onMessage: Channel, onEvent: Channel<LspEvent>) =>
    call<LspStarted>('lsp_start', { server, onMessage, onEvent }),
  lspSend: (id: number, messages: string[]) => call<null>('lsp_send', { id, messages }),
  lspStop: (id: number) => call<null>('lsp_stop', { id }),
  lspStopAll: () => call<null>('lsp_stop_all'),

  gitStatus: () => call<GitStatus>('git_status'),
  gitStage: (paths: string[]) => call<null>('git_stage', { paths }),
  gitUnstage: (paths: string[]) => call<null>('git_unstage', { paths }),
  gitDiscard: (paths: string[]) => call<null>('git_discard', { paths }),
  gitCommit: (message: string, amend: boolean) => call<string>('git_commit', { message, amend }),
  /** A file's text in the last commit or the index; null when it is not there. */
  gitShow: (path: string, revision: 'head' | 'index') => call<string | null>('git_show', { path, revision }),
  searchText: (request: SearchRequest, onBatch: Channel<FileMatches[]>) => call<SearchSummary>('search_text', { request, onBatch }),
  searchCancel: () => call<null>('search_cancel'),
  searchReplace: (request: SearchRequest, targets: ReplaceTarget[]) => call<ReplaceSummary>('search_replace', { request, targets }),
  searchFiles: () => call<FileList>('search_files'),

  clipboardReadText: () => call<string>('clipboard_read_text'),
  clipboardWriteText: (text: string) => call<null>('clipboard_write_text', { text }),
};
