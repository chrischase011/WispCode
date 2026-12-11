<script setup lang="ts">
import { CircleAlert, FolderInput, LoaderCircle, Trash2 } from 'lucide-vue-next';
import { computed } from 'vue';
import { isDesktop } from '@/services/ipc';
import { contributionSummary, extensionName, useExtensions } from '@/stores/extensions';
import type { InstalledExtension } from '@/types/ipc';

const extensions = useExtensions();
const desktop = isDesktop();

const rows = computed(() =>
  extensions.installed.map((ext) => ({
    ext,
    name: ext.manifest ? extensionName(ext.manifest) : ext.id,
    summary: ext.manifest ? contributionSummary(ext.manifest) : '',
    problems: extensions.problems.get(ext.id) ?? [],
  })),
);

function toggle(ext: InstalledExtension, event: Event): void {
  void extensions.setEnabled(ext, (event.target as HTMLInputElement).checked);
}

</script>

<template>
  <section class="pane" aria-labelledby="extensions-heading">
    <header class="pane-header">
      <h2 id="extensions-heading" class="title">Extensions</h2>
      <button
        type="button"
        class="icon-btn"
        title="Install from folder…"
        aria-label="Install extension from folder"
        :disabled="extensions.busy || !desktop"
        @click="extensions.install()"
      >
        <LoaderCircle v-if="extensions.busy" class="spin" :size="14" :stroke-width="1.75" aria-hidden="true" />
        <FolderInput v-else :size="14" :stroke-width="1.75" aria-hidden="true" />
      </button>
    </header>

    <div v-if="rows.length === 0" class="empty">
      <p class="lead">No extensions installed.</p>
      <p class="note">Extensions add color themes, snippets and languages. They contain data only and never run code.</p>
      <button type="button" class="btn" :disabled="extensions.busy || !desktop" @click="extensions.install()">Install from Folder…</button>
    </div>

    <ul v-else class="list" aria-label="Installed extensions">
      <li v-for="row in rows" :key="row.ext.id" class="item" :class="{ 'is-off': !row.ext.enabled || row.ext.problem }">
        <div class="head">
          <span class="name">{{ row.name }}</span>
          <span v-if="row.ext.manifest" class="version">{{ row.ext.manifest.version }}</span>
          <span v-if="!row.ext.enabled" class="state">Disabled</span>
        </div>
        <p class="meta">
          {{ row.ext.manifest?.publisher ?? row.ext.id }}<template v-if="row.summary"> · {{ row.summary }}</template>
        </p>
        <p v-if="row.ext.manifest?.description" class="description">{{ row.ext.manifest.description }}</p>
        <p v-if="row.ext.problem" class="problem">
          <CircleAlert :size="13" :stroke-width="1.75" aria-hidden="true" /><span>{{ row.ext.problem }}</span>
        </p>
        <ul v-if="row.problems.length > 0 && row.ext.enabled" class="problems" :aria-label="`Problems in ${row.name}`">
          <li v-for="problem in row.problems" :key="problem" class="problem">
            <CircleAlert :size="13" :stroke-width="1.75" aria-hidden="true" /><span>{{ problem }}</span>
          </li>
        </ul>
        <div class="actions">
          <label class="enable" :title="row.ext.manifest?.contributes.languages.length ? 'Languages stay associated with their file names until WispCode restarts.' : undefined">
            <input type="checkbox" :checked="row.ext.enabled" :disabled="extensions.busy || row.ext.problem !== null" @change="toggle(row.ext, $event)" />
            Enabled
          </label>
          <button type="button" class="icon-btn" title="Uninstall" :aria-label="`Uninstall ${row.name}`" :disabled="extensions.busy" @click="extensions.uninstall(row.ext)">
            <Trash2 :size="14" :stroke-width="1.75" aria-hidden="true" />
          </button>
        </div>
      </li>
    </ul>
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
  height: 30px;
  padding: 0 var(--space-2) 0 var(--space-3);
  flex: none;
}

.title {
  flex: 1;
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--ink);
}

.empty {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);

  p {
    margin: 0;
  }
}

.lead {
  color: var(--ink);
}

.note {
  color: var(--ink-muted);
  font-size: var(--text-sm);
}

.list {
  flex: 1;
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow: auto;
  list-style: none;
}

.item {
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--line);

  p {
    margin: 2px 0 0;
  }

  &.is-off .name {
    color: var(--ink-muted);
  }
}

.head {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  min-width: 0;
}

.name {
  overflow: hidden;
  color: var(--ink);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.version,
.state {
  flex: none;
  color: var(--ink-muted);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}

.state {
  margin-left: auto;
}

.meta,
.description {
  color: var(--ink-muted);
  font-size: var(--text-sm);
}

.problems {
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
}

.problem {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  color: var(--ink);
  font-size: var(--text-sm);
  overflow-wrap: anywhere;

  svg {
    flex: none;
    margin-top: 2px;
    color: var(--rose);
  }
}

.actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: var(--space-1);
}

.enable {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--ink-muted);
  font-size: var(--text-sm);
}

.spin {
  animation: spin 900ms linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}
</style>
