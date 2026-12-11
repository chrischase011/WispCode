<script setup lang="ts">
/**
 * The wisp line: a straight stroke whose end lifts like the top line of the
 * WispCode mark. Marks the active tab and rail item. Decorative only; the state it
 * shows is always also exposed to assistive technology by its owner.
 *
 * `bar` stretches its straight part to the container width while the lifted tip
 * keeps a fixed size, so the curve reads the same on a narrow or a wide tab.
 */
defineProps<{
  variant?: 'bar' | 'glyph';
}>();
</script>

<template>
  <svg
    v-if="variant === 'glyph'"
    class="wisp-glyph"
    viewBox="0 0 16 16"
    aria-hidden="true"
    focusable="false"
  >
    <path d="M2.5 11.5 H6.5 C10 11.5 10 4.5 13.5 4.5" />
  </svg>
  <span v-else class="wisp-bar" aria-hidden="true">
    <span class="line"></span>
    <svg class="tip" viewBox="0 0 14 8" focusable="false">
      <path d="M0 7 C5 7 6.5 1.5 13 1.5" />
    </svg>
  </span>
</template>

<style scoped lang="scss">
svg {
  display: block;
  fill: none;
  stroke: var(--ember);
  stroke-linecap: round;
  stroke-linejoin: round;
  overflow: visible;
}

.wisp-bar {
  display: flex;
  align-items: flex-end;
  height: 8px;
  pointer-events: none;
}

.line {
  flex: 1;
  min-width: 4px;
  height: 2px;
  background: var(--ember);
  border-radius: 1px 0 0 1px;
}

.tip {
  flex: none;
  width: 14px;
  height: 8px;
  stroke-width: 2px;
}

.wisp-glyph {
  width: 16px;
  height: 16px;
  stroke-width: 2px;
}
</style>
