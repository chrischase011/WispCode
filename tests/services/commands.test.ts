import { describe, expect, it, vi } from 'vitest';
import { CommandRegistry } from '@/services/commands';
import { parseKeybinding } from '@/services/keybindings';

function keyEvent(chordSource: string): KeyboardEvent {
  const chord = parseKeybinding(chordSource);
  const parts = chord.split('+');
  const letter = parts.at(-1) ?? '';
  return new KeyboardEvent('keydown', {
    key: letter.toLowerCase(),
    code: `Key${letter}`,
    ctrlKey: parts.includes('Ctrl'),
    shiftKey: parts.includes('Shift'),
    altKey: parts.includes('Alt'),
    metaKey: parts.includes('Meta'),
    cancelable: true,
  });
}

describe('CommandRegistry', () => {
  it('rejects duplicate ids and keybindings', () => {
    const registry = new CommandRegistry();
    registry.register({ id: 'a', title: 'A', category: 'Test', keybinding: 'Mod+K', run: () => undefined });
    expect(() => registry.register({ id: 'a', title: 'A2', category: 'Test', run: () => undefined })).toThrow();
    expect(() =>
      registry.register({ id: 'b', title: 'B', category: 'Test', keybinding: 'Mod+K', run: () => undefined }),
    ).toThrow(/already used/);
  });

  it('runs the bound command and prevents the default action', async () => {
    const registry = new CommandRegistry();
    const run = vi.fn();
    registry.register({ id: 'save', title: 'Save', category: 'File', keybinding: 'Mod+S', run });
    const event = keyEvent('Mod+S');
    expect(registry.handleKeyEvent(event)).toBe(true);
    expect(event.defaultPrevented).toBe(true);
    await Promise.resolve();
    expect(run).toHaveBeenCalledOnce();
  });

  it('skips disabled commands for keys, palette and execute', async () => {
    const registry = new CommandRegistry();
    const run = vi.fn();
    registry.register({ id: 'x', title: 'X', category: 'T', keybinding: 'Mod+J', enabled: () => false, run });
    expect(registry.handleKeyEvent(keyEvent('Mod+J'))).toBe(false);
    expect(registry.available()).toEqual([]);
    expect(await registry.execute('x')).toBe(false);
    expect(run).not.toHaveBeenCalled();
  });

  it('reports errors from commands instead of throwing', async () => {
    const registry = new CommandRegistry();
    const reporter = vi.fn();
    registry.onError(reporter);
    registry.register({
      id: 'boom',
      title: 'Boom',
      category: 'T',
      run: () => {
        throw new Error('nope');
      },
    });
    expect(await registry.execute('boom')).toBe(true);
    expect(reporter).toHaveBeenCalledOnce();
  });

  it('lets only terminal-safe shortcuts through while a terminal has focus', () => {
    const registry = new CommandRegistry();
    const palette = vi.fn();
    const save = vi.fn();
    registry.register({ id: 'palette', title: 'Palette', category: 'View', keybinding: 'Mod+Shift+P', inTerminal: true, run: palette });
    registry.register({ id: 'save', title: 'Save', category: 'File', keybinding: 'Mod+S', run: save });
    const saveKey = keyEvent('Mod+S');
    expect(registry.handleKeyEvent(saveKey, { inTerminal: true })).toBe(false);
    expect(saveKey.defaultPrevented).toBe(false);
    expect(registry.handleKeyEvent(keyEvent('Mod+Shift+P'), { inTerminal: true })).toBe(true);
  });

  it('unregisters', () => {
    const registry = new CommandRegistry();
    const dispose = registry.register({ id: 'a', title: 'A', category: 'T', keybinding: 'Mod+K', run: () => undefined });
    dispose();
    expect(registry.get('a')).toBeUndefined();
    expect(() => registry.register({ id: 'b', title: 'B', category: 'T', keybinding: 'Mod+K', run: () => undefined })).not.toThrow();
  });
});
