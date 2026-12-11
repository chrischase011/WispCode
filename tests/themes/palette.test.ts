import { describe, expect, it } from 'vitest';
import { contrastRatio, dark, light, type Palette } from '@/themes/palette';

interface Pair {
  label: string;
  fg: string;
  bg: string;
  min: number;
}

function textPairs(p: Palette): Pair[] {
  const grounds = { rail: p.rail, side: p.side, editor: p.editor, raised: p.raised };
  const pairs: Pair[] = [];
  for (const [ground, bg] of Object.entries(grounds)) {
    pairs.push({ label: `ink on ${ground}`, fg: p.ink, bg, min: 4.5 });
    pairs.push({ label: `inkMuted on ${ground}`, fg: p.inkMuted, bg, min: 4.5 });
    pairs.push({ label: `emberInk on ${ground}`, fg: p.emberInk, bg, min: 4.5 });
  }
  pairs.push({ label: 'onEmber on emberStrong', fg: p.onEmber, bg: p.emberStrong, min: 4.5 });
  pairs.push({ label: 'gutter on editor', fg: p.gutter, bg: p.editor, min: 4.5 });
  for (const [token, fg] of Object.entries(p.syntax)) {
    pairs.push({ label: `syntax.${token} on editor`, fg, bg: p.editor, min: 4.5 });
  }
  return pairs;
}

describe.each([
  ['dark', dark],
  ['light', light],
])('%s palette', (_name, palette) => {
  it('meets WCAG AA for text', () => {
    for (const { label, fg, bg, min } of textPairs(palette)) {
      expect(contrastRatio(fg, bg), label).toBeGreaterThanOrEqual(min);
    }
  });

  it('keeps status colors and the ember mark at 3:1 against the side bar', () => {
    for (const color of [palette.ember, palette.sage, palette.ochre, palette.rose]) {
      expect(contrastRatio(color, palette.side)).toBeGreaterThanOrEqual(3);
    }
  });
});
