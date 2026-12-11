/**
 * Starts a language server the first time a file of its language opens in a trusted
 * folder, and stops it when the folder, its trust or the setting changes, or after
 * its files have been closed for a while.
 */
import { watch } from 'vue';
import type * as P from 'vscode-languageserver-protocol';
import { monaco } from '@/features/editor/monaco';
import { ipc } from '@/services/ipc';
import { isMac } from '@/services/keybindings';
import { useDocuments } from '@/stores/documents';
import { useLanguageServers } from '@/stores/languageServers';
import { useNotices } from '@/stores/notices';
import { useOutput } from '@/stores/output';
import { useSettings } from '@/stores/settings';
import { useWorkspace } from '@/stores/workspace';
import type { LanguageServerId } from '@/types/ipc';
import { LanguageClient, modelPath, modelUri } from './client';
import { editsByUri, toRange } from './convert';
import { registerProviders, type ProviderHost } from './providers';
import { SERVERS, serverFor, serverInfo } from './servers';

type Model = monaco.editor.ITextModel;

const IDLE_STOP = 5 * 60 * 1000;
const CRASH_WINDOW = 5 * 60 * 1000;
const MAX_CRASHES = 3;
const RESTART_DELAY = 1000;
const MAX_EDIT_FILES = 100;
const MAX_PEEK_MODELS = 30;
const CHANNEL = 'Language Servers';

const caseInsensitive = isMac || /Windows/.test(navigator.userAgent);

const clients = new Map<LanguageServerId, LanguageClient>();
const starting = new Map<LanguageServerId, Promise<LanguageClient | null>>();
const providers = new Map<LanguageServerId, monaco.IDisposable[]>();
const idleTimers = new Map<LanguageServerId, ReturnType<typeof setTimeout>>();
const crashes = new Map<LanguageServerId, number[]>();
const peekModels: Model[] = [];
let installed: Promise<Map<LanguageServerId, string | null>> | null = null;
let initialized = false;
let generation = 0;

function log(id: LanguageServerId | null, level: 'info' | 'warning' | 'error', text: string): void {
  const output = useOutput();
  const line = id ? `[${serverInfo(id).name}] ${text}` : text;
  if (level === 'error') output.error(CHANNEL, line);
  else if (level === 'warning') output.warning(CHANNEL, line);
  else output.info(CHANNEL, line);
}

function detect(): Promise<Map<LanguageServerId, string | null>> {
  installed ??= ipc
    .lspDetect()
    .then((list) => new Map(list.map((d) => [d.server, d.program])))
    .catch(() => {
      installed = null;
      return new Map<LanguageServerId, string | null>();
    });
  return installed;
}

/** Why servers cannot run right now, or null when they can. */
function blocked(): 'disabled' | 'restricted' | null {
  if (!useSettings().values['editor.languageServers']) return 'disabled';
  const info = useWorkspace().info;
  if (!info?.trusted) return 'restricted';
  return null;
}

async function ensureModels(paths: string[]): Promise<void> {
  const missing = paths.filter((p) => !monaco.editor.getModel(modelUri(p))).slice(0, MAX_PEEK_MODELS);
  await Promise.all(
    missing.map(async (path) => {
      try {
        const file = await ipc.readText(path);
        if (monaco.editor.getModel(modelUri(path))) return;
        peekModels.push(monaco.editor.createModel(file.content, undefined, modelUri(path)));
      } catch {
        // A file that cannot be read just has no preview.
      }
    }),
  );
  // Read-only previews for peek views; opening the file for real replaces them.
  while (peekModels.length > MAX_PEEK_MODELS) {
    const old = peekModels.shift();
    if (old && !old.isDisposed()) old.dispose();
  }
}

async function applyEdit(client: LanguageClient, edit: P.WorkspaceEdit): Promise<boolean> {
  const grouped = editsByUri(edit);
  if (!grouped || grouped.size > MAX_EDIT_FILES || !client.uris) return false;
  const targets: { path: string; edits: P.TextEdit[] }[] = [];
  for (const [uri, entry] of grouped) {
    const path = client.uris.toPath(uri);
    if (!path) return false;
    const synced = client.version(path);
    if (entry.version !== null && synced !== null && entry.version !== synced) return false;
    targets.push({ path, edits: entry.edits });
  }
  const documents = useDocuments();
  for (const target of targets) {
    if (!(await documents.open(target.path, { activate: false }))) return false;
  }
  const models = targets.map((t) => documents.model(t.path));
  if (targets.some((t, i) => !models[i] || documents.find(t.path)?.readonly)) return false;
  targets.forEach((target, i) => {
    const model = models[i];
    if (!model) return;
    model.pushStackElement();
    model.pushEditOperations([], target.edits.map((e) => ({ range: toRange(e.range), text: e.newText })), () => null);
    model.pushStackElement();
  });
  return true;
}

const host: ProviderHost = {
  ensureModels,
  applyEdit,
  notify: (text) => {
    useNotices().info(text);
  },
};

function scheduleIdleStop(id: LanguageServerId): void {
  clearTimeout(idleTimers.get(id));
  idleTimers.set(
    id,
    setTimeout(() => {
      idleTimers.delete(id);
      const client = clients.get(id);
      if (client && client.documentCount === 0) {
        log(id, 'info', 'Stopped because none of its files are open.');
        void stop(id);
      }
    }, IDLE_STOP),
  );
}

function onExit(client: LanguageClient, code: number | null, expected: boolean): void {
  const id = client.server.id;
  if (clients.get(id) !== client) return;
  clients.delete(id);
  for (const d of providers.get(id) ?? []) d.dispose();
  providers.delete(id);
  const store = useLanguageServers();
  if (expected) {
    store.update(id, { status: 'idle', progress: null });
    return;
  }
  const now = Date.now();
  const recent = (crashes.get(id) ?? []).filter((t) => now - t < CRASH_WINDOW);
  recent.push(now);
  crashes.set(id, recent);
  const reason = `The server stopped unexpectedly${code === null ? '' : ` (exit code ${code})`}.`;
  log(id, 'error', reason);
  if (recent.length >= MAX_CRASHES) {
    store.update(id, { status: 'failed', progress: null, detail: `${reason} It stopped ${MAX_CRASHES} times, so it was not restarted.` });
    return;
  }
  store.update(id, { status: 'idle', progress: null });
  // The backend also stops servers when the folder changes; wait to see whether it did.
  const run = generation;
  setTimeout(() => {
    if (run === generation) considerAll();
  }, RESTART_DELAY);
}

async function startClient(id: LanguageServerId, run: number): Promise<LanguageClient | null> {
  const store = useLanguageServers();
  const program = (await detect()).get(id) ?? null;
  if (run !== generation) return null;
  if (!program) {
    store.update(id, { status: 'missing', program: null, detail: null });
    return null;
  }
  if (store.states[id].status === 'failed') return null;
  store.update(id, { status: 'starting', program, detail: null, progress: null });
  let lastLine = '';
  const client: LanguageClient = new LanguageClient(
    serverInfo(id),
    {
      log: (level, text) => {
        lastLine = text;
        log(id, level, text);
      },
      progress: (text) => {
        if (clients.get(id) === client) store.update(id, { progress: text });
      },
      exited: (code, expected) => {
        onExit(client, code, expected);
      },
      applyEdit: (edit) => applyEdit(client, edit),
    },
    caseInsensitive,
  );
  clients.set(id, client);
  try {
    await client.start();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    clients.delete(id);
    void client.stop();
    if (run === generation) {
      store.update(id, { status: 'failed', detail: lastLine || message });
      log(id, 'error', `Could not start ${program}: ${message}`);
    }
    return null;
  }
  if (run !== generation || clients.get(id) !== client) {
    void client.stop();
    return null;
  }
  providers.set(id, registerProviders(client, host));
  store.update(id, { status: 'ready', program: client.program || program });
  log(id, 'info', `Started ${client.program || program}.`);
  return client;
}

function clientFor(id: LanguageServerId): Promise<LanguageClient | null> {
  const running = clients.get(id);
  if (running && useLanguageServers().states[id].status === 'ready') return Promise.resolve(running);
  const pending = starting.get(id);
  if (pending) return pending;
  const task = startClient(id, generation).finally(() => starting.delete(id));
  starting.set(id, task);
  return task;
}

function consider(model: Model): void {
  if (model.isDisposed()) return;
  const path = modelPath(model);
  if (!path) return;
  // A language change moves the file to another server.
  for (const client of clients.values()) {
    if (client.handles(model) && !client.server.languages.includes(model.getLanguageId())) {
      client.detach(path);
      scheduleIdleStop(client.server.id);
    }
  }
  const server = serverFor(model.getLanguageId());
  if (!server) return;
  const reason = blocked();
  if (reason) {
    useLanguageServers().update(server.id, { status: reason, progress: null });
    return;
  }
  clearTimeout(idleTimers.get(server.id));
  void clientFor(server.id).then((client) => {
    if (client && !model.isDisposed() && server.languages.includes(model.getLanguageId())) client.attach(model);
  });
}

function considerAll(): void {
  for (const model of monaco.editor.getModels()) consider(model);
}

async function stop(id: LanguageServerId): Promise<void> {
  clearTimeout(idleTimers.get(id));
  idleTimers.delete(id);
  const client = clients.get(id);
  if (!client) return;
  await client.stop();
}

async function stopAll(): Promise<void> {
  generation++;
  await Promise.all(SERVERS.map((s) => stop(s.id)));
}

/** Stops every server, looks for installed ones again, and starts those the open files need. */
export async function restartLanguageServers(): Promise<void> {
  await stopAll();
  installed = null;
  crashes.clear();
  const store = useLanguageServers();
  for (const s of SERVERS) store.update(s.id, { status: 'idle', detail: null, progress: null });
  considerAll();
}

/** Called once Monaco has loaded. */
export function initLanguageServers(): void {
  if (initialized) return;
  initialized = true;
  // Go to Definition and the peek views open other files through the documents store.
  monaco.editor.registerEditorOpener({
    openCodeEditor: (_source, resource, selection) => {
      const path = resource.scheme === 'file' ? resource.path.slice(1) : null;
      if (!path) return false;
      const start = selection && 'startLineNumber' in selection
        ? { line: selection.startLineNumber, column: selection.startColumn }
        : { line: selection?.lineNumber ?? 1, column: selection?.column ?? 1 };
      void useDocuments().openAt(path, start.line, start.column);
      return true;
    },
  });
  monaco.editor.onDidCreateModel((model) => {
    consider(model);
    model.onDidChangeLanguage(() => {
      consider(model);
    });
    model.onWillDispose(() => {
      const server = serverFor(model.getLanguageId());
      // The client detaches the model itself; check afterwards whether it is idle.
      if (server) setTimeout(() => {
        if (clients.get(server.id)?.documentCount === 0) scheduleIdleStop(server.id);
      }, 0);
    });
  });
  for (const model of monaco.editor.getModels()) {
    model.onDidChangeLanguage(() => {
      consider(model);
    });
  }
  considerAll();

  useDocuments().onDidSave((path) => {
    const model = monaco.editor.getModel(modelUri(path));
    if (!model) return;
    for (const client of clients.values()) client.saved(model);
  });

  const workspace = useWorkspace();
  const settings = useSettings();
  watch(
    () => [workspace.info?.displayPath, workspace.info?.trusted, settings.values['editor.languageServers']] as const,
    async () => {
      await stopAll();
      const store = useLanguageServers();
      for (const s of SERVERS) store.update(s.id, { status: 'idle', detail: null, progress: null });
      crashes.clear();
      considerAll();
    },
  );
}
