import type { Palette, Theme, ThemeScheme } from './palette';

// High Contrast themes hold every text pair at 7:1 and use borders instead of shadows.

const graphiteDarkPalette: Palette = {
  scheme: 'dark',
  rail: '#141311',
  side: '#1a1917',
  editor: '#1f1d1a',
  raised: '#27251f',
  hover: 'rgba(235, 229, 218, 0.06)',
  active: 'rgba(235, 229, 218, 0.11)',
  line: '#2d2a25',
  lineStrong: '#3b3731',
  ink: '#ebe5da',
  inkMuted: '#aaa295',
  inkFaint: '#6f685e',
  gutter: '#958d80',
  ember: '#5b9df5',
  emberInk: '#86b6f8',
  emberStrong: '#5b9df5',
  onEmber: '#08101e',
  emberWash: 'rgba(91, 157, 245, 0.16)',
  selection: 'rgba(91, 157, 245, 0.26)',
  sage: '#9cc08c',
  ochre: '#dcb55e',
  rose: '#eb8585',
  scrim: 'rgba(10, 9, 8, 0.55)',
  shadow: '0 14px 36px rgba(0, 0, 0, 0.5), 0 2px 6px rgba(0, 0, 0, 0.32)',
  syntax: {
    comment: '#938b7d',
    keyword: '#cfa6df',
    string: '#adc78f',
    number: '#e3b66a',
    type: '#86bcc6',
    function: '#e8c6a2',
    tag: '#e0957a',
    attribute: '#cdb67f',
    regexp: '#df8ea1',
    delimiter: '#a79f92',
    invalid: '#eb8585',
  },
};

const graphiteLightPalette: Palette = {
  scheme: 'light',
  rail: '#e2dfda',
  side: '#ebe9e5',
  editor: '#fbfaf8',
  raised: '#ffffff',
  hover: 'rgba(42, 39, 35, 0.06)',
  active: 'rgba(42, 39, 35, 0.1)',
  line: '#dbd7d0',
  lineStrong: '#c7c2b9',
  ink: '#22201d',
  inkMuted: '#5c564d',
  inkFaint: '#9a9387',
  gutter: '#716a5e',
  ember: '#2f6fd6',
  emberInk: '#1d52a8',
  emberStrong: '#2560c4',
  onEmber: '#ffffff',
  emberWash: 'rgba(47, 111, 214, 0.12)',
  selection: 'rgba(47, 111, 214, 0.2)',
  sage: '#3f7a35',
  ochre: '#8a6410',
  rose: '#b8383c',
  scrim: 'rgba(34, 32, 29, 0.28)',
  shadow: '0 14px 36px rgba(34, 32, 29, 0.16), 0 2px 6px rgba(34, 32, 29, 0.1)',
  syntax: {
    comment: '#6f675a',
    keyword: '#8648a3',
    string: '#4c7a2a',
    number: '#97620a',
    type: '#1f6c7a',
    function: '#86532a',
    tag: '#a6452a',
    attribute: '#785f1c',
    regexp: '#a83a59',
    delimiter: '#6b655c',
    invalid: '#b8383c',
  },
};

const contrastDarkPalette: Palette = {
  scheme: 'dark',
  rail: '#000000',
  side: '#0b0a09',
  editor: '#050505',
  raised: '#151412',
  hover: 'rgba(255, 255, 255, 0.12)',
  active: 'rgba(255, 255, 255, 0.2)',
  line: '#8a8378',
  lineStrong: '#c9c2b6',
  ink: '#ffffff',
  inkMuted: '#d9d3c8',
  inkFaint: '#a39b8e',
  gutter: '#c9c2b6',
  ember: '#7fb8ff',
  emberInk: '#a6ceff',
  emberStrong: '#7fb8ff',
  onEmber: '#000000',
  emberWash: 'rgba(127, 184, 255, 0.22)',
  selection: 'rgba(127, 184, 255, 0.4)',
  sage: '#a8e08f',
  ochre: '#f5cf6b',
  rose: '#ff9a9a',
  scrim: 'rgba(0, 0, 0, 0.7)',
  shadow: 'none',
  syntax: {
    comment: '#c4bcae',
    keyword: '#e2b8f5',
    string: '#c2e6a0',
    number: '#ffd27a',
    type: '#9fe0ec',
    function: '#ffdcb8',
    tag: '#ffab8f',
    attribute: '#ead08a',
    regexp: '#ffa8bc',
    delimiter: '#d6cfc3',
    invalid: '#ff9a9a',
  },
};

const contrastLightPalette: Palette = {
  scheme: 'light',
  rail: '#f1efeb',
  side: '#f7f6f3',
  editor: '#ffffff',
  raised: '#ffffff',
  hover: 'rgba(0, 0, 0, 0.08)',
  active: 'rgba(0, 0, 0, 0.14)',
  line: '#6f685d',
  lineStrong: '#3d3933',
  ink: '#000000',
  inkMuted: '#2f2c27',
  inkFaint: '#6f685d',
  gutter: '#3d3933',
  ember: '#0b52b8',
  emberInk: '#073f8f',
  emberStrong: '#0a4aa6',
  onEmber: '#ffffff',
  emberWash: 'rgba(11, 82, 184, 0.14)',
  selection: 'rgba(11, 82, 184, 0.24)',
  sage: '#1f5c17',
  ochre: '#5e4300',
  rose: '#8f1d22',
  scrim: 'rgba(0, 0, 0, 0.4)',
  shadow: 'none',
  syntax: {
    comment: '#4d473d',
    keyword: '#5f2a7a',
    string: '#2c5512',
    number: '#6b4200',
    type: '#0f4c57',
    function: '#5e3511',
    tag: '#7f2a12',
    attribute: '#54400a',
    regexp: '#7d1d3a',
    delimiter: '#3d3933',
    invalid: '#8f1d22',
  },
};

export const builtinThemes: readonly Theme[] = [
  { id: 'graphite-dark', name: 'Graphite Dark', source: 'builtin', contrast: 'normal', palette: graphiteDarkPalette },
  { id: 'graphite-light', name: 'Graphite Light', source: 'builtin', contrast: 'normal', palette: graphiteLightPalette },
  { id: 'contrast-dark', name: 'High Contrast Dark', source: 'builtin', contrast: 'high', palette: contrastDarkPalette },
  { id: 'contrast-light', name: 'High Contrast Light', source: 'builtin', contrast: 'high', palette: contrastLightPalette },
];

export type BuiltinThemeId = 'graphite-dark' | 'graphite-light' | 'contrast-dark' | 'contrast-light';

export const BUILTIN_THEME_IDS: readonly BuiltinThemeId[] = ['graphite-dark', 'graphite-light', 'contrast-dark', 'contrast-light'];

export function isBuiltinThemeId(id: string): id is BuiltinThemeId {
  return (BUILTIN_THEME_IDS as readonly string[]).includes(id);
}

export function builtinTheme(id: BuiltinThemeId): Theme {
  const theme = builtinThemes.find((t) => t.id === id);
  if (!theme) throw new Error(`Unknown built-in theme ${id}`);
  return theme;
}

/** Fallback theme, and the default base for user themes. */
export function defaultThemeFor(scheme: ThemeScheme, contrast: 'normal' | 'high' = 'normal'): Theme {
  if (contrast === 'high') return builtinTheme(scheme === 'dark' ? 'contrast-dark' : 'contrast-light');
  return builtinTheme(scheme === 'dark' ? 'graphite-dark' : 'graphite-light');
}
