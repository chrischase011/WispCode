import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type * as Monaco from 'monaco-editor/editor/editor.api';
import { ipc, IpcError } from '@/services/ipc';
import { loadMonaco } from '@/features/editor/loader';
import { baseName } from '@/features/explorer/tree';
import { useDialog } from '@/stores/dialog';
import { useNotices } from '@/stores/notices';
import { useSettings } from '@/stores/settings';
import type { FileVersion, LineEnding } from '@/types/ipc';

/** Files larger than this open in large-file mode with costly features turned off. */
export const LARGE_FILE_BYTES = 2 * 1024 * 1024;

export type DiskState = 'synced' | 'changed' | 'deleted';

export interface OpenDocument {
  /** Workspace-relative path; the document's identity. */
  path: string;
  name: string;
  languageId: string;
  dirty: boolean;
  readonly: boolean;
  bom: boolean;
  eol: LineEnding;
  disk: DiskState;
  saving: boolean;
  large: boolean;
}

interface Backing {
  model: Monaco.editor.ITextModel;
  version: FileVersion;
  savedAltId: number;
  savedBom: boolean;
  viewState: Monaco.editor.ICodeEditorViewState | null;
  listener: Monaco.IDisposable;
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export const useDocuments = defineStore('documents', () => {
  const docs = ref<OpenDocument[]>([]);
  const activePath = ref<string | null>(null);
  // Monaco models and editor state stay outside Vue reactivity.
  const backing = new Map<string, Backing>();
  const opening = new Map<string, Promise<boolean>>();
  const saving = new Map<string, Promise<boolean>>();

  const active = computed(() => docs.value.find((d) => d.path === activePath.value) ?? null);
  const dirtyDocs = computed(() => docs.value.filter((d) => d.dirty));

  function find(path: string): OpenDocument | undefined {
    return docs.value.find((d) => d.path === path);
  }

  function model(path: string): Monaco.editor.ITextModel | null {
    return backing.get(path)?.model ?? null;
  }

  function refreshDirty(path: string): void {
    const doc = find(path);
    const b = backing.get(path);
    if (!doc || !b) return;
    doc.dirty = b.model.getAlternativeVersionId() !== b.savedAltId || doc.bom !== b.savedBom;
  }

  function activate(path: string): void {
    if (find(path)) activePath.value = path;
  }

  /** Opens a file in a tab, or focuses its tab if already open. */
  async function open(path: string, { activate: focus = true } = {}): Promise<boolean> {
    if (find(path)) {
      if (focus) activate(path);
      return true;
    }
    const inFlight = opening.get(path);
    if (inFlight) return inFlight;

    const task = (async () => {
      const notices = useNotices();
      try {
        const [{ monaco }, file] = await Promise.all([loadMonaco(), ipc.readText(path)]);
        if (find(path)) return true;
        const uri = monaco.Uri.from({ scheme: 'file', path: `/${path}` });
        // A model can survive from an earlier session of the same path; replace it.
        monaco.editor.getModel(uri)?.dispose();
        const m = monaco.editor.createModel(file.content, undefined, uri);
        applyModelOptions(m);
        const doc: OpenDocument = {
          path,
          name: baseName(path),
          languageId: m.getLanguageId(),
          dirty: false,
          readonly: file.readonly,
          bom: file.bom,
          eol: file.eol,
          disk: 'synced',
          saving: false,
          large: file.version.size > LARGE_FILE_BYTES,
        };
        backing.set(path, {
          model: m,
          version: file.version,
          savedAltId: m.getAlternativeVersionId(),
          savedBom: file.bom,
          viewState: null,
          listener: m.onDidChangeContent(() => {
            refreshDirty(path);
          }),
        });
        docs.value.push(doc);
        if (focus || activePath.value === null) activePath.value = path;
        return true;
      } catch (error) {
        const reason =
          error instanceof IpcError && error.kind === 'binary'
            ? 'It looks like a binary file, which WispCode does not open as text.'
            : message(error, 'The file could not be read.');
        notices.error(`Could not open ${baseName(path)}. ${reason}`);
        return false;
      } finally {
        opening.delete(path);
      }
    })();
    opening.set(path, task);
    return task;
  }

  function applyModelOptions(m: Monaco.editor.ITextModel): void {
    const s = useSettings().values;
    m.updateOptions({
      tabSize: s['editor.tabSize'],
      insertSpaces: s['editor.insertSpaces'],
      // Bracket pair colorization is a model option in Monaco; the editor option alone does not turn it off.
      bracketColorizationOptions: { enabled: false, independentColorPoolPerBracketType: false },
    });
  }

  function applyOptionsToAll(): void {
    for (const b of backing.values()) applyModelOptions(b.model);
  }

  function saveTransforms(m: Monaco.editor.ITextModel): void {
    const s = useSettings().values;
    const edits: Monaco.editor.IIdentifiedSingleEditOperation[] = [];
    const lineCount = m.getLineCount();
    if (s['files.trimTrailingWhitespace']) {
      for (let line = 1; line <= lineCount; line++) {
        const content = m.getLineContent(line);
        const trimmed = content.trimEnd();
        if (trimmed.length !== content.length) {
          edits.push({
            range: { startLineNumber: line, startColumn: trimmed.length + 1, endLineNumber: line, endColumn: content.length + 1 },
            text: '',
          });
        }
      }
    }
    if (s['files.insertFinalNewline'] && m.getLineContent(lineCount).length > 0) {
      const end = m.getLineMaxColumn(lineCount);
      edits.push({
        range: { startLineNumber: lineCount, startColumn: end, endLineNumber: lineCount, endColumn: end },
        text: m.getEOL(),
      });
    }
    // Applied as one undoable edit so the person can take it back.
    if (edits.length > 0) m.pushEditOperations([], edits, () => null);
  }

  async function writeToDisk(path: string, force: boolean): Promise<boolean> {
    const doc = find(path);
    const b = backing.get(path);
    if (!doc || !b) return false;
    saveTransforms(b.model);
    const altId = b.model.getAlternativeVersionId();
    const bom = doc.bom;
    doc.saving = true;
    try {
      const version = await ipc.writeText(path, b.model.getValue(), bom, force ? null : b.version);
      b.version = version;
      b.savedAltId = altId;
      b.savedBom = bom;
      doc.disk = 'synced';
      refreshDirty(path);
      return true;
    } catch (error) {
      if (error instanceof IpcError && error.kind === 'conflict') {
        return await resolveConflict(path);
      }
      const reason =
        error instanceof IpcError && error.kind === 'readOnly'
          ? 'The file is read-only.'
          : message(error, 'The file could not be written.');
      useNotices().error(`${doc.name} was not saved. ${reason}`, {
        action: { label: 'Try again', run: () => save(path).then(() => undefined) },
      });
      return false;
    } finally {
      doc.saving = false;
    }
  }

  async function resolveConflict(path: string): Promise<boolean> {
    const doc = find(path);
    if (!doc) return false;
    const deleted = (await ipc.stat(path).catch(() => null)) === null;
    const choice = await useDialog().ask({
      title: deleted ? `${doc.name} was deleted` : `${doc.name} changed on disk`,
      message: deleted
        ? 'Another program deleted this file after you opened it.'
        : 'Another program changed this file after you opened it.',
      detail: deleted
        ? 'Save it again to recreate it with your version.'
        : 'Overwrite replaces the file on disk with your version. Reload discards your unsaved changes and loads the file from disk.',
      buttons: deleted
        ? [
            { id: 'overwrite', label: 'Save again', kind: 'primary' },
            { id: 'cancel', label: 'Cancel' },
          ]
        : [
            { id: 'overwrite', label: 'Overwrite', kind: 'danger' },
            { id: 'reload', label: 'Reload from disk' },
            { id: 'cancel', label: 'Cancel', kind: 'primary' },
          ],
      cancelId: 'cancel',
    });
    if (choice === 'overwrite') return writeToDisk(path, true);
    if (choice === 'reload') return reload(path);
    doc.disk = deleted ? 'deleted' : 'changed';
    return false;
  }

  /** Saves a document. Concurrent saves of the same file run one after another. */
  async function save(path: string | null = activePath.value): Promise<boolean> {
    if (!path || !find(path)) return false;
    const previous = saving.get(path);
    const task = (async () => {
      if (previous) await previous;
      return writeToDisk(path, false);
    })();
    saving.set(path, task);
    try {
      return await task;
    } finally {
      if (saving.get(path) === task) saving.delete(path);
    }
  }

  async function saveAll(): Promise<boolean> {
    const results = await Promise.all(dirtyDocs.value.map((d) => save(d.path)));
    return results.every(Boolean);
  }

  /** Replaces the buffer with the file on disk, as one undoable edit. */
  async function reload(path: string): Promise<boolean> {
    const doc = find(path);
    const b = backing.get(path);
    if (!doc || !b) return false;
    try {
      const file = await ipc.readText(path);
      b.model.pushEditOperations([], [{ range: b.model.getFullModelRange(), text: file.content }], () => null);
      b.version = file.version;
      b.savedAltId = b.model.getAlternativeVersionId();
      b.savedBom = file.bom;
      doc.bom = file.bom;
      doc.eol = file.eol;
      doc.readonly = file.readonly;
      doc.disk = 'synced';
      refreshDirty(path);
      return true;
    } catch (error) {
      useNotices().error(`Could not reload ${doc.name}. ${message(error, '')}`.trim());
      return false;
    }
  }

  function dispose(path: string): void {
    const b = backing.get(path);
    if (b) {
      b.listener.dispose();
      b.model.dispose();
      backing.delete(path);
    }
    const index = docs.value.findIndex((d) => d.path === path);
    if (index === -1) return;
    docs.value.splice(index, 1);
    if (activePath.value === path) {
      const next = docs.value[Math.min(index, docs.value.length - 1)];
      activePath.value = next?.path ?? null;
    }
  }

  /** Closes a tab, asking first when it has unsaved changes. Returns false if cancelled. */
  async function close(path: string | null = activePath.value): Promise<boolean> {
    const doc = path ? find(path) : undefined;
    if (!doc) return false;
    if (doc.dirty) {
      const choice = await useDialog().ask({
        title: `Save changes to ${doc.name}?`,
        message: 'Your changes will be lost if you close without saving.',
        buttons: [
          { id: 'save', label: 'Save', kind: 'primary' },
          { id: 'discard', label: "Don't save", kind: 'danger' },
          { id: 'cancel', label: 'Cancel' },
        ],
        cancelId: 'cancel',
      });
      if (choice === 'cancel') return false;
      if (choice === 'save' && !(await save(doc.path))) return false;
    }
    dispose(doc.path);
    return true;
  }

  /**
   * Closes a set of documents, asking once about the unsaved ones among them.
   * Returns false if the person cancelled or a save failed; in that case nothing
   * is closed, so no unsaved work is lost.
   */
  async function closeMany(paths: readonly string[]): Promise<boolean> {
    const targets = docs.value.filter((d) => paths.includes(d.path));
    const dirty = targets.filter((d) => d.dirty);
    if (dirty.length > 0) {
      const names = dirty.map((d) => d.name);
      const choice = await useDialog().ask({
        title: dirty.length === 1 ? `Save changes to ${names[0] ?? 'this file'}?` : `Save changes to ${dirty.length} files?`,
        message: 'Your changes will be lost if you continue without saving.',
        ...(dirty.length > 1 ? { detail: names.join(', ') } : {}),
        buttons: [
          { id: 'save', label: dirty.length === 1 ? 'Save' : 'Save all', kind: 'primary' },
          { id: 'discard', label: "Don't save", kind: 'danger' },
          { id: 'cancel', label: 'Cancel' },
        ],
        cancelId: 'cancel',
      });
      if (choice === 'cancel') return false;
      if (choice === 'save') {
        const saved = await Promise.all(dirty.map((d) => save(d.path)));
        if (!saved.every(Boolean)) return false;
      }
    }
    for (const doc of targets) dispose(doc.path);
    return true;
  }

  /** Closes every document. Used by "Close All", before switching folders and before the window closes. */
  async function closeAll(): Promise<boolean> {
    return closeMany(docs.value.map((d) => d.path));
  }

  /** Closes every tab except `keep`, which becomes the active tab. */
  async function closeOthers(keep: string): Promise<boolean> {
    if (!find(keep)) return false;
    activePath.value = keep;
    return closeMany(docs.value.filter((d) => d.path !== keep).map((d) => d.path));
  }

  /** Closes the tabs after `path` in tab order. */
  async function closeToRight(path: string): Promise<boolean> {
    const index = docs.value.findIndex((d) => d.path === path);
    if (index === -1) return false;
    const right = docs.value.slice(index + 1).map((d) => d.path);
    if (right.length === 0) return true;
    if (activePath.value !== null && right.includes(activePath.value)) activePath.value = path;
    return closeMany(right);
  }

  /**
   * Compares open files with the disk, e.g. when the window regains focus. Clean
   * documents reload silently; documents with unsaved changes are flagged instead.
   */
  async function checkDisk(): Promise<void> {
    await Promise.all(
      docs.value.map(async (doc) => {
        const b = backing.get(doc.path);
        if (!b || doc.saving || saving.has(doc.path)) return;
        let current: FileVersion | null;
        try {
          current = await ipc.stat(doc.path);
        } catch {
          return;
        }
        if (current === null) {
          doc.disk = 'deleted';
          return;
        }
        if (current.mtimeMs === b.version.mtimeMs && current.size === b.version.size) {
          if (doc.disk === 'deleted') doc.disk = 'synced';
          return;
        }
        if (doc.dirty) doc.disk = 'changed';
        else await reload(doc.path);
      }),
    );
  }

  function setEol(path: string, eol: LineEnding): void {
    const doc = find(path);
    const b = backing.get(path);
    if (!doc || !b || doc.eol === eol) return;
    void loadMonaco().then(({ monaco }) => {
      b.model.pushEOL(eol === 'crlf' ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF);
      doc.eol = eol;
      refreshDirty(path);
    });
  }

  function setBom(path: string, bom: boolean): void {
    const doc = find(path);
    if (!doc) return;
    doc.bom = bom;
    refreshDirty(path);
  }

  function keepMine(path: string): void {
    const doc = find(path);
    if (doc) doc.disk = 'synced';
  }

  function saveViewState(path: string, state: Monaco.editor.ICodeEditorViewState | null): void {
    const b = backing.get(path);
    if (b) b.viewState = state;
  }

  function viewState(path: string): Monaco.editor.ICodeEditorViewState | null {
    return backing.get(path)?.viewState ?? null;
  }

  function cycle(step: 1 | -1): void {
    const count = docs.value.length;
    if (count < 2) return;
    const index = docs.value.findIndex((d) => d.path === activePath.value);
    const next = docs.value[(index + step + count) % count];
    if (next) activePath.value = next.path;
  }

  function move(path: string, toIndex: number): void {
    const from = docs.value.findIndex((d) => d.path === path);
    if (from === -1) return;
    const [doc] = docs.value.splice(from, 1);
    if (doc) docs.value.splice(Math.max(0, Math.min(toIndex, docs.value.length)), 0, doc);
  }

  return {
    docs,
    activePath,
    active,
    dirtyDocs,
    find,
    model,
    open,
    activate,
    save,
    saveAll,
    reload,
    close,
    closeAll,
    closeOthers,
    closeToRight,
    checkDisk,
    setEol,
    setBom,
    keepMine,
    saveViewState,
    viewState,
    applyOptionsToAll,
    cycle,
    move,
  };
});
