<script setup lang="ts">
import { computed, onBeforeUnmount } from 'vue';
import QuickPick, { type QuickPickItem } from '@/features/command-palette/components/QuickPick.vue';
import { useLayout } from '@/stores/layout';
import { useExtensions } from '@/stores/extensions';
import { useSettings } from '@/stores/settings';
import { useThemes } from '@/stores/themes';

const layout = useLayout();
const settings = useSettings();
const themes = useThemes();
const extensions = useExtensions();

const items = computed<QuickPickItem[]>(() => [
  { id: 'system', label: 'Match system', description: 'Follows the OS light or dark mode' },
  ...themes.builtin.map((t) => ({ id: t.id, label: t.name, description: 'Built-in' })),
  ...themes.user.map((t) => ({ id: t.id, label: t.name, description: 'Your theme' })),
  ...extensions.themes.map((t) => ({ id: t.id, label: t.name, description: extensions.themeOrigins.get(t.id) ?? 'Extension' })),
]);

function previewOf(id: string) {
  if (id !== 'system') return themes.find(id) ?? null;
  return themes.find(settings.values[settings.systemDark ? 'workbench.preferredDarkTheme' : 'workbench.preferredLightTheme']) ?? null;
}

function onActive(id: string | null): void {
  settings.setPreview(id ? previewOf(id) : null);
}

function accept(id: string): void {
  settings.setPreview(null);
  settings.update('workbench.theme', id);
  layout.themePickerOpen = false;
}

function cancel(): void {
  settings.setPreview(null);
  layout.themePickerOpen = false;
}

onBeforeUnmount(() => {
  settings.setPreview(null);
});
</script>

<template>
  <QuickPick
    :items="items"
    label="Select color theme"
    placeholder="Select a color theme (arrow keys preview, Escape restores)"
    empty-text="No matching themes"
    :initial-id="settings.values['workbench.theme']"
    @active="onActive"
    @accept="accept"
    @close="cancel"
  />
</template>
