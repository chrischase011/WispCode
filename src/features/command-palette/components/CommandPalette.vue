<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import KeyChord from '@/components/ui/KeyChord.vue';
import { commands, type RegisteredCommand } from '@/services/commands';
import { useLayout } from '@/stores/layout';
import { fuzzyMatch, highlightRuns } from '../fuzzy';

const layout = useLayout();
const query = ref('');
const selected = ref(0);
const input = ref<HTMLInputElement | null>(null);
const list = ref<HTMLElement | null>(null);
/** Recently run command ids, most recent first, for this session. */
const recent = ref<string[]>([]);
let returnFocus: HTMLElement | null = null;

interface Item {
  command: RegisteredCommand;
  label: string;
  positions: number[];
  score: number;
}

const items = computed<Item[]>(() => {
  const results: Item[] = [];
  for (const command of commands.available()) {
    const label = `${command.category}: ${command.title}`;
    const match = fuzzyMatch(query.value, label);
    if (!match) continue;
    const recency = recent.value.indexOf(command.id);
    const boost = query.value.trim() === '' && recency !== -1 ? 1000 - recency : 0;
    results.push({ command, label, positions: match.positions, score: match.score + boost });
  }
  return results.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label));
});

watch(query, () => {
  selected.value = 0;
});

function optionId(index: number): string {
  return `palette-option-${index}`;
}

function close(): void {
  layout.paletteOpen = false;
  query.value = '';
  returnFocus?.focus();
}

async function run(item: Item | undefined): Promise<void> {
  if (!item) return;
  recent.value = [item.command.id, ...recent.value.filter((id) => id !== item.command.id)].slice(0, 8);
  close();
  await nextTick();
  await commands.execute(item.command.id);
}

function move(step: number): void {
  const count = items.value.length;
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
  else if (event.key === 'Enter') void run(items.value[selected.value]);
  else if (event.key === 'Escape') close();
  else return;
  event.preventDefault();
  event.stopPropagation();
}

onMounted(() => {
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  input.value?.focus();
});
</script>

<template>
  <div class="scrim" @mousedown.self="close">
    <div class="palette" role="dialog" aria-modal="true" aria-label="Command palette">
      <input
        ref="input"
        v-model="query"
        class="query"
        type="text"
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-autocomplete="list"
        :aria-activedescendant="items.length ? optionId(selected) : undefined"
        placeholder="Type a command"
        spellcheck="false"
        autocomplete="off"
        @keydown="onKeyDown"
        @blur="close"
      />
      <ul id="palette-list" ref="list" class="list" role="listbox" aria-label="Commands">
        <li
          v-for="(item, index) in items"
          :id="optionId(index)"
          :key="item.command.id"
          class="option"
          :class="{ 'is-selected': index === selected }"
          role="option"
          :aria-selected="index === selected"
          @mousedown.prevent="run(item)"
          @mousemove="selected = index"
        >
          <span class="label">
            <span v-for="(part, i) in highlightRuns(item.label, item.positions)" :key="i" :class="{ hit: part.match }">{{ part.text }}</span>
          </span>
          <KeyChord v-if="item.command.chord" :chord="item.command.chord" />
        </li>
        <li v-if="items.length === 0" class="empty" role="option" aria-disabled="true" aria-selected="false">
          No matching commands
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
