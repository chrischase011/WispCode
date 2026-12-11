/**
 * Graphite & Ember. The single source for workbench and editor colors: CSS
 * variables and the Monaco themes are both generated from these values, and the
 * contrast test checks the text pairs.
 *
 * Planes are separated by lightness steps rather than borders. Ember is the only
 * hue in the chrome and marks focus, the active item, unsaved work and the primary
 * action. Status colors always appear next to an icon and words.
 */
export interface Palette {
  scheme: 'dark' | 'light';
  rail: string;
  side: string;
  editor: string;
  raised: string;
  hover: string;
  active: string;
  line: string;
  lineStrong: string;
  ink: string;
  inkMuted: string;
  inkFaint: string;
  /** Line numbers: quieter than ink, still WCAG AA on the editor ground. */
  gutter: string;
  ember: string;
  emberInk: string;
  emberStrong: string;
  onEmber: string;
  emberWash: string;
  selection: string;
  sage: string;
  ochre: string;
  rose: string;
  scrim: string;
  shadow: string;
  syntax: SyntaxColors;
}

export interface SyntaxColors {
  comment: string;
  keyword: string;
  string: string;
  number: string;
  type: string;
  function: string;
  tag: string;
  attribute: string;
  regexp: string;
  delimiter: string;
  invalid: string;
}

export const dark: Palette = {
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
  ember: '#e08a4f',
  emberInk: '#eea06a',
  emberStrong: '#e08a4f',
  onEmber: '#1c130b',
  emberWash: 'rgba(224, 138, 79, 0.15)',
  selection: 'rgba(224, 138, 79, 0.24)',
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

export const light: Palette = {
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
  ember: '#c8642b',
  emberInk: '#984617',
  emberStrong: '#a9511e',
  onEmber: '#ffffff',
  emberWash: 'rgba(200, 100, 43, 0.12)',
  selection: 'rgba(200, 100, 43, 0.2)',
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

export const palettes = { dark, light } as const;

const CSS_KEYS: [keyof Omit<Palette, 'scheme' | 'syntax'>, string][] = [
  ['rail', '--ground-rail'],
  ['side', '--ground-side'],
  ['editor', '--ground-editor'],
  ['raised', '--ground-raised'],
  ['hover', '--ground-hover'],
  ['active', '--ground-active'],
  ['line', '--line'],
  ['lineStrong', '--line-strong'],
  ['ink', '--ink'],
  ['inkMuted', '--ink-muted'],
  ['inkFaint', '--ink-faint'],
  ['ember', '--ember'],
  ['emberInk', '--ember-ink'],
  ['emberStrong', '--ember-strong'],
  ['onEmber', '--on-ember'],
  ['emberWash', '--ember-wash'],
  ['selection', '--selection'],
  ['sage', '--sage'],
  ['ochre', '--ochre'],
  ['rose', '--rose'],
  ['scrim', '--scrim'],
  ['shadow', '--shadow-overlay'],
];

export function applyPalette(palette: Palette, root: HTMLElement = document.documentElement): void {
  for (const [key, variable] of CSS_KEYS) root.style.setProperty(variable, palette[key]);
  root.style.colorScheme = palette.scheme;
  root.dataset['theme'] = palette.scheme;
}

function channel(value: number): number {
  const c = value / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m?.[1]) throw new Error(`Expected #rrggbb, got ${hex}`);
  const n = parseInt(m[1], 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** WCAG 2 contrast ratio between two opaque colors. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
