import type * as Monaco from 'monaco-editor/editor/editor.api';

let current: Monaco.editor.IStandaloneCodeEditor | null = null;

export function setActiveEditor(editor: Monaco.editor.IStandaloneCodeEditor | null): void {
  current = editor;
}

/** Runs a Monaco action (or the built-in `undo`/`redo` handlers) on the editor. Returns false when none is shown. */
export function runEditorAction(id: string): boolean {
  if (!current?.getModel()) return false;
  current.focus();
  if (id === 'undo' || id === 'redo') current.trigger('menu', id, null);
  else void current.getAction(id)?.run();
  return true;
}

/** Inserts text as a paste, so it joins undo and replaces the selection like Ctrl+V does. */
export function pasteIntoEditor(text: string): boolean {
  if (!current?.getModel()) return false;
  current.focus();
  current.trigger('menu', 'paste', { text });
  return true;
}

export function focusActiveEditor(): void {
  current?.focus();
}

/** The active editor's widget, for actions that need Monaco's own API. */
export function activeEditor(): Monaco.editor.IStandaloneCodeEditor | null {
  return current;
}
