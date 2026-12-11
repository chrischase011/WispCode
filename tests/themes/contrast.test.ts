import { describe, expect, it } from 'vitest';
import { contrastRatio, formatColor, parseColor } from '@/themes/contrast';

describe('parseColor', () => {
  it('reads hex and rgba forms', () => {
    expect(parseColor('#abc')).toEqual({ r: 170, g: 187, b: 204, a: 1 });
    expect(parseColor('#e08a4f')).toEqual({ r: 224, g: 138, b: 79, a: 1 });
    expect(parseColor('#00000080')?.a).toBeCloseTo(0.502, 2);
    expect(parseColor('rgba(224, 138, 79, 0.15)')).toEqual({ r: 224, g: 138, b: 79, a: 0.15 });
    expect(parseColor('rgb(1,2,3)')).toEqual({ r: 1, g: 2, b: 3, a: 1 });
  });

  it('rejects anything else', () => {
    for (const bad of ['red', '#12', '#1234567', 'rgba(300, 0, 0, 1)', 'rgba(0, 0, 0, 2)', 'url(x)', '']) {
      expect(parseColor(bad), bad).toBeNull();
    }
  });
});

describe('formatColor', () => {
  it('writes #rrggbb, adding alpha only when translucent', () => {
    expect(formatColor({ r: 224, g: 138, b: 79, a: 1 })).toBe('#e08a4f');
    expect(formatColor({ r: 0, g: 0, b: 0, a: 0.5 })).toBe('#00000080');
  });
});

describe('contrastRatio', () => {
  it('matches the WCAG extremes', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1, 5);
  });

  it('composites translucent text over the background', () => {
    expect(contrastRatio('rgba(0, 0, 0, 0)', '#ffffff')).toBeCloseTo(1, 5);
  });
});
