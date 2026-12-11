import { defineStore } from 'pinia';
import { computed, shallowRef } from 'vue';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { ipc, isDesktop, IpcError } from '@/services/ipc';
import { useExtensions } from '@/stores/extensions';
import { useNotices } from '@/stores/notices';
import { builtinThemes } from '@/themes/builtin';
import { parseThemeFile, toThemeFile } from '@/themes/format';
import type { Theme } from '@/themes/palette';
import type { ThemeFileEntry } from '@/types/ipc';

export interface BrokenTheme {
  id: string;
  fileName: string;
  errors: string[];
}

export interface LoadedThemes {
  themes: Theme[];
  broken: BrokenTheme[];
  warnings: Map<string, string[]>;
}

export function userThemeId(fileName: string): string {
  return `user:${fileName.replace(/\.json$/i, '')}`;
}

export function readThemeEntries(entries: readonly ThemeFileEntry[]): LoadedThemes {
  const result: LoadedThemes = { themes: [], broken: [], warnings: new Map() };
  for (const entry of entries) {
    const id = userThemeId(entry.fileName);
    const fail = (errors: string[]) => result.broken.push({ id, fileName: entry.fileName, errors });
    if (entry.content === null) {
      fail([entry.error ?? 'The file could not be read.']);
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(entry.content);
    } catch (error) {
      fail([`The file is not valid JSON${error instanceof SyntaxError ? `: ${error.message}` : '.'}`]);
      continue;
    }
    const parsed = parseThemeFile(raw, id);
    if (!parsed.ok) {
      fail(parsed.errors);
      continue;
    }
    result.themes.push(parsed.theme);
    if (parsed.warnings.length > 0) result.warnings.set(id, parsed.warnings);
  }
  return result;
}

/** Built-in plus user themes; broken files are kept so the picker can explain them. */
export const useThemes = defineStore('themes', () => {
  const user = shallowRef<readonly Theme[]>([]);
  const broken = shallowRef<readonly BrokenTheme[]>([]);
  const warnings = shallowRef<ReadonlyMap<string, string[]>>(new Map());
  let unlisten: UnlistenFn | null = null;

  const extensions = useExtensions();
  const all = computed<readonly Theme[]>(() => [...builtinThemes, ...user.value, ...extensions.themes]);

  function find(id: string): Theme | undefined {
    return all.value.find((t) => t.id === id);
  }

  function setUserThemes(themes: readonly Theme[], problems: readonly BrokenTheme[], notes: ReadonlyMap<string, string[]>): void {
    user.value = [...themes].sort((a, b) => a.name.localeCompare(b.name));
    broken.value = problems;
    warnings.value = notes;
  }

  async function load(): Promise<void> {
    if (!isDesktop()) return;
    try {
      const loaded = readThemeEntries(await ipc.themesList());
      setUserThemes(loaded.themes, loaded.broken, loaded.warnings);
    } catch (error) {
      useNotices().error('Your themes folder could not be read.', { detail: error instanceof Error ? error.message : undefined });
    }
  }

  /** Watches the folder for edits once it exists; safe to call repeatedly. */
  async function startWatching(): Promise<void> {
    if (!isDesktop() || unlisten) return;
    try {
      unlisten ??= await listen('themes-changed', () => void load());
      if (!(await ipc.themesWatch())) {
        unlisten();
        unlisten = null;
      }
    } catch (error) {
      useNotices().warning('Theme files will not reload automatically.', { detail: error instanceof Error ? error.message : undefined });
    }
  }

  async function openFolder(): Promise<void> {
    await ipc.themesOpenFolder();
    await startWatching();
  }

  /** Writes a copy of `theme` as a new file and returns its id. */
  async function createFrom(theme: Theme, baseName: string): Promise<string> {
    for (let n = 1; n < 100; n++) {
      const name = n === 1 ? baseName : `${baseName} ${n}`;
      const fileName = `${name}.json`;
      try {
        await ipc.themesSave(fileName, `${JSON.stringify(toThemeFile(theme, name), null, 2)}\n`, true);
      } catch (error) {
        if (error instanceof IpcError && error.kind === 'alreadyExists') continue;
        throw error;
      }
      await load();
      await startWatching();
      return userThemeId(fileName);
    }
    throw new Error('Too many themes share that name.');
  }

  return { builtin: builtinThemes, user, broken, warnings, all, find, setUserThemes, load, startWatching, openFolder, createFrom };
});
