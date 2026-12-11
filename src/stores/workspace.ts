import { defineStore } from 'pinia';
import { ref } from 'vue';
import { ipc, IpcError } from '@/services/ipc';
import { useNotices } from '@/stores/notices';
import type { RecentWorkspace, WorkspaceInfo } from '@/types/ipc';

/**
 * The open folder. Opening, switching and closing go through `useWorkbench`,
 * which first makes sure unsaved documents are handled.
 */
export const useWorkspace = defineStore('workspace', () => {
  const info = ref<WorkspaceInfo | null>(null);
  const recent = ref<RecentWorkspace[]>([]);
  const busy = ref(false);

  async function refreshRecent(): Promise<void> {
    try {
      recent.value = await ipc.workspaceRecent();
    } catch {
      recent.value = [];
    }
  }

  async function run(action: () => Promise<WorkspaceInfo | null>): Promise<WorkspaceInfo | null> {
    busy.value = true;
    try {
      const result = await action();
      if (result) info.value = result;
      return result;
    } catch (error) {
      const message = error instanceof IpcError ? error.message : 'The folder could not be opened.';
      useNotices().error(`Could not open the folder. ${message}`);
      return null;
    } finally {
      busy.value = false;
      void refreshRecent();
    }
  }

  const pick = () => run(() => ipc.workspacePick());
  const restore = () => run(() => ipc.workspaceRestore());
  const openRecent = (path: string) => run(() => ipc.workspaceOpenRecent(path));

  async function forgetRecent(path: string): Promise<void> {
    try {
      await ipc.workspaceForgetRecent(path);
    } finally {
      await refreshRecent();
    }
  }

  async function close(): Promise<void> {
    await ipc.workspaceClose();
    info.value = null;
    await refreshRecent();
  }

  return { info, recent, busy, pick, restore, openRecent, forgetRecent, close, refreshRecent };
});
