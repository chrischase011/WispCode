<script setup lang="ts">
import { Braces, CircleAlert, CircleCheck, FileX, GitBranch, LoaderCircle, ShieldAlert, TriangleAlert } from 'lucide-vue-next';
import { computed } from 'vue';
import WispStroke from '@/components/ui/WispStroke.vue';
import { commands } from '@/services/commands';
import { useDocuments } from '@/stores/documents';
import { useEditorStatus } from '@/stores/editorStatus';
import { serverFor } from '@/features/lsp/servers';
import { useGit } from '@/stores/git';
import { useLanguageServers } from '@/stores/languageServers';
import { useSettings } from '@/stores/settings';
import { useWorkspace } from '@/stores/workspace';

const workspace = useWorkspace();
const documents = useDocuments();
const status = useEditorStatus();
const settings = useSettings();
const git = useGit();
const languageServers = useLanguageServers();

const doc = computed(() => (documents.active?.kind === 'text' ? documents.active : null));
const unsaved = computed(() => documents.dirtyDocs.length);
const changes = computed(() => git.repository?.files.length ?? 0);
const indentation = computed(() =>
  settings.values['editor.insertSpaces'] ? `Spaces: ${settings.values['editor.tabSize']}` : `Tab size: ${settings.values['editor.tabSize']}`,
);

/** The language server for the active file, when there is one worth showing. */
const server = computed(() => {
  const info = doc.value ? serverFor(doc.value.languageId) : undefined;
  if (!info) return null;
  const state = languageServers.states[info.id];
  if (state.status === 'idle' || state.status === 'restricted' || state.status === 'disabled') return null;
  const program = state.program ?? 'the language server';
  switch (state.status) {
    case 'missing':
      return { info, state, label: `${info.name}: no server`, title: `No ${info.name} language server was found on your PATH. Install one with: ${info.install}. Then run Restart Language Servers.` };
    case 'starting':
      return { info, state, label: info.name, title: `Starting ${program}…` };
    case 'failed':
      return { info, state, label: `${info.name} failed`, title: `${program} failed: ${state.detail ?? 'see the log'}. Click to show the log.` };
    default:
      return { info, state, label: state.progress ? `${info.name} · ${state.progress}` : info.name, title: `${program} is running. Click to show its log.` };
  }
});

function plural(n: number, one: string, many: string): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`;
}

function toggleEol(): void {
  if (doc.value) documents.setEol(doc.value.path, doc.value.eol === 'lf' ? 'crlf' : 'lf');
}

function toggleBom(): void {
  if (doc.value) documents.setBom(doc.value.path, !doc.value.bom);
}
</script>

<template>
  <footer class="status" aria-label="Status">
    <div class="group">
      <button
        v-if="workspace.info && git.branchLabel"
        type="button"
        class="item button"
        :title="changes > 0 ? `${git.branchLabel}: ${plural(changes, 'changed file', 'changed files')}. Show changes.` : `${git.branchLabel}. Show changes.`"
        @click="commands.execute('view.changes')"
      >
        <GitBranch :size="13" :stroke-width="1.75" aria-hidden="true" />
        <span class="branch">{{ git.branchLabel }}</span>
        <span v-if="changes > 0" class="muted">{{ plural(changes, 'change', 'changes') }}</span>
      </button>
      <button
        v-if="workspace.info && !workspace.info.trusted"
        type="button"
        class="item button restricted"
        title="Restricted Mode: Git, language servers and assistants are off. Click to trust this folder."
        @click="commands.execute('workspace.trust')"
      >
        <ShieldAlert :size="13" :stroke-width="1.75" aria-hidden="true" />Restricted
      </button>
      <span v-if="status.errors > 0 || status.warnings > 0" class="item problems" :title="`${plural(status.errors, 'error', 'errors')}, ${plural(status.warnings, 'warning', 'warnings')} in open files`">
        <template v-if="status.errors > 0"><CircleAlert :size="13" :stroke-width="1.75" class="error-icon" aria-hidden="true" />{{ plural(status.errors, 'error', 'errors') }}</template>
        <template v-if="status.warnings > 0"><TriangleAlert :size="13" :stroke-width="1.75" class="warn-icon" aria-hidden="true" />{{ plural(status.warnings, 'warning', 'warnings') }}</template>
      </span>
      <button v-if="unsaved > 0" type="button" class="item button unsaved" title="Save all (Ctrl+Alt+S)" @click="commands.execute('file.saveAll')">
        <WispStroke variant="glyph" />
        {{ unsaved }} unsaved
      </button>
      <span v-else-if="documents.docs.length > 0" class="item saved">
        <CircleCheck :size="13" :stroke-width="1.75" aria-hidden="true" />Saved
      </span>
    </div>

    <div v-if="doc" class="group">
      <span v-if="doc.disk === 'changed'" class="item warn">
        <TriangleAlert :size="13" :stroke-width="1.75" aria-hidden="true" />Changed on disk
      </span>
      <span v-else-if="doc.disk === 'deleted'" class="item error">
        <FileX :size="13" :stroke-width="1.75" aria-hidden="true" />Deleted on disk
      </span>
      <button type="button" class="item button" title="Go to line (Ctrl+G)" @click="commands.execute('go.line')">
        Ln {{ status.line }}, Col {{ status.column }}<template v-if="status.selected"> ({{ status.selected }} selected)</template>
      </button>
      <button type="button" class="item button" title="Indentation settings" @click="commands.execute('view.settings')">
        {{ indentation }}
      </button>
      <button type="button" class="item button" :title="doc.bom ? 'Saved with a byte order mark. Click to remove it.' : 'Click to save with a byte order mark.'" @click="toggleBom">
        {{ doc.bom ? 'UTF-8 with BOM' : 'UTF-8' }}
      </button>
      <button type="button" class="item button" :title="`Line endings: ${doc.eol === 'lf' ? 'LF' : 'CRLF'}. Click to switch.`" @click="toggleEol">
        {{ doc.eol === 'lf' ? 'LF' : 'CRLF' }}
      </button>
      <button
        v-if="server"
        type="button"
        class="item button server"
        :class="`is-${server.state.status}`"
        :title="server.title"
        @click="commands.execute('lsp.output')"
      >
        <LoaderCircle v-if="server.state.status === 'starting' || server.state.progress" :size="13" :stroke-width="1.75" class="spin" aria-hidden="true" />
        <CircleAlert v-else-if="server.state.status === 'failed'" :size="13" :stroke-width="1.75" aria-hidden="true" />
        <Braces v-else :size="13" :stroke-width="1.75" aria-hidden="true" />
        <span class="server-label">{{ server.label }}</span>
      </button>
      <button type="button" class="item button language" title="Change language mode" @click="commands.execute('editor.language')">
        {{ status.languageName || 'Plain Text' }}
      </button>
    </div>
  </footer>
</template>

<style scoped lang="scss">
.status {
  display: flex;
  justify-content: space-between;
  align-items: stretch;
  gap: var(--space-2);
  height: var(--status-height);
  flex: none;
  padding: 0 var(--space-1);
  font-size: var(--text-sm);
  color: var(--ink-muted);
  background: var(--ground-rail);
  border-top: 1px solid var(--line);
  font-variant-numeric: tabular-nums;
}

.group {
  display: flex;
  align-items: stretch;
  min-width: 0;
  overflow: hidden;
}

.item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 0 var(--space-2);
  white-space: nowrap;
}

.branch {
  max-width: 200px;
  overflow: hidden;
  color: var(--ink);
  text-overflow: ellipsis;
}

.muted {
  color: var(--ink-muted);
}

.button {
  border: 0;
  background: transparent;
  color: inherit;
  font-size: inherit;
}

.button:hover {
  background: var(--ground-hover);
  color: var(--ink);
}

.button:focus-visible {
  outline-offset: -2px;
}

.unsaved {
  color: var(--ember-ink);
}

.saved :deep(svg) {
  color: var(--sage);
}

.restricted :deep(svg),
.warn :deep(svg),
.warn-icon {
  color: var(--ochre);
}

.error :deep(svg),
.error-icon {
  color: var(--rose);
}

.problems {
  gap: 4px;

  svg + * {
    margin-right: var(--space-1);
  }
}

.language {
  color: var(--ink);
}

.server-label {
  max-width: 260px;
  overflow: hidden;
  text-overflow: ellipsis;
}

.server.is-missing {
  color: var(--ink-muted);
}

.server.is-failed :deep(svg) {
  color: var(--rose);
}

.spin {
  animation: spin 1.2s linear infinite;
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
