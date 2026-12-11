import type { DirEntry } from '@/types/ipc';

export type DirState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'loaded'; entries: readonly DirEntry[]; truncated: boolean };

export interface EntryRow {
  type: 'entry';
  /** Workspace-relative path with `/` separators; also the row's identity. */
  path: string;
  name: string;
  depth: number;
  kind: DirEntry['kind'];
  symlink: boolean;
  ignored: boolean;
  expanded: boolean;
}

export interface StatusRow {
  type: 'status';
  path: string;
  depth: number;
  status: 'loading' | 'error' | 'truncated' | 'empty';
  message: string;
}

export type TreeRow = EntryRow | StatusRow;

export function joinPath(parent: string, name: string): string {
  return parent === '' ? name : `${parent}/${name}`;
}

export function parentPath(path: string): string {
  const index = path.lastIndexOf('/');
  return index === -1 ? '' : path.slice(0, index);
}

export function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/**
 * Flattens the loaded part of the tree into the rows currently visible, in display
 * order. Only expanded folders contribute children, so the cost is proportional to
 * what the person has opened, not to the size of the workspace.
 */
export function buildRows(
  dirs: ReadonlyMap<string, DirState>,
  expanded: ReadonlySet<string>,
  hidden: ReadonlySet<string>,
): TreeRow[] {
  const rows: TreeRow[] = [];

  const visit = (dir: string, depth: number): void => {
    const state = dirs.get(dir);
    if (!state || state.status === 'loading') {
      rows.push({ type: 'status', path: `${dir}\u0000loading`, depth, status: 'loading', message: 'Loading…' });
      return;
    }
    if (state.status === 'error') {
      rows.push({ type: 'status', path: `${dir}\u0000error`, depth, status: 'error', message: state.message });
      return;
    }
    let shown = 0;
    for (const entry of state.entries) {
      if (hidden.has(entry.name)) continue;
      shown++;
      const path = joinPath(dir, entry.name);
      const isOpen = entry.kind === 'directory' && expanded.has(path);
      rows.push({
        type: 'entry',
        path,
        name: entry.name,
        depth,
        kind: entry.kind,
        symlink: entry.symlink,
        ignored: entry.ignored,
        expanded: isOpen,
      });
      if (isOpen) visit(path, depth + 1);
    }
    if (shown === 0 && depth > 0) {
      rows.push({ type: 'status', path: `${dir}\u0000empty`, depth, status: 'empty', message: 'Empty folder' });
    }
    if (state.truncated) {
      rows.push({
        type: 'status',
        path: `${dir}\u0000truncated`,
        depth,
        status: 'truncated',
        message: 'Only the first 10,000 items are shown.',
      });
    }
  };

  visit('', 0);
  return rows;
}
