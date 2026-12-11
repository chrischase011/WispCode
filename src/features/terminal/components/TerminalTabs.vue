<script setup lang="ts">
import { ChevronDown, Plus, X } from 'lucide-vue-next';
import { computed, nextTick, ref } from 'vue';
import ContextMenu, { type MenuItem } from '@/components/ui/ContextMenu.vue';
import { useLayout } from '@/stores/layout';
import { useSettings } from '@/stores/settings';
import { useTerminals, type TerminalTab } from '@/stores/terminals';
import { terminalPanelId, terminalTabId } from '../ids';

const terminals = useTerminals();
const layout = useLayout();
const settings = useSettings();
const strip = ref<HTMLElement | null>(null);
const launcher = ref<{ x: number; y: number } | null>(null);

const SET_DEFAULT = '__set-default';
const launcherItems = computed<MenuItem[]>(() => {
  const fallback = terminals.profiles[0]?.id;
  const defaultId = settings.values['terminal.defaultProfile'] || fallback;
  const rows: MenuItem[] = terminals.profiles.map((p) => ({ id: p.id, label: p.name, checked: p.id === defaultId }));
  if (rows.length === 0) rows.push({ id: '__none', label: terminals.profilesLoading ? 'Looking for shells…' : 'No shells found', disabled: true });
  rows.push({ id: SET_DEFAULT, label: 'Select Default Profile…', separated: true });
  return rows;
});

function openLauncher(event: MouseEvent): void {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  launcher.value = { x: rect.right - 220, y: rect.bottom };
  void terminals.loadProfiles();
}

function onLaunch(id: string): void {
  if (id === SET_DEFAULT) layout.profilePicker = 'default';
  else void terminals.create(id);
}

function stateText(tab: TerminalTab): string | null {
  if (tab.status === 'starting') return 'starting';
  if (tab.status === 'failed') return 'failed';
  if (tab.status === 'exited') return tab.exitCode == null ? 'exited' : `exited ${tab.exitCode}`;
  return null;
}

function focusTab(key: number): void {
  void nextTick(() => { strip.value?.querySelector<HTMLElement>(`#${terminalTabId(key)}`)?.focus(); });
}

function onKeyDown(event: KeyboardEvent, index: number): void {
  const list = terminals.tabs;
  let next = index;
  if (event.key === 'ArrowRight') next = (index + 1) % list.length;
  else if (event.key === 'ArrowLeft') next = (index - 1 + list.length) % list.length;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = list.length - 1;
  else if (event.key === 'Delete') {
    const tab = list[index];
    if (tab) terminals.close(tab.key);
    const after = terminals.tabs[Math.min(index, terminals.tabs.length - 1)];
    if (after) focusTab(after.key);
    event.preventDefault();
    return;
  } else if (event.key === 'Enter') {
    const tab = list[index];
    if (tab) terminals.activate(tab.key);
    event.preventDefault();
    return;
  } else return;
  event.preventDefault();
  const tab = list[next];
  if (tab) {
    terminals.activeKey = tab.key;
    focusTab(tab.key);
  }
}
</script>

<template>
  <div class="terminal-tabs">
    <div ref="strip" class="sessions" role="tablist" aria-label="Terminals">
      <div
        v-for="(tab, index) in terminals.tabs"
        :id="terminalTabId(tab.key)"
        :key="tab.key"
        class="session"
        :class="{ 'is-active': tab.key === terminals.activeKey, 'is-ended': tab.status === 'exited' || tab.status === 'failed' }"
        role="tab"
        :aria-selected="tab.key === terminals.activeKey"
        :aria-controls="terminalPanelId(tab.key)"
        :tabindex="tab.key === terminals.activeKey ? 0 : -1"
        @click="terminals.activate(tab.key)"
        @auxclick.prevent="$event.button === 1 && terminals.close(tab.key)"
        @mousedown.middle.prevent
        @keydown="onKeyDown($event, index)"
      >
        <span class="name">{{ tab.title }}</span>
        <span v-if="stateText(tab)" class="state">{{ stateText(tab) }}</span>
        <button
          type="button"
          class="close"
          tabindex="-1"
          :aria-label="`Close ${tab.title}`"
          title="Close terminal"
          @click.stop="terminals.close(tab.key)"
        >
          <X :size="12" :stroke-width="1.75" aria-hidden="true" />
        </button>
      </div>
    </div>
    <button type="button" class="icon-btn" title="New terminal (Ctrl+Shift+`)" aria-label="New terminal" @click="terminals.create()">
      <Plus :size="15" :stroke-width="1.75" aria-hidden="true" />
    </button>
    <button
      type="button"
      class="icon-btn"
      title="Launch a profile or choose the default"
      aria-label="Terminal profiles"
      aria-haspopup="menu"
      :aria-expanded="launcher !== null"
      @click="openLauncher"
    >
      <ChevronDown :size="15" :stroke-width="1.75" aria-hidden="true" />
    </button>
  </div>
  <ContextMenu
    v-if="launcher"
    :items="launcherItems"
    :x="launcher.x"
    :y="launcher.y"
    label="Terminal profiles"
    @select="onLaunch"
    @close="launcher = null"
  />
</template>

<style scoped lang="scss">
.terminal-tabs {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}

.sessions {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

/* Sessions are quiet chips, so they read as a second level under the panel's own tabs. */
.session {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: none;
  max-width: 180px;
  height: 22px;
  padding: 0 2px 0 var(--space-2);
  border-radius: var(--radius-sm);
  color: var(--ink-muted);
  cursor: default;
  transition: color var(--duration) var(--ease-out), background-color var(--duration) var(--ease-out);

  &:hover {
    color: var(--ink);
    background: var(--ground-hover);
  }

  &.is-active {
    color: var(--ink);
    background: var(--ground-active);
  }

  &:focus-visible {
    outline-offset: -2px;
  }
}

.name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-code);
  font-size: var(--text-xs);
}

.state {
  font-size: var(--text-xs);
  color: var(--ink-muted);
  white-space: nowrap;
}

.is-ended .name {
  color: var(--ink-faint);
}

.close {
  display: grid;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ink-muted);
  opacity: 0;
  transition: opacity var(--duration) var(--ease-out);

  &:hover {
    color: var(--ink);
    background: var(--ground-active);
  }
}

.session:hover .close,
.session.is-active .close,
.session:focus-visible .close {
  opacity: 1;
}
</style>
