import type { GitFile } from '@/types/ipc';

export type ChangeKind = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflicted';
export type ChangeTone = 'sage' | 'ochre' | 'rose';

export interface Change {
  kind: ChangeKind;
  /** One letter shown beside the file name, so colour never carries the meaning alone. */
  letter: string;
  label: string;
  tone: ChangeTone;
}

const CHANGES: Record<ChangeKind, Change> = {
  modified: { kind: 'modified', letter: 'M', label: 'Modified', tone: 'ochre' },
  added: { kind: 'added', letter: 'A', label: 'Added', tone: 'sage' },
  deleted: { kind: 'deleted', letter: 'D', label: 'Deleted', tone: 'rose' },
  renamed: { kind: 'renamed', letter: 'R', label: 'Renamed', tone: 'ochre' },
  untracked: { kind: 'untracked', letter: 'U', label: 'Untracked', tone: 'sage' },
  conflicted: { kind: 'conflicted', letter: '!', label: 'Conflict', tone: 'rose' },
};

function fromLetter(letter: string): Change | null {
  switch (letter) {
    case 'M':
    case 'T':
      return CHANGES.modified;
    case 'A':
      return CHANGES.added;
    case 'D':
      return CHANGES.deleted;
    case 'R':
    case 'C':
      return CHANGES.renamed;
    default:
      return null;
  }
}

function isConflict(file: GitFile): boolean {
  const xy = file.index + file.worktree;
  return file.index === 'U' || file.worktree === 'U' || xy === 'AA' || xy === 'DD';
}

/** The change shown for a file: unstaged edits win over staged ones. */
export function changeOf(file: GitFile): Change {
  if (file.index === '?') return CHANGES.untracked;
  if (isConflict(file)) return CHANGES.conflicted;
  return fromLetter(file.worktree) ?? fromLetter(file.index) ?? CHANGES.modified;
}

export function staged(file: GitFile): Change | null {
  if (file.index === '?' || isConflict(file)) return null;
  return fromLetter(file.index);
}

export function unstaged(file: GitFile): Change | null {
  if (file.index === '?') return CHANGES.untracked;
  if (isConflict(file)) return CHANGES.conflicted;
  return fromLetter(file.worktree);
}

const RANK: Record<ChangeKind, number> = { conflicted: 5, deleted: 4, modified: 3, renamed: 3, added: 2, untracked: 1 };

/**
 * Per-path decorations for the explorer. Folders take the strongest change found
 * inside them; untracked folders (reported as `dir/`) mark everything beneath.
 */
export function decorations(files: readonly GitFile[]): { files: Map<string, Change>; folders: Map<string, Change>; untrackedFolders: string[] } {
  const fileMap = new Map<string, Change>();
  const folders = new Map<string, Change>();
  const untrackedFolders: string[] = [];
  for (const file of files) {
    const change = changeOf(file);
    let path = file.path;
    if (path.endsWith('/')) {
      path = path.slice(0, -1);
      untrackedFolders.push(path);
      folders.set(path, change);
    } else {
      fileMap.set(path, change);
    }
    const parts = path.split('/');
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join('/');
      const existing = folders.get(folder);
      if (!existing || RANK[change.kind] > RANK[existing.kind]) folders.set(folder, change);
    }
  }
  return { files: fileMap, folders, untrackedFolders };
}
