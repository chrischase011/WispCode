<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue';
import { filePathOf, useDocuments } from '@/stores/documents';
import { useLayout } from '@/stores/layout';
import Breadcrumbs from './Breadcrumbs.vue';
import DiskBanner from './DiskBanner.vue';
import TabStrip from './TabStrip.vue';

// Monaco loads only when the first file is opened.
const EditorHost = defineAsyncComponent(() => import('./EditorHost.vue'));
const MarkdownPreview = defineAsyncComponent(() => import('@/features/markdown/components/MarkdownPreview.vue'));
const PdfView = defineAsyncComponent(() => import('@/features/pdf/components/PdfView.vue'));
const DiffView = defineAsyncComponent(() => import('@/features/git/components/DiffView.vue'));

const props = defineProps<{ groupId: number; index: number; count: number }>();
const documents = useDocuments();
const layout = useLayout();

const group = computed(() => documents.group(props.groupId));
const activePath = computed(() => group.value?.active ?? null);
const activeDoc = computed(() => (activePath.value ? documents.find(activePath.value) : undefined));
const activeName = computed(() => activeDoc.value?.name);
const isPdf = computed(() => activeDoc.value?.kind === 'pdf');
const isDiff = computed(() => activeDoc.value?.kind === 'diff');
const isPreview = computed(() => activePath.value !== null && !isPdf.value && !isDiff.value && documents.isPreview(activePath.value, props.groupId));
const label = computed(() => (props.count > 1 ? `Editor group ${props.index + 1}` : 'Editor'));
</script>

<template>
  <section
    class="group"
    :class="{ 'is-focused': documents.activeGroupId === groupId, 'is-split': count > 1 }"
    :aria-label="label"
    @mousedown.capture="documents.focusGroup(groupId)"
  >
    <TabStrip :group-id="groupId" />
    <Breadcrumbs v-if="layout.breadcrumbs && activePath && !layout.focusMode" :path="filePathOf(activePath)" />
    <DiskBanner :path="activePath" />
    <div :id="`editor-panel-${groupId}`" class="panel" role="tabpanel" :aria-label="activeName ?? label">
      <!-- Monaco stays mounted under the other views so its state survives switching back. -->
      <EditorHost v-show="!isPdf && !isPreview && !isDiff" :group-id="groupId" />
      <PdfView v-if="isPdf && activePath" :path="activePath" />
      <DiffView v-else-if="isDiff && activePath" :key="activePath" :path="activePath" />
      <MarkdownPreview v-else-if="isPreview && activePath" :path="activePath" />
    </div>
  </section>
</template>

<style scoped lang="scss">
.group {
  position: relative;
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
</style>
