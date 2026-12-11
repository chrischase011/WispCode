import { defineStore } from 'pinia';
import { computed, ref, shallowRef } from 'vue';
import { ipc } from '@/services/ipc';
import { useNotices } from '@/stores/notices';
import {
  defaults,
  parseHiddenNames,
  serializeSettings,
  validateSetting,
  validateSettings,
  type SettingKey,
  type Settings,
} from '@/features/settings/schema';
import { applyPalette, palettes, type Palette } from '@/themes/palette';

const SAVE_DELAY_MS = 400;

export const useSettings = defineStore('settings', () => {
  const values = ref<Settings>({ ...defaults });
  const loaded = ref(false);
  let unknownKeys: Record<string, unknown> = {};
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  const systemDark = ref(window.matchMedia('(prefers-color-scheme: dark)').matches);
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (event) => {
    systemDark.value = event.matches;
  });

  const resolvedScheme = computed<'dark' | 'light'>(() => {
    const preference = values.value['workbench.theme'];
    if (preference === 'system') return systemDark.value ? 'dark' : 'light';
    return preference;
  });
  const palette = shallowRef<Palette>(palettes[resolvedScheme.value]);

  const hiddenNames = computed(() => parseHiddenNames(values.value['explorer.hiddenNames']));

  function applyTheme(): void {
    palette.value = palettes[resolvedScheme.value];
    applyPalette(palette.value);
  }

  async function load(): Promise<void> {
    const notices = useNotices();
    try {
      const result = await ipc.settingsLoad();
      const { settings, unknown, rejected } = validateSettings(result.settings);
      values.value = settings;
      unknownKeys = unknown;
      if (result.notice) notices.warning(result.notice);
      if (rejected.length > 0) {
        notices.warning('Some settings had invalid values and were reset.', { detail: rejected.join(', ') });
      }
    } catch (error) {
      notices.error('Settings could not be loaded. Defaults are in use.', {
        detail: error instanceof Error ? error.message : undefined,
      });
    } finally {
      loaded.value = true;
      applyTheme();
    }
  }

  function scheduleSave(): void {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      void flush();
    }, SAVE_DELAY_MS);
  }

  async function flush(): Promise<void> {
    try {
      await ipc.settingsSave(serializeSettings(values.value, unknownKeys));
    } catch (error) {
      useNotices().error('Settings could not be saved.', {
        detail: error instanceof Error ? error.message : undefined,
      });
    }
  }

  /** Updates one setting if the value is valid. Returns false when it was rejected. */
  function update(key: SettingKey, value: unknown): boolean {
    const valid = validateSetting(key, value);
    if (valid === undefined) return false;
    if (values.value[key] === valid) return true;
    values.value = { ...values.value, [key]: valid };
    if (key === 'workbench.theme') applyTheme();
    scheduleSave();
    return true;
  }

  function reset(): void {
    values.value = { ...defaults };
    applyTheme();
    scheduleSave();
  }

  return {
    values,
    loaded,
    resolvedScheme,
    palette,
    hiddenNames,
    load,
    update,
    reset,
    applyTheme,
    flush,
    systemDark,
  };
});
