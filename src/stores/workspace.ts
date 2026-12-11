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
  const trustedFolders = ref<string[]>([]);
  // Folders whose Restricted Mode banner was dismissed this session.
  const bannerDismissed = ref(new Set<string>());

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

  async function setTrusted(trusted: boolean): Promise<void> {
    info.value = await ipc.workspaceSetTrusted(trusted);
    await refreshTrusted();
  }

  async function refreshTrusted(): Promise<void> {
    try {
      trustedFolders.value = await ipc.workspaceTrustedList();
    } catch {
      trustedFolders.value = [];
    }
  }

  async function removeTrusted(path: string): Promise<void> {
    const updated = await ipc.workspaceRemoveTrusted(path);
    if (updated && info.value) info.value = updated;
    await refreshTrusted();
  }

  function dismissBanner(): void {
    if (info.value) bannerDismissed.value = new Set([...bannerDismissed.value, info.value.displayPath]);
  }

  async function close(): Promise<void> {
    await ipc.workspaceClose();
    info.value = null;
    await refreshRecent();
  }

  return {
    info,
    recent,
    busy,
    trustedFolders,
    bannerDismissed,
    pick,
    restore,
    openRecent,
    forgetRecent,
    close,
    refreshRecent,
    setTrusted,
    refreshTrusted,
    removeTrusted,
    dismissBanner,
  };
});
