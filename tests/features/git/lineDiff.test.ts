import { describe, expect, it } from 'vitest';
import { diffLines } from '@/features/git/lineDiff';

const lines = (text: string) => (text === '' ? [] : text.split(','));

describe('diffLines', () => {
  it('finds nothing in equal texts', () => {
    expect(diffLines(lines('a,b,c'), lines('a,b,c'))).toEqual([]);
  });

  it('marks added, modified and deleted lines', () => {
    expect(diffLines(lines('a,b,c'), lines('a,x,b,c'))).toEqual([{ kind: 'added', start: 2, end: 2 }]);
    expect(diffLines(lines('a,b,c'), lines('a,B,c'))).toEqual([{ kind: 'modified', start: 2, end: 2 }]);
    expect(diffLines(lines('a,b,c'), lines('a,c'))).toEqual([{ kind: 'deleted', start: 1, end: 1 }]);
    expect(diffLines(lines('a,b,c'), lines('b,c'))).toEqual([{ kind: 'deleted', start: 0, end: 0 }]);
  });

  it('handles empty sides', () => {
    expect(diffLines([], lines('a,b'))).toEqual([{ kind: 'added', start: 1, end: 2 }]);
    expect(diffLines(lines('a,b'), [])).toEqual([{ kind: 'deleted', start: 0, end: 0 }]);
  });

  it('separates several hunks', () => {
    const before = lines('1,2,3,4,5,6,7,8');
    const after = lines('1,two,3,4,6,7,new,8');
    expect(diffLines(before, after)).toEqual([
      { kind: 'modified', start: 2, end: 2 },
      { kind: 'deleted', start: 4, end: 4 },
      { kind: 'added', start: 7, end: 7 },
    ]);
  });

  it('reproduces the new text from its changes', () => {
    // Random edits: every line outside the reported changes must be an unchanged original line.
    let seed = 7;
    const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    for (let round = 0; round < 50; round++) {
      const before = Array.from({ length: 30 }, (_, i) => `l${i}`);
      const after = before.filter(() => rand() > 0.2).flatMap((l) => (rand() > 0.85 ? [l, `n${round}${rand()}`] : [l]));
      const changes = diffLines(before, after) ?? [];
      const changed = new Set(changes.flatMap((c) => (c.kind === 'deleted' ? [] : Array.from({ length: c.end - c.start + 1 }, (_, i) => c.start + i))));
      after.forEach((line, i) => {
        if (!changed.has(i + 1)) expect(before).toContain(line);
        else expect(line.startsWith('n')).toBe(true);
      });
    }
  });

  it('gives up past the edit limit', () => {
    const before = Array.from({ length: 100 }, (_, i) => `a${i}`);
    const after = Array.from({ length: 100 }, (_, i) => `b${i}`);
    expect(diffLines(before, after, 10)).toBeNull();
  });
});
