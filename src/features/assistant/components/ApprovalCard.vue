<script setup lang="ts">
import { FilePen, SquareTerminal } from 'lucide-vue-next';
import { computed, ref } from 'vue';
import type { Approval } from '@/stores/assistant';
import { commandRule } from '../commands';
import { diffPatch, diffTexts, type DiffPreview } from '../diff';

const props = defineProps<{ approval: Approval; blocked: string | null }>();
const emit = defineEmits<{ decide: [accept: boolean]; allow: []; undo: [] }>();

const rule = computed(() => (props.approval.proposal.kind === 'command' ? commandRule(props.approval.proposal.command) : null));

/** Rows shown before "Show more"; long diffs stay compact in the chat. */
const COLLAPSED_ROWS = 40;
const expanded = ref(false);

interface FileView {
  path: string;
  label: string;
  preview: DiffPreview | null;
}

const files = computed<FileView[]>(() => {
  const proposal = props.approval.proposal;
  if (proposal.kind !== 'files') return [];
  return proposal.files.map((f) => {
    let preview: DiffPreview | null = null;
    if (f.after !== null) preview = diffTexts(f.before, f.after);
    else if (f.patch !== null) preview = diffPatch(f.patch);
    const label = f.before === null ? 'Create' : 'Change';
    return { path: f.path, label, preview };
  });
});

const totalRows = computed(() => files.value.reduce((n, f) => n + (f.preview?.rows.length ?? 0), 0));

/** Each file's rows, cut off after COLLAPSED_ROWS in total while collapsed. */
const shown = computed(() => {
  let budget = expanded.value ? Number.POSITIVE_INFINITY : COLLAPSED_ROWS;
  return files.value.map((f) => {
    const rows = f.preview?.rows.slice(0, Math.max(0, budget)) ?? [];
    budget -= rows.length;
    return { ...f, rows };
  });
});

const title = computed(() => {
  const proposal = props.approval.proposal;
  if (proposal.kind === 'command') return 'Run a command';
  const [only] = files.value;
  if (files.value.length === 1 && only) return `${only.label} ${only.path}`;
  return `Change ${files.value.length} files`;
});

const counts = computed(() => {
  const added = files.value.reduce((n, f) => n + (f.preview?.added ?? 0), 0);
  const removed = files.value.reduce((n, f) => n + (f.preview?.removed ?? 0), 0);
  return { added, removed };
});

const statusText = computed(() => {
  switch (props.approval.status) {
    case 'accepted':
      return props.approval.auto ? 'Accepted automatically' : 'Accepted';
    case 'rejected':
      return 'Rejected';
    case 'expired':
      return 'No longer waiting';
    case 'undone':
      return 'Undone';
    default:
      return '';
  }
});

const marks: Record<string, string> = { add: '+', remove: '−', context: ' ', gap: '' };
</script>

<template>
  <section class="card" :class="`is-${approval.status}`" :aria-label="title">
    <header class="head">
      <SquareTerminal v-if="approval.proposal.kind === 'command'" :size="13" :stroke-width="1.75" aria-hidden="true" />
      <FilePen v-else :size="13" :stroke-width="1.75" aria-hidden="true" />
      <span class="what" :title="title">{{ title }}</span>
      <span v-if="approval.proposal.kind === 'files'" class="counts">
        <span class="added">+{{ counts.added }}</span> <span class="removed">−{{ counts.removed }}</span>
        <span class="visually-hidden">: {{ counts.added }} lines added, {{ counts.removed }} removed</span>
      </span>
    </header>

    <template v-if="approval.proposal.kind === 'command'">
      <pre class="command">{{ approval.proposal.command }}</pre>
      <p v-if="approval.proposal.reason" class="note">{{ approval.proposal.reason }}</p>
    </template>
    <template v-else>
      <div v-for="file in shown" :key="file.path" class="file">
        <p v-if="files.length > 1" class="file-name">{{ file.label }} {{ file.path }}</p>
        <p v-if="!file.preview" class="note">No preview is available for this file.</p>
        <div v-else-if="file.rows.length > 0" class="diff">
          <div v-for="(row, i) in file.rows" :key="i" class="line" :class="`is-${row.kind}`">
            <span class="mark" aria-hidden="true">{{ marks[row.kind] }}</span>
            <span class="visually-hidden">{{ row.kind === 'add' ? 'Added: ' : row.kind === 'remove' ? 'Removed: ' : '' }}</span>
            <span class="text">{{ row.text }}</span>
          </div>
        </div>
      </div>
      <button v-if="!expanded && totalRows > COLLAPSED_ROWS" type="button" class="more" @click="expanded = true">
        Show {{ totalRows - COLLAPSED_ROWS }} more lines
      </button>
    </template>

    <p v-if="approval.status === 'pending' && approval.proposal.risky" class="note">
      {{ approval.proposal.kind === 'command' ? 'This command can reach outside the folder. Check it before you accept.' : 'Part of this change could not be previewed, so it always asks.' }}
    </p>
    <p v-if="approval.status === 'pending' && blocked" class="note is-blocked" role="status">{{ blocked }}</p>

    <footer class="foot">
      <template v-if="approval.status === 'pending'">
        <button type="button" class="btn btn--primary" :disabled="blocked !== null" @click="emit('decide', true)">Accept</button>
        <button v-if="rule" type="button" class="btn" :title="`Also run later commands that start with ${rule}, in this chat`" @click="emit('allow')">
          Accept and Allow <code>{{ rule }}</code>
        </button>
        <button type="button" class="btn" @click="emit('decide', false)">Reject</button>
      </template>
      <template v-else>
        <span class="status">{{ statusText }}</span>
        <button v-if="approval.status === 'accepted' && approval.proposal.kind === 'files'" type="button" class="btn" @click="emit('undo')">Undo</button>
      </template>
    </footer>
  </section>
</template>

<style scoped lang="scss">
.card {
  margin-top: var(--space-2);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-sm);
  background: var(--ground-editor);
  overflow: hidden;

  &.is-rejected,
  &.is-expired,
  &.is-undone {
    border-color: var(--line);

    .head,
    .diff {
      opacity: 0.6;
    }
  }

  p {
    margin: 0;
  }
}

.head {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px var(--space-2);
  border-bottom: 1px solid var(--line);
  font-size: var(--text-sm);

  svg {
    flex: none;
    color: var(--ink-muted);
  }
}

.what {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}

.counts {
  flex: none;
  font-family: var(--font-code);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}

.added {
  color: var(--sage);
}

.removed {
  color: var(--rose);
}

.file-name {
  padding: 4px var(--space-2) 0;
  color: var(--ink-muted);
  font-size: var(--text-xs);
}

.diff {
  padding: 2px 0;
  overflow-x: auto;
  font-family: var(--font-code);
  font-size: var(--text-xs);
  line-height: 1.55;
}

.line {
  display: flex;
  min-width: max-content;
  padding-right: var(--space-2);
  white-space: pre;

  &.is-add {
    background: color-mix(in srgb, var(--sage) 14%, transparent);
  }

  &.is-remove {
    background: color-mix(in srgb, var(--rose) 14%, transparent);
  }

  &.is-gap {
    color: var(--ink-faint);
    font-style: italic;
  }
}

.mark {
  flex: none;
  width: 18px;
  text-align: center;
  color: var(--ink-muted);
  user-select: none;
}

.command {
  margin: 0;
  padding: 6px var(--space-2);
  overflow-x: auto;
  font-family: var(--font-code);
  font-size: var(--text-xs);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.more {
  display: block;
  width: 100%;
  padding: 4px var(--space-2);
  border: 0;
  border-top: 1px solid var(--line);
  background: transparent;
  color: var(--ember-ink);
  font-size: var(--text-xs);
  text-align: left;

  &:hover {
    background: var(--ground-hover);
  }
}

.note {
  padding: 4px var(--space-2);
  color: var(--ink-muted);
  font-size: var(--text-xs);

  &.is-blocked {
    color: var(--ink);
  }
}

.foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1);
  padding: 5px var(--space-2);
  border-top: 1px solid var(--line);
}

.foot code {
  max-width: 14em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-code);
}

.status {
  flex: 1;
  color: var(--ink-muted);
  font-size: var(--text-xs);
}
</style>
