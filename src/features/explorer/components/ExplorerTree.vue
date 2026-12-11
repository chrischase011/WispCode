<script setup lang="ts">
import { ChevronRight, File, Folder, FolderOpen, Link2, LoaderCircle, TriangleAlert } from 'lucide-vue-next';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useDocuments } from '@/stores/documents';
import { useExplorer } from '@/stores/explorer';
import { parentPath, type EntryRow, type TreeRow } from '../tree';

const ROW_HEIGHT = 22;
const OVERSCAN = 8;
const INDENT = 12;

const explorer = useExplorer();
const documents = useDocuments();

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
    @scroll.passive="onScroll"
    @keydown="onKeyDown"
    @focus="onFocus"
  >
    <div class="spacer" :style="{ height: `${totalHeight}px` }">
      <template v-for="{ row, index } in visible" :key="row.path">
        <div
          v-if="row.type === 'entry'"
          :id="rowId(index)"
          class="row"
          :class="{ 'is-active': row.path === explorer.activePath, 'is-open': isOpenInEditor(row) }"
          role="treeitem"
          :aria-level="row.depth + 1"
          :aria-expanded="row.kind === 'directory' ? row.expanded : undefined"
          :aria-selected="row.path === explorer.activePath"
          :style="{ transform: `translateY(${index * ROW_HEIGHT}px)`, paddingLeft: `${8 + row.depth * INDENT}px` }"
          :title="row.symlink ? `${row.path} (link)` : row.path"
          @click="activate(row, { keepFocus: row.kind === 'directory' })"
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
          <span class="name">{{ row.name }}</span>
          <Link2 v-if="row.symlink" class="link-icon" :size="12" :stroke-width="1.75" aria-label="link" />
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
