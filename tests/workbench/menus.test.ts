import { describe, expect, it } from 'vitest';
import { CommandRegistry } from '@/services/commands';
import { MENUS, menuItems, type MenuDefinition } from '@/workbench/menus';

const menu: MenuDefinition = {
  id: 'file',
  label: 'File',
  mnemonic: 'F',
  entries: [
    { command: 'file.save' },
    { command: 'missing' },
    { command: 'edit.undo', label: 'Undo Typing', chord: 'Mod+Z', separated: true },
  ],
};

describe('menuItems', () => {
  it('builds rows from registered commands and skips unknown ones', () => {
    const registry = new CommandRegistry();
    registry.register({ id: 'file.save', title: 'Save', category: 'File', keybinding: 'Mod+S', run: () => undefined });
    registry.register({ id: 'edit.undo', title: 'Undo', category: 'Edit', enabled: () => false, run: () => undefined });
    expect(menuItems(menu, registry)).toEqual([
      { id: 'file.save', label: 'Save', chord: 'Mod+S', disabled: false, separated: false },
      { id: 'edit.undo', label: 'Undo Typing', chord: 'Mod+Z', disabled: true, separated: true },
    ]);
  });

  it('reports on/off state for toggle entries', () => {
    const registry = new CommandRegistry();
    registry.register({ id: 'view.wordWrap', title: 'Toggle Word Wrap', category: 'View', run: () => undefined });
    const toggles: MenuDefinition = { id: 'view', label: 'View', mnemonic: 'V', entries: [{ command: 'view.wordWrap', label: 'Word Wrap', checked: 'wordWrap' }] };
    expect(menuItems(toggles, registry, (t) => t === 'wordWrap')[0]?.checked).toBe(true);
    expect(menuItems({ ...toggles, entries: [{ command: 'view.wordWrap' }] }, registry)[0]).not.toHaveProperty('checked');
  });

  it('gives every menu a unique mnemonic', () => {
    const letters = MENUS.map((m) => m.mnemonic);
    expect(new Set(letters).size).toBe(letters.length);
    for (const m of MENUS) expect(m.label.startsWith(m.mnemonic)).toBe(true);
  });
});
