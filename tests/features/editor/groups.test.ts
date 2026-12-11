import { describe, expect, it } from 'vitest';
import { addTab, moveTab, othersOf, parseStoredGroups, removeTab, rightOf, setPinned, type EditorGroup } from '@/features/editor/groups';

function group(paths: string[], pinned: string[] = [], active: string | null = paths[0] ?? null): EditorGroup {
  return { id: 1, tabs: paths.map((path) => ({ path, pinned: pinned.includes(path) })), active, size: 1 };
}

const order = (g: EditorGroup) => g.tabs.map((t) => (t.pinned ? `*${t.path}` : t.path));

describe('editor group tabs', () => {
  it('pins a tab after the other pinned tabs', () => {
    const g = group(['a', 'b', 'c'], ['a']);
    setPinned(g, 'c', true);
    expect(order(g)).toEqual(['*a', '*c', 'b']);
  });

  it('unpins a tab to the front of the unpinned tabs', () => {
    const g = group(['a', 'b', 'c'], ['a', 'b']);
    setPinned(g, 'a', false);
    expect(order(g)).toEqual(['*b', 'a', 'c']);
  });

  it('keeps new tabs out of the pinned section', () => {
    const g = group(['a', 'b'], ['a']);
    addTab(g, 'c', 0);
    expect(order(g)).toEqual(['*a', 'c', 'b']);
  });

  it('keeps a dragged tab inside its section', () => {
    const g = group(['a', 'b', 'c', 'd'], ['a', 'b']);
    moveTab(g, 'd', 0);
    expect(order(g)).toEqual(['*a', '*b', 'd', 'c']);
    moveTab(g, 'a', 9);
    expect(order(g)).toEqual(['*b', '*a', 'd', 'c']);
  });

  it('activates the right-hand neighbour when the active tab closes', () => {
    const g = group(['a', 'b', 'c'], [], 'b');
    removeTab(g, 'b');
    expect(g.active).toBe('c');
    removeTab(g, 'c');
    expect(g.active).toBe('a');
  });

  it('leaves pinned tabs out of bulk closes', () => {
    const g = group(['p', 'a', 'b', 'c'], ['p']);
    expect(othersOf(g, 'b')).toEqual(['a', 'c']);
    expect(rightOf(g, 'p')).toEqual(['a', 'b', 'c']);
    expect(rightOf(g, 'a')).toEqual(['b', 'c']);
  });

  it('drops malformed stored groups', () => {
    const parsed = parseStoredGroups(
      [{ paths: ['a', 'b', 3], pinned: ['b', 'x'], active: 'x', size: -1 }, { paths: [] }, 'junk', { paths: ['c'], active: 'c', size: 2 }],
      40,
    );
    expect(parsed).toEqual([
      { paths: ['a', 'b'], pinned: ['b'], active: null, size: 1 },
      { paths: ['c'], pinned: [], active: 'c', size: 2 },
    ]);
  });
});
