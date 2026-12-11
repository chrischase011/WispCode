/**
 * Tabs of one editor group. Pinned tabs always sit before unpinned ones, and
 * bulk close actions leave them open.
 */
export interface Tab {
  path: string;
  pinned: boolean;
}

export interface EditorGroup {
  id: number;
  tabs: Tab[];
  active: string | null;
  /** Share of the editor area's width, as a flex weight. */
  size: number;
}

export const MAX_GROUPS = 3;

export function hasTab(group: EditorGroup, path: string): boolean {
  return group.tabs.some((t) => t.path === path);
}

function pinnedCount(group: EditorGroup): number {
  return group.tabs.filter((t) => t.pinned).length;
}

/** Adds a tab at the end of its section, or at `index` within it. */
export function addTab(group: EditorGroup, path: string, index?: number): void {
  if (hasTab(group, path)) return;
  const first = pinnedCount(group);
  const at = index === undefined ? group.tabs.length : Math.max(first, Math.min(index, group.tabs.length));
  group.tabs.splice(at, 0, { path, pinned: false });
}

/** Removes a tab; the neighbour to its right (or left) becomes active. */
export function removeTab(group: EditorGroup, path: string): void {
  const index = group.tabs.findIndex((t) => t.path === path);
  if (index === -1) return;
  group.tabs.splice(index, 1);
  if (group.active === path) group.active = group.tabs[Math.min(index, group.tabs.length - 1)]?.path ?? null;
}

/** Moves a tab within its section: a pinned tab stays among pinned ones. */
export function moveTab(group: EditorGroup, path: string, toIndex: number): void {
  const from = group.tabs.findIndex((t) => t.path === path);
  const tab = group.tabs[from];
  if (!tab) return;
  group.tabs.splice(from, 1);
  const first = pinnedCount(group);
  const [low, high] = tab.pinned ? [0, first] : [first, group.tabs.length];
  group.tabs.splice(Math.max(low, Math.min(toIndex, high)), 0, tab);
}

export function setPinned(group: EditorGroup, path: string, pinned: boolean): void {
  const from = group.tabs.findIndex((t) => t.path === path);
  const tab = group.tabs[from];
  if (!tab || tab.pinned === pinned) return;
  group.tabs.splice(from, 1);
  const first = pinnedCount(group);
  tab.pinned = pinned;
  // Pinning puts the tab last among pinned tabs; unpinning puts it first among the rest.
  group.tabs.splice(first, 0, tab);
}

/** Unpinned tabs other than `keep`. */
export function othersOf(group: EditorGroup, keep: string): string[] {
  return group.tabs.filter((t) => !t.pinned && t.path !== keep).map((t) => t.path);
}

/** Unpinned tabs after `path`. */
export function rightOf(group: EditorGroup, path: string): string[] {
  const index = group.tabs.findIndex((t) => t.path === path);
  if (index === -1) return [];
  return group.tabs.slice(index + 1).filter((t) => !t.pinned).map((t) => t.path);
}

export function unpinned(group: EditorGroup): string[] {
  return group.tabs.filter((t) => !t.pinned).map((t) => t.path);
}

export interface StoredGroup {
  paths: string[];
  pinned: string[];
  active: string | null;
  size: number;
}

/** Validates groups read back from storage; anything malformed is dropped. */
export function parseStoredGroups(value: unknown, maxTabs: number): StoredGroup[] {
  if (!Array.isArray(value)) return [];
  const result: StoredGroup[] = [];
  for (const raw of value) {
    if (result.length === MAX_GROUPS) break;
    if (typeof raw !== 'object' || raw === null) continue;
    const entry = raw as Record<string, unknown>;
    const paths = Array.isArray(entry.paths) ? entry.paths.filter((p): p is string => typeof p === 'string').slice(0, maxTabs) : [];
    if (paths.length === 0) continue;
    const pinned = Array.isArray(entry.pinned) ? entry.pinned.filter((p): p is string => typeof p === 'string' && paths.includes(p)) : [];
    const active = typeof entry.active === 'string' && paths.includes(entry.active) ? entry.active : null;
    const size = typeof entry.size === 'number' && Number.isFinite(entry.size) && entry.size > 0 ? Math.min(entry.size, 10) : 1;
    result.push({ paths, pinned, active, size });
  }
  return result;
}
