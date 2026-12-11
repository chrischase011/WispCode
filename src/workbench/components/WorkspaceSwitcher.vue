<script setup lang="ts">
import { ChevronDown, GitBranch } from 'lucide-vue-next';
import { computed, ref } from 'vue';
import ContextMenu, { type MenuItem } from '@/components/ui/ContextMenu.vue';
import { commands } from '@/services/commands';
import { useGit } from '@/stores/git';
import { useWorkspace } from '@/stores/workspace';
import { useWorkbench } from '../useWorkbench';

const workspace = useWorkspace();
const git = useGit();
const { openRecent } = useWorkbench();
const menu = ref<{ x: number; y: number } | null>(null);

const RECENT = 'recent:';
const MAX_RECENT = 7;

const items = computed<MenuItem[]>(() => {
  const current = workspace.info?.displayPath;
  const recent = workspace.recent.filter((r) => r.path !== current).slice(0, MAX_RECENT);
  const rows: MenuItem[] = recent.map((r) => ({ id: RECENT + r.path, label: r.name }));
  const chord = (id: string) => commands.get(id)?.keybinding ?? null;
  rows.push(
    { id: 'workspace.open', label: 'Open Folder…', chord: chord('workspace.open'), separated: rows.length > 0 },
    { id: 'workspace.openRecent', label: 'More Recent Folders…', disabled: workspace.recent.length === 0 },
    { id: 'workspace.close', label: 'Close Folder', disabled: !workspace.info, separated: true },
  );
  return rows;
});

const title = computed(() => {
  const info = workspace.info;
  if (!info) return 'Open a folder';
  return git.branchLabel ? `${info.displayPath} — ${git.branchLabel}` : info.displayPath;
});

async function toggle(event: MouseEvent): Promise<void> {
  if (menu.value) {
    menu.value = null;
    return;
  }
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  menu.value = { x: rect.left, y: rect.bottom + 2 };
  await workspace.refreshRecent();
}

function onSelect(id: string): void {
  if (id.startsWith(RECENT)) void openRecent(id.slice(RECENT.length));
  else void commands.execute(id);
}
</script>

<template>
  <button
    type="button"
    class="switcher"
    :class="{ 'is-open': menu !== null, 'is-empty': !workspace.info }"
    aria-haspopup="menu"
    :aria-expanded="menu !== null"
    :title="title"
    @mousedown.prevent
    @click="toggle"
  >
    <span class="folder">{{ workspace.info?.name ?? 'Open folder' }}</span>
    <span v-if="workspace.info && git.branchLabel" class="branch">
      <GitBranch :size="12" :stroke-width="1.75" aria-hidden="true" />
      <span class="branch-name">{{ git.branchLabel }}</span>
    </span>
    <ChevronDown class="chevron" :size="12" :stroke-width="1.75" aria-hidden="true" />
  </button>
  <ContextMenu
    v-if="menu"
    :items="items"
    :x="menu.x"
    :y="menu.y"
    label="Folders"
    @select="onSelect"
    @close="menu = null"
  />
</template>

<style scoped lang="scss">
.switcher {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  max-width: 340px;
  height: 26px;
  padding: 0 var(--space-2);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ink);
  transition: background-color var(--duration) var(--ease-out);

  &:hover,
  &.is-open {
    background: var(--ground-hover);
  }

  &.is-open {
    background: var(--ground-active);
  }

  &:focus-visible {
    outline-offset: -2px;
  }
}

.folder {
  overflow: hidden;
  font-size: var(--text-md);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.is-empty .folder {
  font-weight: 400;
  color: var(--ink-muted);
}

.branch {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  color: var(--ink-muted);
  font-size: var(--text-sm);
}

.branch-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chevron {
  flex: none;
  color: var(--ink-muted);
}
</style>
