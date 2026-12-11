import type { Palette, ThemeContrast } from './palette';

export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGBA = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*(?:,\s*(0|1|0?\.\d+|1\.0+))?\s*\)$/i;

/** Parses `#rgb`, `#rrggbb`, `#rrggbbaa` and `rgb()`/`rgba()` with comma syntax. */
export function parseColor(value: string): Rgba | null {
  const text = value.trim();
  const hex = HEX.exec(text)?.[1];
  if (hex) {
    const full = hex.length === 3 ? hex.replace(/./g, (c) => c + c) : hex;
    const n = (i: number) => parseInt(full.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: full.length === 8 ? n(6) / 255 : 1 };
  }
  const m = RGBA.exec(text);
  if (m) {
    const [r, g, b] = [m[1], m[2], m[3]].map(Number) as [number, number, number];
    if (r > 255 || g > 255 || b > 255) return null;
    return { r, g, b, a: m[4] === undefined ? 1 : Number(m[4]) };
  }
  return null;
}

function hex2(n: number): string {
  return Math.round(n).toString(16).padStart(2, '0');
}

/** `#rrggbb`, or `#rrggbbaa` when not opaque. */
export function formatColor(c: Rgba): string {
  const base = `#${hex2(c.r)}${hex2(c.g)}${hex2(c.b)}`;
  return c.a >= 1 ? base : `${base}${hex2(c.a * 255)}`;
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(c: Rgba): number {
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);
}

/** Lays a translucent color over an opaque one. */
function over(top: Rgba, bottom: Rgba): Rgba {
  const a = top.a;
  return { r: top.r * a + bottom.r * (1 - a), g: top.g * a + bottom.g * (1 - a), b: top.b * a + bottom.b * (1 - a), a: 1 };
}

/** WCAG 2 contrast ratio; a translucent foreground is composited over the opaque background. */
export function contrastRatio(foreground: string, background: string): number {
  const bg = parseColor(background);
  const fgRaw = parseColor(foreground);
  if (!bg || !fgRaw) throw new Error(`Cannot compare ${foreground} with ${background}`);
  const fg = fgRaw.a < 1 ? over(fgRaw, bg) : fgRaw;
  const [hi, lo] = [luminance(fg), luminance(bg)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

export interface ContrastCheck {
  label: string;
  foreground: string;
  background: string;
  ratio: number;
  minimum: number;
  pass: boolean;
}

/** Text needs 4.5:1 (7:1 for high contrast); indicators need 3:1. */
export function contrastChecks(palette: Palette, contrast: ThemeContrast): ContrastCheck[] {
  const text = contrast === 'high' ? 7 : 4.5;
  const grounds = { rail: palette.rail, 'side bar': palette.side, editor: palette.editor, overlay: palette.raised };
  const pairs: [string, string, string, number][] = [];
  for (const [name, bg] of Object.entries(grounds)) {
    pairs.push([`Text on ${name}`, palette.ink, bg, text]);
    pairs.push([`Muted text on ${name}`, palette.inkMuted, bg, text]);
    pairs.push([`Accent text on ${name}`, palette.emberInk, bg, text]);
  }
  pairs.push(['Text on primary button', palette.onEmber, palette.emberStrong, text]);
  pairs.push(['Line numbers', palette.gutter, palette.editor, text]);
  for (const [token, color] of Object.entries(palette.syntax)) {
    pairs.push([`Syntax: ${token}`, color, palette.editor, text]);
  }
  for (const [name, color] of [['Ember mark', palette.ember], ['Success', palette.sage], ['Warning', palette.ochre], ['Error', palette.rose]] as const) {
    pairs.push([`${name} on side bar`, color, palette.side, 3]);
  }
  return pairs.map(([label, foreground, background, minimum]) => {
    const ratio = contrastRatio(foreground, background);
    return { label, foreground, background, ratio, minimum, pass: ratio >= minimum };
  });
}
