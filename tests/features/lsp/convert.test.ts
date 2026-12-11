import { describe, expect, it } from 'vitest';
import type * as Monaco from 'monaco-editor/editor/editor.api';
import {
  compact,
  editsByUri,
  toContentChanges,
  toMarkdown,
  toMarker,
  toPosition,
  toProtocolRange,
  toRange,
} from '@/features/lsp/convert';

const severities = { Hint: 1, Info: 2, Warning: 4, Error: 8 } as unknown as typeof Monaco.MarkerSeverity;

describe('convert', () => {
  it('shifts between zero- and one-based positions', () => {
    expect(toPosition({ lineNumber: 3, column: 5 })).toEqual({ line: 2, character: 4 });
    const range = { start: { line: 0, character: 2 }, end: { line: 1, character: 0 } };
    expect(toRange(range)).toEqual({ startLineNumber: 1, startColumn: 3, endLineNumber: 2, endColumn: 1 });
    expect(toProtocolRange(toRange(range))).toEqual(range);
  });

  it('turns Monaco changes into incremental protocol changes', () => {
    const changes = [
      { range: { startLineNumber: 2, startColumn: 1, endLineNumber: 2, endColumn: 4 }, rangeLength: 3, rangeOffset: 10, text: 'x' },
    ] as Monaco.editor.IModelContentChange[];
    expect(toContentChanges(changes)).toEqual([
      { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 3 } }, rangeLength: 3, text: 'x' },
    ]);
  });

  it('renders hover content as Markdown', () => {
    expect(toMarkdown({ kind: 'markdown', value: '**bold**' })).toEqual([{ value: '**bold**' }]);
    expect(toMarkdown({ kind: 'plaintext', value: 'a*b' })).toEqual([{ value: 'a\\*b' }]);
    expect(toMarkdown({ language: 'rust', value: 'fn x()' })).toEqual([{ value: '```rust\nfn x()\n```' }]);
    expect(toMarkdown(['', 'text'])).toEqual([{ value: 'text' }]);
    expect(toMarkdown(null)).toEqual([]);
  });

  it('maps diagnostics to markers', () => {
    const marker = toMarker(severities, {
      range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
      message: 'unused',
      severity: 2,
      code: 6133,
      tags: [1],
    });
    expect(marker).toEqual({ startLineNumber: 1, startColumn: 1, endLineNumber: 1, endColumn: 2, severity: 4, message: 'unused', code: '6133', tags: [1] });
    expect(toMarker(severities, { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, message: 'x' }).severity).toBe(8);
  });

  it('groups workspace edits by file and refuses file operations', () => {
    const range = { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } };
    const grouped = editsByUri({
      documentChanges: [
        { textDocument: { uri: 'file:///a', version: 3 }, edits: [{ range, newText: 'x' }] },
        { textDocument: { uri: 'file:///a', version: 3 }, edits: [{ range, newText: 'y' }] },
      ],
    });
    expect(grouped?.get('file:///a')).toEqual({ version: 3, edits: [{ range, newText: 'x' }, { range, newText: 'y' }] });
    expect(editsByUri({ changes: { 'file:///b': [{ range, newText: 'z' }] } })?.get('file:///b')?.version).toBeNull();
    expect(editsByUri({ documentChanges: [{ kind: 'create', uri: 'file:///c' }] })).toBeNull();
  });

  it('drops undefined fields', () => {
    expect(compact({ a: 1, b: undefined })).toEqual({ a: 1 });
  });
});
