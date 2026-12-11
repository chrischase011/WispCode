import { defineStore } from 'pinia';
import { computed, nextTick, ref, shallowRef } from 'vue';
import type * as Monaco from 'monaco-editor/editor/editor.api';
import { ipc, IpcError } from '@/services/ipc';
import { loadMonaco } from '@/features/editor/loader';
import { baseName } from '@/features/explorer/tree';
import { addTab, hasTab, MAX_GROUPS, moveTab, othersOf, removeTab, rightOf, setPinned, unpinned, type EditorGroup } from '@/features/editor/groups';
import { useDialog } from '@/stores/dialog';
import { useNotices } from '@/stores/notices';
import { useSettings } from '@/stores/settings';
import type { FileVersion, LineEnding } from '@/types/ipc';

/** Files larger than this open in large-file mode with costly features turned off. */
export const LARGE_FILE_BYTES = 2 * 1024 * 1024;

export type DiskState = 'synced' | 'changed' | 'deleted';

/** How a document is shown: text in Monaco, a read-only PDF view, or a Git diff. */
export type DocumentKind = 'text' | 'pdf' | 'diff';

export function documentKind(path: string): DocumentKind {
  if (diffTarget(path)) return 'diff';
  return /\.pdf$/i.test(path) ? 'pdf' : 'text';
}

const DIFF_PREFIX = 'diff:';

/** A diff tab compares a file with its staged text (`working`) or its staged text with HEAD. */
export interface DiffTarget {
  path: string;
  staged: boolean;
}

export function diffKey(path: string, staged: boolean): string {
  return `${DIFF_PREFIX}${staged ? 'staged' : 'working'}/${path}`;
}

export function diffTarget(key: string): DiffTarget | null {
  if (!key.startsWith(DIFF_PREFIX)) return null;
  const rest = key.slice(DIFF_PREFIX.length);
  const slash = rest.indexOf('/');
  const side = rest.slice(0, slash);
  const path = rest.slice(slash + 1);
  if (slash < 0 || !path || (side !== 'staged' && side !== 'working')) return null;
  return { path, staged: side === 'staged' };
}

/** The workspace file a document shows: itself, or the file a diff tab compares. */
export function filePathOf(key: string): string {
  return diffTarget(key)?.path ?? key;
}

export interface OpenDocument {
  /** Workspace-relative path; the document's identity. */
  path: string;
  name: string;
  kind: DocumentKind;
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
  /** Scroll and cursor state per editor group. */
  viewStates: Map<number, Monaco.editor.ICodeEditorViewState>;
  listener: Monaco.IDisposable;
}

/** Where an editor should move its cursor once it shows `path`. */
export interface RevealRequest {
  path: string;
  group: number;
  line: number;
  column: number;
  endColumn?: number;
}

function message(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export const useDocuments = defineStore('documents', () => {
  /** Every open document, once, however many groups show it. */
  const docs = ref<OpenDocument[]>([]);
  const groups = ref<EditorGroup[]>([{ id: 1, tabs: [], active: null, size: 1 }]);
  const activeGroupId = ref(1);
  const reveal = shallowRef<RevealRequest | null>(null);
  /** Markdown documents shown rendered, per group, as `${groupId}:${path}`. */
  const previews = ref(new Set<string>());
  let nextGroupId = 2;
  // Monaco models and editor state stay outside Vue reactivity.
  const backing = new Map<string, Backing>();
  const opening = new Map<string, Promise<boolean>>();
  const saving = new Map<string, Promise<boolean>>();
  const saveListeners = new Set<(path: string) => void>();

  const activeGroup = computed(() => groups.value.find((g) => g.id === activeGroupId.value) ?? groups.value[0] ?? null);
  const activePath = computed(() => activeGroup.value?.active ?? null);
  const active = computed(() => docs.value.find((d) => d.path === activePath.value) ?? null);
  const dirtyDocs = computed(() => docs.value.filter((d) => d.dirty));

  function find(path: string): OpenDocument | undefined {
    return docs.value.find((d) => d.path === path);
  }

  function group(id: number = activeGroupId.value): EditorGroup | undefined {
    return groups.value.find((g) => g.id === id);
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

  /** Shows `path` in a group (the active one by default) and makes that group active. */
  function activate(path: string, groupId: number = activeGroupId.value): void {
    const target = group(groupId);
    if (!target || !find(path)) return;
    addTab(target, path);
    target.active = path;
    activeGroupId.value = target.id;
  }

  function focusGroup(groupId: number): void {
    if (group(groupId)) activeGroupId.value = groupId;
  }

  /** Adds a loaded document to the registry and to a group. Exposed for tests. */
  function attach(doc: OpenDocument, groupId: number = activeGroupId.value, focus = true): void {
    if (!find(doc.path)) docs.value.push(doc);
    const target = group(groupId) ?? groups.value[0];
    if (!target) return;
    addTab(target, doc.path);
    if (focus || target.active === null) {
      target.active = doc.path;
      if (focus) activeGroupId.value = target.id;
    }
  }

  /** Opens a file in a tab of the active group, or focuses its tab there. */
  async function open(path: string, { activate: focus = true, group: groupId = activeGroupId.value } = {}): Promise<boolean> {
    if (find(path)) {
      const target = group(groupId);
      if (target && !hasTab(target, path)) addTab(target, path);
      if (focus) activate(path, groupId);
      else if (target && target.active === null) target.active = path;
      return true;
    }
    const diff = diffTarget(path);
    if (diff) {
      // Diff tabs have no backing model of their own; DiffView builds both sides.
      attach(
        { path, name: `${baseName(diff.path)} (${diff.staged ? 'Staged' : 'Changes'})`, kind: 'diff', languageId: 'diff', dirty: false, readonly: true, bom: false, eol: 'lf', disk: 'synced', saving: false, large: false },
        groupId,
        focus,
      );
      return true;
    }
    if (documentKind(path) === 'pdf') {
      // PDFs have no text model; PdfView reads the bytes itself.
      attach(
        { path, name: baseName(path), kind: 'pdf', languageId: 'pdf', dirty: false, readonly: true, bom: false, eol: 'lf', disk: 'synced', saving: false, large: false },
        groupId,
        focus,
      );
      return true;
    }
    const inFlight = opening.get(path);
    if (inFlight) return inFlight;

    const task = (async () => {
      const notices = useNotices();
      try {
        const [{ monaco }, file] = await Promise.all([loadMonaco(), ipc.readText(path)]);
        if (find(path)) {
          if (focus) activate(path, groupId);
          return true;
        }
        const uri = monaco.Uri.from({ scheme: 'file', path: `/${path}` });
        // A model can survive from an earlier session of the same path; replace it.
        monaco.editor.getModel(uri)?.dispose();
        const m = monaco.editor.createModel(file.content, undefined, uri);
        applyModelOptions(m);
        backing.set(path, {
          model: m,
          version: file.version,
          savedAltId: m.getAlternativeVersionId(),
          savedBom: file.bom,
          viewStates: new Map(),
          listener: m.onDidChangeContent(() => {
            refreshDirty(path);
          }),
        });
        attach(
          {
            path,
            name: baseName(path),
            kind: 'text',
            languageId: m.getLanguageId(),
            dirty: false,
            readonly: file.readonly,
            bom: file.bom,
            eol: file.eol,
            disk: 'synced',
            saving: false,
            large: file.version.size > LARGE_FILE_BYTES,
          },
          groupId,
          focus,
        );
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

  /** Opens a file and moves the cursor to a line and column, selecting up to `endColumn`. */
  async function openAt(path: string, line: number, column: number, endColumn?: number): Promise<boolean> {
    if (!(await open(path))) return false;
    reveal.value = { path, group: activeGroupId.value, line, column, ...(endColumn === undefined ? {} : { endColumn }) };
    return true;
  }

  function previewKey(path: string, groupId: number): string {
    return `${groupId}:${path}`;
  }

  function isPreview(path: string, groupId: number = activeGroupId.value): boolean {
    return previews.value.has(previewKey(path, groupId));
  }

  /** Switches a Markdown document between its text and its rendered view in one group. */
  function togglePreview(path: string, groupId: number = activeGroupId.value): void {
    const key = previewKey(path, groupId);
    const next = new Set(previews.value);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    previews.value = next;
  }

  function setLanguage(path: string, languageId: string): void {
    const doc = find(path);
    const b = backing.get(path);
    if (!doc || !b) return;
    void loadMonaco().then(({ monaco }) => {
      monaco.editor.setModelLanguage(b.model, languageId);
      doc.languageId = b.model.getLanguageId();
    });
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

  async function writeToDisk(path: string, force: boolean, auto = false): Promise<boolean> {
    const doc = find(path);
    const b = backing.get(path);
    if (!doc || !b) return false;
    // Trimming while someone types would eat the space they just entered.
    if (!auto) saveTransforms(b.model);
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
      for (const listener of saveListeners) listener(path);
      return true;
    } catch (error) {
      if (error instanceof IpcError && error.kind === 'conflict') {
        if (auto) {
          doc.disk = 'changed';
          return false;
        }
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
  /** `auto` saves skip the save transforms and never ask about conflicts. */
  async function save(path: string | null = activePath.value, { auto = false } = {}): Promise<boolean> {
    if (!path || !find(path)) return false;
    const previous = saving.get(path);
    const task = (async () => {
      if (previous) await previous;
      return writeToDisk(path, false, auto);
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

  function shownElsewhere(path: string, groupId: number): boolean {
    return groups.value.some((g) => g.id !== groupId && hasTab(g, path));
  }

  /** Frees a document's model once no group shows it. */
  function dispose(path: string): void {
    if (groups.value.some((g) => hasTab(g, path))) return;
    const b = backing.get(path);
    if (b) {
      b.listener.dispose();
      b.model.dispose();
      backing.delete(path);
    }
    const index = docs.value.findIndex((d) => d.path === path);
    if (index !== -1) docs.value.splice(index, 1);
  }

  /** Removes an empty group, unless it is the last one. */
  function dropIfEmpty(target: EditorGroup): void {
    if (target.tabs.length > 0 || groups.value.length < 2) return;
    const index = groups.value.indexOf(target);
    groups.value.splice(index, 1);
    if (activeGroupId.value === target.id) {
      activeGroupId.value = (groups.value[Math.max(0, index - 1)] ?? groups.value[0])?.id ?? 1;
    }
  }

  function detach(paths: readonly string[], target: EditorGroup): void {
    const shown = new Set(previews.value);
    for (const path of paths) {
      backing.get(path)?.viewStates.delete(target.id);
      removeTab(target, path);
      shown.delete(previewKey(path, target.id));
    }
    if (shown.size !== previews.value.size) previews.value = shown;
    for (const path of paths) dispose(path);
    dropIfEmpty(target);
  }

  /**
   * Asks once about unsaved documents among `paths` that would close for good,
   * i.e. that no other group in `keep` still shows. Returns false if cancelled or a save failed.
   */
  async function confirmClose(paths: readonly string[], isLastView: (path: string) => boolean): Promise<boolean> {
    const dirty = docs.value.filter((d) => d.dirty && paths.includes(d.path) && isLastView(d.path));
    if (dirty.length === 0) return true;
    const names = dirty.map((d) => d.name);
    const choice = await useDialog().ask({
      title: dirty.length === 1 ? `Save changes to ${names[0] ?? 'this file'}?` : `Save changes to ${dirty.length} files?`,
      message: dirty.length === 1 ? 'Your changes will be lost if you close without saving.' : 'Your changes will be lost if you continue without saving.',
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
    return true;
  }

  /** Closes tabs in one group. Nothing closes if the person cancels the save prompt. */
  async function closeTabs(paths: readonly string[], groupId: number = activeGroupId.value): Promise<boolean> {
    const target = group(groupId);
    if (!target) return false;
    const present = paths.filter((p) => hasTab(target, p));
    if (!(await confirmClose(present, (p) => !shownElsewhere(p, target.id)))) return false;
    detach(present, target);
    return true;
  }

  /** Closes a tab, asking first when it has unsaved changes. Returns false if cancelled. */
  async function close(path: string | null = activePath.value, groupId: number = activeGroupId.value): Promise<boolean> {
    if (!path) return false;
    return closeTabs([path], groupId);
  }

  /**
   * Closes tabs in every group. Pinned tabs stay unless `includePinned`; switching
   * folders and closing the window close everything.
   */
  async function closeAll({ includePinned = true } = {}): Promise<boolean> {
    const plan = groups.value.map((g) => ({ group: g, paths: includePinned ? g.tabs.map((t) => t.path) : unpinned(g) }));
    const closing = new Set(plan.flatMap((p) => p.paths));
    const stays = (path: string) => plan.some((p) => hasTab(p.group, path) && !p.paths.includes(path));
    if (!(await confirmClose([...closing], (p) => !stays(p)))) return false;
    for (const { group: g, paths } of plan) detach(paths, g);
    return true;
  }

  /** Closes the unpinned tabs other than `keep` in its group; `keep` becomes active. */
  async function closeOthers(keep: string, groupId: number = activeGroupId.value): Promise<boolean> {
    const target = group(groupId);
    if (!target || !hasTab(target, keep)) return false;
    target.active = keep;
    return closeTabs(othersOf(target, keep), groupId);
  }

  /** Closes the unpinned tabs after `path` in its group. */
  async function closeToRight(path: string, groupId: number = activeGroupId.value): Promise<boolean> {
    const target = group(groupId);
    if (!target || !hasTab(target, path)) return false;
    const right = rightOf(target, path);
    if (right.length === 0) return true;
    if (target.active !== null && right.includes(target.active)) target.active = path;
    return closeTabs(right, groupId);
  }


  function isAt(docPath: string, path: string): boolean {
    return docPath === path || docPath.startsWith(`${path}/`);
  }

  /**
   * Follows a rename or move of `from` (a file or folder) to `to`. Each open document
   * moves to a new model at its new path with the same text, unsaved state and view
   * state. Undo history does not carry over.
   */
  async function renamePaths(from: string, to: string): Promise<void> {
    const moving = docs.value.filter((d) => isAt(d.path, from));
    if (moving.length === 0) return;
    const retired: Monaco.editor.ITextModel[] = [];
    const retab = (doc: OpenDocument, next: string): void => {
      for (const g of groups.value) {
        for (const tab of g.tabs) if (tab.path === doc.path) tab.path = next;
        if (g.active === doc.path) g.active = next;
        if (previews.value.has(previewKey(doc.path, g.id))) {
          const shown = new Set(previews.value);
          shown.delete(previewKey(doc.path, g.id));
          shown.add(previewKey(next, g.id));
          previews.value = shown;
        }
      }
      doc.path = next;
      doc.name = baseName(next);
    };
    for (const doc of moving) {
      const next = to + doc.path.slice(from.length);
      if (find(next)) continue;
      const b = backing.get(doc.path);
      if (!b) {
        retab(doc, next);
        continue;
      }
      const { monaco } = await loadMonaco();
      const uri = monaco.Uri.from({ scheme: 'file', path: `/${next}` });
      monaco.editor.getModel(uri)?.dispose();
      const m = monaco.editor.createModel(b.model.getValue(), undefined, uri);
      m.setEOL(b.model.getEOL() === '\r\n' ? monaco.editor.EndOfLineSequence.CRLF : monaco.editor.EndOfLineSequence.LF);
      applyModelOptions(m);
      b.listener.dispose();
      retired.push(b.model);
      backing.delete(doc.path);
      backing.set(next, {
        model: m,
        version: b.version,
        // An unsaved document stays unsaved at its new path.
        savedAltId: doc.dirty ? -1 : m.getAlternativeVersionId(),
        savedBom: b.savedBom,
        viewStates: b.viewStates,
        listener: m.onDidChangeContent(() => {
          refreshDirty(next);
        }),
      });
      retab(doc, next);
      doc.languageId = m.getLanguageId();
    }
    // Editors switch to the new models before the old ones go.
    await nextTick();
    for (const m of retired) m.dispose();
  }

  /**
   * Follows a delete of `path` (a file or folder): clean documents close, and
   * documents with unsaved changes stay open, marked deleted, so they can be saved again.
   */
  function forgetDeleted(path: string): void {
    const gone = docs.value.filter((d) => isAt(d.path, path));
    for (const doc of gone) if (doc.dirty) doc.disk = 'deleted';
    const clean = gone.filter((d) => !d.dirty).map((d) => d.path);
    for (const g of [...groups.value]) detach(clean.filter((p) => hasTab(g, p)), g);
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

  function saveViewState(path: string, groupId: number, state: Monaco.editor.ICodeEditorViewState | null): void {
    const states = backing.get(path)?.viewStates;
    if (!states) return;
    if (state) states.set(groupId, state);
    else states.delete(groupId);
  }

  /** The view state a group last had for `path`, or another group's as a starting point. */
  function viewState(path: string, groupId: number): Monaco.editor.ICodeEditorViewState | null {
    const states = backing.get(path)?.viewStates;
    return states?.get(groupId) ?? states?.values().next().value ?? null;
  }

  function cycle(step: 1 | -1): void {
    const target = activeGroup.value;
    if (!target) return;
    const count = target.tabs.length;
    if (count < 2) return;
    const index = target.tabs.findIndex((t) => t.path === target.active);
    const next = target.tabs[(index + step + count) % count];
    if (next) target.active = next.path;
  }

  function move(path: string, toIndex: number, groupId: number = activeGroupId.value): void {
    const target = group(groupId);
    if (target) moveTab(target, path, toIndex);
  }

  function pin(path: string, pinned: boolean, groupId: number = activeGroupId.value): void {
    const target = group(groupId);
    if (target) setPinned(target, path, pinned);
  }

  function isPinned(path: string, groupId: number = activeGroupId.value): boolean {
    return group(groupId)?.tabs.find((t) => t.path === path)?.pinned ?? false;
  }

  /** Moves a tab to another group; the document stays open throughout. */
  function moveToGroup(path: string, fromId: number, toId: number, index?: number): void {
    const from = group(fromId);
    const to = group(toId);
    if (!from || !to || !hasTab(from, path)) return;
    if (from === to) {
      if (index !== undefined) moveTab(from, path, index);
      return;
    }
    const state = backing.get(path)?.viewStates.get(from.id);
    addTab(to, path, index);
    if (state) backing.get(path)?.viewStates.set(to.id, state);
    to.active = path;
    activeGroupId.value = to.id;
    removeTab(from, path);
    backing.get(path)?.viewStates.delete(from.id);
    dropIfEmpty(from);
  }

  /** Opens the active document in a new group to the right of the active group. */
  function split(): number | null {
    const source = activeGroup.value;
    const path = source?.active;
    if (!source || !path || groups.value.length >= MAX_GROUPS) return null;
    const created: EditorGroup = { id: nextGroupId++, tabs: [{ path, pinned: false }], active: path, size: source.size };
    const state = backing.get(path)?.viewStates.get(source.id);
    if (state) backing.get(path)?.viewStates.set(created.id, state);
    groups.value.splice(groups.value.indexOf(source) + 1, 0, created);
    activeGroupId.value = created.id;
    return created.id;
  }

  /** Recreates groups from a saved session; documents must be opened separately. */
  function layoutGroups(saved: readonly { pinned: string[]; size: number }[]): number[] {
    const ids: number[] = [];
    groups.value = saved.map((s, i) => {
      const id = i === 0 ? (groups.value[0]?.id ?? nextGroupId++) : nextGroupId++;
      ids.push(id);
      return { id, tabs: [], active: null, size: s.size };
    });
    if (groups.value.length === 0) groups.value = [{ id: nextGroupId++, tabs: [], active: null, size: 1 }];
    activeGroupId.value = groups.value[0]?.id ?? 1;
    return ids;
  }

  /** Removes groups left empty, e.g. when restored files no longer exist. */
  function dropEmptyGroups(): void {
    for (const g of [...groups.value]) dropIfEmpty(g);
  }

  function setSizes(sizes: ReadonlyMap<number, number>): void {
    for (const g of groups.value) {
      const size = sizes.get(g.id);
      if (size !== undefined && size > 0) g.size = size;
    }
  }

  /** Calls `listener` after each successful save; returns a function that removes it. */
  function onDidSave(listener: (path: string) => void): () => void {
    saveListeners.add(listener);
    return () => saveListeners.delete(listener);
  }

  return {
    docs,
    onDidSave,
    previews,
    isPreview,
    togglePreview,
    renamePaths,
    forgetDeleted,
    groups,
    activeGroupId,
    activeGroup,
    activePath,
    active,
    dirtyDocs,
    reveal,
    find,
    group,
    model,
    open,
    openAt,
    attach,
    activate,
    focusGroup,
    setLanguage,
    save,
    saveAll,
    reload,
    close,
    closeTabs,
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
    pin,
    isPinned,
    moveToGroup,
    split,
    layoutGroups,
    setSizes,
    dropEmptyGroups,
  };
});
