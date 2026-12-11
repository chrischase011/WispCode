import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import { IpcError, ipc, isDesktop } from '@/services/ipc';
import { useDialog } from '@/stores/dialog';
import { useNotices } from '@/stores/notices';
import { useOutput } from '@/stores/output';
import { parseThemeFile } from '@/themes/format';
import type { Theme } from '@/themes/palette';
import type { ExtensionLanguage, ExtensionManifest, InstalledExtension, InstallPreview } from '@/types/ipc';

/** A language an enabled extension adds, with the extension it comes from. */
export interface ContributedLanguage extends ExtensionLanguage {
  extensionId: string;
  /** Changes when the extension is updated, so its registrations are redone. */
  key: string;
}

export interface ContributedSnippets {
  extensionId: string;
  language: string;
  path: string;
  key: string;
}

export function extensionName(manifest: ExtensionManifest): string {
  return manifest.displayName ?? manifest.name;
}

export function extensionThemeId(extensionId: string, path: string): string {
  return `ext:${extensionId}/${path.replace(/\.json$/, '')}`;
}

/** A short list of what an extension adds, e.g. "2 themes, 1 language". */
export function contributionSummary(manifest: ExtensionManifest): string {
  const { themes, snippets, languages } = manifest.contributes;
  const parts: string[] = [];
  const add = (n: number, one: string, many: string) => {
    if (n > 0) parts.push(`${n} ${n === 1 ? one : many}`);
  };
  add(themes.length, 'theme', 'themes');
  add(languages.length, 'language', 'languages');
  add(snippets.length, 'snippet file', 'snippet files');
  return parts.join(', ');
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Installed declarative extensions and what the enabled ones contribute. */
export const useExtensions = defineStore('extensions', () => {
  const installed = shallowRef<readonly InstalledExtension[]>([]);
  const themes = shallowRef<readonly Theme[]>([]);
  /** Problems found in contributed files, by extension id. */
  const problems = shallowRef<ReadonlyMap<string, readonly string[]>>(new Map());
  const busy = ref(false);

  const usable = computed(() => installed.value.filter((e): e is InstalledExtension & { manifest: ExtensionManifest } => e.enabled && e.manifest !== null));

  const themeOrigins = computed(() => {
    const names = new Map<string, string>();
    for (const ext of usable.value) {
      for (const t of ext.manifest.contributes.themes) names.set(extensionThemeId(ext.id, t.path), extensionName(ext.manifest));
    }
    return names;
  });

  const languages = computed<ContributedLanguage[]>(() =>
    usable.value.flatMap((ext) => ext.manifest.contributes.languages.map((l) => ({ ...l, extensionId: ext.id, key: `${ext.id}@${ext.manifest.version}:${l.id}` }))),
  );

  const snippets = computed<ContributedSnippets[]>(() =>
    usable.value.flatMap((ext) => ext.manifest.contributes.snippets.map((s) => ({ ...s, extensionId: ext.id, key: `${ext.id}@${ext.manifest.version}:${s.path}` }))),
  );

  /** Records a problem with a contributed file so the Extensions view can show it. */
  function report(extensionId: string, text: string): void {
    const next = new Map(problems.value);
    const list = next.get(extensionId) ?? [];
    if (!list.includes(text)) next.set(extensionId, [...list, text]);
    problems.value = next;
    useOutput().warning('Extensions', `${extensionId}: ${text}`);
  }

  /** Reads one contributed JSON file, reporting failures instead of throwing. */
  async function readJson(extensionId: string, path: string): Promise<unknown> {
    try {
      return JSON.parse(await ipc.extensionsRead(extensionId, path)) as unknown;
    } catch (error) {
      report(extensionId, `${path}: ${error instanceof SyntaxError ? `not valid JSON (${error.message})` : message(error)}`);
      return undefined;
    }
  }

  async function loadThemes(): Promise<Theme[]> {
    const loaded = await Promise.all(
      usable.value.flatMap((ext) =>
        ext.manifest.contributes.themes.map(async ({ path }) => {
          const raw = await readJson(ext.id, path);
          if (raw === undefined) return null;
          const parsed = parseThemeFile(raw, extensionThemeId(ext.id, path));
          if (!parsed.ok) {
            report(ext.id, `${path}: ${parsed.errors.join(' ')}`);
            return null;
          }
          for (const warning of parsed.warnings) report(ext.id, `${path}: ${warning}`);
          return { ...parsed.theme, source: 'extension' } satisfies Theme;
        }),
      ),
    );
    return loaded.filter((t) => t !== null).sort((a, b) => a.name.localeCompare(b.name));
  }

  async function load(): Promise<void> {
    if (!isDesktop()) return;
    try {
      installed.value = await ipc.extensionsList();
      problems.value = new Map();
      themes.value = await loadThemes();
    } catch (error) {
      useNotices().error('Your extensions could not be read.', { detail: message(error) });
    }
  }

  async function confirmInstall(preview: InstallPreview): Promise<boolean> {
    const { manifest } = preview;
    const name = extensionName(manifest);
    const update = preview.installedVersion === null ? '' : ` This replaces version ${preview.installedVersion}.`;
    const choice = await useDialog().ask({
      title: `Install ${name} ${manifest.version}?`,
      message: `From ${manifest.publisher}. Adds ${contributionSummary(manifest)}.${update}`,
      detail: `${manifest.description ? `${manifest.description}\n\n` : ''}Extensions add data only and never run code. ${preview.files} ${preview.files === 1 ? 'file' : 'files'} will be copied into WispCode's extensions folder.`,
      buttons: [
        { id: 'install', label: preview.installedVersion === null ? 'Install' : 'Update', kind: 'primary' },
        { id: 'cancel', label: 'Cancel' },
      ],
      cancelId: 'cancel',
    });
    return choice === 'install';
  }

  /** Asks for an extension folder, shows what it adds, and installs it on confirmation. */
  async function install(): Promise<void> {
    if (!isDesktop() || busy.value) return;
    busy.value = true;
    const notices = useNotices();
    try {
      const preview = await ipc.extensionsPick();
      if (!preview || !(await confirmInstall(preview))) return;
      await ipc.extensionsInstall(preview.token);
      await load();
      notices.success(`Installed ${extensionName(preview.manifest)} ${preview.manifest.version}.`);
    } catch (error) {
      const invalid = error instanceof IpcError && error.kind === 'invalidExtension';
      notices.error(invalid ? 'That folder is not an extension WispCode can install.' : 'The extension could not be installed.', { detail: message(error) });
    } finally {
      busy.value = false;
    }
  }

  async function uninstall(extension: InstalledExtension): Promise<void> {
    if (busy.value) return;
    const name = extension.manifest ? extensionName(extension.manifest) : extension.id;
    const choice = await useDialog().ask({
      title: `Uninstall ${name}?`,
      message: 'Its themes, languages and snippets are removed. Files you opened with its languages keep their content.',
      buttons: [
        { id: 'uninstall', label: 'Uninstall', kind: 'danger' },
        { id: 'cancel', label: 'Cancel' },
      ],
      cancelId: 'cancel',
    });
    if (choice !== 'uninstall') return;
    busy.value = true;
    try {
      await ipc.extensionsUninstall(extension.id);
      await load();
    } catch (error) {
      useNotices().error(`Could not uninstall ${name}.`, { detail: message(error) });
    } finally {
      busy.value = false;
    }
  }

  async function setEnabled(extension: InstalledExtension, enabled: boolean): Promise<void> {
    if (busy.value) return;
    busy.value = true;
    try {
      await ipc.extensionsSetEnabled(extension.id, enabled);
      await load();
    } catch (error) {
      useNotices().error(`Could not ${enabled ? 'enable' : 'disable'} the extension.`, { detail: message(error) });
    } finally {
      busy.value = false;
    }
  }

  return { installed, themes, problems, busy, themeOrigins, languages, snippets, report, readJson, load, install, uninstall, setEnabled };
});
