import { describe, expect, it } from 'vitest';
import { builtinTheme } from '@/themes/builtin';
import { parseThemeFile, toThemeFile } from '@/themes/format';

const minimal = { format: 'wisp-theme', version: 1, name: 'Night Shift', scheme: 'dark' };

describe('parseThemeFile', () => {
  it('fills unset colors from the default base of the scheme', () => {
    const result = parseThemeFile({ ...minimal, colors: { editor: '#14171C' }, syntax: { keyword: '#c4a7ff' } }, 'user:night');
    if (!result.ok) throw new Error(result.errors.join('\n'));
    const base = builtinTheme('graphite-dark').palette;
    expect(result.theme).toMatchObject({ id: 'user:night', name: 'Night Shift', source: 'user', contrast: 'normal' });
    expect(result.theme.palette.editor).toBe('#14171c');
    expect(result.theme.palette.ink).toBe(base.ink);
    expect(result.theme.palette.syntax.keyword).toBe('#c4a7ff');
    expect(result.theme.palette.syntax.string).toBe(base.syntax.string);
  });

  it('extends a named built-in and inherits high contrast defaults', () => {
    const result = parseThemeFile({ ...minimal, scheme: 'light', contrast: 'high' }, 'user:x');
    expect(result.ok && result.theme.palette.ink).toBe(builtinTheme('contrast-light').palette.ink);
    const extended = parseThemeFile({ ...minimal, extends: 'contrast-dark' }, 'user:y');
    expect(extended.ok && extended.theme.palette.editor).toBe(builtinTheme('contrast-dark').palette.editor);
  });

  it('warns about unknown keys without failing', () => {
    const result = parseThemeFile({ ...minimal, colors: { sparkle: '#fff' }, extra: 1 }, 'user:w');
    expect(result.ok).toBe(true);
    expect(result.ok && result.warnings).toHaveLength(2);
  });

  it('reports every problem in a broken file', () => {
    const result = parseThemeFile(
      { format: 'other', version: 1, name: '', scheme: 'dim', colors: { ink: 'rgba(0,0,0,0.5)', side: 'blue' } },
      'user:bad',
    );
    expect(result.ok).toBe(false);
    expect(!result.ok && result.errors).toHaveLength(5);
  });

  it('rejects a mismatched base and a newer format', () => {
    expect(parseThemeFile({ ...minimal, extends: 'graphite-light' }, 'user:a').ok).toBe(false);
    const newer = parseThemeFile({ ...minimal, version: 2 }, 'user:b');
    expect(!newer.ok && newer.errors[0]).toMatch(/newer WispCode/);
  });

  it('rejects non-objects', () => {
    expect(parseThemeFile([], 'user:c').ok).toBe(false);
    expect(parseThemeFile(null, 'user:d').ok).toBe(false);
  });
});

describe('toThemeFile', () => {
  it('round-trips a built-in theme', () => {
    const theme = builtinTheme('graphite-light');
    const result = parseThemeFile(JSON.parse(JSON.stringify(toThemeFile(theme, 'Copy'))), 'user:copy');
    if (!result.ok) throw new Error(result.errors.join('\n'));
    expect(result.theme.name).toBe('Copy');
    expect(result.theme.palette.syntax).toEqual(theme.palette.syntax);
    expect(result.theme.palette.editor).toBe(theme.palette.editor);
  });
});
