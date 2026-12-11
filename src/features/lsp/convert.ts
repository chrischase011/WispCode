/**
 * Conversions between protocol and Monaco shapes. Both count columns in UTF-16 code
 * units; the protocol is zero-based, Monaco one-based.
 */
import type * as Monaco from 'monaco-editor/editor/editor.api';
import type * as P from 'vscode-languageserver-protocol';

type Compact<T> = { [K in keyof T as undefined extends T[K] ? never : K]: T[K] } & {
  [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<T[K], undefined>;
};

/** Drops undefined fields, which optional properties may not hold under exactOptionalPropertyTypes. */
export function compact<T extends object>(value: T): Compact<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Compact<T>;
}

export function toPosition(position: { lineNumber: number; column: number }): P.Position {
  return { line: position.lineNumber - 1, character: position.column - 1 };
}

export function toProtocolRange(range: Monaco.IRange): P.Range {
  return {
    start: { line: range.startLineNumber - 1, character: range.startColumn - 1 },
    end: { line: range.endLineNumber - 1, character: range.endColumn - 1 },
  };
}

export function toRange(range: P.Range): Monaco.IRange {
  return {
    startLineNumber: range.start.line + 1,
    startColumn: range.start.character + 1,
    endLineNumber: range.end.line + 1,
    endColumn: range.end.character + 1,
  };
}

/** Monaco lists simultaneous changes from the end of the document back, so they apply in order. */
export function toContentChanges(changes: readonly Monaco.editor.IModelContentChange[]): P.TextDocumentContentChangeEvent[] {
  return changes.map((change) => ({
    range: toProtocolRange(change.range),
    rangeLength: change.rangeLength,
    text: change.text,
  }));
}

/** The protocol's older hover form, which servers still send. */
type CodeString = { language: string; value: string };
type HoverContent = P.MarkupContent | CodeString | string;

/** Hover and documentation content, as Markdown Monaco renders without trusting it. */
export function toMarkdown(content: HoverContent | HoverContent[] | undefined | null): Monaco.IMarkdownString[] {
  if (content === undefined || content === null) return [];
  if (Array.isArray(content)) return content.flatMap((c) => toMarkdown(c));
  if (typeof content === 'string') return content.trim() ? [{ value: content }] : [];
  if ('kind' in content) {
    if (!content.value.trim()) return [];
    return [{ value: content.kind === 'markdown' ? content.value : escapeMarkdown(content.value) }];
  }
  return [{ value: `\`\`\`${content.language}\n${content.value}\n\`\`\`` }];
}

export function toDocumentation(doc: string | P.MarkupContent | undefined): string | Monaco.IMarkdownString | undefined {
  if (doc === undefined) return undefined;
  if (typeof doc === 'string') return doc;
  return doc.kind === 'markdown' ? { value: doc.value } : doc.value;
}

function escapeMarkdown(text: string): string {
  return text.replace(/[\\`*_{}[\]()#+\-.!<>|]/g, '\\$&');
}

export function toTextEdits(edits: readonly P.TextEdit[]): Monaco.languages.TextEdit[] {
  return edits.map((e) => ({ range: toRange(e.range), text: e.newText }));
}

type Severities = typeof Monaco.MarkerSeverity;

/** LSP severities 1-4 to Monaco's Error, Warning, Info and Hint. */
export function toSeverity(severities: Severities, severity: P.DiagnosticSeverity | undefined): Monaco.MarkerSeverity {
  switch (severity) {
    case 2:
      return severities.Warning;
    case 3:
      return severities.Info;
    case 4:
      return severities.Hint;
    default:
      return severities.Error;
  }
}

export function toMarker(severities: Severities, diagnostic: P.Diagnostic): Monaco.editor.IMarkerData {
  const range = toRange(diagnostic.range);
  const code = diagnostic.code === undefined ? undefined : String(diagnostic.code);
  return compact({
    ...range,
    severity: toSeverity(severities, diagnostic.severity),
    message: diagnostic.message,
    source: diagnostic.source,
    code,
    tags: diagnostic.tags,
  });
}

const COMPLETION_KINDS = [
  'Text', 'Method', 'Function', 'Constructor', 'Field', 'Variable', 'Class', 'Interface', 'Module',
  'Property', 'Unit', 'Value', 'Enum', 'Keyword', 'Snippet', 'Color', 'File', 'Reference', 'Folder',
  'EnumMember', 'Constant', 'Struct', 'Event', 'Operator', 'TypeParameter',
] as const;

export function toCompletionKind(
  kinds: typeof Monaco.languages.CompletionItemKind,
  kind: P.CompletionItemKind | undefined,
): Monaco.languages.CompletionItemKind {
  const name = kind === undefined ? undefined : COMPLETION_KINDS[kind - 1];
  return name ? kinds[name] : kinds.Property;
}

/** Text edits grouped by file, or null when the edit also creates, renames or deletes files. */
export function editsByUri(edit: P.WorkspaceEdit): Map<string, { version: number | null; edits: P.TextEdit[] }> | null {
  const result = new Map<string, { version: number | null; edits: P.TextEdit[] }>();
  if (edit.documentChanges) {
    for (const change of edit.documentChanges) {
      if (!('textDocument' in change)) return null;
      const entry = result.get(change.textDocument.uri) ?? { version: change.textDocument.version, edits: [] };
      entry.edits.push(...change.edits.map((e) => ({ range: e.range, newText: e.newText })));
      result.set(change.textDocument.uri, entry);
    }
    return result;
  }
  for (const [uri, edits] of Object.entries(edit.changes ?? {})) {
    result.set(uri, { version: null, edits: [...edits] });
  }
  return result;
}
