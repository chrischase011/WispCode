import { Channel } from '@tauri-apps/api/core';
import type * as P from 'vscode-languageserver-protocol';
import { monaco } from '@/features/editor/monaco';
import { ipc } from '@/services/ipc';
import type { LspEvent } from '@/types/ipc';
import { toContentChanges, toMarker } from './convert';
import { Connection } from './jsonrpc';
import { protocolLanguageId, type ServerInfo } from './servers';
import { WorkspaceUris } from './uris';

type Model = monaco.editor.ITextModel;

interface Progress {
  token: P.ProgressToken;
  value: P.WorkDoneProgressBegin | P.WorkDoneProgressReport | P.WorkDoneProgressEnd;
}

export type LogLevel = 'info' | 'warning' | 'error';

export interface ClientHooks {
  log: (level: LogLevel, text: string) => void;
  progress: (text: string | null) => void;
  /** The process ended; `expected` is false for a crash. */
  exited: (code: number | null, expected: boolean) => void;
  applyEdit: (edit: P.WorkspaceEdit) => Promise<boolean>;
}

interface Synced {
  model: Model;
  path: string;
  listeners: monaco.IDisposable[];
}

const SHUTDOWN_TIMEOUT = 2000;
const MAX_LOG_TEXT = 2000;

export function modelPath(model: Model): string | null {
  return model.uri.scheme === 'file' ? model.uri.path.slice(1) : null;
}

export function modelUri(path: string): monaco.Uri {
  return monaco.Uri.from({ scheme: 'file', path: `/${path}` });
}

/** One language server process and the documents it has been told about. */
export class LanguageClient {
  capabilities: P.ServerCapabilities = {};
  uris: WorkspaceUris | null = null;
  program = '';
  private connection: Connection | null = null;
  private processId: number | null = null;
  private readonly synced = new Map<string, Synced>();
  private readonly diagnostics = new Map<string, P.Diagnostic[]>();
  private readonly progress = new Map<string | number, string>();
  private stopping = false;
  private exitedAlready = false;

  constructor(
    readonly server: ServerInfo,
    private readonly hooks: ClientHooks,
    private readonly caseInsensitivePaths: boolean,
  ) {}

  get owner(): string {
    return `lsp:${this.server.id}`;
  }

  get documentCount(): number {
    return this.synced.size;
  }

  get rpc(): Connection {
    if (!this.connection) throw new Error('The language server is not running.');
    return this.connection;
  }

  async start(): Promise<void> {
    const onMessage = new Channel<unknown>();
    const onEvent = new Channel<LspEvent>();
    onMessage.onmessage = (message) => {
      this.connection?.receive(message);
    };
    onEvent.onmessage = (event) => {
      if (event.type === 'log') this.hooks.log('info', event.text.slice(0, MAX_LOG_TEXT));
      else this.handleExit(event.code);
    };
    const started = await ipc.lspStart(this.server.id, onMessage, onEvent);
    this.processId = started.id;
    this.program = started.program;
    this.uris = new WorkspaceUris(started.rootUri, this.caseInsensitivePaths);
    const connection = new Connection(
      (messages) => ipc.lspSend(started.id, messages).then(() => undefined),
      (error) => {
        if (!this.stopping) this.hooks.log('error', `Could not reach the server: ${error instanceof Error ? error.message : String(error)}`);
      },
    );
    this.connection = connection;
    this.listen(connection);

    const result = await connection.request<P.InitializeResult>('initialize', this.initializeParams(this.uris));
    this.capabilities = result.capabilities;
    connection.notify('initialized', {});
  }

  /** Asks the server to exit, then ends the process if it has not. */
  async stop(): Promise<void> {
    if (this.stopping) return;
    this.stopping = true;
    for (const path of [...this.synced.keys()]) this.detach(path, false);
    this.clearMarkers();
    const connection = this.connection;
    const id = this.processId;
    if (connection && !this.exitedAlready) {
      const timeout = new Promise((resolve) => setTimeout(resolve, SHUTDOWN_TIMEOUT));
      await Promise.race([connection.request('shutdown', null).catch(() => undefined), timeout]);
      connection.notify('exit', null);
      await Promise.race([new Promise((resolve) => setTimeout(resolve, 300)), timeout]);
    }
    connection?.close();
    if (id !== null) await ipc.lspStop(id).catch(() => undefined);
    this.hooks.progress(null);
  }

  handles(model: Model): boolean {
    const path = modelPath(model);
    return path !== null && this.synced.get(path)?.model === model;
  }

  /** Tells the server about an open document and follows its changes. */
  attach(model: Model): void {
    const path = modelPath(model);
    const connection = this.connection;
    if (!path || !connection || this.stopping || !this.uris) return;
    if (this.synced.get(path)?.model === model) return;
    if (this.synced.has(path)) this.detach(path);
    const uri = this.uris.toUri(path);
    connection.notify('textDocument/didOpen', {
      textDocument: {
        uri,
        languageId: protocolLanguageId(model.getLanguageId(), path),
        version: model.getVersionId(),
        text: model.getValue(),
      },
    } satisfies P.DidOpenTextDocumentParams);
    const full = this.syncKind() === 1;
    const listeners = [
      model.onDidChangeContent((event) => {
        const contentChanges =
          full || event.isFlush ? [{ text: model.getValue() }] : toContentChanges(event.changes);
        connection.notify('textDocument/didChange', {
          textDocument: { uri, version: model.getVersionId() },
          contentChanges,
        } satisfies P.DidChangeTextDocumentParams);
      }),
      model.onWillDispose(() => {
        this.detach(path);
      }),
    ];
    this.synced.set(path, { model, path, listeners });
    this.applyMarkers(path);
  }

  detach(path: string, notify = true): void {
    const entry = this.synced.get(path);
    if (!entry) return;
    for (const l of entry.listeners) l.dispose();
    this.synced.delete(path);
    if (!entry.model.isDisposed()) monaco.editor.setModelMarkers(entry.model, this.owner, []);
    if (notify && this.uris) {
      this.connection?.notify('textDocument/didClose', { textDocument: { uri: this.uris.toUri(path) } });
    }
  }

  saved(model: Model): void {
    const path = modelPath(model);
    if (!path || !this.handles(model) || !this.uris) return;
    const save = this.saveOptions();
    if (!save) return;
    this.connection?.notify('textDocument/didSave', {
      textDocument: { uri: this.uris.toUri(path) },
      ...(save.includeText ? { text: model.getValue() } : {}),
    });
  }

  /** The server's own diagnostics that touch `range`, with any data it attached for fixes. */
  diagnosticsIn(path: string, range: P.Range): P.Diagnostic[] {
    const before = (a: P.Position, b: P.Position) => a.line < b.line || (a.line === b.line && a.character < b.character);
    return (this.diagnostics.get(path) ?? []).filter((d) => !before(d.range.end, range.start) && !before(range.end, d.range.start));
  }

  /** The synced version of a document, for checking that an edit is not stale. */
  version(path: string): number | null {
    return this.synced.get(path)?.model.getVersionId() ?? null;
  }

  private syncKind(): number {
    const sync = this.capabilities.textDocumentSync;
    if (typeof sync === 'number') return sync;
    return sync?.change ?? 1;
  }

  private saveOptions(): { includeText: boolean } | null {
    const sync = this.capabilities.textDocumentSync;
    if (typeof sync !== 'object') return sync === undefined ? null : { includeText: false };
    if (!sync.save) return null;
    return { includeText: typeof sync.save === 'object' && sync.save.includeText === true };
  }

  private listen(connection: Connection): void {
    connection.onNotification('textDocument/publishDiagnostics', (params) => {
      const { uri, diagnostics } = params as P.PublishDiagnosticsParams;
      const path = this.uris?.toPath(uri);
      if (!path) return;
      if (diagnostics.length === 0) this.diagnostics.delete(path);
      else this.diagnostics.set(path, diagnostics);
      this.applyMarkers(path);
    });
    connection.onNotification('window/logMessage', (params) => {
      const { type, message } = params as P.LogMessageParams;
      this.hooks.log(type === 1 ? 'error' : type === 2 ? 'warning' : 'info', message.slice(0, MAX_LOG_TEXT));
    });
    connection.onNotification('window/showMessage', (params) => {
      const { type, message } = params as P.ShowMessageParams;
      this.hooks.log(type === 1 ? 'error' : type === 2 ? 'warning' : 'info', message.slice(0, MAX_LOG_TEXT));
    });
    connection.onNotification('$/progress', (params) => {
      this.onProgress(params as Progress);
    });
    connection.onRequest('window/workDoneProgress/create', () => null);
    connection.onRequest('client/registerCapability', () => null);
    connection.onRequest('client/unregisterCapability', () => null);
    connection.onRequest('workspace/configuration', (params) => (params as P.ConfigurationParams).items.map(() => null));
    connection.onRequest('workspace/workspaceFolders', () =>
      this.uris ? [{ uri: this.uris.folder, name: this.server.name }] : null,
    );
    connection.onRequest('window/showMessageRequest', (params) => {
      const { message } = params as P.ShowMessageRequestParams;
      this.hooks.log('info', message.slice(0, MAX_LOG_TEXT));
      return null;
    });
    connection.onRequest('workspace/applyEdit', async (params) => {
      const { edit } = params as P.ApplyWorkspaceEditParams;
      const applied = await this.hooks.applyEdit(edit);
      return { applied } satisfies P.ApplyWorkspaceEditResult;
    });
  }

  private onProgress(params: Progress): void {
    const value = params.value;
    if (value.kind === 'end') {
      this.progress.delete(params.token);
    } else {
      const previous = this.progress.get(params.token) ?? '';
      const title = value.kind === 'begin' ? value.title : previous.split(' · ')[0] ?? '';
      const parts = [title, value.message, value.percentage === undefined ? undefined : `${Math.round(value.percentage)}%`];
      this.progress.set(params.token, parts.filter(Boolean).join(' · '));
    }
    const latest = [...this.progress.values()].pop() ?? null;
    this.hooks.progress(latest);
  }

  private applyMarkers(path: string): void {
    const entry = this.synced.get(path);
    if (!entry) return;
    monaco.editor.setModelMarkers(entry.model, this.owner, (this.diagnostics.get(path) ?? []).map((d) => toMarker(monaco.MarkerSeverity, d)));
  }

  private clearMarkers(): void {
    for (const model of monaco.editor.getModels()) monaco.editor.setModelMarkers(model, this.owner, []);
  }

  private handleExit(code: number | null): void {
    if (this.exitedAlready) return;
    this.exitedAlready = true;
    this.connection?.close();
    for (const path of [...this.synced.keys()]) this.detach(path, false);
    this.clearMarkers();
    this.hooks.progress(null);
    this.hooks.exited(code, this.stopping);
  }

  private initializeParams(uris: WorkspaceUris): P.InitializeParams {
    return {
      processId: null,
      clientInfo: { name: 'WispCode' },
      locale: navigator.language,
      // Deprecated in favour of workspaceFolders, but older servers such as pylsp still read it.
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      rootUri: uris.folder,
      workspaceFolders: [{ uri: uris.folder, name: this.server.name }],
      initializationOptions: this.server.initializationOptions,
      capabilities: {
        general: { positionEncodings: ['utf-16'] },
        window: { workDoneProgress: true },
        workspace: {
          applyEdit: true,
          workspaceEdit: { documentChanges: true },
          configuration: true,
          workspaceFolders: true,
        },
        textDocument: {
          synchronization: { didSave: true, willSave: false, willSaveWaitUntil: false },
          completion: {
            contextSupport: true,
            completionItem: {
              snippetSupport: true,
              commitCharactersSupport: true,
              documentationFormat: ['markdown', 'plaintext'],
              preselectSupport: true,
              tagSupport: { valueSet: [1] },
              insertReplaceSupport: true,
              labelDetailsSupport: true,
              resolveSupport: { properties: ['documentation', 'detail', 'additionalTextEdits'] },
            },
            completionList: { itemDefaults: ['commitCharacters', 'editRange', 'insertTextFormat', 'data'] },
          },
          hover: { contentFormat: ['markdown', 'plaintext'] },
          signatureHelp: {
            contextSupport: true,
            signatureInformation: {
              documentationFormat: ['markdown', 'plaintext'],
              parameterInformation: { labelOffsetSupport: true },
              activeParameterSupport: true,
            },
          },
          definition: { linkSupport: true },
          typeDefinition: { linkSupport: true },
          implementation: { linkSupport: true },
          references: {},
          documentHighlight: {},
          rename: { prepareSupport: true },
          formatting: {},
          rangeFormatting: {},
          codeAction: {
            isPreferredSupport: true,
            dataSupport: true,
            resolveSupport: { properties: ['edit'] },
            codeActionLiteralSupport: {
              codeActionKind: {
                valueSet: ['', 'quickfix', 'refactor', 'refactor.extract', 'refactor.inline', 'refactor.rewrite', 'source', 'source.organizeImports'],
              },
            },
          },
          publishDiagnostics: { tagSupport: { valueSet: [1, 2] } },
        },
      },
    };
  }
}
