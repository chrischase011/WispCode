/** Every theme resolves to one complete Palette; CSS variables and the Monaco theme come from it. */
export interface Palette {
  scheme: ThemeScheme;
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

export type ThemeScheme = 'dark' | 'light';
export type ThemeContrast = 'normal' | 'high';

export interface Theme {
  /** `graphite-dark` for built-ins, `user:<file name>` for the person's own themes, `ext:<extension>/<path>` for extension themes. */
  id: string;
  name: string;
  source: 'builtin' | 'user' | 'extension';
  contrast: ThemeContrast;
  palette: Palette;
}

/** Palette keys a theme file may set. */
export type ColorKey = keyof Omit<Palette, 'scheme' | 'syntax' | 'shadow'>;
export type SyntaxKey = keyof SyntaxColors;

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
  ['gutter', '--gutter'],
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

export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  const { palette } = theme;
  for (const [key, variable] of CSS_KEYS) root.style.setProperty(variable, palette[key]);
  root.style.colorScheme = palette.scheme;
  root.dataset['theme'] = palette.scheme;
  root.dataset['contrast'] = theme.contrast;
}
