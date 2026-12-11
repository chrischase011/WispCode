import { defineStore } from 'pinia';
import { computed, ref, shallowRef, triggerRef } from 'vue';
import { ipc, IpcError } from '@/services/ipc';
import { buildRows, parentPath, type DirState, type EntryRow } from '@/features/explorer/tree';
import { useSettings } from '@/stores/settings';

/** Lazily loaded folder tree of the open workspace. */
export const useExplorer = defineStore('explorer', () => {
  // Plain Map/Set held in shallow refs: listings can be large and never need deep
  // reactivity. `triggerRef` signals each change.
  const dirs = shallowRef(new Map<string, DirState>());
  const expanded = shallowRef(new Set<string>());
  const activePath = ref<string | null>(null);
  /** Entry marked by Cut or Copy, used by Paste. Only WispCode's own explorer reads it. */
  const copied = ref<{ path: string; kind: 'file' | 'directory'; cut: boolean } | null>(null);
  /** Guards against an older listing overwriting a newer one after a refresh. */
  const requestIds = new Map<string, number>();
  let generation = 0;

  const settings = useSettings();
  const rows = computed(() => buildRows(dirs.value, expanded.value, settings.hiddenNames));

  async function load(path: string, { quiet = false } = {}): Promise<void> {
    const id = (requestIds.get(path) ?? 0) + 1;
    requestIds.set(path, id);
    const startedIn = generation;
    if (!quiet || !dirs.value.has(path)) {
      dirs.value.set(path, { status: 'loading' });
      triggerRef(dirs);
    }
    let next: DirState;
    try {
      const listing = await ipc.listDir(path);
      next = { status: 'loaded', entries: Object.freeze(listing.entries), truncated: listing.truncated };
    } catch (error) {
      if (error instanceof IpcError && error.kind === 'notFound' && path !== '') {
        // The folder disappeared: drop it rather than showing an error row.
        dirs.value.delete(path);
        expanded.value.delete(path);
        triggerRef(dirs);
        triggerRef(expanded);
        return;
      }
      next = { status: 'error', message: error instanceof Error ? error.message : 'Could not read this folder.' };
    }
    if (startedIn !== generation || requestIds.get(path) !== id) return;
    dirs.value.set(path, next);
    triggerRef(dirs);
  }

  function reset(): void {
    generation++;
    dirs.value = new Map();
    expanded.value = new Set();
    activePath.value = null;
    copied.value = null;
    requestIds.clear();
  }

  async function openRoot(): Promise<void> {
    reset();
    await load('');
  }

  async function expand(path: string): Promise<void> {
    if (expanded.value.has(path)) return;
    expanded.value.add(path);
    triggerRef(expanded);
    if (!dirs.value.has(path) || dirs.value.get(path)?.status === 'error') await load(path);
  }

  function collapse(path: string): void {
    if (!expanded.value.delete(path)) return;
    triggerRef(expanded);
  }

  async function toggle(path: string): Promise<void> {
    if (expanded.value.has(path)) collapse(path);
    else await expand(path);
  }

  function collapseAll(): void {
    expanded.value = new Set();
    const active = activePath.value;
    if (active?.includes('/')) activePath.value = active.slice(0, active.indexOf('/'));
  }

  /** Re-reads the root and every expanded folder, keeping the current view. */
  async function refresh(): Promise<void> {
    const paths = ['', ...expanded.value];
    await Promise.all(paths.map((p) => load(p, { quiet: true })));
  }

  /** Expands every ancestor of a file so it becomes visible, then selects it. */
  async function reveal(path: string): Promise<void> {
    const ancestors: string[] = [];
    for (let p = parentPath(path); p !== ''; p = parentPath(p)) ancestors.unshift(p);
    for (const ancestor of ancestors) await expand(ancestor);
    activePath.value = path;
  }

  function entryRows(): EntryRow[] {
    return rows.value.filter((r): r is EntryRow => r.type === 'entry');
  }

  return {
    dirs,
    expanded,
    rows,
    activePath,
    copied,
    openRoot,
    reset,
    expand,
    collapse,
    toggle,
    collapseAll,
    refresh,
    reveal,
    entryRows,
  };
});
