<script setup lang="ts">
import { computed } from 'vue';
import QuickPick, { type QuickPickItem } from '@/features/command-palette/components/QuickPick.vue';
import { useLayout } from '@/stores/layout';
import { useWorkspace } from '@/stores/workspace';
import { useWorkbench } from '../useWorkbench';

const { openRecent } = useWorkbench();
const layout = useLayout();
const workspace = useWorkspace();

const items = computed<QuickPickItem[]>(() =>
  workspace.recent.map((r) => ({ id: r.path, label: r.name, description: r.path })),
);

function accept(path: string): void {
  layout.recentPickerOpen = false;
  void openRecent(path);
}
</script>

<template>
  <QuickPick
    :items="items"
    label="Open recent folder"
    placeholder="Open a recent folder"
    empty-text="No recent folders"
    @accept="accept"
    @close="layout.recentPickerOpen = false"
  />
</template>
