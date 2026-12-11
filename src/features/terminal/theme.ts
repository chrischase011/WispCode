import type { ITheme } from '@xterm/xterm';
import type { Palette, ThemeContrast } from '@/themes/palette';

type Ansi = Pick<
  ITheme,
  | 'black' | 'red' | 'green' | 'yellow' | 'blue' | 'magenta' | 'cyan' | 'white'
  | 'brightBlack' | 'brightRed' | 'brightGreen' | 'brightYellow' | 'brightBlue' | 'brightMagenta' | 'brightCyan' | 'brightWhite'
>;

// Warm-shifted ANSI sets; xterm's minimumContrastRatio corrects any pair that falls short on a custom ground.
const DARK: Ansi = {
  black: '#2a2825', red: '#e06c64', green: '#9cbf7a', yellow: '#e2b35c', blue: '#7fa7d9', magenta: '#c792c9', cyan: '#71bcb4', white: '#d9d4cc',
  brightBlack: '#77716a', brightRed: '#f08a80', brightGreen: '#b5d494', brightYellow: '#f0ca7c', brightBlue: '#9cbfeb', brightMagenta: '#dcaadc', brightCyan: '#8fd3cb', brightWhite: '#f4f0e9',
};

const LIGHT: Ansi = {
  black: '#2b2926', red: '#b3392f', green: '#4c7a2a', yellow: '#8a6312', blue: '#2f5f9e', magenta: '#8a3f8c', cyan: '#1f7a72', white: '#a8a29a',
  brightBlack: '#6b655e', brightRed: '#c9483d', brightGreen: '#5a8c34', brightYellow: '#9c741c', brightBlue: '#3b6fb3', brightMagenta: '#9c4f9e', brightCyan: '#2a8c83', brightWhite: '#d8d3cb',
};

export function terminalTheme(palette: Palette): ITheme {
  return {
    ...(palette.scheme === 'dark' ? DARK : LIGHT),
    background: palette.editor,
    foreground: palette.ink,
    cursor: palette.ember,
    cursorAccent: palette.editor,
    selectionBackground: palette.selection,
    selectionInactiveBackground: palette.selection,
    scrollbarSliderBackground: palette.active,
    scrollbarSliderHoverBackground: palette.lineStrong,
    scrollbarSliderActiveBackground: palette.lineStrong,
  };
}

export function minimumContrast(contrast: ThemeContrast): number {
  return contrast === 'high' ? 7 : 4.5;
}
