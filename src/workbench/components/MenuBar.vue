<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import ContextMenu from '@/components/ui/ContextMenu.vue';
import { commands } from '@/services/commands';
import { useLayout } from '@/stores/layout';
import { useSettings } from '@/stores/settings';
import { MENUS, menuItems, type MenuToggle } from '../menus';

const layout = useLayout();
const settings = useSettings();

function toggleState(toggle: MenuToggle): boolean {
  if (toggle === 'sidebar') return layout.sidebarVisible;
  if (toggle === 'panel') return layout.panelVisible;
  if (toggle === 'assistant') return layout.assistantVisible && settings.values['assistant.enabled'];
  if (toggle === 'focus') return layout.focusMode;
  if (toggle === 'breadcrumbs') return layout.breadcrumbs;
  if (toggle === 'wordWrap') return settings.values['editor.wordWrap'] === 'on';
  if (toggle === 'autoSave') return settings.values['files.autoSave'] !== 'off';
  return settings.values['editor.minimap'];
}

const bar = ref<HTMLElement | null>(null);
const open = ref<{ id: string; x: number; y: number } | null>(null);
const showMnemonics = ref(false);
// Closing by clicking the open menu's own button must not reopen it.
let lastClosed = { id: '', at: 0 };
let altArmed = false;
let focusBeforeBar: HTMLElement | null = null;
// Captured when the first menu opens, so switching menus keeps the original target.
let menuReturn: HTMLElement | null = null;

const openMenu = computed(() => MENUS.find((m) => m.id === open.value?.id) ?? null);
const items = computed(() => (openMenu.value ? menuItems(openMenu.value, commands, toggleState) : []));

function button(id: string): HTMLElement | null {
  return bar.value?.querySelector<HTMLElement>(`[data-menu="${id}"]`) ?? null;
}

function show(id: string): void {
  if (!open.value) menuReturn = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const rect = button(id)?.getBoundingClientRect();
  if (rect) open.value = { id, x: rect.left, y: rect.bottom };
}

function onClick(id: string): void {
  if (lastClosed.id === id && performance.now() - lastClosed.at < 300) return;
  if (open.value?.id === id) open.value = null;
  else show(id);
}

function onHover(id: string): void {
  if (open.value && open.value.id !== id) show(id);
}

function onClose(): void {
  if (open.value) lastClosed = { id: open.value.id, at: performance.now() };
  open.value = null;
}

function neighbour(id: string, direction: 1 | -1): string {
  const index = MENUS.findIndex((m) => m.id === id);
  return MENUS[(index + direction + MENUS.length) % MENUS.length]?.id ?? id;
}

function onSideways(direction: 1 | -1): void {
  if (!open.value) return;
  const next = neighbour(open.value.id, direction);
  const rect = button(next)?.getBoundingClientRect();
  if (rect) open.value = { id: next, x: rect.left, y: rect.bottom };
}

function onSelect(id: string): void {
  if (bar.value?.contains(document.activeElement)) leaveBar();
  void commands.execute(id);
}

function focusBar(): void {
  focusBeforeBar = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  button(MENUS[0]?.id ?? '')?.focus();
}

function leaveBar(): void {
  focusBeforeBar?.focus();
  focusBeforeBar = null;
}

function onBarKey(event: KeyboardEvent, id: string): void {
  if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
    button(neighbour(id, event.key === 'ArrowRight' ? 1 : -1))?.focus();
  } else if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
    show(id);
  } else if (event.key === 'Escape') {
    leaveBar();
  } else return;
  event.preventDefault();
}

// Alt on its own focuses the bar and Alt+letter opens a menu, the Windows convention; the terminal keeps Alt for the shell.
function onKeyDown(event: KeyboardEvent): void {
  const inTerminal = (event.target as HTMLElement | null)?.closest('.xterm') != null;
  if (event.key === 'Alt') {
    altArmed = !event.ctrlKey && !event.shiftKey && !event.metaKey && !inTerminal;
    showMnemonics.value = altArmed;
    return;
  }
  altArmed = false;
  if (event.key === 'F10' && !event.shiftKey && !event.ctrlKey && !event.altKey) {
    event.preventDefault();
    focusBar();
    return;
  }
  if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && !inTerminal) {
    const menu = MENUS.find((m) => event.code === `Key${m.mnemonic}`);
    if (menu) {
      event.preventDefault();
      event.stopPropagation();
      showMnemonics.value = false;
      if (!bar.value?.contains(document.activeElement)) focusBar();
      show(menu.id);
    }
  }
}

function onKeyUp(event: KeyboardEvent): void {
  if (event.key !== 'Alt') return;
  showMnemonics.value = false;
  if (!altArmed) return;
  altArmed = false;
  event.preventDefault();
  if (bar.value?.contains(document.activeElement)) leaveBar();
  else focusBar();
}

function onBlur(): void {
  altArmed = false;
  showMnemonics.value = false;
}

onMounted(() => {
  window.addEventListener('keydown', onKeyDown, { capture: true });
  window.addEventListener('keyup', onKeyUp, { capture: true });
  window.addEventListener('blur', onBlur);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeyDown, { capture: true });
  window.removeEventListener('keyup', onKeyUp, { capture: true });
  window.removeEventListener('blur', onBlur);
});
</script>

<template>
  <nav ref="bar" class="menubar" role="menubar" aria-label="Application menu" :class="{ 'show-mnemonics': showMnemonics }">
    <button
      v-for="(menu, index) in MENUS"
      :key="menu.id"
      type="button"
      class="entry"
      :class="{ 'is-open': open?.id === menu.id }"
      role="menuitem"
      :data-menu="menu.id"
      aria-haspopup="menu"
      :aria-expanded="open?.id === menu.id"
      :aria-keyshortcuts="`Alt+${menu.mnemonic}`"
      :tabindex="index === 0 ? 0 : -1"
      @mousedown.prevent
      @click="onClick(menu.id)"
      @pointerenter="onHover(menu.id)"
      @keydown="onBarKey($event, menu.id)"
    >
      <span class="mnemonic">{{ menu.label.charAt(0) }}</span>{{ menu.label.slice(1) }}
    </button>
  </nav>
  <ContextMenu
    v-if="open && openMenu"
    :key="open.id"
    :items="items"
    :x="open.x"
    :y="open.y"
    :label="openMenu.label"
    :return-focus="menuReturn"
    @select="onSelect"
    @close="onClose"
    @sideways="onSideways"
  />
</template>

<style scoped lang="scss">
.menubar {
  display: flex;
  align-items: center;
  gap: 1px;
  flex: none;
}

.entry {
  height: 22px;
  padding: 0 var(--space-2);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ink-muted);
  font-size: var(--text-sm);
  transition: background-color var(--duration) var(--ease-out), color var(--duration) var(--ease-out);

  &:hover,
  &:focus-visible,
  &.is-open {
    color: var(--ink);
    background: var(--ground-hover);
  }

  &.is-open {
    background: var(--ground-active);
  }

  &:focus-visible {
    outline-offset: -2px;
  }
}

.show-mnemonics .mnemonic {
  text-decoration: underline;
  text-underline-offset: 2px;
}
</style>
