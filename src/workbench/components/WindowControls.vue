<script setup lang="ts">
import { getCurrentWindow } from '@tauri-apps/api/window';
import { onBeforeUnmount, onMounted, ref } from 'vue';

const maximized = ref(false);
const appWindow = getCurrentWindow();
let unlisten: (() => void) | null = null;
let disposed = false;

async function sync(): Promise<void> {
  maximized.value = await appWindow.isMaximized().catch(() => false);
}

onMounted(async () => {
  await sync();
  const stop = await appWindow.onResized(() => { void sync(); });
  if (disposed) stop();
  else unlisten = stop;
});

onBeforeUnmount(() => {
  disposed = true;
  unlisten?.();
});
</script>

<template>
  <div class="controls">
    <button type="button" class="control" aria-label="Minimize" title="Minimize" tabindex="-1" @click="appWindow.minimize()">
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 5.5h10" /></svg>
    </button>
    <button
      type="button"
      class="control"
      :aria-label="maximized ? 'Restore' : 'Maximize'"
      :title="maximized ? 'Restore' : 'Maximize'"
      tabindex="-1"
      @click="appWindow.toggleMaximize()"
    >
      <svg v-if="maximized" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
        <path d="M2.5 2.5V.5h7v7h-2M.5 2.5h7v7h-7z" />
      </svg>
      <svg v-else width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M.5.5h9v9h-9z" /></svg>
    </button>
    <!-- close() raises the close request, so unsaved work is still asked about. -->
    <button type="button" class="control close" aria-label="Close" title="Close" tabindex="-1" @click="appWindow.close()">
      <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M.5.5l9 9M9.5.5l-9 9" /></svg>
    </button>
  </div>
</template>

<style scoped lang="scss">
.controls {
  display: flex;
  align-self: stretch;
}

.control {
  display: grid;
  place-items: center;
  width: 46px;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ink-muted);
  transition: background-color var(--duration) var(--ease-out), color var(--duration) var(--ease-out);

  svg {
    fill: none;
    stroke: currentColor;
    stroke-width: 1;
    shape-rendering: crispEdges;
  }

  &:hover {
    background: var(--ground-active);
    color: var(--ink);
  }

  &.close:hover {
    background: var(--window-close);
    color: var(--window-close-ink);
  }
}
</style>
