import { describe, expect, it } from 'vitest';
import { parseFolderSession } from '@/workbench/session';

describe('folder session', () => {
  it('reads the earlier single-list format as one group', () => {
    expect(parseFolderSession({ paths: ['a', 'b'], active: 'b', at: 1 })).toEqual({
      groups: [{ paths: ['a', 'b'], pinned: [], active: 'b', size: 1 }],
      activeGroup: 0,
    });
  });

  it('reads groups and clamps the active group', () => {
    const session = parseFolderSession({
      groups: [{ paths: ['a'], pinned: ['a'], active: 'a', size: 1.5 }, { paths: ['b'], active: 'b', size: 1 }],
      activeGroup: 7,
    });
    expect(session.groups).toHaveLength(2);
    expect(session.groups[0]?.pinned).toEqual(['a']);
    expect(session.activeGroup).toBe(0);
  });

  it('treats junk as an empty session', () => {
    expect(parseFolderSession('junk')).toEqual({ groups: [], activeGroup: 0 });
  });
});
