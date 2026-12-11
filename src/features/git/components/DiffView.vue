<script setup lang="ts">
import { Columns2, FileText, Minus, Plus, Rows2 } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type * as Monaco from 'monaco-editor/editor/editor.api';
import { loadMonaco } from '@/features/editor/loader';
import { editorOptions } from '@/features/editor/options';
import { IpcError, ipc } from '@/services/ipc';
import { diffTarget, useDocuments } from '@/stores/documents';
import { useGit } from '@/stores/git';
import { useSettings } from '@/stores/settings';

const props = defineProps<{ path: string }>();

const documents = useDocuments();
const git = useGit();
const settings = useSettings();

const target = computed(() => diffTarget(props.path));
const container = ref<HTMLElement | null>(null);
const problem = ref<string | null>(null);
const identical = ref(false);
const inline = ref(false);
const editable = ref(false);
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

// Imperative Monaco objects stay out of Vue reactivity.
let api: Awaited<ReturnType<typeof loadMonaco>> | null = null;
let diff: Monaco.editor.IStandaloneDiffEditor | null = null;
let original: Monaco.editor.ITextModel | null = null;
let modified: Monaco.editor.ITextModel | null = null;
/** Models this view created; a live document's model belongs to the documents store. */
const owned: Monaco.editor.ITextModel[] = [];
let loading = 0;

const title = computed(() =>
  target.value?.staged ? 'Staged changes, compared with the last commit' : 'Unstaged changes, compared with the staged version',
);

function reason(error: unknown): string {
  if (error instanceof IpcError && error.kind === 'binary') return 'This is a binary file, so it has no text diff.';
  if (error instanceof IpcError && error.kind === 'tooLarge') return 'This file is too large to compare here.';
  if (error instanceof IpcError && error.kind === 'encoding') return 'This file is not UTF-8 text, so it has no text diff.';
  return error instanceof Error ? error.message : 'The versions could not be read.';
}

function sideModel(text: string, side: string): Monaco.editor.ITextModel {
  if (!api || !target.value) throw new Error('Monaco is not loaded.');
  // A separate scheme keeps these copies apart from the editable file models.
  const uri = api.monaco.Uri.from({ scheme: 'wisp-git', path: `/${target.value.path}`, query: `${side}-${String(Date.now())}-${String(Math.random())}` });
  const model = api.monaco.editor.createModel(text, undefined, uri);
  owned.push(model);
  return model;
}

async function readWorking(path: string): Promise<{ model: Monaco.editor.ITextModel | null; text: string }> {
  const live = documents.model(path);
  if (live) return { model: live, text: '' };
  try {
    return { model: null, text: (await ipc.readText(path)).content };
  } catch (error) {
    if (error instanceof IpcError && error.kind === 'notFound') return { model: null, text: '' };
    throw error;
  }
}

/** The diff editor now; it can be disposed while a load awaits. */
function current(): Monaco.editor.IStandaloneDiffEditor | null {
  return diff;
}

async function load(): Promise<void> {
  const t = target.value;
  if (!t || !current() || !api) return;
  const ticket = ++loading;
  try {
    const before = (await ipc.gitShow(t.path, t.staged ? 'head' : 'index')) ?? (t.staged ? '' : await ipc.gitShow(t.path, 'head')) ?? '';
    const after = t.staged ? { model: null, text: (await ipc.gitShow(t.path, 'index')) ?? '' } : await readWorking(t.path);
    const editor = current();
    if (ticket !== loading || !editor) return;
    problem.value = null;
    if (original) original.setValue(before);
    else original = sideModel(before, 'original');
    if (after.model) {
      modified = after.model;
    } else if (modified && owned.includes(modified)) {
      modified.setValue(after.text);
    } else {
      modified = sideModel(after.text, 'modified');
    }
    const doc = documents.find(t.path);
    editable.value = after.model !== null && !(doc?.readonly ?? true);
    if (editor.getModel()?.modified !== modified || editor.getModel()?.original !== original) {
      editor.setModel({ original, modified });
    }
    editor.updateOptions({ readOnly: !editable.value });
  } catch (error) {
    if (ticket === loading) problem.value = reason(error);
  }
}

function applyOptions(): void {
  diff?.updateOptions({
    ...editorOptions(settings.values, reducedMotion.matches),
    renderSideBySide: !inline.value,
    readOnly: !editable.value,
    originalEditable: false,
    ignoreTrimWhitespace: false,
    renderOverviewRuler: true,
    hideUnchangedRegions: { enabled: true },
    stickyScroll: { enabled: false },
    readOnlyMessage: { value: 'Open the file to edit it.' },
  });
}

onMounted(async () => {
  try {
    api = await loadMonaco();
  } catch {
    problem.value = 'The editor could not be loaded.';
    return;
  }
  if (!container.value) return;
  diff = api.monaco.editor.createDiffEditor(container.value, { automaticLayout: true });
  applyOptions();
  diff.onDidUpdateDiff(() => {
    identical.value = (diff?.getLineChanges()?.length ?? 0) === 0;
  });
  await load();
});

watch(() => git.revision, () => { void load(); });
watch(() => (target.value ? documents.model(target.value.path) : null), () => { void load(); });
watch(() => settings.values, applyOptions);
watch(inline, applyOptions);

onBeforeUnmount(() => {
  loading++;
  diff?.setModel(null);
  diff?.dispose();
  diff = null;
  for (const model of owned) model.dispose();
});

async function toggleStage(): Promise<void> {
  const t = target.value;
  if (!t) return;
  if (t.staged) await git.unstage([t.path]);
  else await git.stage([t.path]);
}
</script>

<template>
  <div class="diff">
    <div class="bar">
      <span class="what" :title="title">{{ title }}</span>
      <span v-if="identical && !problem" class="same">No differences</span>
      <span class="spacer"></span>
      <button
        type="button"
        class="icon-btn"
        :title="inline ? 'Show side by side' : 'Show inline'"
        :aria-label="inline ? 'Show side by side' : 'Show inline'"
        @click="inline = !inline"
      >
        <component :is="inline ? Columns2 : Rows2" :size="14" :stroke-width="1.75" aria-hidden="true" />
      </button>
      <button v-if="target" type="button" class="text-btn" :disabled="git.busy" @click="toggleStage">
        <component :is="target.staged ? Minus : Plus" :size="14" :stroke-width="1.75" aria-hidden="true" />
        {{ target.staged ? 'Unstage' : 'Stage' }}
      </button>
      <button v-if="target" type="button" class="text-btn" @click="documents.open(target.path)">
        <FileText :size="14" :stroke-width="1.75" aria-hidden="true" />Open File
      </button>
    </div>
    <p v-if="problem" class="problem" role="status">{{ problem }}</p>
    <!-- monaco-component carries Monaco's theme variables for widgets mounted outside .monaco-editor. -->
    <div v-show="!problem" ref="container" class="host monaco-component"></div>
  </div>
</template>

<style scoped lang="scss">
.diff {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
}

.bar {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  height: 30px;
  flex: none;
  padding: 0 var(--space-2) 0 var(--space-3);
  font-size: var(--text-sm);
  color: var(--ink-muted);
  border-bottom: 1px solid var(--line);
}

.what {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.same {
  color: var(--ink);
}

.spacer {
  flex: 1;
}

.text-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 22px;
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  color: var(--ink);
  background: transparent;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-sm);

  &:hover:not(:disabled) {
    background: var(--ground-hover);
  }

  &:disabled {
    opacity: 0.5;
  }
}

.problem {
  margin: var(--space-4);
  color: var(--ink-muted);
}

.host {
  position: relative;
  flex: 1;
  min-height: 0;
}
</style>
