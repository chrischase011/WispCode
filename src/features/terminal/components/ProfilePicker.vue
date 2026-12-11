<script setup lang="ts">
import { computed, onMounted } from 'vue';
import QuickPick, { type QuickPickItem } from '@/features/command-palette/components/QuickPick.vue';
import { useLayout } from '@/stores/layout';
import { useSettings } from '@/stores/settings';
import { useTerminals } from '@/stores/terminals';

const AUTOMATIC = 'automatic';
const layout = useLayout();
const settings = useSettings();
const terminals = useTerminals();
const mode = computed(() => layout.profilePicker ?? 'launch');

onMounted(() => {
  void terminals.loadProfiles();
});

const items = computed<QuickPickItem[]>(() => {
  const profiles = terminals.profiles.map((p) => ({ id: p.id, label: p.name, description: p.path }));
  if (mode.value === 'launch') return profiles;
  return [{ id: AUTOMATIC, label: 'Automatic', description: 'The first shell found on this computer' }, ...profiles];
});

function accept(id: string): void {
  const launchNow = mode.value === 'launch';
  layout.profilePicker = null;
  if (launchNow) void terminals.create(id);
  else settings.update('terminal.defaultProfile', id === AUTOMATIC ? '' : id);
}
</script>

<template>
  <QuickPick
    :items="items"
    :label="mode === 'launch' ? 'New terminal with profile' : 'Select default terminal profile'"
    :placeholder="mode === 'launch' ? 'Choose a shell for the new terminal' : 'Choose the shell new terminals use'"
    :empty-text="terminals.profilesLoading ? 'Looking for installed shells…' : 'No shells found'"
    :initial-id="mode === 'default' ? settings.values['terminal.defaultProfile'] || AUTOMATIC : undefined"
    @accept="accept"
    @close="layout.profilePicker = null"
  />
</template>
