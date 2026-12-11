/**
 * Marks lines that differ from the staged version beside the line numbers: a bar
 * for added lines, a dashed bar for changed lines, a notch where lines were removed.
 * The shapes differ so the marks do not rely on colour alone.
 */
import { watch } from 'vue';
import { monaco } from '@/features/editor/monaco';
import { ipc } from '@/services/ipc';
import { useGit } from '@/stores/git';
import { diffLines } from './lineDiff';

type Model = monaco.editor.ITextModel;

const MAX_LINES = 20000;
const DELAY = 250;

interface Tracked {
  path: string;
  /** Staged lines, or null when the file is untracked or Git is not available. */
  base: string[] | null;
  ids: string[];
  timer: ReturnType<typeof setTimeout> | undefined;
}

let started = false;

export function splitLines(text: string): string[] {
  return text.split(/\r\n|\r|\n/);
}

export function startGitGutter(): void {
  if (started) return;
  started = true;
  const git = useGit();
  const tracked = new Map<Model, Tracked>();

  function render(model: Model, entry: Tracked): void {
    if (model.isDisposed()) return;
    let decorations: monaco.editor.IModelDeltaDecoration[] = [];
    if (entry.base && model.getLineCount() <= MAX_LINES) {
      const changes = diffLines(entry.base, model.getLinesContent()) ?? [];
      decorations = changes.map((change) => {
        const line = Math.max(change.start, 1);
        const top = change.kind === 'deleted' && change.start === 0 ? ' is-top' : '';
        return {
          range: new monaco.Range(line, 1, change.kind === 'deleted' ? line : change.end, 1),
          options: { isWholeLine: true, linesDecorationsClassName: `wisp-git-${change.kind}${top}` },
        };
      });
    }
    entry.ids = model.deltaDecorations(entry.ids, decorations);
  }

  async function loadBase(model: Model, entry: Tracked): Promise<void> {
    let base: string[] | null = null;
    if (git.repository) {
      try {
        const text = await ipc.gitShow(entry.path, 'index');
        base = text === null ? null : splitLines(text);
      } catch {
        base = null;
      }
    }
    if (tracked.get(model) !== entry) return;
    entry.base = base;
    render(model, entry);
  }

  function follow(model: Model): void {
    if (model.uri.scheme !== 'file') return;
    const entry: Tracked = { path: model.uri.path.slice(1), base: null, ids: [], timer: undefined };
    tracked.set(model, entry);
    model.onDidChangeContent(() => {
      clearTimeout(entry.timer);
      entry.timer = setTimeout(() => {
        render(model, entry);
      }, DELAY);
    });
    model.onWillDispose(() => {
      clearTimeout(entry.timer);
      tracked.delete(model);
    });
    void loadBase(model, entry);
  }

  monaco.editor.onDidCreateModel(follow);
  for (const model of monaco.editor.getModels()) follow(model);

  // Staging, committing and saving all change what the line marks compare against.
  watch(
    () => git.revision,
    () => {
      for (const [model, entry] of tracked) void loadBase(model, entry);
    },
  );
}
