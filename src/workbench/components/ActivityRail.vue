<script setup lang="ts">
import { Files, Settings2 } from 'lucide-vue-next';
import { computed } from 'vue';
import WispStroke from '@/components/ui/WispStroke.vue';
import { commands } from '@/services/commands';
import { formatChord } from '@/services/keybindings';
import { useLayout, type SidebarView } from '@/stores/layout';

const layout = useLayout();

const items = computed<{ view: SidebarView; label: string; icon: typeof Files; command: string }[]>(() => [
  { view: 'explorer', label: 'Explorer', icon: Files, command: 'view.explorer' },
  { view: 'settings', label: 'Settings', icon: Settings2, command: 'view.settings' },
]);

function shortcut(commandId: string): string {
  const chord = commands.get(commandId)?.chord;
  return chord ? ` (${formatChord(chord).join('+')})` : '';
}

function isActive(view: SidebarView): boolean {
  const current = layout.view === 'themeEditor' ? 'settings' : layout.view;
  return layout.sidebarVisible && current === view;
}
</script>

<template>
  <nav class="rail" aria-label="Views">
    <button
      v-for="item in items"
      :key="item.view"
      type="button"
      class="rail-item"
      :class="{ 'is-active': isActive(item.view), 'is-end': item.view === 'settings' }"
      :aria-pressed="isActive(item.view)"
      :title="item.label + shortcut(item.command)"
      @click="layout.toggleView(item.view)"
    >
      <component :is="item.icon" :size="20" :stroke-width="1.5" aria-hidden="true" />
      <span class="visually-hidden">{{ item.label }}</span>
      <WispStroke v-if="isActive(item.view)" class="marker" />
    </button>
  </nav>
</template>

<style scoped lang="scss">
:global([data-contrast='high']) .rail {
  border-right: 1px solid var(--line);
}

.rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-1);
  width: var(--rail-width);
  padding: var(--space-2) 0;
  background: var(--ground-rail);
}

.rail-item {
  position: relative;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--ink-muted);
  transition: color var(--duration) var(--ease-out), background-color var(--duration) var(--ease-out);
}

.rail-item:hover {
  color: var(--ink);
  background: var(--ground-hover);
}

.rail-item.is-active {
  color: var(--ink);
}

.rail-item.is-end {
  margin-top: auto;
}

.marker {
  position: absolute;
  left: 8px;
  right: 8px;
  bottom: 1px;
}

.rail-item:focus-visible {
  outline-offset: -2px;
}
</style>
