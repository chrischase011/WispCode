/**
 * User settings. The frontend owns the schema; the backend stores the object
 * as-is in a versioned JSON file. Unknown keys are kept so a setting written by a
 * newer version survives a round trip through this one.
 */

import { isModelName } from '@/features/assistant/models';
import { isBuiltinThemeId } from '@/themes/builtin';

/** `system`, a built-in id, or `user:<file name>`. */
export type ThemePreference = string;

export interface Settings {
  'workbench.theme': ThemePreference;
  'workbench.preferredDarkTheme': string;
  'workbench.preferredLightTheme': string;
  'editor.fontFamily': string;
  'editor.fontSize': number;
  'editor.lineHeight': number;
  'editor.tabSize': number;
  'editor.insertSpaces': boolean;
  'editor.wordWrap': 'off' | 'on';
  'editor.minimap': boolean;
  'editor.renderWhitespace': 'none' | 'selection' | 'all';
  'editor.lineNumbers': 'on' | 'relative' | 'off';
  'editor.languageServers': boolean;
  'files.trimTrailingWhitespace': boolean;
  'files.insertFinalNewline': boolean;
  'files.autoSave': 'off' | 'afterDelay' | 'onFocusChange';
  'files.autoSaveDelay': number;
  'explorer.hiddenNames': string;
  'terminal.shell': string;
  'terminal.defaultProfile': string;
  'terminal.fontSize': number;
  'terminal.scrollback': number;
  'assistant.enabled': boolean;
  'assistant.provider': 'claude' | 'codex';
  /** Empty uses the CLI's own default. */
  'assistant.claudeModel': string;
  'assistant.codexModel': string;
}

export type SettingKey = keyof Settings;

export const DEFAULT_FONT_FAMILY =
  '"Cascadia Mono", "Cascadia Code", "SF Mono", Menlo, Consolas, "DejaVu Sans Mono", "Liberation Mono", monospace';

export const defaults: Settings = {
  'workbench.theme': 'system',
  'workbench.preferredDarkTheme': 'graphite-dark',
  'workbench.preferredLightTheme': 'graphite-light',
  'editor.fontFamily': DEFAULT_FONT_FAMILY,
  'editor.fontSize': 14,
  'editor.lineHeight': 1.55,
  'editor.tabSize': 4,
  'editor.insertSpaces': true,
  'editor.wordWrap': 'off',
  'editor.minimap': false,
  'editor.renderWhitespace': 'selection',
  'editor.lineNumbers': 'on',
  'editor.languageServers': true,
  'files.trimTrailingWhitespace': false,
  'files.insertFinalNewline': false,
  'files.autoSave': 'off',
  'files.autoSaveDelay': 1000,
  'explorer.hiddenNames': '.git, .DS_Store, Thumbs.db',
  'terminal.shell': '',
  'terminal.defaultProfile': '',
  'terminal.fontSize': 13,
  'terminal.scrollback': 5000,
  'assistant.enabled': true,
  'assistant.provider': 'claude',
  'assistant.claudeModel': '',
  'assistant.codexModel': '',
};

type Validator<T> = (value: unknown) => T | undefined;

const oneOf =
  <T extends string>(...options: readonly T[]): Validator<T> =>
  (value) =>
    typeof value === 'string' && (options as readonly string[]).includes(value) ? (value as T) : undefined;

const bool: Validator<boolean> = (value) => (typeof value === 'boolean' ? value : undefined);

const number =
  (min: number, max: number, step?: number): Validator<number> =>
  (value) => {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) return undefined;
    return step ? Math.round(value / step) * step : value;
  };

const text =
  (maxLength: number): Validator<string> =>
  (value) =>
    typeof value === 'string' && value.length <= maxLength ? value : undefined;

const USER_THEME_ID = /^user:[^/\\:*?"<>|]{1,80}$/u;
function hasControlCharacter(value: string): boolean {
  for (let i = 0; i < value.length; i++) if (value.charCodeAt(i) < 0x20) return true;
  return false;
}

const themeId: Validator<string> = (value) => {
  if (typeof value !== 'string') return undefined;
  // 0.1 stored the scheme name.
  if (value === 'dark') return 'graphite-dark';
  if (value === 'light') return 'graphite-light';
  return isBuiltinThemeId(value) || (USER_THEME_ID.test(value) && !hasControlCharacter(value)) ? value : undefined;
};

const modelName: Validator<string> = (value) => (typeof value === 'string' && (value === '' || isModelName(value)) ? value : undefined);

const validators: { [K in SettingKey]: Validator<Settings[K]> } = {
  'workbench.theme': (value) => (value === 'system' ? 'system' : themeId(value)),
  'workbench.preferredDarkTheme': themeId,
  'workbench.preferredLightTheme': themeId,
  'editor.fontFamily': (value) => {
    const v = text(300)(value)?.trim();
    return v ? v : undefined;
  },
  'editor.fontSize': number(8, 40, 1),
  'editor.lineHeight': number(1, 3, 0.05),
  'editor.tabSize': number(1, 8, 1),
  'editor.insertSpaces': bool,
  'editor.wordWrap': oneOf('off', 'on'),
  'editor.minimap': bool,
  'editor.renderWhitespace': oneOf('none', 'selection', 'all'),
  'editor.lineNumbers': oneOf('on', 'relative', 'off'),
  'editor.languageServers': bool,
  'files.trimTrailingWhitespace': bool,
  'files.insertFinalNewline': bool,
  'files.autoSave': oneOf('off', 'afterDelay', 'onFocusChange'),
  'files.autoSaveDelay': number(200, 60000, 100),
  'explorer.hiddenNames': text(2000),
  'terminal.shell': (value) => text(500)(value)?.trim(),
  'terminal.defaultProfile': (value) => (typeof value === 'string' && /^[\w.:-]{0,80}$/.test(value) ? value : undefined),
  'terminal.fontSize': number(8, 40, 1),
  'terminal.scrollback': number(100, 100000, 100),
  'assistant.enabled': bool,
  'assistant.provider': oneOf('claude', 'codex'),
  'assistant.claudeModel': modelName,
  'assistant.codexModel': modelName,
};

export function isSettingKey(key: string): key is SettingKey {
  return key in validators;
}

export function validateSetting<K extends SettingKey>(key: K, value: unknown): Settings[K] | undefined {
  return validators[key](value);
}

export interface ValidationResult {
  settings: Settings;
  /** Keys this version does not know; kept and written back unchanged. */
  unknown: Record<string, unknown>;
  /** Known keys whose stored values were invalid and replaced with defaults. */
  rejected: SettingKey[];
}

export function validateSettings(raw: Record<string, unknown>): ValidationResult {
  const settings: Settings = { ...defaults };
  const unknown: Record<string, unknown> = {};
  const rejected: SettingKey[] = [];
  for (const [key, value] of Object.entries(raw)) {
    if (!isSettingKey(key)) {
      unknown[key] = value;
      continue;
    }
    const valid = validateSetting(key, value);
    if (valid === undefined) rejected.push(key);
    else (settings as unknown as Record<string, unknown>)[key] = valid;
  }
  return { settings, unknown, rejected };
}

/** Only values that differ from the defaults are stored. */
export function serializeSettings(settings: Settings, unknown: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...unknown };
  for (const key of Object.keys(defaults) as SettingKey[]) {
    if (settings[key] !== defaults[key]) out[key] = settings[key];
  }
  return out;
}

export function parseHiddenNames(value: string): Set<string> {
  return new Set(
    value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );
}
