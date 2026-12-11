import type { MenuItem } from '@/components/ui/ContextMenu.vue';
import type { CommandRegistry } from '@/services/commands';
import { isMac } from '@/services/keybindings';

export interface MenuEntry {
  command: string;
  /** Shown instead of the command title. */
  label?: string;
  /** Shortcut shown for commands whose keys the editor handles itself. */
  chord?: string;
  separated?: boolean;
  /** Names an on/off state, read when the menu opens. */
  checked?: MenuToggle;
}

export type MenuToggle = 'sidebar' | 'panel' | 'assistant' | 'focus' | 'breadcrumbs' | 'wordWrap' | 'minimap' | 'autoSave';

export interface MenuDefinition {
  id: string;
  label: string;
  /** Opens the menu with Alt and this key. */
  mnemonic: string;
  entries: MenuEntry[];
}

export const MENUS: MenuDefinition[] = [
  {
    id: 'file',
    label: 'File',
    mnemonic: 'F',
    entries: [
      { command: 'file.new' },
      { command: 'file.newFolder' },
      { command: 'workspace.open', separated: true },
      { command: 'workspace.openRecent' },
      { command: 'workspace.close' },
      { command: 'file.save', separated: true },
      { command: 'file.saveAll' },
      { command: 'file.toggleAutoSave', label: 'Auto Save', checked: 'autoSave' },
      { command: 'file.revert' },
      { command: 'editor.close', separated: true },
      { command: 'editor.closeOthers' },
      { command: 'editor.closeAll' },
      { command: 'view.settings', label: 'Settings', separated: true },
    ],
  },
  {
    id: 'edit',
    label: 'Edit',
    mnemonic: 'E',
    entries: [
      { command: 'edit.undo', chord: 'Mod+Z' },
      { command: 'edit.redo', chord: isMac ? 'Mod+Shift+Z' : 'Mod+Y' },
      { command: 'edit.cut', chord: 'Mod+X', separated: true },
      { command: 'edit.copy', chord: 'Mod+C' },
      { command: 'edit.paste', chord: 'Mod+V' },
      { command: 'edit.find', chord: 'Mod+F', separated: true },
      { command: 'edit.replace', chord: isMac ? 'Mod+Alt+F' : 'Mod+H' },
      { command: 'view.search', label: 'Find in Folder' },
      { command: 'search.replaceInFolder', label: 'Replace in Folder' },
      { command: 'edit.toggleComment', chord: 'Mod+/', separated: true },
      { command: 'edit.selectAll', chord: 'Mod+A' },
    ],
  },
  {
    id: 'view',
    label: 'View',
    mnemonic: 'V',
    entries: [
      { command: 'workbench.palette', label: 'Command Palette…' },
      { command: 'view.explorer', label: 'Files', separated: true },
      { command: 'view.search', label: 'Search' },
      { command: 'view.changes', label: 'Changes' },
      { command: 'view.extensions', label: 'Extensions' },
      { command: 'view.toggleSidebar', label: 'Side Bar', checked: 'sidebar', separated: true },
      { command: 'view.togglePanel', label: 'Panel', checked: 'panel' },
      { command: 'view.assistant', label: 'Assistant', checked: 'assistant' },
      { command: 'terminal.toggle', label: 'Terminal' },
      { command: 'output.toggle', label: 'Output' },
      { command: 'view.focusMode', label: 'Focus Mode', checked: 'focus' },
      { command: 'editor.split', separated: true },
      { command: 'view.breadcrumbs', label: 'Breadcrumbs', checked: 'breadcrumbs' },
      { command: 'view.wordWrap', label: 'Word Wrap', checked: 'wordWrap' },
      { command: 'view.minimap', label: 'Minimap', checked: 'minimap' },
      { command: 'editor.language', separated: true },
      { command: 'theme.select', label: 'Color Theme…', separated: true },
      { command: 'editor.fontBigger', separated: true },
      { command: 'editor.fontSmaller' },
      { command: 'editor.fontReset' },
    ],
  },
  {
    id: 'go',
    label: 'Go',
    mnemonic: 'G',
    entries: [
      { command: 'go.file' },
      { command: 'go.line', chord: 'Ctrl+G' },
      { command: 'editor.next', separated: true },
      { command: 'editor.previous' },
      { command: 'editor.revealInExplorer', separated: true },
    ],
  },
  {
    id: 'terminal',
    label: 'Terminal',
    mnemonic: 'T',
    entries: [
      { command: 'terminal.new' },
      { command: 'terminal.newWithProfile' },
      { command: 'terminal.selectDefault', separated: true },
      { command: 'terminal.kill', separated: true },
    ],
  },
  {
    id: 'help',
    label: 'Help',
    mnemonic: 'H',
    entries: [
      { command: 'workbench.palette', label: 'Show All Commands' },
      { command: 'help.about', separated: true },
    ],
  },
];

/** Menu rows for the registered commands, with availability read at open time. */
export function menuItems(
  menu: MenuDefinition,
  registry: CommandRegistry,
  toggles: (toggle: MenuToggle) => boolean = () => false,
): MenuItem[] {
  return menu.entries.flatMap((entry) => {
    const command = registry.get(entry.command);
    if (!command) return [];
    return [
      {
        id: command.id,
        label: entry.label ?? command.title,
        chord: entry.chord ?? command.keybinding ?? null,
        disabled: !registry.isEnabled(command.id),
        separated: entry.separated ?? false,
        ...(entry.checked ? { checked: toggles(entry.checked) } : {}),
      },
    ];
  });
}
