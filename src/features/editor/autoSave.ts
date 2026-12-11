/**
 * Saves edited files after a pause in typing, or when focus leaves the file or the
 * window, as `files.autoSave` says. Files changed on disk, read-only files and files
 * whose last auto save failed are left for the person to save.
 */
import { watch } from 'vue';
import { useDocuments } from '@/stores/documents';
import { useSettings } from '@/stores/settings';
import { monaco } from './monaco';

const timers = new Map<string, ReturnType<typeof setTimeout>>();
/** Paths whose auto save failed; cleared by the next successful save. */
const failed = new Set<string>();
let started = false;

export function startAutoSave(): void {
  if (started) return;
  started = true;
  const documents = useDocuments();
  const settings = useSettings();
  const mode = () => settings.values['files.autoSave'];

  function eligible(path: string): boolean {
    const doc = documents.find(path);
    return doc?.kind === 'text' && doc.dirty && !doc.readonly && !doc.saving && doc.disk === 'synced' && !failed.has(path);
  }

  async function saveNow(path: string): Promise<void> {
    clearTimeout(timers.get(path));
    timers.delete(path);
    if (!eligible(path)) return;
    if (!(await documents.save(path, { auto: true }))) failed.add(path);
  }

  function schedule(path: string): void {
    clearTimeout(timers.get(path));
    timers.delete(path);
    if (mode() !== 'afterDelay') return;
    timers.set(
      path,
      setTimeout(() => {
        void saveNow(path);
      }, settings.values['files.autoSaveDelay']),
    );
  }

  function follow(model: monaco.editor.ITextModel): void {
    if (model.uri.scheme !== 'file') return;
    const path = model.uri.path.slice(1);
    model.onDidChangeContent(() => {
      schedule(path);
    });
  }

  monaco.editor.onDidCreateModel(follow);
  for (const model of monaco.editor.getModels()) follow(model);

  documents.onDidSave((path) => failed.delete(path));

  window.addEventListener('blur', () => {
    if (mode() !== 'onFocusChange') return;
    for (const doc of documents.dirtyDocs) void saveNow(doc.path);
  });

  watch(
    () => documents.activePath,
    (_, previous) => {
      if (previous && mode() === 'onFocusChange') void saveNow(previous);
    },
  );

  watch(mode, (now) => {
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    failed.clear();
    if (now === 'afterDelay') for (const doc of documents.dirtyDocs) schedule(doc.path);
  });
}
