import { watch } from 'vue';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { commands } from '@/services/commands';
import { IpcError, ipc, isDesktop } from '@/services/ipc';
import { useDocuments } from '@/stores/documents';
import { useExplorer } from '@/stores/explorer';
import { useLayout } from '@/stores/layout';
import { useNotices } from '@/stores/notices';
import { useSettings } from '@/stores/settings';
import { useTerminals } from '@/stores/terminals';
import { useThemes } from '@/stores/themes';
import { useWorkspace } from '@/stores/workspace';
import { useDialog } from '@/stores/dialog';
import { usePrompt } from '@/stores/prompt';
import { nameProblem } from '@/features/explorer/names';
import { parentPath } from '@/features/explorer/tree';
import { loadTabs, saveTabs } from './session';
import { pasteIntoEditor, runEditorAction } from '@/features/editor/activeEditor';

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
  const terminals = useTerminals();
  const prompt = usePrompt();

  async function restoreFolder(): Promise<void> {
    await explorer.openRoot();
    const folder = workspace.info?.displayPath;
    if (!folder) return;
    const { paths, active } = loadTabs(folder);
    for (const path of paths) await documents.open(path, { activate: false });
    if (active) documents.activate(active);
  }

  // Terminals started in the old folder end with it.
  async function afterFolderOpened(): Promise<void> {
    terminals.closeAll();
    await restoreFolder();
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
    terminals.closeAll();
    explorer.reset();
    await workspace.close();
  }

  async function newThemeFromCurrent(): Promise<void> {
    const id = await themes.createFrom(settings.theme, `${settings.theme.name} Copy`);
    settings.update('workbench.theme', id);
    notices.info(`Created ${id.slice('user:'.length)}.json in your themes folder. Edits there apply as you save.`);
  }

  // The explorer's selected folder, or the folder of its selected file; the root otherwise.
  function targetFolder(): string {
    const selected = explorer.activePath;
    if (!selected) return '';
    const row = explorer.entryRows().find((r) => r.path === selected);
    return row?.kind === 'directory' ? selected : parentPath(selected);
  }

  /** Asks for a name and creates a file (then opens it) or folder in `folder`, by default the explorer's selection. */
  async function createEntry(directory: boolean, folder = targetFolder()): Promise<void> {
    const name = await prompt.ask({
      label: directory ? 'New folder name' : 'New file name',
      placeholder: directory ? 'Folder name' : 'File name, for example index.ts',
      hint: `Created in ${folder || workspace.info?.name || 'the workspace'}.`,
      validate: nameProblem,
    });
    if (!name) return;
    const path = folder ? `${folder}/${name}` : name;
    try {
      await ipc.fsCreate(path, directory);
    } catch (error) {
      if (error instanceof IpcError && error.kind === 'alreadyExists') {
        notices.error(`"${name}" already exists in ${folder || 'the workspace root'}.`);
        return;
      }
      throw error;
    }
    if (folder) await explorer.expand(folder);
    await explorer.refresh();
    await explorer.reveal(path);
    if (!directory) await documents.open(path);
  }

  async function trustFolder(): Promise<void> {
    const name = workspace.info?.name ?? 'this folder';
    const choice = await dialog.ask({
      title: `Trust the authors of "${name}"?`,
      message: 'Trusting lets WispCode start language servers and assistants that can read and run code from this folder.',
      detail: 'Only trust folders whose contents you know. Subfolders are trusted too. You can revoke this in Settings.',
      buttons: [
        { id: 'trust', label: 'Trust folder', kind: 'primary' },
        { id: 'cancel', label: 'Stay restricted' },
      ],
      cancelId: 'cancel',
    });
    if (choice === 'trust') await workspace.setTrusted(true);
  }

  async function showAbout(): Promise<void> {
    await dialog.ask({
      title: 'WispCode',
      message: `Version ${__APP_VERSION__}`,
      detail: 'A lightweight, local-first code editor.',
      buttons: [{ id: 'ok', label: 'OK', kind: 'primary' }],
      cancelId: 'ok',
    });
  }

  async function startup(): Promise<void> {
    await Promise.all([settings.load(), themes.load()]);
    void themes.startWatching();
    if (!isDesktop()) {
      notices.warning('WispCode is running outside the desktop app. Files cannot be opened here.');
      return;
    }
    // Shells from before a webview reload have no view left.
    await ipc.terminalKillAll().catch(() => undefined);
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
      const inTerminal = (event.target as HTMLElement | null)?.closest('.xterm') != null;
      if (commands.handleKeyEvent(event, { inTerminal })) return;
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
      commands.register({ id: 'workbench.palette', title: 'Show All Commands', category: 'View', keybinding: 'Mod+Shift+P', palette: false, inTerminal: true, run: () => { layout.paletteOpen = true; } }),
      commands.register({ id: 'workspace.open', title: 'Open Folder…', category: 'File', keybinding: 'Mod+O', run: openFolder }),
      commands.register({ id: 'file.new', title: 'New File…', category: 'File', keybinding: 'Mod+N', enabled: hasFolder, run: () => createEntry(false) }),
      commands.register({ id: 'file.newFolder', title: 'New Folder…', category: 'File', enabled: hasFolder, run: () => createEntry(true) }),
      commands.register({ id: 'workspace.trust', title: 'Trust This Folder…', category: 'Workspace', enabled: () => workspace.info?.trusted === false, run: trustFolder }),
      commands.register({ id: 'workspace.untrust', title: 'Revoke Trust for This Folder', category: 'Workspace', enabled: () => workspace.info?.trusted === true, run: () => workspace.setTrusted(false) }),
      commands.register({ id: 'workspace.close', title: 'Close Folder', category: 'File', enabled: hasFolder, run: closeFolder }),
      commands.register({ id: 'file.save', title: 'Save', category: 'File', keybinding: 'Mod+S', enabled: hasDoc, run: async () => { await documents.save(); } }),
      commands.register({ id: 'file.saveAll', title: 'Save All', category: 'File', keybinding: 'Mod+Alt+S', enabled: () => documents.dirtyDocs.length > 0, run: async () => { await documents.saveAll(); } }),
      commands.register({ id: 'file.revert', title: 'Revert File to Saved', category: 'File', enabled: () => documents.active?.dirty === true, run: async () => { if (documents.activePath) await documents.reload(documents.activePath); } }),
      commands.register({ id: 'editor.close', title: 'Close Editor', category: 'View', keybinding: 'Mod+W', enabled: hasDoc, run: async () => { await documents.close(); } }),
      commands.register({ id: 'editor.closeOthers', title: 'Close Other Editors', category: 'View', enabled: () => documents.docs.length > 1, run: async () => { if (documents.activePath) await documents.closeOthers(documents.activePath); } }),
      commands.register({ id: 'editor.closeToRight', title: 'Close Editors to the Right', category: 'View', enabled: () => documents.docs.length > 1 && documents.docs.at(-1)?.path !== documents.activePath, run: async () => { if (documents.activePath) await documents.closeToRight(documents.activePath); } }),
      commands.register({ id: 'editor.closeAll', title: 'Close All Editors', category: 'View', keybinding: 'Mod+Shift+W', enabled: hasDoc, run: async () => { await documents.closeAll(); } }),
      // Monaco owns these keys; the commands exist for menus and the palette.
      commands.register({ id: 'edit.undo', title: 'Undo', category: 'Edit', enabled: hasDoc, run: () => { runEditorAction('undo'); } }),
      commands.register({ id: 'edit.redo', title: 'Redo', category: 'Edit', enabled: hasDoc, run: () => { runEditorAction('redo'); } }),
      commands.register({ id: 'edit.cut', title: 'Cut', category: 'Edit', enabled: hasDoc, run: () => { runEditorAction('editor.action.clipboardCutAction'); } }),
      commands.register({ id: 'edit.copy', title: 'Copy', category: 'Edit', enabled: hasDoc, run: () => { runEditorAction('editor.action.clipboardCopyAction'); } }),
      commands.register({ id: 'edit.paste', title: 'Paste', category: 'Edit', enabled: () => hasDoc() && !documents.active?.readonly, run: async () => { pasteIntoEditor(await ipc.clipboardReadText()); } }),
      commands.register({ id: 'edit.toggleComment', title: 'Toggle Line Comment', category: 'Edit', enabled: hasDoc, run: () => { runEditorAction('editor.action.commentLine'); } }),
      commands.register({ id: 'go.line', title: 'Go to Line…', category: 'Go', enabled: hasDoc, run: () => { runEditorAction('editor.action.gotoLine'); } }),
      commands.register({ id: 'view.wordWrap', title: 'Toggle Word Wrap', category: 'View', keybinding: 'Alt+Shift+Z', run: () => { settings.update('editor.wordWrap', settings.values['editor.wordWrap'] === 'on' ? 'off' : 'on'); } }),
      commands.register({ id: 'view.minimap', title: 'Toggle Minimap', category: 'View', run: () => { settings.update('editor.minimap', !settings.values['editor.minimap']); } }),
      commands.register({ id: 'workspace.openRecent', title: 'Open Recent Folder…', category: 'File', enabled: () => workspace.recent.length > 0, run: async () => { await workspace.refreshRecent(); layout.recentPickerOpen = true; } }),
      commands.register({ id: 'help.about', title: 'About WispCode', category: 'Help', run: showAbout }),
      commands.register({ id: 'edit.find', title: 'Find', category: 'Edit', enabled: hasDoc, run: () => { runEditorAction('actions.find'); } }),
      commands.register({ id: 'edit.replace', title: 'Replace', category: 'Edit', enabled: hasDoc, run: () => { runEditorAction('editor.action.startFindReplaceAction'); } }),
      commands.register({ id: 'edit.selectAll', title: 'Select All', category: 'Edit', enabled: hasDoc, run: () => { runEditorAction('editor.action.selectAll'); } }),
      commands.register({ id: 'editor.next', title: 'Next Editor', category: 'View', keybinding: 'Ctrl+PageDown', enabled: () => documents.docs.length > 1, run: () => { documents.cycle(1); } }),
      commands.register({ id: 'editor.previous', title: 'Previous Editor', category: 'View', keybinding: 'Ctrl+PageUp', enabled: () => documents.docs.length > 1, run: () => { documents.cycle(-1); } }),
      commands.register({ id: 'editor.revealInExplorer', title: 'Reveal Active File in Explorer', category: 'View', enabled: hasDoc, run: async () => { if (documents.activePath) { layout.showView('explorer'); await explorer.reveal(documents.activePath); } } }),
      commands.register({ id: 'view.toggleSidebar', title: 'Toggle Side Bar', category: 'View', keybinding: 'Mod+B', run: () => { layout.sidebarVisible = !layout.sidebarVisible; } }),
      commands.register({ id: 'view.explorer', title: 'Show Explorer', category: 'View', keybinding: 'Mod+Shift+E', run: () => { layout.showView('explorer'); requestAnimationFrame(() => document.getElementById('explorer-tree')?.focus()); } }),
      commands.register({ id: 'terminal.toggle', title: 'Toggle Terminal', category: 'Terminal', keybinding: 'Ctrl+`', inTerminal: true, enabled: isDesktop, run: () => terminals.toggle() }),
      commands.register({ id: 'terminal.new', title: 'New Terminal', category: 'Terminal', keybinding: 'Ctrl+Shift+`', inTerminal: true, enabled: isDesktop, run: async () => { await terminals.create(); } }),
      commands.register({ id: 'terminal.newWithProfile', title: 'New Terminal with Profile…', category: 'Terminal', enabled: isDesktop, run: () => { layout.profilePicker = 'launch'; } }),
      commands.register({ id: 'terminal.selectDefault', title: 'Select Default Profile…', category: 'Terminal', enabled: isDesktop, run: () => { layout.profilePicker = 'default'; } }),
      commands.register({ id: 'terminal.kill', title: 'Kill Active Terminal', category: 'Terminal', enabled: () => terminals.activeKey !== null, run: () => { if (terminals.activeKey !== null) terminals.close(terminals.activeKey); } }),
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

  return { startup, openFolder, openRecent, closeFolder, createEntry, installWatchers, installWindowHandlers, registerCommands };
}

/** Stops webview shortcuts (reload, print, page find) that would disrupt the app. */
function blockBrowserShortcuts(event: KeyboardEvent): void {
  // xterm ignores already-handled keys and cancels the ones it uses (Ctrl+R, Ctrl+F) itself.
  if ((event.target as HTMLElement | null)?.closest('.xterm')) return;
  const mod = event.ctrlKey || event.metaKey;
  const key = event.key.toLowerCase();
  if (event.key === 'F5' || event.key === 'F7' || (mod && ['r', 'p', 'j'].includes(key) && !event.altKey)) {
    event.preventDefault();
  }
  if (mod && key === 'f' && !(event.target as HTMLElement | null)?.closest('.monaco-editor')) {
    event.preventDefault();
  }
}
