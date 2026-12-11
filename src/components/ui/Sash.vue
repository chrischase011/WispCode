<script setup lang="ts">
/**
 * Vertical resize handle between two regions. Drag with the pointer, or focus it
 * and use the arrow keys; double-click restores the default size.
 */
const props = defineProps<{
  value: number;
  min: number;
  max: number;
  defaultValue: number;
  label: string;
}>();

const emit = defineEmits<{ resize: [value: number] }>();

let startX = 0;
let startValue = 0;

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  const handle = event.currentTarget as HTMLElement;
  handle.setPointerCapture(event.pointerId);
  startX = event.clientX;
  startValue = props.value;
  document.body.classList.add('is-resizing');
}

function onPointerMove(event: PointerEvent): void {
  const handle = event.currentTarget as HTMLElement;
  if (!handle.hasPointerCapture(event.pointerId)) return;
  emit('resize', startValue + event.clientX - startX);
}

function onPointerUp(event: PointerEvent): void {
  (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
  document.body.classList.remove('is-resizing');
}

function onKeyDown(event: KeyboardEvent): void {
  const step = event.shiftKey ? 48 : 12;
  if (event.key === 'ArrowLeft') emit('resize', props.value - step);
  else if (event.key === 'ArrowRight') emit('resize', props.value + step);
  else if (event.key === 'Home') emit('resize', props.min);
  else if (event.key === 'End') emit('resize', props.max);
  else return;
  event.preventDefault();
}
</script>

<template>
  <div
    class="sash"
    role="separator"
    tabindex="0"
    aria-orientation="vertical"
    :aria-label="label"
    :aria-valuenow="value"
    :aria-valuemin="min"
    :aria-valuemax="max"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @dblclick="emit('resize', defaultValue)"
    @keydown="onKeyDown"
  ></div>
</template>

<style scoped lang="scss">
.sash {
  position: absolute;
  top: 0;
  right: -3px;
  bottom: 0;
  width: 6px;
  z-index: 5;
  cursor: col-resize;
  touch-action: none;
}

.sash::after {
  content: '';
  position: absolute;
  inset: 0 2px;
  background: transparent;
  transition: background-color var(--duration) var(--ease-out);
}

.sash:hover::after,
.sash:focus-visible::after,
:global(body.is-resizing) .sash::after {
  background: var(--ember);
  transition-delay: 120ms;
}

.sash:focus-visible {
  outline: none;
}

:global(body.is-resizing) {
  cursor: col-resize;
}

:global(body.is-resizing) * {
  cursor: col-resize !important;
}
</style>
