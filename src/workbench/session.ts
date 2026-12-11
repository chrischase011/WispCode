/**
 * Remembers which files were open in each folder so they reopen next time. Only
 * paths are stored; unsaved changes are never written here.
 */
const STORAGE_KEY = 'wisp.tabs.v1';
const MAX_FOLDERS = 20;
const MAX_TABS = 40;

interface FolderTabs {
  paths: string[];
  active: string | null;
  at: number;
}

type TabStore = Record<string, FolderTabs>;

function read(): TabStore {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}');
    return typeof parsed === 'object' && parsed !== null ? (parsed as TabStore) : {};
  } catch {
    return {};
  }
}

export function loadTabs(folder: string): { paths: string[]; active: string | null } {
  const entry = read()[folder];
  if (!entry || !Array.isArray(entry.paths)) return { paths: [], active: null };
  const paths = entry.paths.filter((p): p is string => typeof p === 'string').slice(0, MAX_TABS);
  const active = typeof entry.active === 'string' && paths.includes(entry.active) ? entry.active : null;
  return { paths, active };
}

export function saveTabs(folder: string, paths: string[], active: string | null): void {
  const store = read();
  store[folder] = { paths: paths.slice(0, MAX_TABS), active, at: Date.now() };
  const kept = Object.entries(store)
    .sort(([, a], [, b]) => b.at - a.at)
    .slice(0, MAX_FOLDERS);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Not remembering tabs is acceptable when storage is unavailable.
  }
}
