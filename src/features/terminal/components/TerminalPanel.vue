<script setup lang="ts">
import { useTerminals } from '@/stores/terminals';
import { terminalPanelId, terminalTabId } from '../ids';
import TerminalView from './TerminalView.vue';

const terminals = useTerminals();
</script>

<template>
  <div class="terminals">
    <div
      v-for="tab in terminals.tabs"
      v-show="tab.key === terminals.activeKey"
      :id="terminalPanelId(tab.key)"
      :key="tab.key"
      class="pane"
      role="tabpanel"
      :aria-labelledby="terminalTabId(tab.key)"
    >
      <TerminalView :session-key="tab.key" />
    </div>
    <div v-if="terminals.tabs.length === 0" class="empty">
      <p>No terminal is running.</p>
      <button type="button" class="btn" @click="terminals.create()">New Terminal</button>
    </div>
  </div>
</template>

<style scoped lang="scss">
.terminals {
  position: absolute;
  inset: 0;
}

.pane {
  position: absolute;
  inset: 0;
}

.empty {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-3);
  color: var(--ink-muted);

  p {
    margin: 0;
  }
}
</style>
