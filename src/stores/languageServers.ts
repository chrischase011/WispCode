import { defineStore } from 'pinia';
import { ref } from 'vue';
import type { LanguageServerId } from '@/types/ipc';

export type ServerStatus =
  /** Installed and waiting for a file of its language. */
  | 'idle'
  | 'missing'
  | 'starting'
  | 'ready'
  | 'failed'
  /** The folder is not trusted. */
  | 'restricted'
  /** Turned off in Settings. */
  | 'disabled';

export interface ServerState {
  status: ServerStatus;
  /** The program found on PATH. */
  program: string | null;
  /** Work the server reports, e.g. indexing. */
  progress: string | null;
  /** Why it failed, when it did. */
  detail: string | null;
}

const initial = (): ServerState => ({ status: 'idle', program: null, progress: null, detail: null });

/** What each language server is doing, for the status bar. The processes live in `features/lsp`. */
export const useLanguageServers = defineStore('languageServers', () => {
  const states = ref<Record<LanguageServerId, ServerState>>({
    typescript: initial(),
    rust: initial(),
    python: initial(),
  });

  function update(id: LanguageServerId, patch: Partial<ServerState>): void {
    states.value[id] = { ...states.value[id], ...patch };
  }

  return { states, update };
});
