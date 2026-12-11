import type * as Monaco from 'monaco-editor/editor/editor.api';
import type { Settings } from '@/features/settings/schema';

/** Editor options from settings, shared by the code editor and the diff view. */
export function editorOptions(s: Settings, reducedMotion: boolean): Monaco.editor.IEditorOptions {
  return {
    fontFamily: s['editor.fontFamily'],
    fontSize: s['editor.fontSize'],
    lineHeight: s['editor.lineHeight'],
    wordWrap: s['editor.wordWrap'],
    renderWhitespace: s['editor.renderWhitespace'],
    lineNumbers: s['editor.lineNumbers'],
    minimap: { enabled: s['editor.minimap'] },
    cursorBlinking: reducedMotion ? 'solid' : 'smooth',
    smoothScrolling: false,
    fontLigatures: false,
    padding: { top: 10, bottom: 10 },
    scrollBeyondLastLine: true,
    renderLineHighlight: 'line',
    bracketPairColorization: { enabled: false },
    guides: { indentation: true, bracketPairs: false },
    stickyScroll: { enabled: true, maxLineCount: 3 },
    occurrencesHighlight: 'singleFile',
    folding: true,
    mouseWheelZoom: false,
    links: false,
    automaticLayout: true,
    fixedOverflowWidgets: true,
    accessibilitySupport: 'auto',
  };
}
