<script lang="ts">
import { ref } from 'vue';

// Recently run command ids, most recent first; kept for the session across openings.
const recent = ref<string[]>([]);
</script>

<script setup lang="ts">
import { computed, nextTick } from 'vue';
import { commands } from '@/services/commands';
import { useLayout } from '@/stores/layout';
import QuickPick, { type QuickPickItem } from './QuickPick.vue';

const layout = useLayout();

const items = computed<QuickPickItem[]>(() =>
  commands
    .available()
    .map((c) => ({ id: c.id, label: `${c.category}: ${c.title}`, chord: c.chord }))
    .sort((a, b) => {
      const ra = recent.value.indexOf(a.id);
      const rb = recent.value.indexOf(b.id);
      if (ra !== rb) return (ra === -1 ? Infinity : ra) - (rb === -1 ? Infinity : rb);
      return a.label.localeCompare(b.label);
    }),
);

async function run(id: string): Promise<void> {
  recent.value = [id, ...recent.value.filter((r) => r !== id)].slice(0, 8);
  layout.paletteOpen = false;
  await nextTick();
  await commands.execute(id);
}
</script>

<template>
  <QuickPick
    :items="items"
    label="Command palette"
    placeholder="Type a command"
    empty-text="No matching commands"
    @accept="run"
    @close="layout.paletteOpen = false"
  />
</template>
