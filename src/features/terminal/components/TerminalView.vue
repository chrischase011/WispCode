<script setup lang="ts">
import '@xterm/xterm/css/xterm.css';
import { onMounted, ref } from 'vue';
import { useTerminals } from '@/stores/terminals';

const props = defineProps<{ sessionKey: number }>();
const terminals = useTerminals();
const host = ref<HTMLElement | null>(null);

onMounted(() => {
  const session = terminals.session(props.sessionKey);
  if (!session || !host.value) return;
  void session.start(host.value).then(() => { if (terminals.activeKey === props.sessionKey) session.focus(); });
});
</script>

<template>
  <div ref="host" class="view" />
</template>

<style scoped lang="scss">
.view {
  position: absolute;
  inset: var(--space-2) 0 0 var(--space-3);
}

.view :deep(.xterm) {
  height: 100%;
}

// xterm.css paints the viewport black; rows rarely fill it exactly.
.view :deep(.xterm .xterm-viewport) {
  background-color: var(--ground-editor);
}

.view :deep(.xterm:focus),
.view :deep(.xterm-helper-textarea:focus) {
  outline: none;
}
</style>
