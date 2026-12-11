<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue';
import type * as Monaco from 'monaco-editor/editor/editor.api';
import { loadMonaco } from '../loader';
import { setActiveEditor } from '../activeEditor';
import { useDocuments } from '@/stores/documents';
import { useEditorStatus } from '@/stores/editorStatus';
import { useNotices } from '@/stores/notices';
import { useSettings } from '@/stores/settings';

const documents = useDocuments();
const settings = useSettings();
const status = useEditorStatus();

const container = ref<HTMLElement | null>(null);
const failed = ref(false);
// Imperative editor objects stay out of Vue reactivity.
let editor: Monaco.editor.IStandaloneCodeEditor | null = null;
let api: Awaited<ReturnType<typeof loadMonaco>> | null = null;
let shownPath: string | null = null;
const disposables: Monaco.IDisposable[] = [];
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function baseOptions(): Monaco.editor.IEditorOptions {
  const s = settings.values;
  return {
    fontFamily: s['editor.fontFamily'],
    fontSize: s['editor.fontSize'],
    lineHeight: s['editor.lineHeight'],
    wordWrap: s['editor.wordWrap'],
    renderWhitespace: s['editor.renderWhitespace'],
    lineNumbers: s['editor.lineNumbers'],
    minimap: { enabled: s['editor.minimap'] },
    cursorBlinking: reducedMotion.matches ? 'solid' : 'smooth',
    smoothScrolling: false,
    fontLigatures: false,
    padding: { top: 10, bottom: 10 },
    scrollBeyondLastLine: true,
    renderLineHighlight: 'line',
    bracketPairColorization: { enabled: false },
    guides: { indentation: true, bracketPairs: false },
    stickyScroll: { enabled: true, maxLineCount: 3 },
    occurrencesHighlight: 'singleFile',
    folding: true,
    mouseWheelZoom: false,
    links: false,
    automaticLayout: true,
    fixedOverflowWidgets: true,
    accessibilitySupport: 'auto',
  };
}

/** Large files turn off features whose cost grows with file size. */
function documentOptions(path: string | null): Monaco.editor.IEditorOptions {
  const doc = path ? documents.find(path) : undefined;
  const large = doc?.large ?? false;
  const options: Monaco.editor.IEditorOptions = {
    readOnly: doc?.readonly ?? false,
    readOnlyMessage: { value: 'This file is read-only on disk.' },
    ariaLabel: doc ? `${doc.name}, editor` : 'Editor',
  };
  if (large) {
    Object.assign(options, {
      minimap: { enabled: false },
      folding: false,
      stickyScroll: { enabled: false },
      occurrencesHighlight: 'off',
      renderWhitespace: 'none',
      wordWrap: 'off',
    } satisfies Monaco.editor.IEditorOptions);
  }
  return options;
}

function show(path: string | null): void {
  if (!editor || !api) return;
  if (shownPath && documents.find(shownPath)) {
    documents.saveViewState(shownPath, editor.saveViewState());
  }
  shownPath = path;
  const model = path ? documents.model(path) : null;
  editor.setModel(model);
  editor.updateOptions({ ...baseOptions(), ...documentOptions(path) });
  if (path && model) {
    const view = documents.viewState(path);
    if (view) editor.restoreViewState(view);
    status.languageName = api.languageName(model.getLanguageId());
    updateCursor();
  }
}

function updateCursor(): void {
  const selection = editor?.getSelection();
  const model = editor?.getModel();
  if (!selection || !model) return;
  status.line = selection.positionLineNumber;
  status.column = selection.positionColumn;
  status.selected = selection.isEmpty() ? 0 : model.getValueLengthInRange(selection);
}

onMounted(async () => {
  try {
    api = await loadMonaco();
  } catch {
    failed.value = true;
    useNotices().error('The editor could not be loaded. Restart WispCode to try again.');
    return;
  }
  if (!container.value) return;
  api.applyEditorTheme(settings.theme);
  editor = api.monaco.editor.create(container.value, {
    ...baseOptions(),
    model: null,
    theme: api.EDITOR_THEME,
  });
  setActiveEditor(editor);
  disposables.push(editor.onDidChangeCursorSelection(updateCursor));
  show(documents.activePath);
});

watch(
  () => documents.activePath,
  (path) => {
    show(path);
  },
);

// A document opened while Monaco was still loading.
watch(
  () => documents.docs.length,
  () => {
    if (shownPath !== documents.activePath) show(documents.activePath);
  },
);

watch(
  () => settings.values,
  () => {
    editor?.updateOptions({ ...baseOptions(), ...documentOptions(shownPath) });
    documents.applyOptionsToAll();
  },
);

watch(
  () => settings.theme,
  (theme) => {
    api?.applyEditorTheme(theme);
  },
);

watch(
  () => documents.active?.readonly,
  () => {
    editor?.updateOptions(documentOptions(shownPath));
  },
);

onBeforeUnmount(() => {
  if (editor && shownPath) documents.saveViewState(shownPath, editor.saveViewState());
  for (const d of disposables) d.dispose();
  setActiveEditor(null);
  editor?.dispose();
  editor = null;
});

defineExpose({
  focus: () => editor?.focus(),
});
</script>

<template>
  <!-- monaco-component: Monaco defines its theme colors (--vscode-*) on that class.
       With fixedOverflowWidgets it mounts the context menu in this element, outside
       .monaco-editor, so without the class the menu has no background. -->
  <div ref="container" class="host monaco-component" :class="{ 'is-failed': failed }"></div>
</template>

<style scoped lang="scss">
.host {
  position: absolute;
  inset: 0;
}

/* Monaco widgets (find, suggest) carry the overlay depth of the workbench. */
.host :deep(.monaco-editor .find-widget),
.host :deep(.monaco-editor .suggest-widget) {
  box-shadow: var(--shadow-overlay);
  border-radius: var(--radius-md);
}

.host :deep(.monaco-editor .find-widget) {
  border: 1px solid var(--line-strong);
}
</style>
