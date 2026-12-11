import { watch } from 'vue';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { commands } from '@/services/commands';
import { isDesktop } from '@/services/ipc';
import { useDocuments } from '@/stores/documents';
import { useExplorer } from '@/stores/explorer';
import { useLayout } from '@/stores/layout';
import { useNotices } from '@/stores/notices';
import { useSettings } from '@/stores/settings';
import { useThemes } from '@/stores/themes';
import { useWorkspace } from '@/stores/workspace';
import { useDialog } from '@/stores/dialog';
import { loadTabs, saveTabs } from './session';

/**
 * Coordinates the stores for actions that span them: switching folders safely,
 * restoring tabs, protecting unsaved work on window close, and the command list.
 */
export function useWorkbench() {
  const workspace = useWorkspace();
  const documents = useDocuments();
  const explorer = useExplorer();
  const layout = useLayout();
  const settings = useSettings();
  const themes = useThemes();
  const notices = useNotices();
  const dialog = useDialog();

  async function afterFolderOpened(): Promise<void> {
    await explorer.openRoot();
    const folder = workspace.info?.displayPath;
    if (!folder) return;
    const { paths, active } = loadTabs(folder);
    for (const path of paths) await documents.open(path, { activate: false });
    if (active) documents.activate(active);
  }

  async function openFolder(): Promise<void> {
    if (!(await documents.closeAll())) return;
    if (await workspace.pick()) await afterFolderOpened();
  }

  async function openRecent(path: string): Promise<void> {
    if (!(await documents.closeAll())) return;
    if (await workspace.openRecent(path)) await afterFolderOpened();
  }

  async function closeFolder(): Promise<void> {
    if (!(await documents.closeAll())) return;
    explorer.reset();
    await workspace.close();
  }

  async function newThemeFromCurrent(): Promise<void> {
    const id = await themes.createFrom(settings.theme, `${settings.theme.name} Copy`);
    settings.update('workbench.theme', id);
    notices.info(`Created ${id.slice('user:'.length)}.json in your themes folder. Edits there apply as you save.`);
  }

  async function startup(): Promise<void> {
    await Promise.all([settings.load(), themes.load()]);
    void themes.startWatching();
    if (!isDesktop()) {
      notices.warning('WispCode is running outside the desktop app. Files cannot be opened here.');
      return;
    }
    if (await workspace.restore()) await afterFolderOpened();
    else await workspace.refreshRecent();
  }

  /** Call once, from the root component. */
  function installWatchers(): void {
    // Remember open tabs per folder.
    watch(
      () => [documents.docs.map((d) => d.path), documents.activePath] as const,
      ([paths, active]) => {
        const folder = workspace.info?.displayPath;
        if (folder) saveTabs(folder, paths, active);
      },
    );

    watch(
      () => themes.broken.find((b) => b.id === settings.values['workbench.theme']),
      (problem) => {
        if (problem) notices.warning(`The theme in ${problem.fileName} has errors, so a built-in theme is shown.`, { detail: problem.errors.join('\n') });
      },
    );

    // Window title: active file and folder.
    watch(
      () => [workspace.info?.name, documents.active?.name, documents.active?.dirty] as const,
      ([folder, file, dirty]) => {
        const parts = [file ? `${dirty ? '● ' : ''}${file}` : null, folder ?? null, 'WispCode'].filter(Boolean);
        const title = parts.join(' — ');
        document.title = title;
        if (isDesktop()) void getCurrentWindow().setTitle(title).catch(() => undefined);
      },
      { immediate: true },
    );
  }

  async function installWindowHandlers(): Promise<() => void> {
    const cleanups: (() => void)[] = [];

    const onFocus = () => {
      void documents.checkDisk();
      if (workspace.info) void explorer.refresh();
    };
    window.addEventListener('focus', onFocus);
    cleanups.push(() => { window.removeEventListener('focus', onFocus); });

    const onKey = (event: KeyboardEvent) => {
      // While a dialog is open only it handles keys.
      if (dialog.current) return;
      if (commands.handleKeyEvent(event)) return;
      if (import.meta.env.PROD) blockBrowserShortcuts(event);
    };
    window.addEventListener('keydown', onKey, { capture: true });
    cleanups.push(() => { window.removeEventListener('keydown', onKey, { capture: true }); });

    if (import.meta.env.PROD) {
      // The webview's own menu (reload, inspect) does not belong in the app.
      const onContextMenu = (event: MouseEvent) => {
        const target = event.target as HTMLElement | null;
        if (!target?.closest('input, textarea, .monaco-editor')) event.preventDefault();
      };
      window.addEventListener('contextmenu', onContextMenu);
      cleanups.push(() => { window.removeEventListener('contextmenu', onContextMenu); });
    }

    if (isDesktop()) {
      const unlisten = await getCurrentWindow().onCloseRequested(async (event) => {
        // Tauri closes the window after this handler unless it calls preventDefault.
        if (documents.dirtyDocs.length === 0) return;
        if (!(await documents.closeAll())) event.preventDefault();
      });
      cleanups.push(unlisten);
    }

    return () => { for (const cleanup of cleanups) cleanup(); };
  }

  function registerCommands(): () => void {
    const hasFolder = () => workspace.info !== null;
    const hasDoc = () => documents.active !== null;
    const disposers = [
      commands.register({ id: 'workbench.palette', title: 'Show All Commands', category: 'View', keybinding: 'Mod+Shift+P', palette: false, run: () => { layout.paletteOpen = true; } }),
      commands.register({ id: 'workspace.open', title: 'Open Folder…', category: 'File', keybinding: 'Mod+O', run: openFolder }),
      commands.register({ id: 'workspace.close', title: 'Close Folder', category: 'File', enabled: hasFolder, run: closeFolder }),
      commands.register({ id: 'file.save', title: 'Save', category: 'File', keybinding: 'Mod+S', enabled: hasDoc, run: async () => { await documents.save(); } }),
      commands.register({ id: 'file.saveAll', title: 'Save All', category: 'File', keybinding: 'Mod+Alt+S', enabled: () => documents.dirtyDocs.length > 0, run: async () => { await documents.saveAll(); } }),
      commands.register({ id: 'file.revert', title: 'Revert File to Saved', category: 'File', enabled: () => documents.active?.dirty === true, run: async () => { if (documents.activePath) await documents.reload(documents.activePath); } }),
      commands.register({ id: 'editor.close', title: 'Close Editor', category: 'View', keybinding: 'Mod+W', enabled: hasDoc, run: async () => { await documents.close(); } }),
      commands.register({ id: 'editor.closeOthers', title: 'Close Other Editors', category: 'View', enabled: () => documents.docs.length > 1, run: async () => { if (documents.activePath) await documents.closeOthers(documents.activePath); } }),
      commands.register({ id: 'editor.closeToRight', title: 'Close Editors to the Right', category: 'View', enabled: () => documents.docs.length > 1 && documents.docs.at(-1)?.path !== documents.activePath, run: async () => { if (documents.activePath) await documents.closeToRight(documents.activePath); } }),
      commands.register({ id: 'editor.closeAll', title: 'Close All Editors', category: 'View', keybinding: 'Mod+Shift+W', enabled: hasDoc, run: async () => { await documents.closeAll(); } }),
      commands.register({ id: 'editor.next', title: 'Next Editor', category: 'View', keybinding: 'Ctrl+PageDown', enabled: () => documents.docs.length > 1, run: () => { documents.cycle(1); } }),
      commands.register({ id: 'editor.previous', title: 'Previous Editor', category: 'View', keybinding: 'Ctrl+PageUp', enabled: () => documents.docs.length > 1, run: () => { documents.cycle(-1); } }),
      commands.register({ id: 'editor.revealInExplorer', title: 'Reveal Active File in Explorer', category: 'View', enabled: hasDoc, run: async () => { if (documents.activePath) { layout.showView('explorer'); await explorer.reveal(documents.activePath); } } }),
      commands.register({ id: 'view.toggleSidebar', title: 'Toggle Side Bar', category: 'View', keybinding: 'Mod+B', run: () => { layout.sidebarVisible = !layout.sidebarVisible; } }),
      commands.register({ id: 'view.explorer', title: 'Show Explorer', category: 'View', keybinding: 'Mod+Shift+E', run: () => { layout.showView('explorer'); requestAnimationFrame(() => document.getElementById('explorer-tree')?.focus()); } }),
      commands.register({ id: 'view.settings', title: 'Open Settings', category: 'Preferences', keybinding: 'Mod+,', run: () => { layout.showView('settings'); } }),
      commands.register({ id: 'explorer.refresh', title: 'Refresh Explorer', category: 'Explorer', enabled: hasFolder, run: () => explorer.refresh() }),
      commands.register({ id: 'explorer.collapseAll', title: 'Collapse Folders in Explorer', category: 'Explorer', enabled: hasFolder, run: () => { explorer.collapseAll(); } }),
      commands.register({ id: 'theme.select', title: 'Select Color Theme', category: 'Preferences', run: () => { layout.themePickerOpen = true; } }),
      commands.register({ id: 'theme.edit', title: 'Edit Current Theme', category: 'Preferences', run: () => { layout.showView('themeEditor'); } }),
      commands.register({ id: 'theme.openFolder', title: 'Open Themes Folder', category: 'Preferences', enabled: isDesktop, run: () => themes.openFolder() }),
      commands.register({ id: 'theme.newFromCurrent', title: 'New Theme from Current', category: 'Preferences', enabled: isDesktop, run: newThemeFromCurrent }),
      commands.register({ id: 'theme.system', title: 'Match System Theme', category: 'Preferences', enabled: () => settings.values['workbench.theme'] !== 'system', run: () => { settings.update('workbench.theme', 'system'); } }),
      commands.register({ id: 'editor.fontBigger', title: 'Increase Editor Font Size', category: 'Preferences', keybinding: 'Mod+=', run: () => { settings.update('editor.fontSize', settings.values['editor.fontSize'] + 1); } }),
      commands.register({ id: 'editor.fontSmaller', title: 'Decrease Editor Font Size', category: 'Preferences', keybinding: 'Mod+-', run: () => { settings.update('editor.fontSize', settings.values['editor.fontSize'] - 1); } }),
      commands.register({ id: 'editor.fontReset', title: 'Reset Editor Font Size', category: 'Preferences', keybinding: 'Mod+0', run: () => { settings.update('editor.fontSize', 14); } }),
    ];
    commands.onError((command, error) => {
      notices.error(`"${command.title}" failed.`, { detail: error instanceof Error ? error.message : String(error) });
    });
    return () => { for (const dispose of disposers) dispose(); };
  }

  return { startup, openFolder, openRecent, closeFolder, installWatchers, installWindowHandlers, registerCommands };
}

/** Stops webview shortcuts (reload, print, page find) that would disrupt the app. */
function blockBrowserShortcuts(event: KeyboardEvent): void {
  const mod = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (event.key === 'F5' || event.key === 'F7' || (mod && ['r', 'p', 'j'].includes(key) && !event.altKey)) {
    event.preventDefault();
  }
  if (mod && key === 'f' && !(event.target as HTMLElement | null)?.closest('.monaco-editor')) {
    event.preventDefault();
  }
}
