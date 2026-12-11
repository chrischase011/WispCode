import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import { decorations, type Change } from '@/features/git/status';
import { ipc, isDesktop } from '@/services/ipc';
import { useOutput } from '@/stores/output';
import type { GitStatus } from '@/types/ipc';

const REFRESH_DELAY_MS = 300;

/** Read-only Git state of the open folder: branch and changed files. */
export const useGit = defineStore('git', () => {
  const status = shallowRef<GitStatus | null>(null);
  const loading = ref(false);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running: Promise<void> | null = null;
  let requests = 0;
  let generation = 0;

  const repository = computed(() => (status.value?.state === 'ready' ? status.value : null));
  const branchLabel = computed(() => {
    const repo = repository.value;
    if (!repo) return null;
    return repo.branch ?? (repo.commit ? `detached at ${repo.commit}` : 'no commits yet');
  });
  const marks = computed(() => decorations(repository.value?.files ?? []));

  function changeFor(path: string): Change | null {
    const { files, folders, untrackedFolders } = marks.value;
    const direct = files.get(path) ?? folders.get(path);
    if (direct) return direct;
    const holder = untrackedFolders.find((folder) => path.startsWith(`${folder}/`));
    return holder ? (folders.get(holder) ?? null) : null;
  }

  async function load(): Promise<void> {
    const ticket = generation;
    loading.value = true;
    try {
      const next = await ipc.gitStatus();
      if (ticket !== generation) return;
      if (next.state === 'failed' && status.value?.state !== 'failed') useOutput().error('Git', next.message);
      status.value = next;
    } catch (error) {
      if (ticket !== generation) return;
      status.value = null;
      useOutput().error('Git', error instanceof Error ? error.message : 'Git status could not be read.');
    } finally {
      loading.value = false;
    }
  }

  /** Re-reads status now, or once more after a read already in flight. */
  async function refreshNow(): Promise<void> {
    if (!isDesktop()) return;
    requests++;
    if (running) return running;
    running = (async () => {
      let served: number;
      do {
        served = requests;
        await load();
      } while (served !== requests);
    })();
    try {
      await running;
    } finally {
      running = null;
    }
  }

  /** Batches bursts of events (saves, focus) into one git run. */
  function refresh(): void {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void refreshNow();
    }, REFRESH_DELAY_MS);
  }

  function reset(): void {
    generation++;
    if (timer) clearTimeout(timer);
    timer = null;
    status.value = null;
  }

  return { status, loading, repository, branchLabel, changeFor, refresh, refreshNow, reset };
});
