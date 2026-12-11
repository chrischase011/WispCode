/**
 * Keybindings are written as `Mod+Shift+P`, where `Mod` is Cmd on macOS and Ctrl
 * elsewhere. They are normalized to a canonical chord so a keyboard event can be
 * matched with a plain string comparison.
 */

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

const MODIFIER_ORDER = ['Ctrl', 'Alt', 'Shift', 'Meta'] as const;
type Modifier = (typeof MODIFIER_ORDER)[number];

const KEY_ALIASES: Record<string, string> = {
  esc: 'Escape',
  escape: 'Escape',
  enter: 'Enter',
  return: 'Enter',
  space: 'Space',
  ' ': 'Space',
  tab: 'Tab',
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  arrowup: 'ArrowUp',
  arrowdown: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  arrowright: 'ArrowRight',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  home: 'Home',
  end: 'End',
  backspace: 'Backspace',
  delete: 'Delete',
  plus: '=',
  '+': '=',
};

function normalizeKey(key: string): string {
  const alias = KEY_ALIASES[key.toLowerCase()];
  if (alias) return alias;
  if (/^f\d{1,2}$/i.test(key)) return key.toUpperCase();
  return key.length === 1 ? key.toUpperCase() : key;
}

/** Parses `Mod+Shift+P` into a canonical chord such as `Ctrl+Shift+P`. */
export function parseKeybinding(binding: string, mac = isMac): string {
  const parts = binding.split('+').map((p) => p.trim());
  // `Mod++` style bindings: an empty trailing part means the key itself is "+".
  if (binding.endsWith('++')) parts.splice(parts.length - 2, 2, '+');
  const key = parts.pop();
  if (!key) throw new Error(`Invalid keybinding: ${binding}`);
  const mods = new Set<Modifier>();
  for (const raw of parts) {
    const p = raw.toLowerCase();
    if (p === 'mod') mods.add(mac ? 'Meta' : 'Ctrl');
    else if (p === 'ctrl' || p === 'control') mods.add('Ctrl');
    else if (p === 'alt' || p === 'option') mods.add('Alt');
    else if (p === 'shift') mods.add('Shift');
    else if (p === 'meta' || p === 'cmd' || p === 'win') mods.add('Meta');
    else throw new Error(`Unknown modifier "${raw}" in ${binding}`);
  }
  return [...MODIFIER_ORDER.filter((m) => mods.has(m)), normalizeKey(key)].join('+');
}

interface KeyLike {
  key: string;
  code?: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/** Converts a keyboard event into a canonical chord, or `null` for a bare modifier. */
export function eventToChord(event: KeyLike): string | null {
  if (['Control', 'Alt', 'Shift', 'Meta', 'AltGraph'].includes(event.key)) return null;
  // Letters and digits use the physical code so Shift and keyboard layouts do not
  // change the chord (Shift+P gives key "P" but Alt combinations can give "π").
  let key = event.key;
  const code = event.code ?? '';
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit\d$/.test(code)) key = code.slice(5);
  else if (code === 'Equal') key = '=';
  else if (code === 'Minus') key = '-';
  else if (code === 'Comma') key = ',';
  else if (code === 'Backquote') key = '`';
  else if (code === 'Backslash') key = '\\';
  const mods: Modifier[] = [];
  if (event.ctrlKey) mods.push('Ctrl');
  if (event.altKey) mods.push('Alt');
  if (event.shiftKey) mods.push('Shift');
  if (event.metaKey) mods.push('Meta');
  return [...mods, normalizeKey(key)].join('+');
}

const MAC_SYMBOLS: Record<string, string> = {
  Ctrl: '⌃',
  Alt: '⌥',
  Shift: '⇧',
  Meta: '⌘',
};

/** Formats a canonical chord for display, following each platform's convention. */
export function formatChord(chord: string, mac = isMac): string[] {
  return chord.split('+').map((part) => {
    if (mac && part in MAC_SYMBOLS) return MAC_SYMBOLS[part] ?? part;
    if (part === 'Meta') return mac ? '⌘' : 'Win';
    if (part === 'Escape') return 'Esc';
    if (part === 'ArrowUp') return '↑';
    if (part === 'ArrowDown') return '↓';
    if (part === 'PageUp') return 'PgUp';
    if (part === 'PageDown') return 'PgDn';
    return part;
  });
}
