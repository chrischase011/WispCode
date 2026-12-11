<script setup lang="ts">
import { CaseSensitive, ChevronRight, CircleAlert, ListFilter, LoaderCircle, Regex, WholeWord, X } from 'lucide-vue-next';
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { baseName, parentPath } from '@/features/explorer/tree';
import { useDocuments } from '@/stores/documents';
import { useSearch } from '@/stores/search';
import { useWorkspace } from '@/stores/workspace';
import type { FileMatches, LineMatch } from '@/types/ipc';

const search = useSearch();
const documents = useDocuments();
const workspace = useWorkspace();

const input = ref<HTMLInputElement | null>(null);
const viewport = ref<HTMLElement | null>(null);
const scrollTop = ref(0);
const viewportHeight = ref(400);
const activeIndex = ref(-1);
let resizeObserver: ResizeObserver | null = null;

const ROW = 22;
const OVERSCAN = 8;

type Row =
  | { type: 'file'; key: string; file: FileMatches }
  | { type: 'match'; key: string; file: FileMatches; match: LineMatch };

const rows = computed<Row[]>(() => {
  const out: Row[] = [];
  for (const file of search.results) {
    out.push({ type: 'file', key: file.path, file });
    if (search.collapsed.has(file.path)) continue;
    for (const match of file.matches) out.push({ type: 'match', key: `${file.path}:${match.line}`, file, match });
  }
  return out;
});

const visible = computed(() => {
  const first = Math.max(0, Math.floor(scrollTop.value / ROW) - OVERSCAN);
  const last = Math.min(rows.value.length, Math.ceil((scrollTop.value + viewportHeight.value) / ROW) + OVERSCAN);
  return rows.value.slice(first, last).map((row, i) => ({ row, index: first + i }));
});

const status = computed(() => {
  if (search.problem) return null;
  if (search.running && search.results.length === 0) return 'Searching…';
  const files = search.results.length;
  const matches = search.matchCount;
  if (!search.query) return null;
  if (search.summary && files === 0) return 'No results. Check the spelling, the filters, or whether the files are ignored.';
  if (files === 0) return null;
  const text = `${matches.toLocaleString()} ${matches === 1 ? 'result' : 'results'} in ${files.toLocaleString()} ${files === 1 ? 'file' : 'files'}`;
  return search.running ? `${text}, searching…` : text;
});

function segments(match: LineMatch): { text: string; hit: boolean }[] {
  const out: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const [start, end] of match.ranges) {
    if (start > at) out.push({ text: match.preview.slice(at, start), hit: false });
    out.push({ text: match.preview.slice(start, end), hit: true });
    at = end;
  }
  if (at < match.preview.length) out.push({ text: match.preview.slice(at), hit: false });
  return out;
}

function rowId(index: number): string {
  return `search-row-${index}`;
}

function openRow(row: Row, focusEditor: boolean): void {
  if (row.type === 'file') {
    search.toggleCollapsed(row.file.path);
    return;
  }
  const first = row.match.ranges[0];
  const length = first ? first[1] - first[0] : 0;
  void documents.openAt(row.file.path, row.match.line, row.match.column, row.match.column + length).then(() => {
    if (!focusEditor) viewport.value?.focus();
  });
}

function ensureVisible(index: number): void {
  const el = viewport.value;
  if (!el || index < 0) return;
  const top = index * ROW;
  if (top < el.scrollTop) el.scrollTop = top;
  else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW - el.clientHeight;
}

function onKeyDown(event: KeyboardEvent): void {
  const count = rows.value.length;
  if (count === 0) return;
  const current = rows.value[activeIndex.value];
  if (event.key === 'ArrowDown') activeIndex.value = Math.min(count - 1, activeIndex.value + 1);
  else if (event.key === 'ArrowUp') activeIndex.value = Math.max(0, activeIndex.value - 1);
  else if (event.key === 'Home') activeIndex.value = 0;
  else if (event.key === 'End') activeIndex.value = count - 1;
  else if (event.key === 'Enter' && current) openRow(current, true);
  else if (event.key === ' ' && current) openRow(current, false);
  else if (event.key === 'ArrowLeft' && current?.type === 'file' && !search.collapsed.has(current.file.path)) search.toggleCollapsed(current.file.path);
  else if (event.key === 'ArrowRight' && current?.type === 'file' && search.collapsed.has(current.file.path)) search.toggleCollapsed(current.file.path);
  else return;
  event.preventDefault();
  ensureVisible(activeIndex.value);
}

function onQueryKey(event: KeyboardEvent): void {
  if (event.key === 'Enter') {
    event.preventDefault();
    void search.run();
  } else if (event.key === 'ArrowDown' && rows.value.length > 0) {
    event.preventDefault();
    activeIndex.value = 0;
    viewport.value?.focus();
  } else if (event.key === 'Escape' && search.running) {
    event.preventDefault();
    search.cancel();
  }
}

function focusInput(): void {
  void nextTick(() => {
    input.value?.focus();
    input.value?.select();
  });
}

watch(() => search.focusRequest, focusInput);
watch(rows, (list) => { if (activeIndex.value >= list.length) activeIndex.value = list.length - 1; });

onMounted(() => {
  focusInput();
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
  <section class="pane" aria-labelledby="search-heading">
    <header class="pane-header">
      <h2 id="search-heading" class="title">Search</h2>
      <button
        type="button"
        class="icon-btn"
        :aria-pressed="search.showFilters"
        title="Files to include or exclude"
        aria-label="Show file filters"
        @click="search.showFilters = !search.showFilters"
      >
        <ListFilter :size="14" :stroke-width="1.75" aria-hidden="true" />
      </button>
    </header>

    <div v-if="!workspace.info" class="note">Open a folder to search its files.</div>
    <template v-else>
      <div class="form">
        <div class="query">
          <input
            ref="input"
            v-model="search.query"
            class="field"
            type="text"
            spellcheck="false"
            autocomplete="off"
            placeholder="Search"
            aria-label="Search text"
            :aria-invalid="search.problem !== null"
            @input="search.schedule()"
            @keydown="onQueryKey"
          />
          <div class="toggles">
            <button type="button" class="toggle" :aria-pressed="search.caseSensitive" title="Match case" aria-label="Match case" @click="search.caseSensitive = !search.caseSensitive">
              <CaseSensitive :size="15" :stroke-width="1.75" aria-hidden="true" />
            </button>
            <button type="button" class="toggle" :aria-pressed="search.wholeWord" title="Match whole word" aria-label="Match whole word" @click="search.wholeWord = !search.wholeWord">
              <WholeWord :size="15" :stroke-width="1.75" aria-hidden="true" />
            </button>
            <button type="button" class="toggle" :aria-pressed="search.regex" title="Use regular expression" aria-label="Use regular expression" @click="search.regex = !search.regex">
              <Regex :size="15" :stroke-width="1.75" aria-hidden="true" />
            </button>
          </div>
        </div>
        <template v-if="search.showFilters">
          <label class="filter">
            <span>Files to include</span>
            <input v-model.lazy="search.include" class="field" type="text" spellcheck="false" placeholder="e.g. src, *.ts" />
          </label>
          <label class="filter">
            <span>Files to exclude</span>
            <input v-model.lazy="search.exclude" class="field" type="text" spellcheck="false" placeholder="e.g. dist, *.min.js" />
          </label>
        </template>
      </div>

      <p v-if="search.problem" class="problem" role="alert">
        <CircleAlert :size="13" :stroke-width="1.75" aria-hidden="true" />{{ search.problem }}
      </p>
      <p v-else-if="status" class="status" aria-live="polite">
        <LoaderCircle v-if="search.running" class="spin" :size="13" :stroke-width="1.75" aria-hidden="true" />
        <span>{{ status }}</span>
        <button v-if="search.running" type="button" class="link" @click="search.cancel()">Stop</button>
      </p>
      <p v-if="search.summary?.truncated" class="status">Showing the first 5,000 results. Narrow the search to see the rest.</p>

      <div
        ref="viewport"
        class="results"
        role="tree"
        aria-label="Search results"
        :tabindex="rows.length > 0 ? 0 : -1"
        :aria-activedescendant="activeIndex >= 0 ? rowId(activeIndex) : undefined"
        @scroll.passive="scrollTop = ($event.target as HTMLElement).scrollTop"
        @keydown="onKeyDown"
        @focus="activeIndex < 0 && rows.length > 0 && (activeIndex = 0)"
      >
        <div class="spacer" :style="{ height: `${rows.length * ROW}px` }">
          <template v-for="{ row, index } in visible" :key="row.key">
            <div
              v-if="row.type === 'file'"
              :id="rowId(index)"
              class="row file-row"
              :class="{ 'is-active': index === activeIndex }"
              role="treeitem"
              aria-level="1"
              :aria-expanded="!search.collapsed.has(row.file.path)"
              :style="{ transform: `translateY(${index * ROW}px)` }"
              :title="row.file.path"
              @click="activeIndex = index; openRow(row, false)"
            >
              <ChevronRight class="chevron" :class="{ 'is-open': !search.collapsed.has(row.file.path) }" :size="14" :stroke-width="1.75" aria-hidden="true" />
              <span class="name">{{ baseName(row.file.path) }}</span>
              <span class="folder">{{ parentPath(row.file.path) }}</span>
              <span class="count">{{ row.file.matches.length }}</span>
              <button type="button" class="dismiss" tabindex="-1" aria-label="Remove from results" title="Remove from results" @click.stop="search.dismiss(row.file.path)">
                <X :size="12" :stroke-width="1.75" aria-hidden="true" />
              </button>
            </div>
            <div
              v-else
              :id="rowId(index)"
              class="row match-row"
              :class="{ 'is-active': index === activeIndex }"
              role="treeitem"
              aria-level="2"
              :style="{ transform: `translateY(${index * ROW}px)` }"
              :title="`Line ${row.match.line}`"
              @click="activeIndex = index; openRow(row, true)"
            >
              <span class="line">{{ row.match.line }}</span>
              <span class="preview"><template v-for="(part, i) in segments(row.match)" :key="i"><mark v-if="part.hit">{{ part.text }}</mark><template v-else>{{ part.text }}</template></template></span>
            </div>
          </template>
        </div>
      </div>
    </template>
  </section>
</template>

<style scoped lang="scss">
.pane {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.pane-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  height: 30px;
  padding: 0 var(--space-2) 0 var(--space-3);
  flex: none;
}

.title {
  flex: 1;
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--ink);
}

.icon-btn[aria-pressed='true'] {
  color: var(--ink);
  background: var(--ground-active);
}

.note {
  padding: var(--space-2) var(--space-3);
  color: var(--ink-muted);
}

.form {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: 0 var(--space-3) var(--space-2);
  flex: none;
}

.query {
  position: relative;

  .field {
    width: 100%;
    padding-right: 82px;
  }
}

.toggles {
  position: absolute;
  top: 3px;
  right: 3px;
  display: flex;
  gap: 1px;
}

.toggle {
  display: grid;
  place-items: center;
  width: 24px;
  height: 22px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ink-muted);

  &:hover {
    color: var(--ink);
    background: var(--ground-hover);
  }

  &[aria-pressed='true'] {
    color: var(--ink);
    border-color: var(--ember);
    background: var(--ember-wash);
  }
}

.filter {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: var(--text-sm);
  color: var(--ink-muted);

  .field {
    width: 100%;
  }
}

.problem,
.status {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  padding: 0 var(--space-3) var(--space-2);
  font-size: var(--text-sm);
  color: var(--ink-muted);
  flex: none;
}

.problem {
  color: var(--ink);

  svg {
    flex: none;
    color: var(--rose);
  }
}

.link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--ember-ink);
  font-size: inherit;
  text-decoration: underline;
  text-underline-offset: 2px;
}

.results {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: auto;

  &:focus-visible {
    outline-offset: -2px;
  }
}

.spacer {
  position: relative;
}

.row {
  position: absolute;
  left: 0;
  right: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  height: 22px;
  padding-right: var(--space-2);
  white-space: nowrap;
  cursor: default;

  &:hover {
    background: var(--ground-hover);
  }

  &.is-active {
    background: var(--ground-active);
  }
}

.results:focus-visible .row.is-active {
  box-shadow: inset 0 0 0 1px var(--ember);
}

.file-row {
  padding-left: var(--space-2);
}

.chevron {
  flex: none;
  color: var(--ink-muted);
  transition: transform var(--duration) var(--ease-out);

  &.is-open {
    transform: rotate(90deg);
  }
}

.name {
  flex: none;
  color: var(--ink);
}

.folder {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--ink-muted);
  font-size: var(--text-sm);
  text-overflow: ellipsis;
}

.count {
  flex: none;
  color: var(--ink-muted);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}

.dismiss {
  display: none;
  place-items: center;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ink-muted);

  &:hover {
    color: var(--ink);
    background: var(--ground-active);
  }
}

.file-row:hover .dismiss {
  display: grid;
}

.match-row {
  padding-left: 30px;
  font-family: var(--font-code);
  font-size: var(--text-sm);
}

.line {
  flex: none;
  min-width: 3ch;
  color: var(--gutter);
  text-align: right;
  font-variant-numeric: tabular-nums;
}

.preview {
  min-width: 0;
  overflow: hidden;
  color: var(--ink-muted);
  text-overflow: ellipsis;
}

mark {
  border-radius: 2px;
  background: var(--selection);
  color: var(--ink);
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
