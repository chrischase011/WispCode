<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import KeyChord from '@/components/ui/KeyChord.vue';
import { fuzzyMatch, highlightRuns } from '../fuzzy';

export interface QuickPickItem {
  id: string;
  label: string;
  description?: string;
  chord?: string | null;
  /** Also matched when the label does not match, e.g. a file's full path. */
  filterText?: string;
}

const props = defineProps<{
  items: readonly QuickPickItem[];
  label: string;
  placeholder: string;
  emptyText: string;
  initialId?: string | undefined;
  /** Most rows shown at once; long lists stay fast to type in. */
  limit?: number | undefined;
}>();

const emit = defineEmits<{
  accept: [id: string];
  active: [id: string | null];
  close: [];
}>();

const query = ref('');
const selected = ref(0);
const input = ref<HTMLInputElement | null>(null);
const list = ref<HTMLElement | null>(null);
const uid = `quick-pick-${Math.random().toString(36).slice(2, 8)}`;
let returnFocus: HTMLElement | null = null;
let done = false;

interface Row {
  item: QuickPickItem;
  positions: number[];
  score: number;
}

// Without a query the caller's order stands; with one, best match first.
const rows = computed<Row[]>(() => {
  const q = query.value.trim();
  const result: Row[] = [];
  for (const item of props.items) {
    const match = fuzzyMatch(q, item.label);
    if (match) {
      result.push({ item, positions: match.positions, score: match.score });
      continue;
    }
    const fallback = item.filterText === undefined ? null : fuzzyMatch(q, item.filterText);
    // Ranked below label matches; positions refer to other text, so nothing is highlighted.
    if (fallback) result.push({ item, positions: [], score: fallback.score - 1000 });
  }
  const ordered = q === '' ? result : result.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));
  return props.limit === undefined ? ordered : ordered.slice(0, props.limit);
});

watch(query, () => {
  selected.value = 0;
});

watch(
  () => rows.value[selected.value]?.item.id ?? null,
  (id) => {
    emit('active', id);
  },
);

function optionId(index: number): string {
  return `${uid}-${index}`;
}

function close(): void {
  if (done) return;
  done = true;
  returnFocus?.focus();
  emit('close');
}

function accept(row: Row | undefined): void {
  if (!row || done) return;
  done = true;
  returnFocus?.focus();
  emit('accept', row.item.id);
}

function move(step: number): void {
  const count = rows.value.length;
  if (count === 0) return;
  selected.value = (selected.value + step + count) % count;
  void nextTick(() => {
    list.value?.querySelector(`#${optionId(selected.value)}`)?.scrollIntoView({ block: 'nearest' });
  });
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === 'ArrowDown') move(1);
  else if (event.key === 'ArrowUp') move(-1);
  else if (event.key === 'PageDown') move(8);
  else if (event.key === 'PageUp') move(-8);
  else if (event.key === 'Enter') accept(rows.value[selected.value]);
  else if (event.key === 'Escape') close();
  else return;
  event.preventDefault();
  event.stopPropagation();
}

onMounted(() => {
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const initial = props.initialId ? rows.value.findIndex((r) => r.item.id === props.initialId) : -1;
  if (initial > 0) move(initial);
  input.value?.focus();
});
</script>

<template>
  <div class="scrim" @mousedown.self="close">
    <div class="palette" role="dialog" aria-modal="true" :aria-label="label">
      <input
        ref="input"
        v-model="query"
        class="query"
        type="text"
        role="combobox"
        aria-expanded="true"
        :aria-controls="`${uid}-list`"
        aria-autocomplete="list"
        :aria-activedescendant="rows.length ? optionId(selected) : undefined"
        :placeholder="placeholder"
        spellcheck="false"
        autocomplete="off"
        @keydown="onKeyDown"
        @blur="close"
      />
      <ul :id="`${uid}-list`" ref="list" class="list" role="listbox" :aria-label="label">
        <li
          v-for="(row, index) in rows"
          :id="optionId(index)"
          :key="row.item.id"
          class="option"
          :class="{ 'is-selected': index === selected }"
          role="option"
          :aria-selected="index === selected"
          @mousedown.prevent="accept(row)"
          @mousemove="selected = index"
        >
          <span class="label">
            <span v-for="(part, i) in highlightRuns(row.item.label, row.positions)" :key="i" :class="{ hit: part.match }">{{ part.text }}</span>
          </span>
          <span v-if="row.item.description" class="description">{{ row.item.description }}</span>
          <KeyChord v-if="row.item.chord" :chord="row.item.chord" />
        </li>
        <li v-if="rows.length === 0" class="empty" role="option" aria-disabled="true" aria-selected="false">
          {{ emptyText }}
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped lang="scss">
.scrim {
  position: fixed;
  inset: 0;
  z-index: 40;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding-top: 8vh;
}

.palette {
  display: flex;
  flex-direction: column;
  width: min(620px, calc(100vw - 48px));
  max-height: min(460px, 70vh);
  background: var(--ground-raised);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-overlay);
  overflow: hidden;
  animation: rise var(--duration) var(--ease-out);
}

@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
}

.query {
  height: 40px;
  padding: 0 var(--space-3);
  border: 0;
  border-bottom: 1px solid var(--line);
  background: transparent;
  font-size: var(--text-lg);
  user-select: text;
  caret-color: var(--ember);
}

.query::placeholder {
  color: var(--ink-muted);
}

.list {
  margin: 0;
  padding: var(--space-1);
  overflow-y: auto;
  list-style: none;
}

.option {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--space-3);
  height: 30px;
  padding: 0 var(--space-2);
  border-radius: var(--radius-sm);
  color: var(--ink);
}

.option.is-selected {
  background: var(--ground-active);
}

.description {
  flex: none;
  font-size: var(--text-sm);
  color: var(--ink-muted);
}

.label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hit {
  color: var(--ember-ink);
  font-weight: 600;
}

.empty {
  padding: var(--space-3) var(--space-2);
  color: var(--ink-muted);
}
</style>
