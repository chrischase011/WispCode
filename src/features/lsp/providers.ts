import type * as P from 'vscode-languageserver-protocol';
import { monaco } from '@/features/editor/monaco';
import type { LanguageClient } from './client';
import { modelPath, modelUri } from './client';
import {
  compact,
  toCompletionKind,
  toDocumentation,
  toMarkdown,
  toPosition,
  toProtocolRange,
  toRange,
  toTextEdits,
} from './convert';
import { isCancellation, type CancelToken } from './jsonrpc';
import { WorkspaceUris } from './uris';

type Model = monaco.editor.ITextModel;
type Position = monaco.Position;

export interface ProviderHost {
  /** Opens workspace files as models so edits and previews can reach them. */
  ensureModels: (paths: string[]) => Promise<void>;
  /** Applies an edit through the editor, opening files it touches; false if refused. */
  applyEdit: (client: LanguageClient, edit: P.WorkspaceEdit) => Promise<boolean>;
  notify: (text: string) => void;
}

const APPLY_ACTION = 'wisp.lsp.applyCodeAction';
const RUN_COMMAND = 'wisp.lsp.runCommand';
/** Commands servers ask the client to run that Monaco already has. */
const EDITOR_COMMANDS = new Set(['editor.action.triggerParameterHints', 'editor.action.triggerSuggest']);

const clients = new Map<string, { client: LanguageClient; host: ProviderHost }>();
let commandsRegistered = false;

function registerCommands(): void {
  if (commandsRegistered) return;
  commandsRegistered = true;
  monaco.editor.registerCommand(APPLY_ACTION, (_accessor, key: unknown, action: unknown) => {
    const entry = typeof key === 'string' ? clients.get(key) : undefined;
    if (entry) void applyCodeAction(entry.client, entry.host, action as P.CodeAction);
  });
  monaco.editor.registerCommand(RUN_COMMAND, (_accessor, key: unknown, command: unknown) => {
    const entry = typeof key === 'string' ? clients.get(key) : undefined;
    if (entry) void runCommand(entry.client, command as P.Command);
  });
}

async function runCommand(client: LanguageClient, command: P.Command): Promise<void> {
  const supported = client.capabilities.executeCommandProvider?.commands ?? [];
  if (!supported.includes(command.command)) return;
  try {
    await client.rpc.request('workspace/executeCommand', { command: command.command, arguments: command.arguments });
  } catch {
    // The server reports failures through its own messages.
  }
}

async function applyCodeAction(client: LanguageClient, host: ProviderHost, action: P.CodeAction): Promise<void> {
  let resolved = action;
  const provider = client.capabilities.codeActionProvider;
  if (!resolved.edit && typeof provider === 'object' && provider.resolveProvider) {
    try {
      resolved = await client.rpc.request<P.CodeAction>('codeAction/resolve', action);
    } catch {
      return;
    }
  }
  if (resolved.edit && !(await host.applyEdit(client, resolved.edit))) {
    host.notify(`${client.server.name} could not apply “${action.title}”.`);
    return;
  }
  if (resolved.command) await runCommand(client, resolved.command);
}

function toCommand(client: LanguageClient, command: P.Command | undefined): monaco.languages.Command | undefined {
  if (!command) return undefined;
  if (EDITOR_COMMANDS.has(command.command)) return { id: command.command, title: command.title };
  return { id: RUN_COMMAND, title: command.title, arguments: [client.server.id, command] };
}

function documentParams(client: LanguageClient, model: Model): P.TextDocumentIdentifier {
  return { uri: client.uris?.toUri(modelPath(model) ?? '') ?? '' };
}

function positionParams(client: LanguageClient, model: Model, position: Position): P.TextDocumentPositionParams {
  return { textDocument: documentParams(client, model), position: toPosition(position) };
}

/** Runs a request and treats cancellation and failure as "no answer". */
async function ask<R>(client: LanguageClient, method: string, params: unknown, token: CancelToken): Promise<R | null> {
  try {
    return await client.rpc.request<R>(method, params, token);
  } catch (error) {
    if (!isCancellation(error)) console.warn(`${client.server.id} ${method} failed`, error);
    return null;
  }
}

function toLocations(
  client: LanguageClient,
  host: ProviderHost,
  result: P.Location | P.Location[] | P.LocationLink[] | null,
): monaco.languages.LocationLink[] {
  if (!result || !client.uris) return [];
  const items = Array.isArray(result) ? result : [result];
  const links: monaco.languages.LocationLink[] = [];
  const outside: string[] = [];
  for (const item of items) {
    const uri = 'targetUri' in item ? item.targetUri : item.uri;
    const range = 'targetUri' in item ? item.targetSelectionRange : item.range;
    const path = client.uris.toPath(uri);
    if (!path) {
      outside.push(WorkspaceUris.display(uri));
      continue;
    }
    links.push(
      compact({
        uri: modelUri(path),
        range: toRange(range),
        targetSelectionRange: 'targetUri' in item ? toRange(item.targetSelectionRange) : undefined,
        originSelectionRange: 'targetUri' in item && item.originSelectionRange ? toRange(item.originSelectionRange) : undefined,
      }),
    );
  }
  if (links.length === 0 && outside[0]) host.notify(`That is defined outside the open folder, in ${outside[0]}.`);
  return links;
}

async function withModels(host: ProviderHost, links: monaco.languages.LocationLink[]): Promise<monaco.languages.LocationLink[]> {
  await host.ensureModels([...new Set(links.map((l) => l.uri.path.slice(1)))]);
  return links;
}

function highlightKind(kind: P.DocumentHighlightKind | undefined): monaco.languages.DocumentHighlightKind | undefined {
  const kinds = monaco.languages.DocumentHighlightKind;
  return kind === 2 ? kinds.Read : kind === 3 ? kinds.Write : kind === 1 ? kinds.Text : undefined;
}

function triggerCharacters(chars: string[] | undefined): string[] {
  return chars?.filter((c) => c.length > 0) ?? [];
}

/** Registers editor features for every capability the server announced. */
export function registerProviders(client: LanguageClient, host: ProviderHost): monaco.IDisposable[] {
  registerCommands();
  clients.set(client.server.id, { client, host });
  const caps = client.capabilities;
  const selector = [...client.server.languages];
  const disposables: monaco.IDisposable[] = [{ dispose: () => clients.delete(client.server.id) }];
  const add = (d: monaco.IDisposable): void => {
    disposables.push(d);
  };

  if (caps.completionProvider) {
    const resolve = caps.completionProvider.resolveProvider === true;
    type Item = monaco.languages.CompletionItem & { lsp?: P.CompletionItem };
    add(
      monaco.languages.registerCompletionItemProvider(selector, {
        triggerCharacters: triggerCharacters(caps.completionProvider.triggerCharacters),
        provideCompletionItems: async (model, position, context, token) => {
          if (!client.handles(model)) return null;
          const result = await ask<P.CompletionList | P.CompletionItem[]>(client, 'textDocument/completion', {
            ...positionParams(client, model, position),
            context: {
              triggerKind: context.triggerKind + 1,
              triggerCharacter: context.triggerCharacter,
            } as P.CompletionContext,
          }, token);
          if (!result) return null;
          const list = Array.isArray(result) ? { isIncomplete: false, items: result } : result;
          const word = model.getWordUntilPosition(position);
          const fallback = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
          const defaults = Array.isArray(result) ? undefined : result.itemDefaults;
          const suggestions = list.items.map((item): Item => {
            const edit = item.textEdit;
            const editRange = defaults?.editRange;
            let range: monaco.IRange | monaco.languages.CompletionItemRanges = fallback;
            if (edit && 'range' in edit) range = toRange(edit.range);
            else if (edit) range = { insert: toRange(edit.insert), replace: toRange(edit.replace) };
            else if (editRange && 'insert' in editRange) range = { insert: toRange(editRange.insert), replace: toRange(editRange.replace) };
            else if (editRange) range = toRange(editRange);
            const format = item.insertTextFormat ?? defaults?.insertTextFormat;
            return compact({
              label: item.labelDetails ? compact({ label: item.label, detail: item.labelDetails.detail, description: item.labelDetails.description }) : item.label,
              kind: toCompletionKind(monaco.languages.CompletionItemKind, item.kind),
              detail: item.detail,
              documentation: toDocumentation(item.documentation),
              sortText: item.sortText,
              filterText: item.filterText,
              preselect: item.preselect,
              insertText: edit?.newText ?? item.insertText ?? item.label,
              insertTextRules: format === 2 ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
              range,
              commitCharacters: item.commitCharacters ?? defaults?.commitCharacters,
              additionalTextEdits: item.additionalTextEdits ? toTextEdits(item.additionalTextEdits) : undefined,
              tags: item.tags?.includes(1) ? [monaco.languages.CompletionItemTag.Deprecated] : undefined,
              command: toCommand(client, item.command),
              lsp: defaults?.data !== undefined && item.data === undefined ? { ...item, data: defaults.data } : item,
            });
          });
          return { suggestions, incomplete: list.isIncomplete };
        },
        ...(resolve
          ? {
              resolveCompletionItem: async (item: Item, token: CancelToken) => {
                if (!item.lsp) return item;
                const full = await ask<P.CompletionItem>(client, 'completionItem/resolve', item.lsp, token);
                if (!full) return item;
                return compact({
                  ...item,
                  detail: full.detail ?? item.detail,
                  documentation: toDocumentation(full.documentation) ?? item.documentation,
                  additionalTextEdits: full.additionalTextEdits ? toTextEdits(full.additionalTextEdits) : item.additionalTextEdits,
                });
              },
            }
          : {}),
      }),
    );
  }

  if (caps.hoverProvider) {
    add(
      monaco.languages.registerHoverProvider(selector, {
        provideHover: async (model, position, token) => {
          if (!client.handles(model)) return null;
          const hover = await ask<P.Hover>(client, 'textDocument/hover', positionParams(client, model, position), token);
          if (!hover) return null;
          const contents = toMarkdown(hover.contents);
          if (contents.length === 0) return null;
          return compact({ contents, range: hover.range ? toRange(hover.range) : undefined });
        },
      }),
    );
  }

  if (caps.signatureHelpProvider) {
    const help = caps.signatureHelpProvider;
    add(
      monaco.languages.registerSignatureHelpProvider(selector, {
        signatureHelpTriggerCharacters: triggerCharacters(help.triggerCharacters),
        signatureHelpRetriggerCharacters: triggerCharacters(help.retriggerCharacters),
        provideSignatureHelp: async (model, position, token, context) => {
          if (!client.handles(model)) return null;
          const result = await ask<P.SignatureHelp>(client, 'textDocument/signatureHelp', {
            ...positionParams(client, model, position),
            context: {
              triggerKind: context.triggerKind,
              triggerCharacter: context.triggerCharacter,
              isRetrigger: context.isRetrigger,
            },
          }, token);
          if (!result || result.signatures.length === 0) return null;
          return {
            value: {
              activeSignature: result.activeSignature ?? 0,
              activeParameter: result.activeParameter ?? 0,
              signatures: result.signatures.map((s) =>
                compact({
                  label: s.label,
                  documentation: toDocumentation(s.documentation),
                  activeParameter: s.activeParameter ?? undefined,
                  parameters: (s.parameters ?? []).map((p) => compact({ label: p.label, documentation: toDocumentation(p.documentation) })),
                }),
              ),
            },
            dispose: () => undefined,
          };
        },
      }),
    );
  }

  const locationProvider = (method: string) =>
    async (model: Model, position: Position, token: CancelToken) => {
      if (!client.handles(model)) return null;
      const result = await ask<P.Location | P.Location[] | P.LocationLink[]>(client, method, positionParams(client, model, position), token);
      return withModels(host, toLocations(client, host, result));
    };

  if (caps.definitionProvider) {
    add(monaco.languages.registerDefinitionProvider(selector, { provideDefinition: locationProvider('textDocument/definition') }));
  }
  if (caps.typeDefinitionProvider) {
    add(monaco.languages.registerTypeDefinitionProvider(selector, { provideTypeDefinition: locationProvider('textDocument/typeDefinition') }));
  }
  if (caps.implementationProvider) {
    add(monaco.languages.registerImplementationProvider(selector, { provideImplementation: locationProvider('textDocument/implementation') }));
  }
  if (caps.referencesProvider) {
    add(
      monaco.languages.registerReferenceProvider(selector, {
        provideReferences: async (model, position, context, token) => {
          if (!client.handles(model)) return null;
          const result = await ask<P.Location[]>(client, 'textDocument/references', {
            ...positionParams(client, model, position),
            context: { includeDeclaration: context.includeDeclaration },
          }, token);
          const links = await withModels(host, toLocations(client, host, result));
          return links.map((l) => ({ uri: l.uri, range: l.range }));
        },
      }),
    );
  }

  if (caps.documentHighlightProvider) {
    add(
      monaco.languages.registerDocumentHighlightProvider(selector, {
        provideDocumentHighlights: async (model, position, token) => {
          if (!client.handles(model)) return null;
          const result = await ask<P.DocumentHighlight[]>(client, 'textDocument/documentHighlight', positionParams(client, model, position), token);
          return (result ?? []).map((h) =>
            compact({ range: toRange(h.range), kind: highlightKind(h.kind) }),
          );
        },
      }),
    );
  }

  if (caps.renameProvider) {
    const prepare = typeof caps.renameProvider === 'object' && caps.renameProvider.prepareProvider === true;
    add(
      monaco.languages.registerRenameProvider(selector, {
        provideRenameEdits: async (model, position, newName, token) => {
          if (!client.handles(model)) return null;
          const edit = await ask<P.WorkspaceEdit>(client, 'textDocument/rename', { ...positionParams(client, model, position), newName }, token);
          if (!edit) return { edits: [], rejectReason: 'Nothing to rename here.' };
          // Monaco only edits open models, so the edit goes through the host, which opens them.
          const applied = await host.applyEdit(client, edit);
          return applied ? { edits: [] } : { edits: [], rejectReason: 'The rename could not be applied.' };
        },
        ...(prepare
          ? { resolveRenameLocation: async (model: Model, position: Position, token: CancelToken): Promise<monaco.languages.RenameLocation & monaco.languages.Rejection | null> => {
              if (!client.handles(model)) return null;
              const result = await ask<P.PrepareRenameResult>(client, 'textDocument/prepareRename', positionParams(client, model, position), token);
              if (!result) return { range: new monaco.Range(1, 1, 1, 1), text: '', rejectReason: 'This cannot be renamed.' };
              if ('defaultBehavior' in result) {
                const word = model.getWordAtPosition(position);
                if (!word) return { range: new monaco.Range(1, 1, 1, 1), text: '', rejectReason: 'This cannot be renamed.' };
                return { range: new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn), text: word.word };
              }
              const range = 'range' in result ? result.range : result;
              const text = 'placeholder' in result ? result.placeholder : model.getValueInRange(toRange(range));
              return { range: toRange(range), text };
            } }
          : {}),
      }),
    );
  }

  const formatOptions = (options: monaco.languages.FormattingOptions): P.FormattingOptions => ({
    tabSize: options.tabSize,
    insertSpaces: options.insertSpaces,
  });
  if (caps.documentFormattingProvider) {
    add(
      monaco.languages.registerDocumentFormattingEditProvider(selector, {
        provideDocumentFormattingEdits: async (model, options, token) => {
          if (!client.handles(model)) return null;
          const result = await ask<P.TextEdit[]>(client, 'textDocument/formatting', { textDocument: documentParams(client, model), options: formatOptions(options) }, token);
          return result ? toTextEdits(result) : null;
        },
      }),
    );
  }
  if (caps.documentRangeFormattingProvider) {
    add(
      monaco.languages.registerDocumentRangeFormattingEditProvider(selector, {
        provideDocumentRangeFormattingEdits: async (model, range, options, token) => {
          if (!client.handles(model)) return null;
          const result = await ask<P.TextEdit[]>(client, 'textDocument/rangeFormatting', {
            textDocument: documentParams(client, model),
            range: toProtocolRange(range),
            options: formatOptions(options),
          }, token);
          return result ? toTextEdits(result) : null;
        },
      }),
    );
  }

  if (caps.codeActionProvider) {
    add(
      monaco.languages.registerCodeActionProvider(selector, {
        provideCodeActions: async (model, range, context, token) => {
          if (!client.handles(model)) return null;
          const diagnostics = client.diagnosticsIn(modelPath(model) ?? '', toProtocolRange(range));
          const result = await ask<(P.Command | P.CodeAction)[]>(client, 'textDocument/codeAction', {
            textDocument: documentParams(client, model),
            range: toProtocolRange(range),
            context: { diagnostics, only: context.only ? [context.only] : undefined, triggerKind: context.trigger },
          }, token);
          const actions = (result ?? []).map((entry): monaco.languages.CodeAction => {
            if (typeof (entry as P.Command).command === 'string') {
              const command = entry as P.Command;
              return compact({ title: command.title, command: toCommand(client, command) });
            }
            const action = entry as P.CodeAction;
            return compact({
              title: action.title,
              kind: action.kind,
              isPreferred: action.isPreferred,
              disabled: action.disabled?.reason,
              command: { id: APPLY_ACTION, title: action.title, arguments: [client.server.id, action] },
            });
          });
          return { actions, dispose: () => undefined };
        },
      }),
    );
  }

  return disposables;
}
