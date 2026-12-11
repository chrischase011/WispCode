/**
 * Monaco, loaded on demand by `loadMonaco()` so the window can paint before the
 * editor is needed.
 *
 * Only the core editor and the editing features below are bundled. Syntax
 * definitions for all basic languages are registered, but each one loads its
 * tokenizer only when a file of that language is opened. The TypeScript, CSS,
 * HTML and JSON language services are not included: language intelligence comes
 * from language servers (features/lsp), through the hover, navigation, rename,
 * formatting and code action features below. The `links` feature is left out on purpose, because
 * it would let file contents open URLs inside the app window.
 */
import * as monaco from 'monaco-editor/editor/editor.api';
import 'monaco-editor/features/codicon/register';
import 'monaco-editor/features/bracketMatching/register';
import 'monaco-editor/features/caretOperations/register';
import 'monaco-editor/features/clipboard/register';
import 'monaco-editor/features/codeAction/register';
import 'monaco-editor/features/comment/register';
import 'monaco-editor/features/contextmenu/register';
import 'monaco-editor/features/cursorUndo/register';
import 'monaco-editor/features/dnd/register';
import 'monaco-editor/features/find/register';
import 'monaco-editor/features/folding/register';
import 'monaco-editor/features/format/register';
import 'monaco-editor/features/gotoError/register';
import 'monaco-editor/features/gotoLine/register';
import 'monaco-editor/features/gotoSymbol/register';
import 'monaco-editor/features/hover/register';
import 'monaco-editor/features/indentation/register';
import 'monaco-editor/features/inPlaceReplace/register';
import 'monaco-editor/features/lineSelection/register';
import 'monaco-editor/features/linesOperations/register';
import 'monaco-editor/features/longLinesHelper/register';
import 'monaco-editor/features/multicursor/register';
import 'monaco-editor/features/parameterHints/register';
import 'monaco-editor/features/readOnlyMessage/register';
import 'monaco-editor/features/referenceSearch/register';
import 'monaco-editor/features/rename/register';
import 'monaco-editor/features/smartSelect/register';
import 'monaco-editor/features/snippet/register';
import 'monaco-editor/features/stickyScroll/register';
import 'monaco-editor/features/suggest/register';
import 'monaco-editor/features/toggleTabFocusMode/register';
import 'monaco-editor/features/tokenization/register';
import 'monaco-editor/features/unicodeHighlighter/register';
import 'monaco-editor/features/unusualLineTerminators/register';
import 'monaco-editor/features/wordHighlighter/register';
import 'monaco-editor/features/wordOperations/register';
import 'monaco-editor/features/wordPartOperations/register';
import 'monaco-editor/languages/definitions/register.all';
import EditorWorker from 'monaco-editor/editor/editor.worker?worker';
import type { Theme } from '@/themes/palette';
import { registerLanguages } from './languages';

globalThis.MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

registerLanguages(monaco);

function strip(hex: string): string {
  return hex.replace('#', '');
}

/** Converts `rgba(r, g, b, a)` or `#rrggbb` to Monaco's `#rrggbbaa`. */
function toHexColor(color: string): string {
  if (color.startsWith('#')) return color;
  const m = /rgba?\(([^)]+)\)/.exec(color);
  if (!m?.[1]) return color;
  const [r = 0, g = 0, b = 0, a = 1] = m[1].split(',').map((v) => Number.parseFloat(v));
  const hex = (n: number) => Math.round(n).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}${hex(a * 255)}`;
}

/** `#rrggbb` with an alpha byte; other forms pass through toHexColor unchanged in alpha. */
function withAlpha(color: string, alpha: number): string {
  const hex = toHexColor(color);
  const byte = Math.round(alpha * 255).toString(16).padStart(2, '0');
  return /^#[0-9a-f]{6}$/i.test(hex) ? `${hex}${byte}` : hex;
}

function themeFor(theme: Theme): monaco.editor.IStandaloneThemeData {
  const p = theme.palette;
  const s = p.syntax;
  const high = theme.contrast === 'high';
  return {
    base: p.scheme === 'dark' ? (high ? 'hc-black' : 'vs-dark') : high ? 'hc-light' : 'vs',
    inherit: true,
    rules: [
      { token: '', foreground: strip(p.ink) },
      { token: 'comment', foreground: strip(s.comment), fontStyle: 'italic' },
      { token: 'keyword', foreground: strip(s.keyword) },
      { token: 'storage', foreground: strip(s.keyword) },
      { token: 'string', foreground: strip(s.string) },
      { token: 'string.escape', foreground: strip(s.regexp) },
      { token: 'number', foreground: strip(s.number) },
      { token: 'constant', foreground: strip(s.number) },
      { token: 'regexp', foreground: strip(s.regexp) },
      { token: 'type', foreground: strip(s.type) },
      { token: 'type.identifier', foreground: strip(s.type) },
      { token: 'predefined', foreground: strip(s.function) },
      { token: 'function', foreground: strip(s.function) },
      { token: 'annotation', foreground: strip(s.attribute) },
      { token: 'tag', foreground: strip(s.tag) },
      { token: 'metatag', foreground: strip(s.tag) },
      { token: 'attribute.name', foreground: strip(s.attribute) },
      { token: 'attribute.value', foreground: strip(s.string) },
      { token: 'delimiter', foreground: strip(s.delimiter) },
      { token: 'operator', foreground: strip(s.delimiter) },
      { token: 'variable', foreground: strip(p.ink) },
      { token: 'variable.predefined', foreground: strip(s.function) },
      { token: 'key', foreground: strip(s.type) },
      { token: 'string.key.json', foreground: strip(s.type) },
      { token: 'string.value.json', foreground: strip(s.string) },
      { token: 'keyword.md', foreground: strip(s.keyword), fontStyle: 'bold' },
      { token: 'emphasis', fontStyle: 'italic' },
      { token: 'strong', fontStyle: 'bold' },
      { token: 'invalid', foreground: strip(s.invalid) },
    ],
    colors: {
      'editor.background': p.editor,
      'editor.foreground': p.ink,
      'editorLineNumber.foreground': p.gutter,
      'editorLineNumber.activeForeground': p.emberInk,
      'editorCursor.foreground': p.ember,
      'editor.lineHighlightBackground': toHexColor(p.hover),
      'editor.lineHighlightBorder': '#00000000',
      'editor.selectionBackground': toHexColor(p.selection),
      'editor.inactiveSelectionBackground': toHexColor(p.hover),
      'editor.wordHighlightBackground': toHexColor(p.active),
      'editor.findMatchBackground': toHexColor(p.selection),
      'editor.findMatchHighlightBackground': toHexColor(p.emberWash),
      'editorBracketMatch.background': toHexColor(p.emberWash),
      'editorBracketMatch.border': '#00000000',
      'editorIndentGuide.background1': p.line,
      'editorIndentGuide.activeBackground1': p.lineStrong,
      'editorWhitespace.foreground': p.lineStrong,
      'editorGutter.background': p.editor,
      'editorWidget.background': p.raised,
      'editorWidget.border': p.lineStrong,
      'editorWidget.foreground': p.ink,
      'editorSuggestWidget.background': p.raised,
      'editorSuggestWidget.border': p.lineStrong,
      'editorSuggestWidget.selectedBackground': toHexColor(p.active),
      'editorSuggestWidget.highlightForeground': p.emberInk,
      // Brackets use the delimiter color, not a rainbow of pair colors.
      'editorBracketHighlight.foreground1': s.delimiter,
      'editorBracketHighlight.foreground2': s.delimiter,
      'editorBracketHighlight.foreground3': s.delimiter,
      'editorBracketHighlight.foreground4': s.delimiter,
      'editorBracketHighlight.foreground5': s.delimiter,
      'editorBracketHighlight.foreground6': s.delimiter,
      'editorBracketHighlight.unexpectedBracket.foreground': s.invalid,
      // Pinned scope lines sit on the side-bar plane with a hairline, so the jump in
      // line numbers reads as pinned context rather than a gap in the file.
      'editorStickyScroll.background': p.side,
      'editorStickyScrollGutter.background': p.side,
      'editorStickyScroll.border': p.line,
      'editorStickyScroll.shadow': '#00000000',
      'editorStickyScrollHover.background': toHexColor(p.hover),
      'input.background': p.editor,
      'input.border': p.lineStrong,
      'inputOption.activeBorder': p.ember,
      'focusBorder': p.ember,
      'scrollbar.shadow': '#00000000',
      'scrollbarSlider.background': toHexColor(p.active),
      'scrollbarSlider.hoverBackground': p.lineStrong,
      'scrollbarSlider.activeBackground': toHexColor(p.emberWash),
      'menu.background': p.raised,
      'menu.foreground': p.ink,
      'menu.selectionBackground': toHexColor(p.active),
      'menu.selectionForeground': p.ink,
      'menu.separatorBackground': p.line,
      'menu.border': p.lineStrong,
      // Diffs use the same sage and rose as Git's added and deleted marks.
      'diffEditor.insertedTextBackground': withAlpha(p.sage, 0.22),
      'diffEditor.removedTextBackground': withAlpha(p.rose, 0.22),
      'diffEditor.insertedLineBackground': withAlpha(p.sage, 0.09),
      'diffEditor.removedLineBackground': withAlpha(p.rose, 0.09),
      'diffEditorGutter.insertedLineBackground': withAlpha(p.sage, 0.14),
      'diffEditorGutter.removedLineBackground': withAlpha(p.rose, 0.14),
      'diffEditor.diagonalFill': withAlpha(p.lineStrong, 0.5),
      'diffEditor.unchangedRegionBackground': p.side,
      'diffEditor.unchangedRegionForeground': p.inkMuted,
    },
  };
}

// One Monaco theme name, redefined in place, so theme edits apply live.
export function applyEditorTheme(theme: Theme): void {
  monaco.editor.defineTheme(EDITOR_THEME, themeFor(theme));
  monaco.editor.setTheme(EDITOR_THEME);
}

export const EDITOR_THEME = 'wisp';

/** Human-readable language name for the status bar. */
export function languageName(languageId: string): string {
  const language = monaco.languages.getLanguages().find((l) => l.id === languageId);
  return language?.aliases?.[0] ?? (languageId === 'plaintext' ? 'Plain Text' : languageId);
}

export { monaco };
