<script setup lang="ts">
import { Focus, PanelBottom, PanelLeft, PanelRight, Search } from 'lucide-vue-next';
import { computed } from 'vue';
import KeyChord from '@/components/ui/KeyChord.vue';
import WispMark from '@/components/ui/WispMark.vue';
import { commands } from '@/services/commands';
import { isDesktop } from '@/services/ipc';
import { formatChord, isMac } from '@/services/keybindings';
import { useLayout } from '@/stores/layout';
import { useSettings } from '@/stores/settings';
import { useWorkspace } from '@/stores/workspace';
import MenuBar from './MenuBar.vue';
import WindowControls from './WindowControls.vue';
import WorkspaceSwitcher from './WorkspaceSwitcher.vue';

const layout = useLayout();
const workspace = useWorkspace();
const settings = useSettings();
// macOS keeps its own traffic-light buttons in an overlay title bar.
const ownControls = isDesktop() && !isMac;

const quickOpenChord = computed(() => commands.get('go.file')?.keybinding ?? null);

function hint(label: string, id: string): string {
  const chord = commands.get(id)?.chord;
  return chord ? `${label} (${formatChord(chord).join('+')})` : label;
}
</script>

<template>
  <header class="titlebar" :class="{ 'is-mac': isMac && isDesktop(), 'is-focus': layout.focusMode }" data-tauri-drag-region>
    <WispMark class="mark" :size="16" data-tauri-drag-region />
    <WorkspaceSwitcher />
    <span class="divider" aria-hidden="true" data-tauri-drag-region></span>
    <MenuBar v-if="!layout.focusMode" />
    <div class="drag" data-tauri-drag-region></div>

    <button
      v-if="workspace.info"
      type="button"
      class="goto"
      :title="hint('Go to File', 'go.file')"
      @mousedown.prevent
      @click="commands.execute('go.file')"
    >
      <Search :size="13" :stroke-width="1.75" aria-hidden="true" />
      <span class="goto-label">Go to file</span>
      <KeyChord v-if="quickOpenChord" :chord="quickOpenChord" class="goto-chord" />
    </button>

    <div class="toggles" role="group" aria-label="Layout">
      <button
        type="button"
        class="icon-btn"
        :aria-pressed="layout.sidebarVisible && !layout.focusMode"
        :title="hint('Side bar', 'view.toggleSidebar')"
        aria-label="Side bar"
        @click="commands.execute('view.toggleSidebar')"
      >
        <PanelLeft :size="15" :stroke-width="1.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="icon-btn"
        :aria-pressed="layout.panelVisible && !layout.focusMode"
        :title="hint('Panel', 'view.togglePanel')"
        aria-label="Panel"
        @click="commands.execute('view.togglePanel')"
      >
        <PanelBottom :size="15" :stroke-width="1.5" aria-hidden="true" />
      </button>
      <button
        v-if="settings.values['assistant.enabled']"
        type="button"
        class="icon-btn"
        :aria-pressed="layout.assistantVisible && !layout.focusMode"
        :title="hint('Assistant', 'view.assistant')"
        aria-label="Assistant"
        @click="commands.execute('view.assistant')"
      >
        <PanelRight :size="15" :stroke-width="1.5" aria-hidden="true" />
      </button>
      <button
        type="button"
        class="icon-btn"
        :aria-pressed="layout.focusMode"
        :title="hint(layout.focusMode ? 'Leave focus mode' : 'Focus mode', 'view.focusMode')"
        aria-label="Focus mode"
        @click="commands.execute('view.focusMode')"
      >
        <Focus :size="15" :stroke-width="1.5" aria-hidden="true" />
      </button>
    </div>

    <WindowControls v-if="ownControls" />
  </header>
</template>

<style scoped lang="scss">
.titlebar {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  height: var(--titlebar-height);
  flex: none;
  padding-left: var(--space-3);
  background: var(--ground-rail);
  border-bottom: 1px solid var(--line);
  user-select: none;

  &.is-mac {
    // Room for the traffic lights.
    padding-left: 78px;
    padding-right: var(--space-2);
  }
}

.mark {
  flex: none;
  margin-right: var(--space-1);
}

.divider {
  width: 1px;
  height: 16px;
  margin: 0 var(--space-1);
  background: var(--line-strong);
}

.is-focus .divider {
  display: none;
}

.drag {
  flex: 1;
  align-self: stretch;
  min-width: var(--space-6);
}

.goto {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  height: 24px;
  padding: 0 4px 0 var(--space-2);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ink-muted);
  font-size: var(--text-sm);
  transition: background-color var(--duration) var(--ease-out), color var(--duration) var(--ease-out);

  &:hover {
    color: var(--ink);
    background: var(--ground-hover);
  }

  &:focus-visible {
    outline-offset: -2px;
  }
}

.toggles {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 0 var(--space-2) 0 var(--space-1);

  .icon-btn[aria-pressed='true'] {
    color: var(--ink);
  }
}

// Narrow windows keep the shortcut and drop the label.
@media (width < 900px) {
  .goto-label {
    display: none;
  }
}

@media (width < 760px) {
  .goto-chord {
    display: none;
  }
}
</style>
