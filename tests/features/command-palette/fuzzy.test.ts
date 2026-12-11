import { describe, expect, it } from 'vitest';
import { fuzzyMatch, highlightRuns } from '@/features/command-palette/fuzzy';

describe('fuzzyMatch', () => {
  it('matches subsequences case-insensitively', () => {
    expect(fuzzyMatch('sv', 'Save')).not.toBeNull();
    expect(fuzzyMatch('xyz', 'Save')).toBeNull();
  });

  it('ranks word-start matches above scattered ones', () => {
    const wordStarts = fuzzyMatch('tsb', 'Toggle Side Bar');
    const scattered = fuzzyMatch('tsb', 'Restore Tabs Below');
    expect(wordStarts).not.toBeNull();
    expect(scattered).not.toBeNull();
    expect(wordStarts?.score ?? 0).toBeGreaterThan(scattered?.score ?? 0);
  });

  it('prefers a later word start over an earlier mid-word letter', () => {
    expect(fuzzyMatch('s', 'Close Saved')?.positions).toEqual([6]);
  });

  it('ignores spaces in the query', () => {
    expect(fuzzyMatch('open fo', 'Open Folder')?.positions).toEqual([0, 1, 2, 3, 5, 6]);
  });

  it('matches everything for an empty query', () => {
    expect(fuzzyMatch('  ', 'Anything')).toEqual({ score: 0, positions: [] });
  });
});

describe('highlightRuns', () => {
  it('groups consecutive matches', () => {
    expect(highlightRuns('Save', [0, 1])).toEqual([
      { text: 'Sa', match: true },
      { text: 've', match: false },
    ]);
  });
});
