<script setup lang="ts">
import { Check } from 'lucide-vue-next';
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import KeyChord from './KeyChord.vue';

export interface MenuItem {
  id: string;
  label: string;
  /** Shortcut shown beside the label, in `Mod+…` or canonical notation. */
  chord?: string | null;
  disabled?: boolean;
  /** Draws a divider above this item. */
  separated?: boolean;
  /** Set for on/off items; shows a check mark when true. */
  checked?: boolean;
}

const props = defineProps<{
  items: readonly MenuItem[];
  /** Viewport position of the pointer or the anchor's corner. */
  x: number;
  y: number;
  label: string;
  /** Where focus goes when the menu closes; defaults to the element focused when it opened. */
  returnFocus?: HTMLElement | null;
}>();

const emit = defineEmits<{
  select: [id: string];
  close: [];
  /** Left or right arrow, so a menu bar can move to the neighbouring menu. */
  sideways: [direction: 1 | -1];
}>();

const menu = ref<HTMLElement | null>(null);
const position = ref({ left: props.x, top: props.y });
const current = ref(-1);
// Focus returns to whatever had it before the menu opened (the tab, usually).
const returnFocus = props.returnFocus !== undefined ? props.returnFocus : document.activeElement instanceof HTMLElement ? document.activeElement : null;

const EDGE = 4;

function enabledIndexes(): number[] {
  return props.items.flatMap((item, i) => (item.disabled ? [] : [i]));
}

function focusItem(index: number): void {
  current.value = index;
  menu.value?.querySelectorAll<HTMLElement>('.item')[index]?.focus();
}

function step(direction: 1 | -1): void {
  const enabled = enabledIndexes();
  if (enabled.length === 0) return;
  const at = enabled.indexOf(current.value);
  const next = at === -1 ? (direction === 1 ? 0 : enabled.length - 1) : (at + direction + enabled.length) % enabled.length;
  focusItem(enabled[next] ?? 0);
}

function close(restoreFocus: boolean): void {
  if (restoreFocus) returnFocus?.focus();
  emit('close');
}

function choose(item: MenuItem): void {
  if (item.disabled) return;
  returnFocus?.focus();
  emit('select', item.id);
  emit('close');
}

function onKeyDown(event: KeyboardEvent): void {
  switch (event.key) {
    case 'ArrowDown':
      step(1);
      break;
    case 'ArrowUp':
      step(-1);
      break;
    case 'Home':
      focusItem(enabledIndexes()[0] ?? 0);
      break;
    case 'End':
      focusItem(enabledIndexes().at(-1) ?? 0);
      break;
    case 'Escape':
      close(true);
      break;
    case 'ArrowLeft':
    case 'ArrowRight':
      emit('sideways', event.key === 'ArrowRight' ? 1 : -1);
      break;
    case 'Tab':
      close(false);
      return;
    default:
      return;
  }
  event.preventDefault();
  event.stopPropagation();
}

function onPointerDownOutside(event: PointerEvent): void {
  if (menu.value && !menu.value.contains(event.target as Node)) close(false);
}

function onBlurWindow(): void {
  close(false);
}

onMounted(() => {
  // Keep the whole menu inside the window, flipping toward the pointer when needed.
  const el = menu.value;
  if (el) {
    const { width, height } = el.getBoundingClientRect();
    const left = props.x + width + EDGE > window.innerWidth ? Math.max(EDGE, props.x - width) : props.x;
    const top = props.y + height + EDGE > window.innerHeight ? Math.max(EDGE, props.y - height) : props.y;
    position.value = { left, top };
  }
  window.addEventListener('pointerdown', onPointerDownOutside, { capture: true });
  window.addEventListener('blur', onBlurWindow);
  window.addEventListener('resize', onBlurWindow);
  void nextTick(() => {
    step(1);
  });
});

onBeforeUnmount(() => {
  window.removeEventListener('pointerdown', onPointerDownOutside, { capture: true });
  window.removeEventListener('blur', onBlurWindow);
  window.removeEventListener('resize', onBlurWindow);
});
</script>

<template>
  <Teleport to="body">
    <div
      ref="menu"
      class="menu"
      role="menu"
      :aria-label="label"
      :style="{ left: `${position.left}px`, top: `${position.top}px` }"
      @keydown="onKeyDown"
      @contextmenu.prevent
    >
      <template v-for="(item, index) in items" :key="item.id">
        <div v-if="item.separated && index > 0" class="divider" role="separator"></div>
        <button
          type="button"
          class="item"
          :role="item.checked === undefined ? 'menuitem' : 'menuitemcheckbox'"
          :aria-checked="item.checked"
          tabindex="-1"
          :disabled="item.disabled"
          :aria-disabled="item.disabled"
          @click="choose(item)"
          @pointermove="!item.disabled && focusItem(index)"
        >
          <span class="mark"><Check v-if="item.checked" :size="14" :stroke-width="2" aria-hidden="true" /></span>
          <span class="label">{{ item.label }}</span>
          <KeyChord v-if="item.chord" :chord="item.chord" class="chord" />
        </button>
      </template>
    </div>
  </Teleport>
</template>

<style scoped lang="scss">
.menu {
  position: fixed;
  z-index: 50;
  display: flex;
  flex-direction: column;
  min-width: 220px;
  padding: var(--space-1);
  background: var(--ground-raised);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-overlay);
  animation: open var(--duration) var(--ease-out);
}

@keyframes open {
  from {
    opacity: 0;
    transform: translateY(-2px);
  }
}

.item {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--space-4);
  height: 26px;
  padding: 0 var(--space-2);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ink);
  font-size: inherit;
  text-align: left;

  &:focus {
    outline: none;
    background: var(--ground-active);
  }

  &:focus-visible {
    outline: 2px solid var(--ember);
    outline-offset: -2px;
  }

  &:disabled {
    color: var(--ink-faint);
  }
}

.mark {
  display: grid;
  place-items: center;
  width: 14px;
  flex: none;
  margin-right: calc(var(--space-2) - var(--space-4));
  color: var(--ember-ink);
}

.label {
  flex: 1;
  white-space: nowrap;
}

.chord {
  color: var(--ink-muted);
}

.divider {
  height: 1px;
  margin: var(--space-1) calc(var(--space-1) * -1);
  background: var(--line);
}
</style>
