<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import KeyChord from '@/components/ui/KeyChord.vue';
import Sash from '@/components/ui/Sash.vue';
import WelcomeView from '@/workbench/components/WelcomeView.vue';
import { useDocuments } from '@/stores/documents';
import { useWorkspace } from '@/stores/workspace';
import EditorGroup from './EditorGroup.vue';

const documents = useDocuments();
const workspace = useWorkspace();
const row = ref<HTMLElement | null>(null);
const widths = ref<number[]>([]);
let observer: ResizeObserver | null = null;
// Groups (and with them Monaco) mount with the first open file, not at startup.
const groupsWanted = ref(false);
watch(
  () => documents.docs.length,
  (count) => { if (count > 0) groupsWanted.value = true; },
  { immediate: true },
);

const MIN_GROUP = 220;

function measure(): void {
  widths.value = Array.from(row.value?.children ?? []).filter((el) => el.classList.contains('slot')).map((el) => el.getBoundingClientRect().width);
}

/** Resizes the pair of groups around a divider, keeping their combined width. */
function resizePair(index: number, leftWidth: number): void {
  const left = documents.groups[index];
  const right = documents.groups[index + 1];
  const total = (widths.value[index] ?? 0) + (widths.value[index + 1] ?? 0);
  if (!left || !right || total <= 0) return;
  const clamped = Math.min(total - MIN_GROUP, Math.max(MIN_GROUP, leftWidth));
  const weight = left.size + right.size;
  documents.setSizes(new Map([[left.id, (weight * clamped) / total], [right.id, (weight * (total - clamped)) / total]]));
}

function pairTotal(index: number): number {
  return (widths.value[index] ?? 0) + (widths.value[index + 1] ?? 0);
}

onMounted(() => {
  observer = new ResizeObserver(measure);
});

watch(
  () => documents.groups.map((g) => g.size),
  () => { void nextTick(measure); },
);

watch(row, (el, old) => {
  if (old) observer?.unobserve(old);
  if (el) observer?.observe(el);
});

onBeforeUnmount(() => {
  observer?.disconnect();
});
</script>

<template>
  <main class="area" aria-label="Editor">
    <div v-if="groupsWanted" v-show="documents.docs.length > 0" ref="row" class="groups">
      <div
        v-for="(group, index) in documents.groups"
        :key="group.id"
        class="slot"
        :style="{ flex: `${group.size} 1 0` }"
        @vue:mounted="measure"
        @vue:unmounted="measure"
      >
        <EditorGroup :group-id="group.id" :index="index" :count="documents.groups.length" class="fill" />
        <Sash
          v-if="index < documents.groups.length - 1"
          :value="Math.round(widths[index] ?? 0)"
          :min="MIN_GROUP"
          :max="Math.max(MIN_GROUP, Math.round(pairTotal(index) - MIN_GROUP))"
          :default-value="Math.round(pairTotal(index) / 2)"
          label="Resize editor groups"
          @resize="resizePair(index, $event)"
        />
      </div>
    </div>
    <template v-if="documents.docs.length === 0">
      <WelcomeView v-if="!workspace.info" />
      <div v-else class="idle">
        <p>Choose a file in Files, or go to one by name.</p>
        <p class="keys">
          <span>Go to file <KeyChord chord="Mod+P" /></span>
          <span>All commands <KeyChord chord="Mod+Shift+P" /></span>
          <span>Search <KeyChord chord="Mod+Shift+F" /></span>
        </p>
      </div>
    </template>
  </main>
</template>

<style scoped lang="scss">
.area {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--ground-editor);
}

.groups {
  display: flex;
  flex: 1;
  min-height: 0;
}

.slot {
  position: relative;
  display: flex;
  min-width: 0;
}

.slot + .slot {
  border-left: 1px solid var(--line);
}

.fill {
  flex: 1;
}

.idle {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  gap: var(--space-3);
  color: var(--ink-muted);
}

.idle p {
  margin: 0;
}

.keys {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: var(--space-2) var(--space-5);
  font-size: var(--text-sm);
}

.keys span {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}
</style>
