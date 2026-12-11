<script setup lang="ts">
import { nextTick, onMounted, ref, watch } from 'vue';
import { useOutput } from '@/stores/output';

const output = useOutput();
const scroller = ref<HTMLElement | null>(null);
// Follows new lines only while the view is scrolled to the end.
let pinned = true;

const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });

function onScroll(): void {
  const el = scroller.value;
  if (el) pinned = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
}

function toEnd(): void {
  void nextTick(() => {
    const el = scroller.value;
    if (el && pinned) el.scrollTop = el.scrollHeight;
  });
}

watch(() => output.current, toEnd);
watch(() => output.channel, () => { pinned = true; toEnd(); });
onMounted(() => {
  output.markSeen();
  toEnd();
});
</script>

<template>
  <div
    ref="scroller"
    class="log"
    role="log"
    tabindex="0"
    :aria-label="`${output.channel} output`"
    @scroll.passive="onScroll"
  >
    <p v-if="output.current.length === 0" class="empty">Nothing has been logged to {{ output.channel }} in this session.</p>
    <div v-for="line in output.current" :key="line.id" class="line" :class="`is-${line.level}`">
      <time class="at" :datetime="new Date(line.at).toISOString()">{{ time.format(line.at) }}</time>
      <span v-if="line.level !== 'info'" class="level">{{ line.level === 'error' ? 'error' : 'warn' }}</span>
      <span class="text">{{ line.text }}</span>
    </div>
  </div>
</template>

<style scoped lang="scss">
.log {
  position: absolute;
  inset: 0;
  overflow: auto;
  padding: var(--space-2) var(--space-3);
  font-family: var(--font-code);
  font-size: var(--text-sm);
  line-height: 1.55;
  color: var(--ink);
  user-select: text;

  &:focus-visible {
    outline-offset: -2px;
  }
}

.empty {
  margin: 0;
  font-family: var(--font-ui);
  color: var(--ink-muted);
}

.line {
  display: flex;
  gap: var(--space-3);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.at {
  flex: none;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.level {
  flex: none;
  min-width: 5ch;
  font-weight: 600;
}

.is-warning .level {
  color: var(--ochre);
}

.is-error .level {
  color: var(--rose);
}

.text {
  min-width: 0;
}
</style>
