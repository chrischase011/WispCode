import { parseStoredGroups, type StoredGroup } from '@/features/editor/groups';

/**
 * Remembers which files were open in each folder, and in which editor group, so
 * they reopen next time. Only paths are stored; unsaved changes are never written here.
 */
const STORAGE_KEY = 'wisp.tabs.v2';
const LEGACY_KEY = 'wisp.tabs.v1';
const MAX_FOLDERS = 20;
const MAX_TABS = 40;

export interface FolderSession {
  groups: StoredGroup[];
  /** Index of the active group. */
  activeGroup: number;
}

interface Entry extends FolderSession {
  at: number;
}

type SessionStore = Record<string, Entry>;

function read(key: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export function parseFolderSession(entry: unknown): FolderSession {
  if (typeof entry !== 'object' || entry === null) return { groups: [], activeGroup: 0 };
  const value = entry as Record<string, unknown>;
  if (Array.isArray(value.groups)) {
    const groups = parseStoredGroups(value.groups, MAX_TABS);
    const index = typeof value.activeGroup === 'number' && value.activeGroup >= 0 && value.activeGroup < groups.length ? value.activeGroup : 0;
    return { groups, activeGroup: index };
  }
  // The first format had one list of tabs.
  return { groups: parseStoredGroups([{ paths: value.paths, active: value.active, pinned: [], size: 1 }], MAX_TABS), activeGroup: 0 };
}

export function loadSession(folder: string): FolderSession {
  const current = read(STORAGE_KEY)[folder];
  return parseFolderSession(current ?? read(LEGACY_KEY)[folder]);
}

export function saveSession(folder: string, session: FolderSession): void {
  const store = read(STORAGE_KEY) as SessionStore;
  store[folder] = {
    groups: session.groups.map((g) => ({ ...g, paths: g.paths.slice(0, MAX_TABS) })),
    activeGroup: session.activeGroup,
    at: Date.now(),
  };
  const kept = Object.entries(store)
    .sort(([, a], [, b]) => (b.at || 0) - (a.at || 0))
    .slice(0, MAX_FOLDERS);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Not remembering tabs is acceptable when storage is unavailable.
  }
}
