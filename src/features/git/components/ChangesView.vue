<script setup lang="ts">
import { ArrowDown, ArrowUp, FileText, GitBranch, Minus, Plus, RefreshCw, ShieldAlert, Undo2 } from 'lucide-vue-next';
import { computed, onMounted, ref } from 'vue';
import { commands } from '@/services/commands';
import { ipc } from '@/services/ipc';
import { isMac } from '@/services/keybindings';
import { useDialog } from '@/stores/dialog';
import { diffKey, useDocuments } from '@/stores/documents';
import { useExplorer } from '@/stores/explorer';
import { useGit } from '@/stores/git';
import { useWorkspace } from '@/stores/workspace';
import { baseName, parentPath } from '@/features/explorer/tree';
import type { GitFile } from '@/types/ipc';
import { staged, unstaged, type Change } from '../status';

const git = useGit();
const documents = useDocuments();
const explorer = useExplorer();
const workspace = useWorkspace();
const dialog = useDialog();

type GroupId = 'conflicts' | 'staged' | 'changes';

interface Row {
  key: string;
  group: GroupId;
  file: GitFile;
  change: Change;
}

const message = ref('');
const amend = ref(false);
const trashName = /Windows/.test(navigator.userAgent) ? 'Recycle Bin' : 'Trash';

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
      conflicts.push({ key: `c:${file.path}`, group: 'conflicts', file, change: u });
      continue;
    }
    if (s) indexed.push({ key: `s:${file.path}`, group: 'staged', file, change: s });
    if (u) working.push({ key: `w:${file.path}`, group: 'changes', file, change: u });
  }
  return [
    { id: 'conflicts' as const, title: 'Conflicts', rows: conflicts },
    { id: 'staged' as const, title: 'Staged', rows: indexed },
    { id: 'changes' as const, title: 'Changes', rows: working },
  ].filter((g) => g.rows.length > 0);
});

const total = computed(() => git.repository?.files.length ?? 0);
const stagedCount = computed(() => groups.value.find((g) => g.id === 'staged')?.rows.length ?? 0);
const commitChord = isMac ? '⌘Enter' : 'Ctrl+Enter';
const commitBlocker = computed(() => {
  if (git.busy) return 'Git is busy.';
  if (!message.value.trim()) return 'Write a commit message first.';
  if (stagedCount.value === 0 && !amend.value) return 'Stage the changes you want to commit first.';
  return null;
});

const isFolder = (row: Row) => row.file.path.endsWith('/');
const isUntracked = (row: Row) => row.change.kind === 'untracked';

function open(row: Row): void {
  if (isFolder(row)) return;
  if (row.group === 'conflicts' || isUntracked(row)) {
    if (row.change.kind !== 'deleted') void documents.open(row.file.path);
    return;
  }
  void documents.open(diffKey(row.file.path, row.group === 'staged'));
}

function openFile(row: Row): void {
  if (!isFolder(row) && row.change.kind !== 'deleted') void documents.open(row.file.path);
}

function plain(path: string): string {
  return path.endsWith('/') ? path.slice(0, -1) : path;
}

async function stage(rows: Row[]): Promise<void> {
  await git.stage(rows.map((r) => r.file.path));
}

async function unstage(rows: Row[]): Promise<void> {
  await git.unstage(rows.map((r) => r.file.path));
}

/** Tracked files go back to their staged text; untracked ones move to the Recycle Bin. */
async function discard(rows: Row[]): Promise<void> {
  const tracked = rows.filter((r) => !isUntracked(r));
  const untracked = rows.filter(isUntracked);
  const one = rows.length === 1 ? rows[0] : undefined;
  const name = one ? baseName(plain(one.file.path)) : '';
  const parts: string[] = [];
  if (tracked.length > 0) parts.push(`${tracked.length === 1 && one ? 'Its' : `${String(tracked.length)} files'`} unstaged changes are lost; this cannot be undone.`);
  if (untracked.length > 0) parts.push(`${untracked.length === 1 && one ? 'The new file moves' : `${String(untracked.length)} new files move`} to the ${trashName}.`);
  const dirty = rows.filter((r) => documents.find(r.file.path)?.dirty).length;
  const choice = await dialog.ask({
    title: one ? `Discard changes to "${name}"?` : `Discard changes to ${String(rows.length)} files?`,
    message: parts.join(' '),
    ...(dirty > 0 ? { detail: 'Open files with unsaved edits keep those edits; save or close them afterwards.' } : {}),
    buttons: [
      { id: 'discard', label: 'Discard Changes', kind: 'danger' },
      { id: 'cancel', label: 'Cancel' },
    ],
    cancelId: 'cancel',
  });
  if (choice !== 'discard') return;
  if (tracked.length > 0) {
    const paths = tracked.map((r) => r.file.path);
    if (await git.discard(paths)) {
      for (const path of paths) {
        const doc = documents.find(path);
        if (doc && !doc.dirty) await documents.reload(path);
      }
    }
  }
  for (const row of untracked) {
    const path = plain(row.file.path);
    try {
      if (await ipc.fsTrash(path)) documents.forgetDeleted(path);
    } catch {
      // A file that is already gone needs nothing more.
    }
  }
  if (untracked.length > 0) {
    await explorer.refresh();
    git.refresh();
  }
}

async function commit(): Promise<void> {
  if (commitBlocker.value) return;
  const id = await git.commit(message.value, amend.value);
  if (id) {
    message.value = '';
    amend.value = false;
  }
}

function folderOf(path: string): string {
  return parentPath(plain(path));
}

function nameOf(path: string): string {
  return path.endsWith('/') ? `${baseName(plain(path))}/` : baseName(path);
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
      <form class="commit" @submit.prevent="commit">
        <label class="visually-hidden" for="commit-message">Commit message</label>
        <textarea
          id="commit-message"
          v-model="message"
          class="message"
          rows="3"
          spellcheck="true"
          :placeholder="`Commit message (${commitChord} to commit)`"
          @keydown.enter.exact.ctrl.prevent="commit"
          @keydown.enter.exact.meta.prevent="commit"
        ></textarea>
        <div class="commit-row">
          <label class="amend">
            <input v-model="amend" type="checkbox" :disabled="!git.repository.commit" />
            Amend last commit
          </label>
          <button type="submit" class="btn btn--primary" :disabled="commitBlocker !== null" :title="commitBlocker ?? `Commit staged changes (${commitChord})`">
            {{ amend ? 'Amend' : 'Commit' }}<template v-if="stagedCount > 0"> {{ stagedCount }}</template>
          </button>
        </div>
      </form>
      <p v-if="total === 0" class="note clean">No changes. The working tree matches the last commit.</p>
      <div v-else class="list">
        <section v-for="group in groups" :key="group.id" class="group" :aria-labelledby="`changes-${group.id}`">
          <div class="group-head">
            <h3 :id="`changes-${group.id}`" class="group-title">{{ group.title }} <span class="count">{{ group.rows.length }}</span></h3>
            <div class="actions">
              <button v-if="group.id === 'staged'" type="button" class="icon-btn" title="Unstage all" aria-label="Unstage all" :disabled="git.busy" @click="unstage(group.rows)">
                <Minus :size="14" :stroke-width="1.75" aria-hidden="true" />
              </button>
              <button v-if="group.id === 'changes'" type="button" class="icon-btn" title="Discard all changes" aria-label="Discard all changes" :disabled="git.busy" @click="discard(group.rows)">
                <Undo2 :size="14" :stroke-width="1.75" aria-hidden="true" />
              </button>
              <button v-if="group.id !== 'staged'" type="button" class="icon-btn" :title="group.id === 'conflicts' ? 'Mark all as resolved' : 'Stage all'" :aria-label="group.id === 'conflicts' ? 'Mark all as resolved' : 'Stage all'" :disabled="git.busy" @click="stage(group.rows)">
                <Plus :size="14" :stroke-width="1.75" aria-hidden="true" />
              </button>
            </div>
          </div>
          <ul role="list">
            <li v-for="row in group.rows" :key="row.key" class="item">
              <button
                type="button"
                class="row"
                :class="{ 'is-deleted': row.change.kind === 'deleted' }"
                :disabled="isFolder(row)"
                :title="`${row.file.path} — ${row.change.label}${row.file.original ? `, from ${row.file.original}` : ''}. ${row.group === 'conflicts' || isUntracked(row) ? 'Open the file.' : 'Show the changes.'}`"
                @click="open(row)"
              >
                <span class="file">{{ nameOf(row.file.path) }}</span>
                <span class="folder">{{ folderOf(row.file.path) }}</span>
              </button>
              <div class="row-actions">
                <button v-if="!isFolder(row) && row.change.kind !== 'deleted'" type="button" class="icon-btn" title="Open file" :aria-label="`Open ${nameOf(row.file.path)}`" @click="openFile(row)">
                  <FileText :size="14" :stroke-width="1.75" aria-hidden="true" />
                </button>
                <button v-if="row.group === 'changes'" type="button" class="icon-btn" title="Discard changes" :aria-label="`Discard changes to ${nameOf(row.file.path)}`" :disabled="git.busy" @click="discard([row])">
                  <Undo2 :size="14" :stroke-width="1.75" aria-hidden="true" />
                </button>
                <button v-if="row.group === 'staged'" type="button" class="icon-btn" title="Unstage" :aria-label="`Unstage ${nameOf(row.file.path)}`" :disabled="git.busy" @click="unstage([row])">
                  <Minus :size="14" :stroke-width="1.75" aria-hidden="true" />
                </button>
                <button v-else type="button" class="icon-btn" :title="row.group === 'conflicts' ? 'Mark as resolved' : 'Stage'" :aria-label="`${row.group === 'conflicts' ? 'Mark as resolved' : 'Stage'} ${nameOf(row.file.path)}`" :disabled="git.busy" @click="stage([row])">
                  <Plus :size="14" :stroke-width="1.75" aria-hidden="true" />
                </button>
              </div>
              <span class="letter" :class="`tone-${row.change.tone}`" :aria-label="row.change.label">{{ row.change.letter }}</span>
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

.commit {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-3) var(--space-2);
  flex: none;
}

.message {
  width: 100%;
  min-height: 52px;
  max-height: 200px;
  padding: 6px var(--space-2);
  font: inherit;
  font-size: var(--text-md);
  color: var(--ink);
  background: var(--ground-editor);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-sm);
  resize: vertical;

  &::placeholder {
    color: var(--ink-muted);
  }
}

.commit-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.amend {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--text-sm);
  color: var(--ink-muted);
}

.group-head {
  display: flex;
  align-items: center;
  margin: var(--space-3) 0 2px;
  padding: 0 var(--space-2) 0 var(--space-3);

  .actions {
    display: flex;
    margin-left: auto;
    opacity: 0;
  }

  &:hover .actions,
  &:focus-within .actions {
    opacity: 1;
  }
}

.group-title {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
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

.item {
  position: relative;
  display: flex;
  align-items: center;
  padding-right: var(--space-2);

  &:hover {
    background: var(--ground-hover);
  }

  .row-actions {
    display: none;
  }

  &:hover .row-actions,
  &:focus-within .row-actions {
    display: flex;
  }
}

.row-actions .icon-btn {
  width: 22px;
  height: 22px;
}

.row {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  flex: 1;
  min-width: 0;
  height: var(--row-height);
  padding: 0 var(--space-2) 0 var(--space-4);
  border: 0;
  background: transparent;
  color: var(--ink);
  font-size: var(--text-md);
  line-height: var(--row-height);
  text-align: left;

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
