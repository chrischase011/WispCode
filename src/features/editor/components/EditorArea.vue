<script setup lang="ts">
import { defineAsyncComponent, ref, watch } from 'vue';
import KeyChord from '@/components/ui/KeyChord.vue';
import WelcomeView from '@/workbench/components/WelcomeView.vue';
import { useDocuments } from '@/stores/documents';
import { useWorkspace } from '@/stores/workspace';
import DiskBanner from './DiskBanner.vue';
import TabStrip from './TabStrip.vue';

// Monaco and its host load only when the first file is opened.
const EditorHost = defineAsyncComponent(() => import('./EditorHost.vue'));

const documents = useDocuments();
const workspace = useWorkspace();
const hostWanted = ref(false);

watch(
  () => documents.docs.length,
  (count) => {
    if (count > 0) hostWanted.value = true;
  },
  { immediate: true },
);
</script>

<template>
  <main class="area" aria-label="Editor">
    <template v-if="documents.docs.length > 0">
      <TabStrip />
      <DiskBanner />
    </template>
    <div id="editor-panel" class="panel" role="tabpanel" :aria-label="documents.active?.name ?? 'Editor'">
      <EditorHost v-if="hostWanted" v-show="documents.docs.length > 0" />
      <WelcomeView v-if="!workspace.info && documents.docs.length === 0" />
      <div v-else-if="documents.docs.length === 0" class="idle">
        <p>Choose a file in the explorer to open it.</p>
        <p class="keys">
          <span>All commands <KeyChord chord="Mod+Shift+P" /></span>
          <span>Focus explorer <KeyChord chord="Mod+Shift+E" /></span>
        </p>
      </div>
    </div>
  </main>
</template>

<style scoped lang="scss">
.area {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--ground-editor);
}

.panel {
  position: relative;
  flex: 1;
  min-height: 0;
}

.idle {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: var(--space-3);
  color: var(--ink-muted);
}

.idle p {
  margin: 0;
}

.keys {
  display: flex;
  gap: var(--space-5);
  font-size: var(--text-sm);
}

.keys span {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}
</style>
