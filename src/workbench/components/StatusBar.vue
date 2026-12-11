<script setup lang="ts">
import { CircleCheck, FileX, ShieldAlert, TriangleAlert } from 'lucide-vue-next';
import { computed } from 'vue';
import WispStroke from '@/components/ui/WispStroke.vue';
import { commands } from '@/services/commands';
import { useDocuments } from '@/stores/documents';
import { useEditorStatus } from '@/stores/editorStatus';
import { useSettings } from '@/stores/settings';
import { useWorkspace } from '@/stores/workspace';

const workspace = useWorkspace();
const documents = useDocuments();
const status = useEditorStatus();
const settings = useSettings();

const doc = computed(() => documents.active);
const unsaved = computed(() => documents.dirtyDocs.length);
const indentation = computed(() =>
  settings.values['editor.insertSpaces'] ? `Spaces: ${settings.values['editor.tabSize']}` : `Tab size: ${settings.values['editor.tabSize']}`,
);

function toggleEol(): void {
  if (doc.value) documents.setEol(doc.value.path, doc.value.eol === 'lf' ? 'crlf' : 'lf');
}

function toggleBom(): void {
  if (doc.value) documents.setBom(doc.value.path, !doc.value.bom);
}
</script>

<template>
  <footer class="status" aria-label="Status">
    <div class="group">
      <span v-if="workspace.info" class="item folder" :title="workspace.info.displayPath">{{ workspace.info.name }}</span>
      <button
        v-if="workspace.info && !workspace.info.trusted"
        type="button"
        class="item button restricted"
        title="Restricted Mode: language servers and assistants are off. Click to trust this folder."
        @click="commands.execute('workspace.trust')"
      >
        <ShieldAlert :size="13" :stroke-width="1.75" aria-hidden="true" />Restricted
      </button>
      <button v-if="unsaved > 0" type="button" class="item button unsaved" title="Save all (Ctrl+Alt+S)" @click="commands.execute('file.saveAll')">
        <WispStroke variant="glyph" />
        {{ unsaved }} unsaved
      </button>
      <span v-else-if="documents.docs.length > 0" class="item saved">
        <CircleCheck :size="13" :stroke-width="1.75" aria-hidden="true" />Saved
      </span>
    </div>

    <div v-if="doc" class="group">
      <span v-if="doc.disk === 'changed'" class="item warn">
        <TriangleAlert :size="13" :stroke-width="1.75" aria-hidden="true" />Changed on disk
      </span>
      <span v-else-if="doc.disk === 'deleted'" class="item error">
        <FileX :size="13" :stroke-width="1.75" aria-hidden="true" />Deleted on disk
      </span>
      <span class="item" aria-live="off">
        Ln {{ status.line }}, Col {{ status.column }}<template v-if="status.selected"> ({{ status.selected }} selected)</template>
      </span>
      <button type="button" class="item button" title="Indentation settings" @click="commands.execute('view.settings')">
        {{ indentation }}
      </button>
      <button type="button" class="item button" :title="`Line endings: ${doc.eol === 'lf' ? 'LF' : 'CRLF'}. Click to switch.`" @click="toggleEol">
        {{ doc.eol === 'lf' ? 'LF' : 'CRLF' }}
      </button>
      <button type="button" class="item button" :title="doc.bom ? 'Saved with a byte order mark. Click to remove it.' : 'Click to save with a byte order mark.'" @click="toggleBom">
        {{ doc.bom ? 'UTF-8 with BOM' : 'UTF-8' }}
      </button>
      <span class="item">{{ status.languageName }}</span>
    </div>
  </footer>
</template>

<style scoped lang="scss">
.status {
  display: flex;
  justify-content: space-between;
  align-items: stretch;
  height: var(--status-height);
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  color: var(--ink-muted);
  background: var(--ground-rail);
  border-top: 1px solid var(--line);
}

.group {
  display: flex;
  align-items: stretch;
  min-width: 0;
}

.item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 var(--space-2);
  white-space: nowrap;
}

.folder {
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
}

.button {
  border: 0;
  background: transparent;
  color: inherit;
  font-size: inherit;
}

.button:hover {
  background: var(--ground-hover);
  color: var(--ink);
}

.button:focus-visible {
  outline-offset: -2px;
}

.unsaved {
  color: var(--ember-ink);
}

.saved :deep(svg) {
  color: var(--sage);
}

.restricted :deep(svg) {
  color: var(--ochre);
}

.warn :deep(svg) {
  color: var(--ochre);
}

.error :deep(svg) {
  color: var(--rose);
}
</style>
