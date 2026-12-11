import { describe, expect, it } from 'vitest';
import { builtinTheme } from '@/themes/builtin';
import { minimumContrast, terminalTheme } from '@/features/terminal/theme';

describe('terminalTheme', () => {
  it('takes grounds and accents from the palette', () => {
    const palette = builtinTheme('graphite-dark').palette;
    const theme = terminalTheme(palette);
    expect(theme.background).toBe(palette.editor);
    expect(theme.foreground).toBe(palette.ink);
    expect(theme.cursor).toBe(palette.ember);
    expect(theme.selectionBackground).toBe(palette.selection);
  });

  it('uses a different ANSI set per scheme', () => {
    const dark = terminalTheme(builtinTheme('graphite-dark').palette);
    const light = terminalTheme(builtinTheme('graphite-light').palette);
    expect(dark.red).not.toBe(light.red);
  });

  it('asks for more contrast on high-contrast themes', () => {
    expect(minimumContrast('high')).toBe(7);
    expect(minimumContrast('normal')).toBe(4.5);
  });
});
