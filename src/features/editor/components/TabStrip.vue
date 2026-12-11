<script setup lang="ts">
import { BookOpen, ChevronDown, Columns2, FileCode, Pin, X } from 'lucide-vue-next';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import ContextMenu, { type MenuItem } from '@/components/ui/ContextMenu.vue';
import WispStroke from '@/components/ui/WispStroke.vue';
import { commands } from '@/services/commands';
import { formatChord } from '@/services/keybindings';
import { filePathOf, useDocuments, type OpenDocument } from '@/stores/documents';
import { useExplorer } from '@/stores/explorer';
import { useLayout } from '@/stores/layout';
import { parentPath } from '@/features/explorer/tree';
import { MAX_GROUPS, unpinned, type Tab } from '../groups';

const props = defineProps<{ groupId: number }>();

const documents = useDocuments();
const explorer = useExplorer();
const layout = useLayout();
const strip = ref<HTMLElement | null>(null);
const dragging = ref<string | null>(null);
const dropIndex = ref<number | null>(null);
const menu = ref<{ path: string; x: number; y: number } | null>(null);
const listMenu = ref<{ x: number; y: number } | null>(null);
const overflowing = ref(false);
const thumb = ref({ width: 0, left: 0 });
const drag = ref<{ x: number; scroll: number } | null>(null);
let observer: ResizeObserver | null = null;

const TAB_TYPE = 'application/x-wisp-tab';

const group = computed(() => documents.group(props.groupId));
const isFocused = computed(() => documents.activeGroupId === props.groupId);

interface TabView {
  tab: Tab;
  doc: OpenDocument;
}

const tabs = computed<TabView[]>(() =>
  (group.value?.tabs ?? []).flatMap((tab) => {
    const doc = documents.find(tab.path);
    return doc ? [{ tab, doc }] : [];
  }),
);
const lastPinned = computed(() => tabs.value.filter((t) => t.tab.pinned).length - 1);

/** Folder hint for tabs that share a file name, so they can be told apart. */
const hints = computed(() => {
  const counts = new Map<string, number>();
  for (const { doc } of tabs.value) counts.set(doc.name, (counts.get(doc.name) ?? 0) + 1);
  const result = new Map<string, string>();
  for (const { doc } of tabs.value) {
    if ((counts.get(doc.name) ?? 0) > 1) result.set(doc.path, parentPath(doc.path) || './');
  }
  return result;
});

function tabId(index: number): string {
  return `editor-tab-${props.groupId}-${index}`;
}

function isActive(path: string): boolean {
  return group.value?.active === path;
}

function label(view: TabView): string {
  const { doc, tab } = view;
  const states = [
    tab.pinned ? 'pinned' : null,
    doc.dirty ? 'unsaved' : null,
    doc.disk === 'changed' ? 'changed on disk' : null,
    doc.disk === 'deleted' ? 'deleted on disk' : null,
    doc.readonly ? 'read-only' : null,
  ].filter(Boolean);
  return states.length ? `${doc.name}, ${states.join(', ')}` : doc.name;
}

function focusTab(index: number): void {
  void nextTick(() => {
    strip.value?.querySelector<HTMLElement>(`#${tabId(index)}`)?.focus();
  });
}

function activate(path: string): void {
  documents.activate(path, props.groupId);
}

function onKeyDown(event: KeyboardEvent, index: number): void {
  const count = tabs.value.length;
  let next = index;
  const view = tabs.value[index];
  if (event.key === 'ArrowRight') next = (index + 1) % count;
  else if (event.key === 'ArrowLeft') next = (index - 1 + count) % count;
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = count - 1;
  else if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    if (view) openMenu(view.doc.path, rect.left, rect.bottom);
    event.preventDefault();
    return;
  } else if (event.key === 'Delete') {
    if (view) void documents.close(view.doc.path, props.groupId).then(() => { focusTab(Math.min(index, tabs.value.length - 1)); });
    event.preventDefault();
    return;
  } else return;
  event.preventDefault();
  const target = tabs.value[next];
  if (target) {
    activate(target.doc.path);
    focusTab(next);
  }
}

function chord(id: string): string | null {
  return commands.get(id)?.keybinding ?? null;
}

/** Actions for one tab. They act on the tab that was right-clicked, not the active one. */
const menuItems = computed<MenuItem[]>(() => {
  const target = menu.value?.path;
  const g = group.value;
  if (!target || !g) return [];
  const index = g.tabs.findIndex((t) => t.path === target);
  const pinned = g.tabs[index]?.pinned ?? false;
  const others = g.tabs.filter((t) => !t.pinned && t.path !== target).length;
  const right = g.tabs.slice(index + 1).filter((t) => !t.pinned).length;
  const items: MenuItem[] = [
    { id: 'close', label: 'Close', chord: chord('editor.close') },
    { id: 'closeOthers', label: 'Close Others', disabled: others === 0 },
    { id: 'closeToRight', label: 'Close to the Right', disabled: right === 0 },
    { id: 'closeAll', label: 'Close Unpinned', disabled: unpinned(g).length === 0 },
    { id: pinned ? 'unpin' : 'pin', label: pinned ? 'Unpin' : 'Pin', separated: true },
    { id: 'split', label: 'Split Right', chord: chord('editor.split'), disabled: documents.groups.length >= MAX_GROUPS },
  ];
  const position = documents.groups.findIndex((x) => x.id === props.groupId);
  for (const [i, other] of documents.groups.entries()) {
    if (other.id !== props.groupId) items.push({ id: `moveTo:${other.id}`, label: `Move to ${i < position ? 'Left' : 'Right'} Group` });
  }
  items.push({ id: 'reveal', label: 'Reveal in Files', separated: true });
  return items;
});

function openMenu(path: string, x: number, y: number): void {
  menu.value = { path, x, y };
}

async function onMenuSelect(id: string): Promise<void> {
  const target = menu.value?.path;
  const g = group.value;
  if (!target || !g) return;
  if (id === 'close') await documents.close(target, props.groupId);
  else if (id === 'closeOthers') await documents.closeOthers(target, props.groupId);
  else if (id === 'closeToRight') await documents.closeToRight(target, props.groupId);
  else if (id === 'closeAll') await documents.closeTabs(unpinned(g), props.groupId);
  else if (id === 'pin' || id === 'unpin') documents.pin(target, id === 'pin', props.groupId);
  else if (id === 'split') {
    activate(target);
    documents.split();
  } else if (id.startsWith('moveTo:')) documents.moveToGroup(target, props.groupId, Number(id.slice(7)));
  else if (id === 'reveal') {
    layout.showView('explorer');
    await explorer.reveal(filePathOf(target));
  }
  const active = tabs.value.findIndex((t) => isActive(t.doc.path));
  if (active !== -1 && document.activeElement === document.body) focusTab(active);
}

const listItems = computed<MenuItem[]>(() =>
  tabs.value.map(({ doc, tab }) => ({ id: doc.path, label: `${doc.name}${doc.dirty ? ' (unsaved)' : ''}${tab.pinned ? ' (pinned)' : ''}`, checked: isActive(doc.path) })),
);

function openList(event: MouseEvent): void {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  listMenu.value = { x: rect.right - 240, y: rect.bottom };
}

function onAuxClick(event: MouseEvent, doc: OpenDocument): void {
  if (event.button === 1) {
    event.preventDefault();
    void documents.close(doc.path, props.groupId);
  }
}

function onWheel(event: WheelEvent): void {
  if (!strip.value || event.deltaX !== 0) return;
  strip.value.scrollLeft += event.deltaY;
}

function onDragStart(event: DragEvent, doc: OpenDocument): void {
  dragging.value = doc.path;
  event.dataTransfer?.setData(TAB_TYPE, JSON.stringify({ path: doc.path, group: props.groupId }));
  event.dataTransfer?.setData('text/plain', doc.path);
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
}

function onDragOver(event: DragEvent, index: number): void {
  if (!event.dataTransfer?.types.includes(TAB_TYPE)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
  dropIndex.value = index;
}

function onDrop(event: DragEvent, index: number): void {
  dropIndex.value = null;
  dragging.value = null;
  const raw = event.dataTransfer?.getData(TAB_TYPE);
  if (!raw) return;
  try {
    const { path, group: from } = JSON.parse(raw) as { path: string; group: number };
    if (from === props.groupId) documents.move(path, index, props.groupId);
    else documents.moveToGroup(path, from, props.groupId, index);
  } catch {
    // Not a tab from this window.
  }
}

function measure(): void {
  const el = strip.value;
  overflowing.value = el !== null && el.scrollWidth > el.clientWidth + 1;
  if (!el || !overflowing.value) return;
  const width = Math.max(24, (el.clientWidth / el.scrollWidth) * el.clientWidth);
  const range = el.scrollWidth - el.clientWidth;
  thumb.value = { width, left: (el.scrollLeft / range) * (el.clientWidth - width) };
}

function scrollPerPixel(el: HTMLElement): number {
  return (el.scrollWidth - el.clientWidth) / Math.max(1, el.clientWidth - thumb.value.width);
}

function onThumbDown(event: PointerEvent): void {
  if (event.button !== 0 || !strip.value) return;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  drag.value = { x: event.clientX, scroll: strip.value.scrollLeft };
}

function onThumbMove(event: PointerEvent): void {
  if (!drag.value || !strip.value) return;
  strip.value.scrollLeft = drag.value.scroll + (event.clientX - drag.value.x) * scrollPerPixel(strip.value);
}

function onTrackDown(event: PointerEvent): void {
  const el = strip.value;
  if (event.button !== 0 || !el || event.target !== event.currentTarget) return;
  const x = event.clientX - (event.currentTarget as HTMLElement).getBoundingClientRect().left;
  const direction = x < thumb.value.left ? -1 : 1;
  el.scrollBy({ left: direction * el.clientWidth * 0.8 });
}

watch(() => tabs.value.length, () => { void nextTick(measure); });

// Keep the active tab in view when it changes, e.g. from Go to File.
watch(
  () => group.value?.active,
  () => {
    void nextTick(() => {
      const index = tabs.value.findIndex((t) => isActive(t.doc.path));
      strip.value?.querySelector<HTMLElement>(`#${tabId(index)}`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
  },
);

onMounted(() => {
  if (!strip.value) return;
  observer = new ResizeObserver(measure);
  observer.observe(strip.value);
  measure();
});

onBeforeUnmount(() => {
  observer?.disconnect();
});

const activeDoc = computed(() => (group.value?.active ? documents.find(group.value.active) : undefined));
const isMarkdown = computed(() => activeDoc.value?.kind === 'text' && activeDoc.value.languageId === 'markdown');
const previewing = computed(() => (group.value?.active ? documents.isPreview(group.value.active, props.groupId) : false));
const previewChord = computed(() => commands.get('markdown.togglePreview')?.chord ?? '');

function splitHint(): string {
  const c = commands.get('editor.split')?.chord;
  return c ? `Split right (${formatChord(c).join('+')})` : 'Split right';
}
</script>

<template>
  <div class="bar" :class="{ 'is-focused': isFocused }" @pointerenter="measure">
    <div class="strip-wrap">
      <div
        ref="strip"
        class="strip"
        role="tablist"
        aria-label="Open files"
        @scroll.passive="measure"
        @wheel.passive="onWheel"
        @dragover="onDragOver($event, tabs.length)"
        @drop.prevent="onDrop($event, tabs.length)"
        @dragleave="dropIndex = null"
      >
        <div
          v-for="(view, index) in tabs"
          :id="tabId(index)"
          :key="view.doc.path"
          class="tab"
          :class="{
            'is-active': isActive(view.doc.path),
            'is-pinned': view.tab.pinned,
            'is-last-pinned': index === lastPinned,
            'is-dirty': view.doc.dirty,
            'is-deleted': view.doc.disk === 'deleted',
            'is-dragging': dragging === view.doc.path,
            'is-drop-target': dropIndex === index && dragging !== view.doc.path,
          }"
          role="tab"
          draggable="true"
          :aria-selected="isActive(view.doc.path)"
          :aria-controls="`editor-panel-${groupId}`"
          :aria-label="label(view)"
          :tabindex="isActive(view.doc.path) ? 0 : -1"
          :title="view.doc.path"
          @click="activate(view.doc.path)"
          @auxclick="onAuxClick($event, view.doc)"
          @contextmenu.prevent="openMenu(view.doc.path, $event.clientX, $event.clientY)"
          @mousedown.middle.prevent
          @keydown="onKeyDown($event, index)"
          @dragstart="onDragStart($event, view.doc)"
          @dragend="dragging = null; dropIndex = null"
          @dragover.stop="onDragOver($event, index)"
          @drop.prevent.stop="onDrop($event, index)"
        >
          <WispStroke v-if="isActive(view.doc.path) && isFocused" class="marker" />
          <span class="name">{{ view.doc.name }}</span>
          <span v-if="hints.get(view.doc.path)" class="hint">{{ hints.get(view.doc.path) }}</span>
          <span class="end">
            <Transition name="drift">
              <span v-if="view.doc.dirty" class="dirty" aria-hidden="true"></span>
            </Transition>
            <button
              v-if="view.tab.pinned"
              type="button"
              class="close pin"
              tabindex="-1"
              :aria-label="`Unpin ${view.doc.name}`"
              title="Unpin"
              @click.stop="documents.pin(view.doc.path, false, groupId)"
            >
              <Pin :size="13" :stroke-width="1.75" aria-hidden="true" />
            </button>
            <button
              v-else
              type="button"
              class="close"
              tabindex="-1"
              :aria-label="`Close ${view.doc.name}`"
              title="Close"
              @click.stop="documents.close(view.doc.path, groupId)"
            >
              <X :size="14" :stroke-width="1.75" aria-hidden="true" />
            </button>
          </span>
        </div>
      </div>
      <div v-if="overflowing" class="track" aria-hidden="true" @pointerdown="onTrackDown">
        <div
          class="thumb"
          :class="{ 'is-dragging': drag !== null }"
          :style="{ width: `${thumb.width}px`, transform: `translateX(${thumb.left}px)` }"
          @pointerdown="onThumbDown"
          @pointermove="onThumbMove"
          @pointerup="drag = null"
          @pointercancel="drag = null"
        />
      </div>
    </div>
    <div class="actions">
      <button
        v-if="isMarkdown"
        type="button"
        class="view-toggle"
        :aria-pressed="previewing"
        :title="`${previewing ? 'Show the Markdown source' : 'Show the rendered Markdown'} (${previewChord})`"
        @click="group?.active && documents.togglePreview(group.active, groupId)"
      >
        <component :is="previewing ? FileCode : BookOpen" :size="14" :stroke-width="1.75" aria-hidden="true" />{{ previewing ? 'Source' : 'Preview' }}
      </button>
      <button
        v-if="overflowing"
        type="button"
        class="icon-btn"
        title="All open files in this group"
        aria-label="All open files in this group"
        aria-haspopup="menu"
        :aria-expanded="listMenu !== null"
        @click="openList"
      >
        <ChevronDown :size="14" :stroke-width="1.75" aria-hidden="true" />
      </button>
      <button
        v-if="documents.groups.length < MAX_GROUPS && group?.active"
        type="button"
        class="icon-btn"
        :title="splitHint()"
        aria-label="Split editor right"
        @click="activate(group.active); documents.split()"
      >
        <Columns2 :size="14" :stroke-width="1.75" aria-hidden="true" />
      </button>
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
  <ContextMenu
    v-if="listMenu"
    :items="listItems"
    :x="listMenu.x"
    :y="listMenu.y"
    label="Open files"
    @select="activate"
    @close="listMenu = null"
  />
</template>

<style scoped lang="scss">
.bar {
  display: flex;
  align-items: stretch;
  height: var(--tab-height);
  flex: none;
  background: var(--ground-side);
}

:global([data-contrast='high']) .bar {
  border-bottom: 1px solid var(--line);
}

.strip-wrap {
  position: relative;
  display: flex;
  flex: 1;
  min-width: 0;
}

.strip {
  display: flex;
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

/* Drawn over the tabs rather than native, so overflow never changes the tab height. */
.track {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 5px;
  z-index: 2;
  opacity: 0;
  transition: opacity var(--duration) var(--ease-out);
}

.bar:hover .track,
.track:has(.is-dragging) {
  opacity: 1;
}

.thumb {
  height: 100%;
  background: var(--ground-active);
  border-radius: 3px;

  &:hover,
  &.is-dragging {
    background: var(--line-strong);
  }
}

.actions {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 0 var(--space-1);
}

.view-toggle {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 var(--space-2);
  color: var(--ink-muted);
  font-size: var(--text-sm);
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);

  &:hover {
    color: var(--ink);
    background: var(--ground-hover);
  }

  &[aria-pressed='true'] {
    color: var(--ink);
    border-color: var(--line-strong);
  }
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

/* Pinned tabs are a tighter run, closed off from the rest by a stronger rule. */
.tab.is-pinned {
  max-width: 180px;
  padding-left: var(--space-2);
}

.tab.is-last-pinned {
  border-right-color: var(--line-strong);
  border-right-width: 2px;
}

.tab.is-dragging {
  opacity: 0.5;
}

.tab.is-drop-target {
  box-shadow: inset 2px 0 0 var(--ember);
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

.dirty {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--ember);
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
.close.pin,
.close:focus-visible {
  opacity: 1;
}

.tab.is-dirty .close.pin {
  opacity: 0;
}

.tab.is-dirty:hover .dirty {
  opacity: 0;
}

.tab.is-dirty:hover .close.pin {
  opacity: 1;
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
