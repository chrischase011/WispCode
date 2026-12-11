<script setup lang="ts">
import { computed } from 'vue';
import { formatChord, parseKeybinding } from '@/services/keybindings';

const props = defineProps<{
  /** A canonical chord (`Ctrl+Shift+P`) or a binding in `Mod+…` notation. */
  chord: string;
}>();

const keys = computed(() => {
  const canonical = props.chord.includes('Mod') ? parseKeybinding(props.chord) : props.chord;
  return formatChord(canonical);
});
</script>

<template>
  <span class="chord" :aria-label="keys.join(' ')">
    <kbd v-for="(key, i) in keys" :key="i" aria-hidden="true">{{ key }}</kbd>
  </span>
</template>

<style scoped lang="scss">
.chord {
  display: inline-flex;
  gap: 3px;
}
</style>
