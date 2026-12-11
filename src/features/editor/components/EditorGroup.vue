<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue';
import { useDocuments } from '@/stores/documents';
import { useLayout } from '@/stores/layout';
import Breadcrumbs from './Breadcrumbs.vue';
import DiskBanner from './DiskBanner.vue';
import TabStrip from './TabStrip.vue';

// Monaco loads only when the first file is opened.
const EditorHost = defineAsyncComponent(() => import('./EditorHost.vue'));

const props = defineProps<{ groupId: number; index: number; count: number }>();
const documents = useDocuments();
const layout = useLayout();

const group = computed(() => documents.group(props.groupId));
const activePath = computed(() => group.value?.active ?? null);
const activeName = computed(() => (activePath.value ? documents.find(activePath.value)?.name : undefined));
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
    <Breadcrumbs v-if="layout.breadcrumbs && activePath && !layout.focusMode" :path="activePath" />
    <DiskBanner :path="activePath" />
    <div :id="`editor-panel-${groupId}`" class="panel" role="tabpanel" :aria-label="activeName ?? label">
      <EditorHost :group-id="groupId" />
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
