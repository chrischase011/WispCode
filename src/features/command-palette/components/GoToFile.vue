<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { baseName, parentPath } from '@/features/explorer/tree';
import { useDocuments } from '@/stores/documents';
import { useLayout } from '@/stores/layout';
import { useSearch } from '@/stores/search';
import QuickPick, { type QuickPickItem } from './QuickPick.vue';

const layout = useLayout();
const documents = useDocuments();
const search = useSearch();
const paths = ref<string[] | null>(null);
const failed = ref(false);
const truncated = ref(false);

const items = computed<QuickPickItem[]>(() => {
  // Open files come first so switching between them is one keystroke away.
  const open = documents.docs.map((d) => d.path);
  const rest = (paths.value ?? []).filter((p) => !open.includes(p));
  return [...open, ...rest].map((path) => ({ id: path, label: baseName(path), description: parentPath(path), filterText: path }));
});

const emptyText = computed(() => {
  if (failed.value) return 'The file list could not be read.';
  if (paths.value === null) return 'Listing files…';
  return 'No matching files';
});

function accept(path: string): void {
  layout.quickOpenOpen = false;
  void documents.open(path);
}

onMounted(async () => {
  try {
    const list = await search.files();
    paths.value = list.paths;
    truncated.value = list.truncated;
  } catch {
    failed.value = true;
    paths.value = [];
  }
});
</script>

<template>
  <QuickPick
    :items="items"
    label="Go to file"
    :placeholder="truncated ? 'Go to file (only the first 50,000 files are listed)' : 'Go to file'"
    :empty-text="emptyText"
    :limit="200"
    @accept="accept"
    @close="layout.quickOpenOpen = false"
  />
</template>
