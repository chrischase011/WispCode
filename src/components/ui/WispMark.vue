<script setup lang="ts">
defineProps<{ size?: number }>();
</script>

<template>
  <svg
    class="wisp-mark"
    :width="size ?? 32"
    :height="size ?? 32"
    viewBox="0 0 256 256"
    aria-hidden="true"
    focusable="false"
  >
    <path class="lines" d="M52 200 H204 M52 152 H164" />
    <path class="wisp" d="M52 104 H112 C156 104 164 60 206 56" />
  </svg>
</template>

<style scoped lang="scss">
.wisp-mark {
  display: block;
  fill: none;
  stroke-width: 26;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.lines {
  stroke: var(--ink);
}

.wisp {
  stroke: var(--ember);
}
</style>
