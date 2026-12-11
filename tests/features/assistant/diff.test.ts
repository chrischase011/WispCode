import { describe, expect, it } from 'vitest';
import { diffPatch, diffTexts } from '@/features/assistant/diff';

const lines = (n: number, prefix = 'line'): string => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}\n`).join('');

describe('diffTexts', () => {
  it('shows a new file as all added', () => {
    expect(diffTexts(null, 'a\nb\n')).toEqual({
      rows: [
        { kind: 'add', text: 'a' },
        { kind: 'add', text: 'b' },
      ],
      added: 2,
      removed: 0,
    });
  });

  it('aligns a changed line between unchanged ones', () => {
    const preview = diffTexts('a\nb\nc\n', 'a\nB\nc\n');
    expect(preview.rows).toEqual([
      { kind: 'context', text: 'a' },
      { kind: 'remove', text: 'b' },
      { kind: 'add', text: 'B' },
      { kind: 'context', text: 'c' },
    ]);
    expect([preview.added, preview.removed]).toEqual([1, 1]);
  });

  it('ignores line-ending differences', () => {
    expect(diffTexts('a\r\nb\r\n', 'a\nb\n').rows.every((r) => r.kind === 'context')).toBe(true);
  });

  it('keeps three lines of context and folds the rest into gaps', () => {
    const before = lines(20);
    const after = before.replace('line 10\n', 'changed\n');
    const preview = diffTexts(before, after);
    expect(preview.rows[0]).toEqual({ kind: 'gap', text: '6 unchanged lines' });
    expect(preview.rows.filter((r) => r.kind === 'context')).toHaveLength(6);
    expect(preview.rows[preview.rows.length - 1]).toEqual({ kind: 'gap', text: '7 unchanged lines' });
  });

  it('still lists every line when the change is too large to align', () => {
    const preview = diffTexts(lines(2100, 'old'), lines(2100, 'new'));
    expect([preview.added, preview.removed]).toEqual([2100, 2100]);
  });
});

describe('diffPatch', () => {
  it('reads hunks and drops file headers', () => {
    const patch = ['--- a/x.ts', '+++ b/x.ts', '@@ -1,2 +1,2 @@', ' keep', '-old', '+new', '@@ -9 +9 @@', '-gone', '\\ No newline at end of file'].join('\n');
    expect(diffPatch(patch)).toEqual({
      rows: [
        { kind: 'context', text: 'keep' },
        { kind: 'remove', text: 'old' },
        { kind: 'add', text: 'new' },
        { kind: 'gap', text: '…' },
        { kind: 'remove', text: 'gone' },
      ],
      added: 1,
      removed: 2,
    });
  });
});
