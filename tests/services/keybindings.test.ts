import { describe, expect, it } from 'vitest';
import { eventToChord, formatChord, parseKeybinding } from '@/services/keybindings';

const key = (k: string, code: string, mods: Partial<Record<'ctrlKey' | 'altKey' | 'shiftKey' | 'metaKey', boolean>> = {}) => ({
  key: k,
  code,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...mods,
});

describe('parseKeybinding', () => {
  it('maps Mod per platform', () => {
    expect(parseKeybinding('Mod+Shift+P', false)).toBe('Ctrl+Shift+P');
    expect(parseKeybinding('Mod+Shift+P', true)).toBe('Shift+Meta+P');
  });

  it('orders modifiers canonically and normalizes keys', () => {
    expect(parseKeybinding('shift+ctrl+tab', false)).toBe('Ctrl+Shift+Tab');
    expect(parseKeybinding('Mod+,', false)).toBe('Ctrl+,');
    expect(parseKeybinding('Mod+PageDown', false)).toBe('Ctrl+PageDown');
  });

  it('rejects unknown modifiers', () => {
    expect(() => parseKeybinding('Hyper+K', false)).toThrow();
  });
});

describe('eventToChord', () => {
  it('uses physical codes for letters', () => {
    expect(eventToChord(key('P', 'KeyP', { ctrlKey: true, shiftKey: true }))).toBe('Ctrl+Shift+P');
    expect(eventToChord(key('π', 'KeyP', { altKey: true }))).toBe('Alt+P');
  });

  it('ignores bare modifiers', () => {
    expect(eventToChord(key('Shift', 'ShiftLeft', { shiftKey: true }))).toBeNull();
  });

  it('matches a parsed binding', () => {
    expect(eventToChord(key(',', 'Comma', { ctrlKey: true }))).toBe(parseKeybinding('Mod+,', false));
    expect(eventToChord(key('s', 'KeyS', { ctrlKey: true }))).toBe(parseKeybinding('Mod+S', false));
  });

  it('keeps the backquote key when Shift turns it into a tilde', () => {
    expect(eventToChord(key('`', 'Backquote', { ctrlKey: true }))).toBe(parseKeybinding('Ctrl+`', false));
    expect(eventToChord(key('~', 'Backquote', { ctrlKey: true, shiftKey: true }))).toBe(parseKeybinding('Ctrl+Shift+`', false));
  });

  it('reads the backslash key by its code', () => {
    expect(eventToChord(key('|', 'Backslash', { ctrlKey: true, shiftKey: true }))).toBe(parseKeybinding('Ctrl+Shift+\\', false));
  });
});

describe('formatChord', () => {
  it('uses platform conventions', () => {
    expect(formatChord('Ctrl+Shift+P', false)).toEqual(['Ctrl', 'Shift', 'P']);
    expect(formatChord('Shift+Meta+P', true)).toEqual(['⇧', '⌘', 'P']);
  });
});
