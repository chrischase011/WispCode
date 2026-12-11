<script setup lang="ts">
import { ChevronDown, PanelBottomClose, Plus, X } from 'lucide-vue-next';
import { computed, nextTick, ref } from 'vue';
import ContextMenu, { type MenuItem } from '@/components/ui/ContextMenu.vue';
import { useSettings } from '@/stores/settings';
import Sash from '@/components/ui/Sash.vue';
import WispStroke from '@/components/ui/WispStroke.vue';
import { PANEL_DEFAULT, PANEL_MAX, PANEL_MIN, useLayout } from '@/stores/layout';
import { useTerminals, type TerminalTab } from '@/stores/terminals';
import TerminalView from './TerminalView.vue';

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

function tabId(key: number): string {
  return `terminal-tab-${key}`;
}

function panelId(key: number): string {
  return `terminal-panel-${key}`;
}

function stateText(tab: TerminalTab): string | null {
  if (tab.status === 'starting') return 'starting';
  if (tab.status === 'failed') return 'failed';
  if (tab.status === 'exited') return tab.exitCode == null ? 'exited' : `exited ${tab.exitCode}`;
  return null;
}

function focusTab(key: number): void {
  void nextTick(() => { strip.value?.querySelector<HTMLElement>(`#${tabId(key)}`)?.focus(); });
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
  <section class="panel" aria-label="Terminal" :style="{ height: `${layout.panelHeight}px` }">
    <Sash
      orientation="horizontal"
      :value="layout.panelHeight"
      :min="PANEL_MIN"
      :max="PANEL_MAX"
      :default-value="PANEL_DEFAULT"
      label="Resize terminal panel"
      @resize="layout.setPanelHeight"
    />
    <header class="bar">
      <div ref="strip" class="tabs" role="tablist" aria-label="Terminals">
        <div
          v-for="(tab, index) in terminals.tabs"
          :id="tabId(tab.key)"
          :key="tab.key"
          class="tab"
          :class="{ 'is-active': tab.key === terminals.activeKey, 'is-ended': tab.status === 'exited' || tab.status === 'failed' }"
          role="tab"
          :aria-selected="tab.key === terminals.activeKey"
          :aria-controls="panelId(tab.key)"
          :tabindex="tab.key === terminals.activeKey ? 0 : -1"
          @click="terminals.activate(tab.key)"
          @auxclick.prevent="$event.button === 1 && terminals.close(tab.key)"
          @mousedown.middle.prevent
          @keydown="onKeyDown($event, index)"
        >
          <WispStroke v-if="tab.key === terminals.activeKey" class="marker" />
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
            <X :size="13" :stroke-width="1.75" aria-hidden="true" />
          </button>
        </div>
      </div>
      <div class="actions">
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
        <button type="button" class="icon-btn" title="Hide panel (Ctrl+`)" aria-label="Hide terminal panel" @click="layout.panelVisible = false">
          <PanelBottomClose :size="15" :stroke-width="1.75" aria-hidden="true" />
        </button>
      </div>
    </header>
    <div class="body">
      <div
        v-for="tab in terminals.tabs"
        v-show="tab.key === terminals.activeKey"
        :id="panelId(tab.key)"
        :key="tab.key"
        class="pane"
        role="tabpanel"
        :aria-labelledby="tabId(tab.key)"
      >
        <TerminalView :session-key="tab.key" />
      </div>
    </div>
  </section>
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
.panel {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: none;
  min-height: 0;
  max-height: calc(100% - 120px);
  background: var(--ground-editor);
  border-top: 1px solid var(--line);
}

.bar {
  display: flex;
  align-items: stretch;
  height: 30px;
  flex: none;
  padding-right: var(--space-1);
}

.tabs {
  display: flex;
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

.tab {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
  max-width: 200px;
  padding: 0 4px 0 var(--space-3);
  font-size: var(--text-sm);
  color: var(--ink-muted);
  cursor: default;
  transition: color var(--duration) var(--ease-out);

  &:hover,
  &.is-active {
    color: var(--ink);
  }

  &:focus-visible {
    outline-offset: -2px;
    border-radius: 0;
  }
}

.marker {
  position: absolute;
  bottom: 0;
  left: var(--space-2);
  right: var(--space-2);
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
  color: var(--ink-faint);
  white-space: nowrap;
}

.is-ended .name {
  color: var(--ink-faint);
}

.close {
  display: grid;
  place-items: center;
  width: 20px;
  height: 20px;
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

.tab:hover .close,
.tab.is-active .close,
.tab:focus-visible .close {
  opacity: 1;
}

.actions {
  display: flex;
  align-items: center;
  gap: 2px;
}

.body {
  position: relative;
  flex: 1;
  min-height: 0;
}

.pane {
  position: absolute;
  inset: 0;
}
</style>
