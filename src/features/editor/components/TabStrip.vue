<script setup lang="ts">
import { X } from 'lucide-vue-next';
import { computed, nextTick, ref } from 'vue';
import ContextMenu, { type MenuItem } from '@/components/ui/ContextMenu.vue';
import WispStroke from '@/components/ui/WispStroke.vue';
import { commands } from '@/services/commands';
import { useDocuments, type OpenDocument } from '@/stores/documents';
import { parentPath } from '@/features/explorer/tree';

const documents = useDocuments();
const strip = ref<HTMLElement | null>(null);
const dragging = ref<string | null>(null);
const menu = ref<{ path: string; x: number; y: number } | null>(null);

/** Folder hint for tabs that share a file name, so they can be told apart. */
const hints = computed(() => {
  const counts = new Map<string, number>();
  for (const d of documents.docs) counts.set(d.name, (counts.get(d.name) ?? 0) + 1);
  const result = new Map<string, string>();
  for (const d of documents.docs) {
    if ((counts.get(d.name) ?? 0) > 1) result.set(d.path, parentPath(d.path) || './');
  }
  return result;
});

function tabId(index: number): string {
  return `editor-tab-${index}`;
}

function label(doc: OpenDocument): string {
  const states = [doc.dirty ? 'unsaved' : null, doc.disk === 'changed' ? 'changed on disk' : null, doc.disk === 'deleted' ? 'deleted on disk' : null, doc.readonly ? 'read-only' : null].filter(Boolean);
  return states.length ? `${doc.name}, ${states.join(', ')}` : doc.name;
}

function focusTab(index: number): void {
  void nextTick(() => {
    strip.value?.querySelector<HTMLElement>(`#${tabId(index)}`)?.focus();
  });
}

function onKeyDown(event: KeyboardEvent, index: number): void {
  const count = documents.docs.length;
  let next = index;
  if (event.key === 'ArrowRight') next = (index + 1) % count;
  else if (event.key === 'ArrowLeft') next = (index - 1 + count) % count;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = count - 1;
  else if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
    const doc = documents.docs[index];
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    if (doc) openMenu(doc.path, rect.left, rect.bottom);
    event.preventDefault();
    return;
  } else if (event.key === 'Delete') {
    const doc = documents.docs[index];
    if (doc) void documents.close(doc.path).then(() => { focusTab(Math.min(index, documents.docs.length - 1)); });
    event.preventDefault();
    return;
  } else return;
  event.preventDefault();
  const doc = documents.docs[next];
  if (doc) {
    documents.activate(doc.path);
    focusTab(next);
  }
}

/** Actions for one tab. They act on the tab that was right-clicked, not the active one. */
const menuItems = computed<MenuItem[]>(() => {
  const target = menu.value?.path;
  const index = documents.docs.findIndex((d) => d.path === target);
  const count = documents.docs.length;
  const chord = (id: string) => commands.get(id)?.keybinding ?? null;
  return [
    { id: 'close', label: 'Close', chord: chord('editor.close') },
    { id: 'closeOthers', label: 'Close Others', disabled: count < 2 },
    { id: 'closeToRight', label: 'Close to the Right', disabled: index === -1 || index === count - 1 },
    { id: 'closeAll', label: 'Close All', chord: chord('editor.closeAll'), separated: true },
  ];
});

function openMenu(path: string, x: number, y: number): void {
  menu.value = { path, x, y };
}

function onContextMenu(event: MouseEvent, doc: OpenDocument): void {
  openMenu(doc.path, event.clientX, event.clientY);
}

async function onMenuSelect(id: string): Promise<void> {
  const target = menu.value?.path;
  if (!target) return;
  if (id === 'close') await documents.close(target);
  else if (id === 'closeOthers') await documents.closeOthers(target);
  else if (id === 'closeToRight') await documents.closeToRight(target);
  else if (id === 'closeAll') await documents.closeAll();
  const active = documents.docs.findIndex((d) => d.path === documents.activePath);
  if (active !== -1) focusTab(active);
}

function onAuxClick(event: MouseEvent, doc: OpenDocument): void {
  if (event.button === 1) {
    event.preventDefault();
    void documents.close(doc.path);
  }
}

function onWheel(event: WheelEvent): void {
  if (!strip.value || event.deltaX !== 0) return;
  strip.value.scrollLeft += event.deltaY;
}

function onDragStart(event: DragEvent, doc: OpenDocument): void {
  dragging.value = doc.path;
  event.dataTransfer?.setData('text/plain', doc.path);
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
}

function onDrop(index: number): void {
  if (dragging.value) documents.move(dragging.value, index);
  dragging.value = null;
}
</script>

<template>
  <div ref="strip" class="strip" role="tablist" aria-label="Open files" @wheel.passive="onWheel">
    <div
      v-for="(doc, index) in documents.docs"
      :id="tabId(index)"
      :key="doc.path"
      class="tab"
      :class="{
        'is-active': doc.path === documents.activePath,
        'is-dirty': doc.dirty,
        'is-deleted': doc.disk === 'deleted',
        'is-dragging': dragging === doc.path,
      }"
      role="tab"
      draggable="true"
      :aria-selected="doc.path === documents.activePath"
      aria-controls="editor-panel"
      :aria-label="label(doc)"
      :tabindex="doc.path === documents.activePath ? 0 : -1"
      :title="doc.path"
      @click="documents.activate(doc.path)"
      @auxclick="onAuxClick($event, doc)"
      @contextmenu.prevent="onContextMenu($event, doc)"
      @mousedown.middle.prevent
      @keydown="onKeyDown($event, index)"
      @dragstart="onDragStart($event, doc)"
      @dragend="dragging = null"
      @dragover.prevent
      @drop.prevent="onDrop(index)"
    >
      <WispStroke v-if="doc.path === documents.activePath" class="marker" />
      <span class="name">{{ doc.name }}</span>
      <span v-if="hints.get(doc.path)" class="hint">{{ hints.get(doc.path) }}</span>
      <span class="end">
        <Transition name="drift">
          <WispStroke v-if="doc.dirty" variant="glyph" class="dirty" />
        </Transition>
        <button
          type="button"
          class="close"
          tabindex="-1"
          :aria-label="`Close ${doc.name}`"
          title="Close"
          @click.stop="documents.close(doc.path)"
        >
          <X :size="14" :stroke-width="1.75" aria-hidden="true" />
        </button>
      </span>
    </div>
  </div>
  <ContextMenu
    v-if="menu"
    :items="menuItems"
    :x="menu.x"
    :y="menu.y"
    label="Tab actions"
    @select="onMenuSelect"
    @close="menu = null"
  />
</template>

<style scoped lang="scss">
.strip {
  display: flex;
  height: var(--tab-height);
  overflow-x: auto;
  overflow-y: hidden;
  background: var(--ground-side);
  scrollbar-width: none;
}

:global([data-contrast='high']) .strip {
  border-bottom: 1px solid var(--line);
}

.strip::-webkit-scrollbar {
  display: none;
}

.tab {
  position: relative;
  display: flex;
  align-items: center;
  gap: 6px;
  flex: none;
  max-width: 240px;
  padding: 0 6px 0 var(--space-3);
  color: var(--ink-muted);
  border-right: 1px solid var(--line);
  transition: background-color var(--duration) var(--ease-out), color var(--duration) var(--ease-out);
}

.tab:hover {
  color: var(--ink);
  background: var(--ground-hover);
}

.tab.is-active {
  color: var(--ink);
  background: var(--ground-editor);
}

.tab.is-dragging {
  opacity: 0.5;
}

.tab:focus-visible {
  outline-offset: -2px;
  border-radius: 0;
}

.marker {
  /* Sits on the tab's bottom edge so the lifted tip rises into the tab instead of
     being clipped by the strip's overflow. */
  position: absolute;
  bottom: 0;
  left: 0;
  right: 1px;
}

.name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.is-deleted .name {
  text-decoration: line-through;
  text-decoration-color: var(--rose);
}

.hint {
  font-size: var(--text-xs);
  color: var(--ink-muted);
  white-space: nowrap;
}

.end {
  position: relative;
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  flex: none;
}

.dirty,
.close {
  grid-area: 1 / 1;
}

.close {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ink-muted);
  opacity: 0;
}

.tab:hover .close,
.tab.is-active:not(.is-dirty) .close,
.close:focus-visible {
  opacity: 1;
}

.tab.is-dirty:hover .dirty {
  opacity: 0;
}

.close:hover {
  background: var(--ground-active);
  color: var(--ink);
}

/* The signature moment: when a file is saved, its wisp lifts away. */
.drift-leave-active {
  transition: transform 260ms var(--ease-out), opacity 260ms var(--ease-out);
}

.drift-leave-to {
  transform: translate(3px, -7px);
  opacity: 0;
}

.drift-enter-active {
  transition: opacity 120ms var(--ease-out);
}

.drift-enter-from {
  opacity: 0;
}

@media (prefers-reduced-motion: reduce) {
  .drift-leave-active,
  .drift-enter-active {
    transition: none;
  }
}
</style>
