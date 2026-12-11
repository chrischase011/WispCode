import { describe, expect, it } from 'vitest';
import { builtinThemes, defaultThemeFor } from '@/themes/builtin';
import { contrastChecks, parseColor } from '@/themes/contrast';
import { COLOR_KEYS, SYNTAX_KEYS } from '@/themes/format';

describe.each(builtinThemes.map((t) => [t.name, t] as const))('%s', (_name, theme) => {
  it('passes every contrast check', () => {
    const failures = contrastChecks(theme.palette, theme.contrast).filter((c) => !c.pass);
    expect(failures.map((f) => `${f.label}: ${f.ratio.toFixed(2)} < ${f.minimum}`)).toEqual([]);
  });

  it('uses only parseable colors', () => {
    const colors = [...COLOR_KEYS.map((k) => [k, theme.palette[k]] as const), ...SYNTAX_KEYS.map((k) => [k, theme.palette.syntax[k]] as const)];
    for (const [key, value] of colors) {
      expect(parseColor(value), key).not.toBeNull();
    }
  });
});

describe('defaultThemeFor', () => {
  it('picks the Graphite & Ember or High Contrast built-in by scheme', () => {
    expect(defaultThemeFor('dark').id).toBe('graphite-dark');
    expect(defaultThemeFor('light', 'high').id).toBe('contrast-light');
  });
});
