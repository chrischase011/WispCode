<script setup lang="ts">
import { ChevronRight, File, Folder, FolderOpen, Link2, LoaderCircle, TriangleAlert } from 'lucide-vue-next';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import ContextMenu, { type MenuItem } from '@/components/ui/ContextMenu.vue';
import { commands } from '@/services/commands';
import { IpcError, ipc, isDesktop } from '@/services/ipc';
import { isMac } from '@/services/keybindings';
import { useDocuments } from '@/stores/documents';
import { useExplorer } from '@/stores/explorer';
import { useGit } from '@/stores/git';
import { useNotices } from '@/stores/notices';
import { useTerminals } from '@/stores/terminals';
import { useWorkspace } from '@/stores/workspace';
import { useWorkbench } from '@/workbench/useWorkbench';
import { parentPath, type EntryRow, type TreeRow } from '../tree';

const ROW_HEIGHT = 22;
const OVERSCAN = 8;
const INDENT = 12;

const explorer = useExplorer();
const documents = useDocuments();
const git = useGit();
const workspace = useWorkspace();
const notices = useNotices();
const { createEntry, renameEntry, moveInto, deleteEntry, trashName } = useWorkbench();
const terminals = useTerminals();

// `path` is '' for the empty area below the rows, which means the workspace root.
const menu = ref<{ path: string; kind: 'file' | 'directory'; x: number; y: number } | null>(null);
const revealLabel = isMac ? 'Reveal in Finder' : navigator.userAgent.includes('Windows') ? 'Reveal in File Explorer' : 'Open Containing Folder';

const menuItems = computed<MenuItem[]>(() => [
  { id: 'newFile', label: 'New File…' },
  { id: 'newFolder', label: 'New Folder…' },
  { id: 'cut', label: 'Cut', chord: 'Mod+X', separated: true, disabled: menu.value?.path === '' },
  { id: 'copy', label: 'Copy', chord: 'Mod+C', disabled: menu.value?.path === '' },
  { id: 'paste', label: 'Paste', chord: 'Mod+V', disabled: explorer.copied === null },
  { id: 'rename', label: 'Rename…', chord: 'F2', separated: true, disabled: menu.value?.path === '' },
  { id: 'delete', label: `Move to ${trashName}`, chord: isMac ? 'Mod+Backspace' : 'Delete', disabled: menu.value?.path === '' },
  { id: 'reveal', label: revealLabel, separated: true },
  { id: 'terminal', label: 'Open in Terminal', disabled: !isDesktop() },
  { id: 'copyPath', label: 'Copy Path' },
  { id: 'copyRelative', label: 'Copy Relative Path', disabled: menu.value?.path === '' },
  { id: 'refresh', label: 'Refresh', separated: true },
  { id: 'collapse', label: 'Collapse Folders' },
]);

function openMenu(path: string, kind: 'file' | 'directory', x: number, y: number): void {
  if (path) select(path);
  menu.value = { path, kind, x, y };
}

function onRowMenu(event: MouseEvent, row: EntryRow): void {
  openMenu(row.path, row.kind, event.clientX, event.clientY);
}

function onAreaMenu(event: MouseEvent): void {
  // Rows stop the event, so this is the empty area.
  openMenu('', 'directory', event.clientX, event.clientY);
}

function absolutePath(relative: string): string {
  const root = workspace.info?.displayPath ?? '';
  if (!relative) return root;
  const sep = root.includes('\\') ? '\\' : '/';
  return `${root}${root.endsWith(sep) ? '' : sep}${relative.split('/').join(sep)}`;
}

function copyEntry(path: string, kind: 'file' | 'directory', cut = false): void {
  if (path) explorer.copied = { path, kind, cut };
}

function isCut(path: string): boolean {
  const marked = explorer.copied;
  return marked?.cut === true && (path === marked.path || path.startsWith(`${marked.path}/`));
}

async function paste(folder: string): Promise<void> {
  const source = explorer.copied;
  if (!source) return;
  // Pasting a folder onto itself makes a sibling copy.
  if (source.cut) {
    explorer.copied = null;
    await moveInto(source.path, folder);
    return;
  }
  const into = source.kind === 'directory' && folder === source.path ? parentPath(source.path) : folder;
  let created: string;
  try {
    created = await ipc.fsCopy(source.path, into);
  } catch (error) {
    if (error instanceof IpcError && error.kind === 'notFound') {
      explorer.copied = null;
      notices.error('The copied item no longer exists.');
      return;
    }
    throw error;
  }
  if (into) await explorer.expand(into);
  await explorer.refresh();
  await explorer.reveal(created);
}

async function onMenuSelect(id: string): Promise<void> {
  const target = menu.value;
  if (!target) return;
  const folder = target.kind === 'directory' ? target.path : parentPath(target.path);
  try {
    if (id === 'newFile') await createEntry(false, folder);
    else if (id === 'newFolder') await createEntry(true, folder);
    else if (id === 'cut') copyEntry(target.path, target.kind, true);
    else if (id === 'copy') copyEntry(target.path, target.kind);
    else if (id === 'rename') await renameEntry(target.path);
    else if (id === 'delete') await deleteEntry(target.path, target.kind);
    else if (id === 'paste') await paste(folder);
    else if (id === 'reveal') await ipc.fsReveal(target.path);
    else if (id === 'terminal') await terminals.create(undefined, folder || null);
    else if (id === 'copyPath') await ipc.clipboardWriteText(absolutePath(target.path));
    else if (id === 'copyRelative') await ipc.clipboardWriteText(target.path);
    else if (id === 'refresh') await commands.execute('explorer.refresh');
    else if (id === 'collapse') await commands.execute('explorer.collapseAll');
  } catch (error) {
    notices.error('That action could not be completed.', { detail: error instanceof Error ? error.message : String(error) });
  }
}

const ENTRY_MIME = 'application/x-wisp-entry';
const dragging = ref<string | null>(null);
const dropFolder = ref<string | null>(null);

function onDragStart(event: DragEvent, row: EntryRow): void {
  if (!event.dataTransfer) return;
  dragging.value = row.path;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData(ENTRY_MIME, row.path);
}

function onDragOver(event: DragEvent, row: EntryRow | null): void {
  const source = dragging.value;
  if (!source || !event.dataTransfer?.types.includes(ENTRY_MIME)) return;
  const folder = row ? (row.kind === 'directory' ? row.path : parentPath(row.path)) : '';
  const valid = folder !== parentPath(source) && folder !== source && !folder.startsWith(`${source}/`);
  dropFolder.value = valid ? folder : null;
  if (!valid) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'move';
}

function onDrop(event: DragEvent): void {
  const source = dragging.value;
  const folder = dropFolder.value;
  onDragEnd();
  if (source === null || folder === null) return;
  event.preventDefault();
  moveInto(source, folder).catch((error: unknown) => {
    notices.error('That item could not be moved.', { detail: error instanceof Error ? error.message : String(error) });
  });
}

function onDragEnd(): void {
  dragging.value = null;
  dropFolder.value = null;
}

function isDropTarget(row: EntryRow): boolean {
  return dropFolder.value !== null && row.kind === 'directory' && row.path === dropFolder.value;
}

const viewport = ref<HTMLElement | null>(null);
const scrollTop = ref(0);
const viewportHeight = ref(400);
let resizeObserver: ResizeObserver | null = null;

const rows = computed(() => explorer.rows);
const totalHeight = computed(() => rows.value.length * ROW_HEIGHT);
const firstIndex = computed(() => Math.max(0, Math.floor(scrollTop.value / ROW_HEIGHT) - OVERSCAN));
const lastIndex = computed(() =>
  Math.min(rows.value.length, Math.ceil((scrollTop.value + viewportHeight.value) / ROW_HEIGHT) + OVERSCAN),
);
const visible = computed(() =>
  rows.value.slice(firstIndex.value, lastIndex.value).map((row, i) => ({ row, index: firstIndex.value + i })),
);

const activeIndex = computed(() => rows.value.findIndex((r) => r.path === explorer.activePath));
const activeId = computed(() => (activeIndex.value >= 0 ? rowId(activeIndex.value) : undefined));

function rowId(index: number): string {
  return `explorer-row-${index}`;
}

function onScroll(): void {
  scrollTop.value = viewport.value?.scrollTop ?? 0;
}

function ensureVisible(index: number): void {
  const el = viewport.value;
  if (!el || index < 0) return;
  const top = index * ROW_HEIGHT;
  if (top < el.scrollTop) el.scrollTop = top;
  else if (top + ROW_HEIGHT > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_HEIGHT - el.clientHeight;
}

function select(path: string): void {
  explorer.activePath = path;
}

async function activate(row: EntryRow, { keepFocus = false } = {}): Promise<void> {
  select(row.path);
  if (row.kind === 'directory') {
    await explorer.toggle(row.path);
  } else {
    await documents.open(row.path);
    if (!keepFocus) {
      // Hand focus to the editor once its model is attached.
      await nextTick();
      requestAnimationFrame(() => document.querySelector<HTMLElement>('.monaco-editor textarea')?.focus());
    }
  }
}

function entryAt(index: number): EntryRow | null {
  const row = rows.value[index];
  return row?.type === 'entry' ? row : null;
}

function moveTo(index: number): void {
  const entries = rows.value;
  if (entries.length === 0) return;
  let i = Math.max(0, Math.min(entries.length - 1, index));
  // Skip status rows, searching in the direction of travel.
  const direction = index >= activeIndex.value ? 1 : -1;
  while (entries[i]?.type !== 'entry' && i >= 0 && i < entries.length) i += direction;
  const row = entryAt(i);
  if (!row) return;
  select(row.path);
  ensureVisible(i);
}

function onKeyDown(event: KeyboardEvent): void {
  const index = activeIndex.value;
  const row = entryAt(index);
  const page = Math.max(1, Math.floor(viewportHeight.value / ROW_HEIGHT) - 1);
  const mod = isMac ? event.metaKey : event.ctrlKey;
  const report = (error: unknown): void => {
    notices.error('That action could not be completed.', { detail: error instanceof Error ? error.message : String(error) });
  };
  if (row && !event.altKey && !event.shiftKey && ((!mod && event.key === 'F2') || (!mod && !isMac && event.key === 'Delete') || (mod && isMac && event.key === 'Backspace'))) {
    event.preventDefault();
    (event.key === 'F2' ? renameEntry(row.path) : deleteEntry(row.path, row.kind)).catch(report);
    return;
  }
  if (mod && !event.shiftKey && !event.altKey && (event.key === 'c' || event.key === 'x' || event.key === 'v')) {
    event.preventDefault();
    if (event.key !== 'v') {
      if (row) copyEntry(row.path, row.kind, event.key === 'x');
      return;
    }
    const folder = row ? (row.kind === 'directory' ? row.path : parentPath(row.path)) : '';
    paste(folder).catch(report);
    return;
  }
  switch (event.key) {
    case 'ArrowDown':
      moveTo(index < 0 ? 0 : index + 1);
      break;
    case 'ArrowUp':
      moveTo(index < 0 ? 0 : index - 1);
      break;
    case 'PageDown':
      moveTo(index + page);
      break;
    case 'PageUp':
      moveTo(index - page);
      break;
    case 'Home':
      moveTo(0);
      break;
    case 'End':
      moveTo(rows.value.length - 1);
      break;
    case 'ArrowRight':
      if (row?.kind === 'directory') {
        if (!row.expanded) void explorer.expand(row.path);
        else moveTo(index + 1);
      }
      break;
    case 'ArrowLeft':
      if (row?.kind === 'directory' && row.expanded) explorer.collapse(row.path);
      else if (row) {
        const parent = parentPath(row.path);
        if (parent !== '') {
          select(parent);
          ensureVisible(rows.value.findIndex((r) => r.path === parent));
        }
      }
      break;
    case 'Enter':
      if (row) void activate(row);
      break;
    case ' ':
      if (row) void activate(row, { keepFocus: true });
      break;
    case 'ContextMenu':
    case 'F10': {
      if (event.key === 'F10' && !event.shiftKey) return;
      const rect = viewport.value?.querySelector(`#${activeId.value ?? ''}`)?.getBoundingClientRect() ?? viewport.value?.getBoundingClientRect();
      if (rect) openMenu(row?.path ?? '', row?.kind ?? 'directory', rect.left + 24, rect.bottom);
      break;
    }
    default:
      return;
  }
  event.preventDefault();
}

function onFocus(): void {
  if (activeIndex.value < 0) moveTo(0);
}

function isOpenInEditor(row: TreeRow): boolean {
  return row.type === 'entry' && row.path === documents.activePath;
}

watch(activeIndex, (index) => {
  ensureVisible(index);
});

onMounted(() => {
  if (!viewport.value) return;
  viewportHeight.value = viewport.value.clientHeight;
  resizeObserver = new ResizeObserver(([entry]) => {
    if (entry) viewportHeight.value = entry.contentRect.height;
  });
  resizeObserver.observe(viewport.value);
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
});
</script>

<template>
  <div
    id="explorer-tree"
    ref="viewport"
    class="viewport"
    role="tree"
    aria-label="Files"
    tabindex="0"
    :aria-activedescendant="activeId"
    :class="{ 'is-drop-root': dropFolder === '' }"
    @scroll.passive="onScroll"
    @contextmenu.prevent="onAreaMenu"
    @keydown="onKeyDown"
    @dragover="onDragOver($event, null)"
    @drop="onDrop"
    @dragleave.self="dropFolder = null"
    @focus="onFocus"
  >
    <div class="spacer" :style="{ height: `${totalHeight}px` }">
      <template v-for="{ row, index } in visible" :key="row.path">
        <div
          v-if="row.type === 'entry'"
          :id="rowId(index)"
          class="row"
          :class="{ 'is-active': row.path === explorer.activePath, 'is-open': isOpenInEditor(row), 'is-cut': isCut(row.path), 'is-drop': isDropTarget(row), 'is-ignored': row.ignored }"
          draggable="true"
          role="treeitem"
          :aria-level="row.depth + 1"
          :aria-expanded="row.kind === 'directory' ? row.expanded : undefined"
          :aria-selected="row.path === explorer.activePath"
          :style="{ transform: `translateY(${index * ROW_HEIGHT}px)`, paddingLeft: `${8 + row.depth * INDENT}px` }"
          :title="`${row.path}${row.symlink ? ' (link)' : ''}${row.ignored ? ' (ignored by Git)' : ''}`"
          @click="activate(row, { keepFocus: row.kind === 'directory' })"
          @contextmenu.prevent.stop="onRowMenu($event, row)"
          @dragstart="onDragStart($event, row)"
          @dragover.stop="onDragOver($event, row)"
          @drop.stop="onDrop"
          @dragend="onDragEnd"
        >
          <span class="guides" aria-hidden="true">
            <span v-for="d in row.depth" :key="d" class="guide" :style="{ left: `${14 + (d - 1) * INDENT}px` }"></span>
          </span>
          <ChevronRight
            v-if="row.kind === 'directory'"
            class="chevron"
            :class="{ 'is-expanded': row.expanded }"
            :size="14"
            :stroke-width="1.75"
            aria-hidden="true"
          />
          <span v-else class="chevron-space"></span>
          <component
            :is="row.kind === 'directory' ? (row.expanded ? FolderOpen : Folder) : File"
            class="kind-icon"
            :size="15"
            :stroke-width="1.5"
            aria-hidden="true"
          />
          <span class="name" :class="git.changeFor(row.path) && `tone-${git.changeFor(row.path)?.tone}`">{{ row.name }}</span>
          <Link2 v-if="row.symlink" class="link-icon" :size="12" :stroke-width="1.75" aria-label="link" />
          <span v-if="row.ignored" class="visually-hidden">, ignored by Git</span>
          <span
            v-if="git.changeFor(row.path)"
            class="change"
            :class="[`tone-${git.changeFor(row.path)?.tone}`, { 'is-folder': row.kind === 'directory' }]"
            :title="row.kind === 'directory' ? `Contains changes: ${git.changeFor(row.path)?.label}` : git.changeFor(row.path)?.label"
          >
            <span aria-hidden="true">{{ git.changeFor(row.path)?.letter }}</span>
            <span class="visually-hidden">{{ row.kind === 'directory' ? 'contains changes' : git.changeFor(row.path)?.label }}</span>
          </span>
        </div>
        <div
          v-else
          class="row status"
          :class="`status--${row.status}`"
          role="treeitem"
          aria-disabled="true"
          :aria-level="row.depth + 1"
          :style="{ transform: `translateY(${index * ROW_HEIGHT}px)`, paddingLeft: `${8 + row.depth * INDENT + 18}px` }"
        >
          <LoaderCircle v-if="row.status === 'loading'" class="spin" :size="13" :stroke-width="1.75" aria-hidden="true" />
          <TriangleAlert v-else-if="row.status === 'error'" :size="13" :stroke-width="1.75" aria-hidden="true" />
          <span class="name">{{ row.message }}</span>
        </div>
      </template>
    </div>
  </div>
  <ContextMenu
    v-if="menu"
    :items="menuItems"
    :x="menu.x"
    :y="menu.y"
    :label="menu.path ? `Actions for ${menu.path}` : 'Explorer actions'"
    @select="onMenuSelect"
    @close="menu = null"
  />
</template>

<style scoped lang="scss">
.viewport {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: auto;
  outline: none;
}

.viewport:focus-visible {
  box-shadow: inset 0 0 0 1px var(--line-strong);
}

.spacer {
  position: relative;
  min-width: 100%;
}

.row {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding-right: var(--space-2);
  color: var(--ink-muted);
  white-space: nowrap;
}

.row:not(.status):hover {
  background: var(--ground-hover);
  color: var(--ink);
}

.row.is-open {
  color: var(--ink);
}

.row.is-active {
  background: var(--ground-active);
  color: var(--ink);
}

.viewport:focus .row.is-active {
  box-shadow: inset 0 0 0 1px var(--ember);
}

.guides {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.guide {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 1px;
  background: var(--line);
  opacity: 0;
  transition: opacity var(--duration) var(--ease-out);
}

.viewport:hover .guide {
  opacity: 1;
}

.chevron {
  flex: none;
  transition: transform var(--duration) var(--ease-out);
}

.chevron.is-expanded {
  transform: rotate(90deg);
}

.chevron-space {
  flex: none;
  width: 14px;
}

.kind-icon {
  flex: none;
  opacity: 0.85;
}

.name {
  overflow: hidden;
  text-overflow: ellipsis;
}

.change {
  flex: none;
  margin-left: auto;
  padding-right: var(--space-2);
  font-family: var(--font-code);
  font-size: var(--text-sm);
  font-weight: 600;
}

.change.is-folder {
  font-weight: 400;
  opacity: 0.75;
}

// Ignored entries recede; the title and screen-reader text say why.
.row.is-ignored .name,
.row.is-ignored .kind-icon {
  color: var(--ink-faint);
}

.row.is-cut .name,
.row.is-cut .kind-icon {
  opacity: 0.55;
}

.row.is-drop,
.viewport.is-drop-root {
  box-shadow: inset 0 0 0 2px var(--ember);
}

.tone-sage {
  color: var(--sage);
}

.tone-ochre {
  color: var(--ochre);
}

.tone-rose {
  color: var(--rose);
}

.link-icon {
  flex: none;
  color: var(--ink-muted);
}

.status {
  font-size: var(--text-sm);
  font-style: italic;
}

.status--error {
  color: var(--rose);
  font-style: normal;
}

.status--truncated {
  color: var(--ochre);
  font-style: normal;
}

.spin {
  animation: spin 900ms linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}
</style>
