<script setup lang="ts">
import { onMounted, ref } from 'vue';
import QuickPick, { type QuickPickItem } from '@/features/command-palette/components/QuickPick.vue';
import { loadMonaco } from '@/features/editor/loader';
import { useDocuments } from '@/stores/documents';
import { useLayout } from '@/stores/layout';

const layout = useLayout();
const documents = useDocuments();
const items = ref<QuickPickItem[]>([]);
const target = documents.activePath;

function accept(id: string): void {
  layout.languagePickerOpen = false;
  if (target) documents.setLanguage(target, id);
}

onMounted(async () => {
  const { monaco } = await loadMonaco();
  items.value = monaco.languages
    .getLanguages()
    .map((l) => ({ id: l.id, label: l.aliases?.[0] ?? l.id, description: l.extensions?.slice(0, 4).join(' ') ?? '' }))
    .sort((a, b) => a.label.localeCompare(b.label));
});
</script>

<template>
  <QuickPick
    v-if="items.length > 0"
    :items="items"
    label="Change language mode"
    placeholder="Language of this file"
    empty-text="No matching language"
    :initial-id="documents.find(target ?? '')?.languageId"
    @accept="accept"
    @close="layout.languagePickerOpen = false"
  />
</template>
