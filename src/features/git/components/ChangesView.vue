<script setup lang="ts">
import { ArrowDown, ArrowUp, GitBranch, RefreshCw, ShieldAlert } from 'lucide-vue-next';
import { computed, onMounted } from 'vue';
import { commands } from '@/services/commands';
import { useDocuments } from '@/stores/documents';
import { useGit } from '@/stores/git';
import { useWorkspace } from '@/stores/workspace';
import { baseName, parentPath } from '@/features/explorer/tree';
import type { GitFile } from '@/types/ipc';
import { staged, unstaged, type Change } from '../status';

const git = useGit();
const documents = useDocuments();
const workspace = useWorkspace();

interface Row {
  key: string;
  file: GitFile;
  change: Change;
}

const groups = computed(() => {
  const repo = git.repository;
  if (!repo) return [];
  const conflicts: Row[] = [];
  const indexed: Row[] = [];
  const working: Row[] = [];
  for (const file of repo.files) {
    const s = staged(file);
    const u = unstaged(file);
    if (u?.kind === 'conflicted') {
      conflicts.push({ key: `c:${file.path}`, file, change: u });
      continue;
    }
    if (s) indexed.push({ key: `s:${file.path}`, file, change: s });
    if (u) working.push({ key: `w:${file.path}`, file, change: u });
  }
  return [
    { id: 'conflicts', title: 'Conflicts', rows: conflicts },
    { id: 'staged', title: 'Staged', rows: indexed },
    { id: 'changes', title: 'Changes', rows: working },
  ].filter((g) => g.rows.length > 0);
});

const total = computed(() => git.repository?.files.length ?? 0);

function canOpen(row: Row): boolean {
  return !row.file.path.endsWith('/') && row.change.kind !== 'deleted';
}

function open(row: Row): void {
  if (canOpen(row)) void documents.open(row.file.path);
}

function folderOf(path: string): string {
  const trimmed = path.endsWith('/') ? path.slice(0, -1) : path;
  return parentPath(trimmed);
}

function nameOf(path: string): string {
  return path.endsWith('/') ? `${baseName(path.slice(0, -1))}/` : baseName(path);
}

onMounted(() => { git.refresh(); });
</script>

<template>
  <section class="pane" aria-labelledby="changes-heading">
    <header class="pane-header">
      <h2 id="changes-heading" class="title">Changes</h2>
      <button
        v-if="workspace.info"
        type="button"
        class="icon-btn"
        title="Refresh"
        aria-label="Refresh Git status"
        :disabled="git.loading"
        @click="git.refreshNow()"
      >
        <RefreshCw :size="14" :stroke-width="1.75" aria-hidden="true" />
      </button>
    </header>

    <div v-if="!workspace.info" class="note">
      <p>Open a folder to see its Git changes.</p>
    </div>
    <div v-else-if="git.status === null" class="note">
      <p>{{ git.loading ? 'Reading Git status…' : 'Git status has not been read yet.' }}</p>
    </div>
    <div v-else-if="git.status.state === 'restricted'" class="note">
      <p><ShieldAlert :size="14" :stroke-width="1.75" class="tone-ochre" aria-hidden="true" /> Git is off in Restricted Mode.</p>
      <p class="detail">A repository's own settings can make Git run programs, so WispCode only runs Git in folders you trust.</p>
      <button type="button" class="btn" @click="commands.execute('workspace.trust')">Trust Folder…</button>
    </div>
    <div v-else-if="git.status.state === 'unavailable'" class="note">
      <p>Git is not installed, or it is not on your PATH.</p>
      <p class="detail">Install Git, then restart WispCode.</p>
    </div>
    <div v-else-if="git.status.state === 'notRepository'" class="note">
      <p>This folder is not a Git repository.</p>
    </div>
    <div v-else-if="git.status.state === 'failed'" class="note">
      <p>Git status could not be read.</p>
      <p class="detail">{{ git.status.message }}</p>
      <button type="button" class="btn" @click="git.refreshNow()">Try Again</button>
    </div>
    <template v-else-if="git.repository">
      <div class="branch">
        <GitBranch :size="14" :stroke-width="1.75" aria-hidden="true" />
        <span class="name">{{ git.branchLabel }}</span>
        <span v-if="git.repository.ahead > 0" class="sync" :title="`${git.repository.ahead} commits not pushed to ${git.repository.upstream}`">
          <ArrowUp :size="12" :stroke-width="1.75" aria-hidden="true" />{{ git.repository.ahead }}
        </span>
        <span v-if="git.repository.behind > 0" class="sync" :title="`${git.repository.behind} commits on ${git.repository.upstream} not pulled`">
          <ArrowDown :size="12" :stroke-width="1.75" aria-hidden="true" />{{ git.repository.behind }}
        </span>
      </div>
      <p v-if="total === 0" class="note clean">No changes. The working tree matches the last commit.</p>
      <div v-else class="list">
        <section v-for="group in groups" :key="group.id" class="group" :aria-labelledby="`changes-${group.id}`">
          <h3 :id="`changes-${group.id}`" class="group-title">{{ group.title }} <span class="count">{{ group.rows.length }}</span></h3>
          <ul role="list">
            <li v-for="row in group.rows" :key="row.key">
              <button
                type="button"
                class="row"
                :class="{ 'is-deleted': row.change.kind === 'deleted' }"
                :disabled="!canOpen(row)"
                :title="`${row.file.path} — ${row.change.label}${row.file.original ? `, from ${row.file.original}` : ''}`"
                @click="open(row)"
              >
                <span class="file">{{ nameOf(row.file.path) }}</span>
                <span class="folder">{{ folderOf(row.file.path) }}</span>
                <span class="letter" :class="`tone-${row.change.tone}`" :aria-label="row.change.label">{{ row.change.letter }}</span>
              </button>
            </li>
          </ul>
        </section>
        <p v-if="git.repository.truncated" class="note detail">Only the first 5,000 changed files are listed.</p>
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

.note {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  color: var(--ink-muted);

  p {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
  }
}

.detail {
  font-size: var(--text-sm);
}

.branch {
  display: flex;
  align-items: center;
  gap: 6px;
  height: var(--row-height);
  padding: 0 var(--space-3);
  color: var(--ink-muted);
  font-size: var(--text-sm);
  flex: none;

  .name {
    overflow: hidden;
    color: var(--ink);
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.sync {
  display: inline-flex;
  align-items: center;
  font-variant-numeric: tabular-nums;
}

.list {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding-bottom: var(--space-3);
}

.group-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: var(--space-3) 0 2px;
  padding: 0 var(--space-3);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--ink-muted);
}

.count {
  font-weight: 400;
  font-variant-numeric: tabular-nums;
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

.row {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  width: 100%;
  height: var(--row-height);
  padding: 0 var(--space-2) 0 var(--space-4);
  border: 0;
  background: transparent;
  color: var(--ink);
  font-size: var(--text-md);
  line-height: var(--row-height);
  text-align: left;

  &:hover:not(:disabled) {
    background: var(--ground-hover);
  }

  &:disabled {
    color: var(--ink-muted);
  }

  &:focus-visible {
    outline-offset: -2px;
  }
}

.file {
  flex: none;
  max-width: 70%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.is-deleted .file {
  text-decoration: line-through;
  text-decoration-color: var(--rose);
}

.folder {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--ink-muted);
  font-size: var(--text-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.letter {
  flex: none;
  width: 14px;
  font-family: var(--font-code);
  font-size: var(--text-sm);
  font-weight: 600;
  text-align: center;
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
</style>
