import { builtinTheme, defaultThemeFor, isBuiltinThemeId } from './builtin';
import { formatColor, parseColor } from './contrast';
import type { ColorKey, Palette, SyntaxColors, SyntaxKey, Theme, ThemeContrast, ThemeScheme } from './palette';

/** `wisp-theme` v1: unset colors come from the extended built-in (Graphite & Ember of the same scheme by default). */
export const THEME_FORMAT = 'wisp-theme';
export const THEME_FORMAT_VERSION = 1;

// Text and indicator colors must be opaque.
const OPAQUE_KEYS = [
  'rail',
  'side',
  'editor',
  'raised',
  'line',
  'lineStrong',
  'ink',
  'inkMuted',
  'inkFaint',
  'gutter',
  'ember',
  'emberInk',
  'emberStrong',
  'onEmber',
  'sage',
  'ochre',
  'rose',
] as const satisfies readonly ColorKey[];

// Washes drawn over another plane may be translucent.
const TRANSLUCENT_KEYS = ['hover', 'active', 'emberWash', 'selection', 'scrim'] as const satisfies readonly ColorKey[];

export const COLOR_KEYS: readonly ColorKey[] = [...OPAQUE_KEYS, ...TRANSLUCENT_KEYS];

export const SYNTAX_KEYS: readonly SyntaxKey[] = [
  'comment',
  'keyword',
  'string',
  'number',
  'type',
  'function',
  'tag',
  'attribute',
  'regexp',
  'delimiter',
  'invalid',
];

export interface ThemeFile {
  format: typeof THEME_FORMAT;
  version: typeof THEME_FORMAT_VERSION;
  name: string;
  scheme: ThemeScheme;
  contrast?: ThemeContrast;
  extends?: string;
  colors?: Partial<Record<ColorKey, string>>;
  syntax?: Partial<SyntaxColors>;
}

export type ThemeParseResult =
  | { ok: true; theme: Theme; warnings: string[] }
  | { ok: false; errors: string[] };

const MAX_NAME = 60;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readColors<K extends string>(
  section: string,
  raw: unknown,
  keys: readonly K[],
  translucent: readonly string[],
  errors: string[],
  warnings: string[],
): Partial<Record<K, string>> {
  const out: Partial<Record<K, string>> = {};
  if (raw === undefined) return out;
  if (!isRecord(raw)) {
    errors.push(`"${section}" must be an object of color values.`);
    return out;
  }
  for (const [key, value] of Object.entries(raw)) {
    if (!(keys as readonly string[]).includes(key)) {
      warnings.push(`"${section}.${key}" is not a known color and was ignored.`);
      continue;
    }
    const color = typeof value === 'string' ? parseColor(value) : null;
    if (!color) {
      errors.push(`"${section}.${key}" must be a color such as "#e08a4f" or "rgba(224, 138, 79, 0.2)".`);
      continue;
    }
    if (color.a < 1 && !translucent.includes(key)) {
      errors.push(`"${section}.${key}" must be opaque; transparency is only allowed for hover, active, emberWash, selection and scrim.`);
      continue;
    }
    out[key as K] = formatColor(color);
  }
  return out;
}

/** Never throws: a broken file returns readable errors and the current theme stays. */
export function parseThemeFile(raw: unknown, id: string): ThemeParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (!isRecord(raw)) return { ok: false, errors: ['The file must contain a JSON object.'] };

  if (raw['format'] !== THEME_FORMAT) errors.push(`"format" must be "${THEME_FORMAT}".`);
  const version = raw['version'];
  if (typeof version === 'number' && version > THEME_FORMAT_VERSION) {
    return { ok: false, errors: [`This theme uses format version ${version}, which needs a newer WispCode.`] };
  }
  if (version !== THEME_FORMAT_VERSION) errors.push(`"version" must be ${THEME_FORMAT_VERSION}.`);

  const name = typeof raw['name'] === 'string' ? raw['name'].trim() : '';
  if (!name) errors.push('"name" is required.');
  else if (name.length > MAX_NAME) errors.push(`"name" must be at most ${MAX_NAME} characters.`);

  const scheme = raw['scheme'];
  if (scheme !== 'dark' && scheme !== 'light') errors.push('"scheme" must be "dark" or "light".');

  const contrastRaw = raw['contrast'] ?? 'normal';
  if (contrastRaw !== 'normal' && contrastRaw !== 'high') errors.push('"contrast" must be "normal" or "high".');
  const contrast: ThemeContrast = contrastRaw === 'high' ? 'high' : 'normal';

  let base: Theme | null = null;
  const extendsId = raw['extends'];
  if (extendsId !== undefined) {
    if (typeof extendsId !== 'string' || !isBuiltinThemeId(extendsId)) {
      errors.push('"extends" must name a built-in theme: graphite-dark, graphite-light, contrast-dark or contrast-light.');
    } else {
      base = builtinTheme(extendsId);
      if ((scheme === 'dark' || scheme === 'light') && base.palette.scheme !== scheme) {
        errors.push(`"extends" names a ${base.palette.scheme} theme, but "scheme" is ${scheme}.`);
      }
    }
  }

  const colors = readColors('colors', raw['colors'], COLOR_KEYS, TRANSLUCENT_KEYS, errors, warnings);
  const syntax = readColors('syntax', raw['syntax'], SYNTAX_KEYS, [], errors, warnings);

  for (const key of Object.keys(raw)) {
    if (!['format', 'version', 'name', 'scheme', 'contrast', 'extends', 'colors', 'syntax', '$schema'].includes(key)) {
      warnings.push(`"${key}" is not part of the theme format and was ignored.`);
    }
  }

  if (errors.length > 0 || (scheme !== 'dark' && scheme !== 'light')) return { ok: false, errors };

  const from = base ?? defaultThemeFor(scheme, contrast);
  const palette: Palette = {
    ...from.palette,
    ...colors,
    scheme,
    syntax: { ...from.palette.syntax, ...syntax },
  };
  return { ok: true, theme: { id, name, source: 'user', contrast, palette }, warnings };
}


export function toThemeFile(theme: Theme, name: string = theme.name): ThemeFile {
  const colors: Partial<Record<ColorKey, string>> = {};
  for (const key of COLOR_KEYS) {
    const parsed = parseColor(theme.palette[key]);
    if (parsed) colors[key] = formatColor(parsed);
  }
  const syntax: Partial<SyntaxColors> = {};
  for (const key of SYNTAX_KEYS) syntax[key] = theme.palette.syntax[key];
  return {
    format: THEME_FORMAT,
    version: THEME_FORMAT_VERSION,
    name,
    scheme: theme.palette.scheme,
    contrast: theme.contrast,
    extends: defaultThemeFor(theme.palette.scheme, theme.contrast).id,
    colors,
    syntax,
  };
}
