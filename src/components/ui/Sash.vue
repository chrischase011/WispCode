<script setup lang="ts">
/** Resize handle: drag, arrow keys, or double-click for the default size. `horizontal` resizes a panel below it; `edge="start"` one to its right. */
const props = withDefaults(
  defineProps<{
    value: number;
    min: number;
    max: number;
    defaultValue: number;
    label: string;
    orientation?: 'vertical' | 'horizontal';
    edge?: 'end' | 'start';
  }>(),
  { orientation: 'vertical', edge: 'end' },
);

const emit = defineEmits<{ resize: [value: number] }>();

let start = 0;
const horizontal = () => props.orientation === 'horizontal';
// A panel below the handle grows as the pointer moves up.
const offset = (event: PointerEvent) => {
  if (horizontal()) return start - event.clientY;
  return props.edge === 'start' ? start - event.clientX : event.clientX - start;
};
let startValue = 0;

function onPointerDown(event: PointerEvent): void {
  if (event.button !== 0) return;
  const handle = event.currentTarget as HTMLElement;
  handle.setPointerCapture(event.pointerId);
  start = horizontal() ? event.clientY : event.clientX;
  startValue = props.value;
  document.body.classList.add(horizontal() ? 'is-resizing-rows' : 'is-resizing');
}

function onPointerMove(event: PointerEvent): void {
  const handle = event.currentTarget as HTMLElement;
  if (!handle.hasPointerCapture(event.pointerId)) return;
  emit('resize', startValue + offset(event));
}

function onPointerUp(event: PointerEvent): void {
  (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
  document.body.classList.remove('is-resizing', 'is-resizing-rows');
}

function onKeyDown(event: KeyboardEvent): void {
  const step = event.shiftKey ? 48 : 12;
  const [less, more] = horizontal() ? ['ArrowDown', 'ArrowUp'] : props.edge === 'start' ? ['ArrowRight', 'ArrowLeft'] : ['ArrowLeft', 'ArrowRight'];
  if (event.key === less) emit('resize', props.value - step);
  else if (event.key === more) emit('resize', props.value + step);
  else if (event.key === 'Home') emit('resize', props.min);
  else if (event.key === 'End') emit('resize', props.max);
  else return;
  event.preventDefault();
}
</script>

<template>
  <div
    class="sash"
    :class="[orientation, { 'at-start': edge === 'start' }]"
    role="separator"
    tabindex="0"
    :aria-orientation="orientation"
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

.sash.at-start {
  right: auto;
  left: -3px;
}

.sash.horizontal {
  top: -3px;
  right: 0;
  bottom: auto;
  left: 0;
  width: auto;
  height: 6px;
  cursor: row-resize;

  &::after {
    inset: 2px 0;
  }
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
:global(body.is-resizing) .sash::after,
:global(body.is-resizing-rows) .sash.horizontal::after {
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

:global(body.is-resizing-rows),
:global(body.is-resizing-rows) * {
  cursor: row-resize !important;
}
</style>
