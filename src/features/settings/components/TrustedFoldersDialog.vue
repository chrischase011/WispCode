<script setup lang="ts">
import { CircleAlert, X } from 'lucide-vue-next';
import { computed, nextTick, ref, watch } from 'vue';
import { useWorkspace } from '@/stores/workspace';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

const workspace = useWorkspace();
const element = ref<HTMLDialogElement | null>(null);
const filterInput = ref<HTMLInputElement | null>(null);
const closeButton = ref<HTMLButtonElement | null>(null);
const filter = ref('');
const error = ref('');

const FILTER_THRESHOLD = 6;

const visible = computed(() => {
  const needle = filter.value.trim().toLowerCase();
  if (!needle) return workspace.trustedFolders;
  return workspace.trustedFolders.filter((folder) => folder.toLowerCase().includes(needle));
});

watch(
  () => props.open,
  async (open) => {
    await nextTick();
    const el = element.value;
    if (!el) return;
    if (open && !el.open) {
      filter.value = '';
      error.value = '';
      el.showModal();
      void workspace.refreshTrusted();
      (filterInput.value ?? closeButton.value)?.focus();
    } else if (!open && el.open) {
      el.close();
    }
  },
  { immediate: true },
);

function onCancel(event: Event): void {
  event.preventDefault();
  emit('close');
}

async function remove(folder: string): Promise<void> {
  error.value = '';
  try {
    await workspace.removeTrusted(folder);
  } catch (cause) {
    error.value = `Could not stop trusting ${folder}: ${cause instanceof Error ? cause.message : String(cause)}`;
  }
}
</script>

<template>
  <dialog ref="element" class="dialog" aria-labelledby="trusted-title" aria-describedby="trusted-help" @cancel="onCancel">
    <header class="head">
      <h2 id="trusted-title" class="title">Trusted folders</h2>
      <span class="count">{{ workspace.trustedFolders.length }}</span>
    </header>
    <p id="trusted-help" class="help">Language servers and assistants run only in these folders and their subfolders.</p>

    <input
      v-if="workspace.trustedFolders.length > FILTER_THRESHOLD"
      ref="filterInput"
      v-model="filter"
      class="field"
      type="search"
      spellcheck="false"
      placeholder="Filter folders"
      aria-label="Filter trusted folders"
    />

    <ul v-if="visible.length" class="list" aria-label="Trusted folders">
      <li v-for="folder in visible" :key="folder" class="row">
        <span class="path" :title="folder">{{ folder }}</span>
        <button type="button" class="icon-btn" :aria-label="`Stop trusting ${folder}`" title="Stop trusting" @click="remove(folder)">
          <X :size="14" :stroke-width="1.75" aria-hidden="true" />
        </button>
      </li>
    </ul>
    <p v-else-if="workspace.trustedFolders.length" class="empty">No folders match.</p>
    <p v-else class="empty">No folders are trusted.</p>

    <p v-if="error" class="error" role="alert">
      <CircleAlert :size="14" :stroke-width="1.75" aria-hidden="true" />
      <span>{{ error }}</span>
    </p>

    <div class="buttons">
      <button ref="closeButton" type="button" class="btn btn--primary" @click="emit('close')">Done</button>
    </div>
  </dialog>
</template>

<style scoped lang="scss">
.dialog {
  display: none;
  flex-direction: column;
  gap: var(--space-3);
  width: min(560px, calc(100vw - 48px));
  max-height: min(560px, calc(100vh - 96px));
  padding: var(--space-5);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-md);
  background: var(--ground-raised);
  color: var(--ink);
  box-shadow: var(--shadow-overlay);
}

.dialog[open] {
  display: flex;
  animation: rise var(--duration) var(--ease-out);
}

.dialog::backdrop {
  background: var(--scrim);
}

@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
}

.head {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
}

.title {
  margin: 0;
  font-size: var(--text-lg);
  font-weight: 600;
}

.count {
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
  color: var(--ink-muted);
}

.help,
.empty {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--ink-muted);
}

.list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.row {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--space-2);
  min-height: 28px;
  padding-left: var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--ground-hover);
}

.path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-code);
  font-size: var(--text-xs);
  user-select: text;
}

.error {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin: 0;
  font-size: var(--text-sm);
  color: var(--rose);
  overflow-wrap: anywhere;
}

.error svg {
  flex: none;
  margin-top: 2px;
}

.buttons {
  display: flex;
  justify-content: flex-end;
  margin-top: var(--space-2);
}
</style>
