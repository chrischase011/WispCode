<script setup lang="ts">
import { ChevronsDownUp, FilePlus, FolderPlus, RefreshCw } from 'lucide-vue-next';
import { commands } from '@/services/commands';
import { useWorkspace } from '@/stores/workspace';
import ExplorerTree from './ExplorerTree.vue';
import KeyChord from '@/components/ui/KeyChord.vue';

const workspace = useWorkspace();
</script>

<template>
  <section class="pane" aria-labelledby="explorer-heading">
    <header class="pane-header">
      <h2 id="explorer-heading" class="title" :title="workspace.info?.displayPath">
        {{ workspace.info?.name ?? 'Explorer' }}
      </h2>
      <div v-if="workspace.info" class="actions">
        <button type="button" class="icon-btn" title="New file (Ctrl+N)" aria-label="New file" @click="commands.execute('file.new')">
          <FilePlus :size="14" :stroke-width="1.75" aria-hidden="true" />
        </button>
        <button type="button" class="icon-btn" title="New folder" aria-label="New folder" @click="commands.execute('file.newFolder')">
          <FolderPlus :size="14" :stroke-width="1.75" aria-hidden="true" />
        </button>
        <button type="button" class="icon-btn" title="Refresh" aria-label="Refresh explorer" @click="commands.execute('explorer.refresh')">
          <RefreshCw :size="14" :stroke-width="1.75" aria-hidden="true" />
        </button>
        <button type="button" class="icon-btn" title="Collapse folders" aria-label="Collapse folders" @click="commands.execute('explorer.collapseAll')">
          <ChevronsDownUp :size="14" :stroke-width="1.75" aria-hidden="true" />
        </button>
      </div>
    </header>

    <ExplorerTree v-if="workspace.info" />

    <div v-else class="empty">
      <p>No folder is open.</p>
      <button type="button" class="btn btn--primary" :disabled="workspace.busy" @click="commands.execute('workspace.open')">
        Open Folder
      </button>
      <p class="hint"><KeyChord chord="Mod+O" /></p>
    </div>
  </section>
</template>

<style scoped lang="scss">
.pane {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.pane-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  height: var(--tab-height);
  padding: 0 var(--space-2) 0 var(--space-3);
  flex: none;
}

.title {
  flex: 1;
  margin: 0;
  overflow: hidden;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--ink);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.actions {
  display: flex;
  gap: 2px;
  opacity: 0;
  transition: opacity var(--duration) var(--ease-out);
}

.pane:hover .actions,
.actions:focus-within {
  opacity: 1;
}

.empty {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-3);
  color: var(--ink-muted);
}

.empty p {
  margin: 0;
}

.hint {
  font-size: var(--text-sm);
}
</style>
