import { defineStore } from 'pinia';
import { Channel } from '@tauri-apps/api/core';
import { computed, ref, shallowRef, triggerRef, watch } from 'vue';
import { IpcError, ipc, isDesktop } from '@/services/ipc';
import { useOutput } from '@/stores/output';
import type { FileMatches, SearchSummary } from '@/types/ipc';

const SEARCH_DELAY_MS = 250;

/** Project search state and the cached file list for Go to File. */
export const useSearch = defineStore('search', () => {
  const query = ref('');
  const regex = ref(false);
  const caseSensitive = ref(false);
  const wholeWord = ref(false);
  const include = ref('');
  const exclude = ref('');
  const showFilters = ref(false);

  // Results only grow by appending batches, so a shallow ref with manual triggers is enough.
  const results = shallowRef<FileMatches[]>([]);
  const summary = ref<SearchSummary | null>(null);
  const running = ref(false);
  const problem = ref<string | null>(null);
  const collapsed = ref(new Set<string>());
  /** Bumped to ask the Search view to focus its input. */
  const focusRequest = ref(0);

  const matchCount = computed(() => results.value.reduce((n, f) => n + f.matches.length, 0));

  let generation = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  let fileList: Promise<{ paths: string[]; truncated: boolean }> | null = null;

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
    try {
      const done = await ipc.searchText(
        {
          query: query.value,
          regex: regex.value,
          caseSensitive: caseSensitive.value,
          wholeWord: wholeWord.value,
          include: include.value,
          exclude: exclude.value,
        },
        channel,
      );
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
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { void run(); }, SEARCH_DELAY_MS);
  }

  function cancel(): void {
    generation++;
    if (timer) clearTimeout(timer);
    timer = null;
    running.value = false;
    if (isDesktop()) void ipc.searchCancel().catch(() => undefined);
  }

  watch([regex, caseSensitive, wholeWord, include, exclude], () => {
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

  function focusInput(): void {
    focusRequest.value++;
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
    results,
    summary,
    running,
    problem,
    collapsed,
    focusRequest,
    matchCount,
    run,
    schedule,
    cancel,
    toggleCollapsed,
    dismiss,
    focusInput,
    files,
    invalidateFiles,
    reset,
  };
});
