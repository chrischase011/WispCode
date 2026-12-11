<script setup lang="ts">
import { Lock, TriangleAlert, FileX, Gauge } from 'lucide-vue-next';
import { computed } from 'vue';
import { useDocuments } from '@/stores/documents';

const documents = useDocuments();

/** One line under the tabs when the active file needs the person's attention. */
const banner = computed(() => {
  const doc = documents.active;
  if (!doc) return null;
  if (doc.disk === 'changed') {
    return { kind: 'warning', icon: TriangleAlert, text: 'This file changed on disk. Your unsaved changes are still here.', actions: ['reload', 'keep'] as const };
  }
  if (doc.disk === 'deleted') {
    return { kind: 'error', icon: FileX, text: 'This file was deleted on disk. Save to recreate it.', actions: [] as const };
  }
  if (doc.readonly) {
    return { kind: 'info', icon: Lock, text: 'This file is read-only on disk. You can read it here but not save changes.', actions: [] as const };
  }
  if (doc.large) {
    return { kind: 'info', icon: Gauge, text: 'Large file: folding, minimap and some highlighting are off to keep editing fast.', actions: [] as const };
  }
  return null;
});
</script>

<template>
  <div v-if="banner && documents.active" class="banner" :class="`banner--${banner.kind}`" role="status">
    <component :is="banner.icon" class="icon" :size="14" :stroke-width="1.75" aria-hidden="true" />
    <span class="text">{{ banner.text }}</span>
    <template v-for="action in banner.actions" :key="action">
      <button v-if="action === 'reload'" type="button" class="btn" @click="documents.reload(documents.active.path)">
        Reload from disk
      </button>
      <button v-else type="button" class="btn" @click="documents.keepMine(documents.active.path)">Keep my version</button>
    </template>
  </div>
</template>

<style scoped lang="scss">
.banner {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 32px;
  padding: 2px var(--space-3);
  font-size: var(--text-sm);
  color: var(--ink);
  background: var(--ground-editor);
  border-bottom: 1px solid var(--line);
}

.text {
  flex: 1;
}

.btn {
  height: 24px;
  font-size: var(--text-sm);
}

.banner--warning .icon {
  color: var(--ochre);
}

.banner--error .icon {
  color: var(--rose);
}

.banner--info .icon {
  color: var(--ink-muted);
}
</style>
