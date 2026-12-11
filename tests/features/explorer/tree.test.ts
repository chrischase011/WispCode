import { describe, expect, it } from 'vitest';
import { baseName, buildRows, joinPath, parentPath, type DirState } from '@/features/explorer/tree';
import type { DirEntry } from '@/types/ipc';

const dir = (name: string): DirEntry => ({ name, kind: 'directory', symlink: false, ignored: false });
const file = (name: string): DirEntry => ({ name, kind: 'file', symlink: false, ignored: false });
const loaded = (entries: DirEntry[], truncated = false): DirState => ({ status: 'loaded', entries, truncated });

describe('path helpers', () => {
  it('joins and splits workspace paths', () => {
    expect(joinPath('', 'src')).toBe('src');
    expect(joinPath('src', 'main.ts')).toBe('src/main.ts');
    expect(parentPath('src/main.ts')).toBe('src');
    expect(parentPath('README.md')).toBe('');
    expect(baseName('src/app/App.vue')).toBe('App.vue');
  });
});

describe('buildRows', () => {
  const dirs = new Map<string, DirState>([
    ['', loaded([dir('.git'), dir('src'), file('README.md')])],
    ['src', loaded([dir('empty'), file('main.ts')])],
    ['src/empty', loaded([])],
  ]);

  it('shows only the root when nothing is expanded, minus hidden names', () => {
    const rows = buildRows(dirs, new Set(), new Set(['.git']));
    expect(rows.map((r) => r.path)).toEqual(['src', 'README.md']);
  });

  it('includes children of expanded folders with depth', () => {
    const rows = buildRows(dirs, new Set(['src', 'src/empty']), new Set());
    expect(rows.map((r) => [r.path.replace('\u0000', '#'), r.depth])).toEqual([
      ['.git', 0],
      ['src', 0],
      ['src/empty', 1],
      ['src/empty#empty', 2],
      ['src/main.ts', 1],
      ['README.md', 0],
    ]);
  });

  it('shows loading, error and truncation states', () => {
    const states = new Map<string, DirState>([
      ['', loaded([dir('a'), dir('b')], true)],
      ['a', { status: 'loading' }],
      ['b', { status: 'error', message: 'Permission was denied.' }],
    ]);
    const rows = buildRows(states, new Set(['a', 'b']), new Set());
    expect(rows.filter((r) => r.type === 'status').map((r) => r.status)).toEqual([
      'loading',
      'error',
      'truncated',
    ]);
  });
});
