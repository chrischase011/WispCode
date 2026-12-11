import { defineStore } from 'pinia';
import { Channel } from '@tauri-apps/api/core';
import { computed, ref, shallowRef, triggerRef, watch } from 'vue';
import { IpcError, ipc, isDesktop } from '@/services/ipc';
import { useDocuments } from '@/stores/documents';
import { useGit } from '@/stores/git';
import { useNotices } from '@/stores/notices';
import { useOutput } from '@/stores/output';
import type { FileMatches, ReplaceSkipReason, ReplaceSummary, ReplaceTarget, SearchRequest, SearchSummary } from '@/types/ipc';

const SEARCH_DELAY_MS = 250;
const LISTED_SKIPS = 5;

const SKIP_REASONS: Record<ReplaceSkipReason | 'unsaved', string> = {
  unsaved: 'has unsaved changes',
  changed: 'changed since the search',
  readOnly: 'is read-only',
  notText: 'is not UTF-8 text',
  failed: 'could not be written',
};

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

/** Project search state and the cached file list for Go to File. */
export const useSearch = defineStore('search', () => {
  const query = ref('');
  const regex = ref(false);
  const caseSensitive = ref(false);
  const wholeWord = ref(false);
  const include = ref('');
  const exclude = ref('');
  const showFilters = ref(false);
  const replaceOpen = ref(false);
  const replacement = ref('');
  const replacing = ref(false);
  /** True while typed changes wait for the next search, so results may not match the form. */
  const stale = ref(false);

  // Results only grow by appending batches, so a shallow ref with manual triggers is enough.
  const results = shallowRef<FileMatches[]>([]);
  const summary = ref<SearchSummary | null>(null);
  const running = ref(false);
  const problem = ref<string | null>(null);
  const collapsed = ref(new Set<string>());
  /** Bumped to ask the Search view to focus its search or replace input. */
  const focusRequest = ref(0);
  const replaceFocusRequest = ref(0);

  const matchCount = computed(() => results.value.reduce((n, f) => n + f.matches.length, 0));

  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  let fileList: Promise<{ paths: string[]; truncated: boolean }> | null = null;
  /** The request behind the shown results; a replace applies exactly this. */
  let shown: SearchRequest | null = null;

  function request(): SearchRequest {
    return {
      query: query.value,
      regex: regex.value,
      caseSensitive: caseSensitive.value,
      wholeWord: wholeWord.value,
      include: include.value,
      exclude: exclude.value,
      ...(replaceOpen.value ? { replacement: replacement.value } : {}),
    };
  }

  function clearResults(): void {
    results.value = [];
    summary.value = null;
    problem.value = null;
    collapsed.value = new Set();
  }

  async function run(): Promise<void> {
    if (timer) clearTimeout(timer);
    timer = null;
    const ticket = ++generation;
    clearResults();
    stale.value = false;
    shown = null;
    if (query.value === '' || !isDesktop()) {
      if (running.value) void ipc.searchCancel().catch(() => undefined);
      running.value = false;
      return;
    }
    running.value = true;
    const channel = new Channel<FileMatches[]>();
    channel.onmessage = (batch) => {
      if (ticket !== generation) return;
      results.value.push(...batch);
      triggerRef(results);
    };
    const asked = request();
    shown = asked;
    try {
      const done = await ipc.searchText(asked, channel);
      if (ticket === generation) summary.value = done;
    } catch (error) {
      if (ticket !== generation) return;
      if (error instanceof IpcError && error.kind === 'invalidPattern') {
        problem.value = error.message;
      } else {
        problem.value = 'The search could not run.';
        useOutput().error('Search', error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (ticket === generation) running.value = false;
    }
  }

  /** Runs the search shortly after typing stops. */
  function schedule(): void {
    stale.value = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { void run(); }, SEARCH_DELAY_MS);
  }

  function cancel(): void {
    generation++;
    if (timer) clearTimeout(timer);
    timer = null;
    stale.value = false;
    running.value = false;
    if (isDesktop()) void ipc.searchCancel().catch(() => undefined);
  }

  watch([regex, caseSensitive, wholeWord, include, exclude, replaceOpen, replacement], () => {
    if (query.value) schedule();
  });

  function toggleCollapsed(path: string): void {
    const next = new Set(collapsed.value);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    collapsed.value = next;
  }

  function dismiss(path: string): void {
    results.value = results.value.filter((f) => f.path !== path);
  }

  /** Drops one line from the results, so a replace leaves it alone. */
  function dismissLine(path: string, line: number): void {
    results.value = results.value
      .map((f) => (f.path === path ? { ...f, matches: f.matches.filter((m) => m.line !== line) } : f))
      .filter((f) => f.matches.length > 0);
  }

  function focusInput(): void {
    focusRequest.value++;
  }

  function openReplace(): void {
    replaceOpen.value = true;
    replaceFocusRequest.value++;
  }

  const canReplace = computed(() => replaceOpen.value && !stale.value && !running.value && !replacing.value && results.value.length > 0);

  function report(done: ReplaceSummary, unsaved: string[]): void {
    const notices = useNotices();
    const skipped = [
      ...unsaved.map((path) => `${path} ${SKIP_REASONS.unsaved}`),
      ...done.skipped.map((s) => `${s.path} ${SKIP_REASONS[s.reason]}`),
    ];
    const replaced = `Replaced ${plural(done.replacements, 'match', 'matches')} in ${plural(done.files, 'file', 'files')}.`;
    if (skipped.length === 0) {
      notices.success(replaced);
      return;
    }
    const more = skipped.length > LISTED_SKIPS ? [`and ${(skipped.length - LISTED_SKIPS).toLocaleString()} more`] : [];
    const detail = [...skipped.slice(0, LISTED_SKIPS), ...more].join('\n');
    const lead = done.replacements > 0 ? `${replaced} ` : '';
    notices.warning(`${lead}Skipped ${plural(skipped.length, 'file', 'files')}.`, { detail });
  }

  /**
   * Replaces the shown matches of `scope` (every result by default) on disk. Open files
   * with unsaved edits are skipped; clean open files reload, keeping their undo history.
   */
  async function replace(scope: FileMatches[] = results.value): Promise<void> {
    const asked = shown;
    if (!canReplace.value || !asked || asked.replacement === undefined || scope.length === 0) return;
    const documents = useDocuments();
    const unsaved: string[] = [];
    const targets: ReplaceTarget[] = [];
    for (const file of scope) {
      const doc = documents.find(file.path);
      if (doc && (doc.dirty || doc.disk !== 'synced')) unsaved.push(file.path);
      else targets.push({ path: file.path, version: file.version, lines: file.matches.map((m) => m.line) });
    }
    replacing.value = true;
    try {
      const done = targets.length > 0 ? await ipc.searchReplace(asked, targets) : { files: 0, replacements: 0, skipped: [] };
      report(done, unsaved);
      if (done.files > 0) {
        await documents.checkDisk();
        useGit().refresh();
      }
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error);
      useNotices().error(`Could not replace. ${text}`);
    } finally {
      replacing.value = false;
    }
    await run();
  }

  /** Every non-ignored file of the folder, listed once and reused until invalidated. */
  function files(): Promise<{ paths: string[]; truncated: boolean }> {
    fileList ??= ipc.searchFiles().catch((error: unknown) => {
      fileList = null;
      throw error;
    });
    return fileList;
  }

  function invalidateFiles(): void {
    fileList = null;
  }

  function reset(): void {
    cancel();
    clearResults();
    shown = null;
    invalidateFiles();
  }

  return {
    query,
    regex,
    caseSensitive,
    wholeWord,
    include,
    exclude,
    showFilters,
    replaceOpen,
    replacement,
    replacing,
    stale,
    canReplace,
    results,
    summary,
    running,
    problem,
    collapsed,
    focusRequest,
    replaceFocusRequest,
    matchCount,
    run,
    schedule,
    cancel,
    toggleCollapsed,
    dismiss,
    dismissLine,
    focusInput,
    openReplace,
    replace,
    files,
    invalidateFiles,
    reset,
  };
});
