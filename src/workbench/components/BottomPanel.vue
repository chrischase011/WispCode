<script setup lang="ts">
import { Ban, CircleAlert, Maximize2, Minimize2, PanelBottomClose } from 'lucide-vue-next';
import { computed, defineAsyncComponent, nextTick, ref, watch } from 'vue';
import Sash from '@/components/ui/Sash.vue';
import WispStroke from '@/components/ui/WispStroke.vue';
import OutputView from '@/features/output/components/OutputView.vue';
import { commands } from '@/services/commands';
import { formatChord } from '@/services/keybindings';
import { PANEL_DEFAULT, PANEL_MAX, PANEL_MIN, useLayout, type PanelView } from '@/stores/layout';
import { OUTPUT_CHANNELS, useOutput } from '@/stores/output';
import { useTerminals } from '@/stores/terminals';

// xterm loads with the first terminal, not with the panel.
const TerminalPanel = defineAsyncComponent(() => import('@/features/terminal/components/TerminalPanel.vue'));
const TerminalTabs = defineAsyncComponent(() => import('@/features/terminal/components/TerminalTabs.vue'));

const layout = useLayout();
const terminals = useTerminals();
const output = useOutput();
const tablist = ref<HTMLElement | null>(null);

const views = computed<{ id: PanelView; label: string; command: string }[]>(() => [
  { id: 'terminal', label: 'Terminal', command: 'terminal.toggle' },
  { id: 'output', label: 'Output', command: 'output.toggle' },
]);

const terminalsWanted = computed(() => terminals.tabs.length > 0 || layout.panelView === 'terminal');

function shortcut(id: string): string {
  const chord = commands.get(id)?.chord;
  return chord ? ` (${formatChord(chord).join('+')})` : '';
}

function select(view: PanelView): void {
  if (view === 'terminal' && terminals.tabs.length > 0 && terminals.activeKey !== null) terminals.activate(terminals.activeKey);
  layout.showPanel(view);
}

function onTabKey(event: KeyboardEvent, index: number): void {
  const list = views.value;
  let next = index;
  if (event.key === 'ArrowRight') next = (index + 1) % list.length;
  else if (event.key === 'ArrowLeft') next = (index - 1 + list.length) % list.length;
  else return;
  event.preventDefault();
  const view = list[next];
  if (!view) return;
  layout.showPanel(view.id);
  void nextTick(() => { tablist.value?.querySelector<HTMLElement>(`[data-view="${view.id}"]`)?.focus(); });
}

watch(
  () => [layout.panelView, output.unseenErrors] as const,
  ([view]) => { if (view === 'output' && layout.panelVisible) output.markSeen(); },
);
</script>

<template>
  <section class="panel" :class="{ 'is-max': layout.panelMaximized }" aria-label="Panel" :style="{ height: layout.panelMaximized ? undefined : `${layout.panelHeight}px` }">
    <Sash
      v-if="!layout.panelMaximized"
      orientation="horizontal"
      :value="layout.panelHeight"
      :min="PANEL_MIN"
      :max="PANEL_MAX"
      :default-value="PANEL_DEFAULT"
      label="Resize panel"
      @resize="layout.setPanelHeight"
    />
    <header class="bar">
      <div ref="tablist" class="views" role="tablist" aria-label="Panel views">
        <button
          v-for="(view, index) in views"
          :key="view.id"
          type="button"
          class="view"
          :class="{ 'is-active': layout.panelView === view.id }"
          role="tab"
          :data-view="view.id"
          :aria-selected="layout.panelView === view.id"
          :aria-controls="`panel-${view.id}`"
          :tabindex="layout.panelView === view.id ? 0 : -1"
          :title="view.label + shortcut(view.command)"
          @click="select(view.id)"
          @keydown="onTabKey($event, index)"
        >
          {{ view.label }}
          <span v-if="view.id === 'output' && output.unseenErrors > 0 && layout.panelView !== 'output'" class="count">
            <CircleAlert :size="12" :stroke-width="1.75" aria-hidden="true" />{{ output.unseenErrors }} {{ output.unseenErrors === 1 ? 'error' : 'errors' }}
          </span>
          <WispStroke v-if="layout.panelView === view.id" class="marker" />
        </button>
      </div>

      <div class="controls">
        <TerminalTabs v-if="layout.panelView === 'terminal' && terminals.tabs.length > 0" />
        <template v-else-if="layout.panelView === 'output'">
          <label class="visually-hidden" for="output-channel">Output channel</label>
          <select id="output-channel" v-model="output.channel" class="channel">
            <option v-for="channel in OUTPUT_CHANNELS" :key="channel" :value="channel">
              {{ channel }} ({{ output.lineCount(channel) }})
            </option>
          </select>
          <button type="button" class="icon-btn" title="Clear output" aria-label="Clear output" @click="output.clear()">
            <Ban :size="14" :stroke-width="1.75" aria-hidden="true" />
          </button>
        </template>
      </div>

      <div class="actions">
        <button
          type="button"
          class="icon-btn"
          :title="layout.panelMaximized ? 'Restore panel size' : 'Maximize panel'"
          :aria-label="layout.panelMaximized ? 'Restore panel size' : 'Maximize panel'"
          :aria-pressed="layout.panelMaximized"
          @click="layout.panelMaximized = !layout.panelMaximized"
        >
          <Minimize2 v-if="layout.panelMaximized" :size="14" :stroke-width="1.75" aria-hidden="true" />
          <Maximize2 v-else :size="14" :stroke-width="1.75" aria-hidden="true" />
        </button>
        <button type="button" class="icon-btn" title="Hide panel" aria-label="Hide panel" @click="layout.hidePanel()">
          <PanelBottomClose :size="15" :stroke-width="1.75" aria-hidden="true" />
        </button>
      </div>
    </header>
    <div class="body">
      <!-- Terminals stay mounted while another view shows, so shells keep running and keep their scrollback. -->
      <div v-if="terminalsWanted" v-show="layout.panelView === 'terminal'" id="panel-terminal" class="slot">
        <TerminalPanel />
      </div>
      <div v-if="layout.panelView === 'output'" id="panel-output" class="slot" role="tabpanel">
        <OutputView />
      </div>
    </div>
  </section>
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

  &.is-max {
    flex: 1;
    max-height: none;
    border-top: 0;
  }
}

.bar {
  display: flex;
  align-items: stretch;
  gap: var(--space-3);
  height: var(--panel-bar-height);
  flex: none;
  padding: 0 var(--space-1) 0 var(--space-2);
}

.views {
  display: flex;
  align-items: stretch;
  flex: none;
}

.view {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 var(--space-2);
  border: 0;
  background: transparent;
  color: var(--ink-muted);
  font-size: var(--text-sm);
  font-weight: 600;
  transition: color var(--duration) var(--ease-out);

  &:hover,
  &.is-active {
    color: var(--ink);
  }

  &:focus-visible {
    outline-offset: -2px;
  }
}

.marker {
  position: absolute;
  bottom: 0;
  left: var(--space-2);
  right: var(--space-2);
}

.count {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  color: var(--ink);
  font-size: var(--text-xs);
  font-weight: 400;
  font-variant-numeric: tabular-nums;

  svg {
    color: var(--rose);
  }
}

.controls {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  flex: 1;
  min-width: 0;
}

.channel {
  height: 22px;
  padding: 0 var(--space-1);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-sm);
  background: var(--ground-editor);
  color: var(--ink);
  font-size: var(--text-sm);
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

.slot {
  position: absolute;
  inset: 0;
}
</style>
