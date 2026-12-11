<script setup lang="ts">
import { Blocks, Files, GitCompareArrows, MessagesSquare, Search, Settings2 } from 'lucide-vue-next';
import { computed, nextTick, ref } from 'vue';
import WispStroke from '@/components/ui/WispStroke.vue';
import { commands } from '@/services/commands';
import { formatChord } from '@/services/keybindings';
import { useGit } from '@/stores/git';
import { useLayout, type SidebarView } from '@/stores/layout';
import { useSettings } from '@/stores/settings';

const layout = useLayout();
const git = useGit();
const settings = useSettings();
const strip = ref<HTMLElement | null>(null);

interface NavItem {
  view: SidebarView;
  label: string;
  icon: typeof Files;
  command: string;
}

const items: NavItem[] = [
  { view: 'explorer', label: 'Files', icon: Files, command: 'view.explorer' },
  { view: 'search', label: 'Search', icon: Search, command: 'view.search' },
  { view: 'changes', label: 'Changes', icon: GitCompareArrows, command: 'view.changes' },
  { view: 'extensions', label: 'Extensions', icon: Blocks, command: 'view.extensions' },
];
const assistantItem: NavItem = { view: 'assistant', label: 'Assistant', icon: MessagesSquare, command: 'view.assistant' };
const settingsItem: NavItem = { view: 'settings', label: 'Settings', icon: Settings2, command: 'view.settings' };
const all = computed(() => [...items, ...(settings.values['assistant.enabled'] ? [assistantItem] : []), settingsItem]);

const current = computed<SidebarView>(() => (layout.view === 'themeEditor' ? 'settings' : layout.view));
const changeCount = computed(() => git.repository?.files.length ?? 0);

function hint(item: NavItem): string {
  const chord = commands.get(item.command)?.chord;
  return chord ? `${item.label} (${formatChord(chord).join('+')})` : item.label;
}

function onKeyDown(event: KeyboardEvent, index: number): void {
  const list = all.value;
  let next = index;
  if (event.key === 'ArrowRight') next = (index + 1) % list.length;
  else if (event.key === 'ArrowLeft') next = (index - 1 + list.length) % list.length;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = list.length - 1;
  else return;
  event.preventDefault();
  const item = list[next];
  if (!item) return;
  layout.showView(item.view);
  void nextTick(() => { strip.value?.querySelector<HTMLElement>(`[data-view="${item.view}"]`)?.focus(); });
}
</script>

<template>
  <nav ref="strip" class="nav" role="tablist" aria-label="Side bar views">
    <button
      v-for="(item, index) in all"
      :key="item.view"
      type="button"
      class="item"
      :class="{ 'is-active': current === item.view, 'is-end': item.view === 'settings' }"
      role="tab"
      :data-view="item.view"
      :aria-selected="current === item.view"
      aria-controls="sidebar-view"
      :tabindex="current === item.view ? 0 : -1"
      :title="hint(item)"
      @click="layout.showView(item.view)"
      @keydown="onKeyDown($event, index)"
    >
      <component :is="item.icon" :size="15" :stroke-width="1.5" aria-hidden="true" />
      <!-- Only the active view is named, so every view fits the default width. -->
      <span class="label" :class="{ 'visually-hidden': item.view === 'settings' || current !== item.view }">{{ item.label }}</span>
      <span v-if="item.view === 'changes' && changeCount > 0" class="count">
        {{ changeCount > 999 ? '999+' : changeCount }}<span class="visually-hidden"> changed files</span>
      </span>
      <WispStroke v-if="current === item.view" class="marker" />
    </button>
  </nav>
</template>

<style scoped lang="scss">
.nav {
  display: flex;
  align-items: stretch;
  gap: 2px;
  height: var(--tab-height);
  flex: none;
  padding: 0 var(--space-1);
  border-bottom: 1px solid var(--line);
  container-type: inline-size;
}

.item {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: 0 var(--space-2);
  border: 0;
  background: transparent;
  color: var(--ink-muted);
  font-size: var(--text-sm);
  transition: color var(--duration) var(--ease-out), background-color var(--duration) var(--ease-out);

  &:hover {
    color: var(--ink);
    background: var(--ground-hover);
  }

  &.is-active {
    color: var(--ink);
    font-weight: 600;
  }

  &.is-end {
    margin-left: auto;
  }

  &:focus-visible {
    outline-offset: -2px;
  }

  svg {
    flex: none;
  }
}

.label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.count {
  color: var(--ink-muted);
  font-size: var(--text-xs);
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}

.marker {
  position: absolute;
  bottom: -1px;
  left: var(--space-2);
  right: var(--space-2);
}

// A narrow side bar shows icons only; titles keep the names.
@container (width < 236px) {
  .label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
  }
}
</style>
