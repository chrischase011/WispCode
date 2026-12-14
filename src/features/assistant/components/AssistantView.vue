<script setup lang="ts">
import { ArrowUp, Bot, ChevronRight, CircleAlert, Copy, FileText, LoaderCircle, Paperclip, SquarePen, Square, TextSelect, X } from 'lucide-vue-next';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { renderMarkdown } from '@/features/markdown/render';
import { ipc } from '@/services/ipc';
import { isMac } from '@/services/keybindings';
import { ACCESS_LEVELS, PROVIDERS, useAssistant, type ChatMessage } from '@/stores/assistant';
import { useLayout } from '@/stores/layout';
import { useNotices } from '@/stores/notices';
import { usePrompt } from '@/stores/prompt';
import { useWorkspace } from '@/stores/workspace';
import type { AssistantAccess, AssistantProvider, AssistantUsage } from '@/types/ipc';
import { agentStatus, blocks } from '../blocks';
import { attachmentLabel } from '../context';
import ApprovalCard from './ApprovalCard.vue';
import { isModelName, MODEL_PRESETS } from '../models';

const assistant = useAssistant();
const layout = useLayout();
const workspace = useWorkspace();
const notices = useNotices();
const log = ref<HTMLElement | null>(null);
const input = ref<HTMLTextAreaElement | null>(null);

const info = computed(() => PROVIDERS[assistant.provider]);
const restricted = computed(() => workspace.info !== null && !workspace.info.trusted);
const canSend = computed(() => assistant.installed !== null && !restricted.value && !assistant.running && assistant.draft.trim() !== '');
const ACCESS_LABELS: Record<AssistantAccess, string> = {
  attach: 'Attached files only',
  read: 'Read this folder',
  edit: 'Read and edit this folder',
};
const levels = computed(() => ACCESS_LEVELS[assistant.provider]);
/** Codex folder access has not been tested against a real Codex install yet. */
const experimental = computed(() => assistant.provider === 'codex');
const accessLabel = (level: AssistantAccess): string => (experimental.value && level !== 'attach' ? `${ACCESS_LABELS[level]} (experimental)` : ACCESS_LABELS[level]);
const folderName = computed(() => workspace.info?.name ?? 'this folder');
const disclosure = computed(() => {
  const n = assistant.attachments.length;
  const files = n === 0 ? 'no files' : `${n} attached ${n === 1 ? 'file' : 'files'}`;
  if (assistant.effectiveAccess !== 'attach') return `Sends your message, ${files} and any file ${info.value.name} reads in ${folderName.value} to ${info.value.vendor} through ${info.value.tool}.`;
  return `Sends your message and ${files} to ${info.value.vendor} through ${info.value.tool}.`;
});
const accessHint = computed(() => {
  if (workspace.info === null) return 'Open a folder to let the assistant use it.';
  if (!workspace.info.trusted) return 'Trust this folder to let the assistant use it.';
  if (assistant.accessLocked) return 'Start a new chat to change this.';
  switch (assistant.effectiveAccess) {
    case 'read':
      return `${info.value.name} can list and read files here. It cannot change files or run commands. Files that may hold secrets are blocked.`;
    case 'edit':
      return `${info.value.name} can read files here, propose changes and ask to run commands. Nothing is written or run until you accept it.${experimental.value ? ' Experimental: Codex folder access is new and has not been tested widely.' : ''}`;
    default:
      return `${info.value.name} sees only the files you attach.`;
  }
});
const pendingCount = (message: ChatMessage): number => message.approvals.filter((a) => a.status === 'pending').length;

// Not a valid model name, so it never clashes with a stored one.
const OTHER_MODEL = '__other__';
const presets = computed(() => MODEL_PRESETS[assistant.provider]);
const customModel = computed(() => (assistant.model !== '' && !presets.value.some((p) => p.id === assistant.model) ? assistant.model : null));
const defaultLabel = computed(() => (assistant.defaultModel ? `Default (${assistant.defaultModel})` : 'Default model'));

async function onModel(event: Event): Promise<void> {
  const select = event.target as HTMLSelectElement;
  if (select.value !== OTHER_MODEL) {
    assistant.setModel(select.value);
    return;
  }
  select.value = assistant.model;
  const name = await usePrompt().ask({
    label: `${info.value.name} model`,
    placeholder: assistant.provider === 'claude' ? 'Alias or full name, for example claude-opus-5-5' : 'Model name',
    hint: 'Leave empty to use the default.',
    value: assistant.model,
    validate: (value) => (value.trim() === '' || isModelName(value.trim()) ? null : 'Use letters, digits and . _ - : / @ [ ] only.'),
  });
  if (name !== null) assistant.setModel(name.trim());
}

function onAccess(event: Event): void {
  assistant.setAccess((event.target as HTMLSelectElement).value as AssistantAccess);
}

function onAutoCommands(event: Event): void {
  const box = event.target as HTMLInputElement;
  const next = box.checked;
  box.checked = assistant.autoCommands;
  void assistant.setAutoCommands(next);
}

function stepText(message: ChatMessage): string | null {
  if (message.approvals.some((a) => a.status === 'pending')) return null;
  if (message.step === 'running') return 'Running the command…';
  if (message.step === 'writing' && message.pending) return null;
  return 'Thinking…';
}

function onAutoApprove(event: Event): void {
  const box = event.target as HTMLInputElement;
  const next = box.checked;
  box.checked = assistant.autoApprove;
  void assistant.setAutoApprove(next);
}
const sendChord = isMac ? '⌘Enter' : 'Ctrl+Enter';

function onProvider(event: Event): void {
  assistant.setProvider((event.target as HTMLSelectElement).value as AssistantProvider);
}

function usageText(usage: AssistantUsage | null): string {
  if (!usage) return '';
  const parts: string[] = [];
  if (usage.inputTokens !== null) parts.push(`${usage.inputTokens.toLocaleString()} in`);
  if (usage.outputTokens !== null) parts.push(`${usage.outputTokens.toLocaleString()} out`);
  if (usage.costUsd !== null) parts.push(`$${usage.costUsd.toFixed(usage.costUsd < 0.01 ? 4 : 2)}`);
  return parts.join(' · ');
}

// Replies are rendered once finished; streaming text stays plain so each delta is cheap.
const rendered = new Map<string, { text: string; html: string }>();
function html(key: string, text: string): string {
  const cached = rendered.get(key);
  if (cached?.text === text) return cached.html;
  const out = renderMarkdown(text);
  rendered.set(key, { text, html: out });
  return out;
}

function copy(message: ChatMessage): void {
  ipc.clipboardWriteText(message.text).then(
    () => notices.success('Copied the reply.'),
    () => notices.error('Could not copy the reply.'),
  );
}

/** Links in replies open in the browser, never inside WispCode. */
function onClick(event: MouseEvent): void {
  const anchor = (event.target as Element | null)?.closest('a');
  if (!anchor) return;
  event.preventDefault();
  const href = anchor.getAttribute('href') ?? '';
  if (!/^https?:\/\//i.test(href)) return;
  ipc.openUrl(href).catch((error: unknown) => {
    notices.error('The link could not be opened.', { detail: error instanceof Error ? error.message : String(error) });
  });
}

function onKey(event: KeyboardEvent): void {
  if (event.key === 'Enter' && (isMac ? event.metaKey : event.ctrlKey)) {
    event.preventDefault();
    void send();
  }
}

async function send(): Promise<void> {
  if (!canSend.value) return;
  await assistant.send();
  input.value?.focus();
}

function nearBottom(): boolean {
  const el = log.value;
  return !el || el.scrollHeight - el.scrollTop - el.clientHeight < 80;
}

// Follow the reply as it streams, unless the person has scrolled up to read.
watch(
  () => {
    const last = assistant.messages[assistant.messages.length - 1];
    return [assistant.messages.length, last?.text.length, last?.pending.length, last?.status, last?.parts.length];
  },
  () => {
    if (!nearBottom()) return;
    void nextTick(() => {
      if (log.value) log.value.scrollTop = log.value.scrollHeight;
    });
  },
  { flush: 'pre' },
);

onMounted(() => {
  if (assistant.detected === null) void assistant.detect();
  if (log.value) log.value.scrollTop = log.value.scrollHeight;
  input.value?.focus();
});
</script>

<template>
  <section class="pane" aria-labelledby="assistant-heading">
    <header class="pane-header">
      <h2 id="assistant-heading" class="title">Assistant</h2>
      <select class="field provider" aria-label="Assistant" :value="assistant.provider" :disabled="assistant.running" @change="onProvider">
        <option v-for="(p, id) in PROVIDERS" :key="id" :value="id">{{ p.name }}</option>
      </select>
      <button type="button" class="icon-btn" title="New chat" aria-label="New chat" :disabled="assistant.messages.length === 0" @click="assistant.newChat()">
        <SquarePen :size="14" :stroke-width="1.75" aria-hidden="true" />
      </button>
      <button type="button" class="icon-btn" title="Close" aria-label="Close assistant" @click="layout.assistantVisible = false">
        <X :size="14" :stroke-width="1.75" aria-hidden="true" />
      </button>
    </header>

    <div v-if="assistant.detected === null" class="note">
      <LoaderCircle class="spin" :size="13" :stroke-width="1.75" aria-hidden="true" />Looking for {{ info.tool }}…
    </div>
    <div v-else-if="!assistant.installed" class="setup">
      <p class="lead">{{ info.tool }} is not installed.</p>
      <p class="note-text">{{ info.install }} WispCode uses your own account and never sees your sign-in.</p>
      <button type="button" class="btn" @click="assistant.detect()">Check Again</button>
    </div>
    <template v-else>
      <div ref="log" class="log" role="log" aria-label="Conversation" @click="onClick">
        <p v-if="assistant.messages.length === 0 && assistant.effectiveAccess === 'edit'" class="intro">
          Ask {{ info.name }} to change code in this folder. Each change shows here as a diff, and nothing is written until you accept it.
        </p>
        <p v-else-if="assistant.messages.length === 0 && assistant.effectiveAccess === 'read'" class="intro">
          Ask about code in this folder. {{ info.name }} can list and read its files, but cannot change them or run commands. Files that may hold secrets are blocked.
        </p>
        <p v-else-if="assistant.messages.length === 0" class="intro">
          Ask about code, an error or a design. Attach the files the question is about; {{ info.name }} sees nothing else from your folder and cannot change files.
        </p>
        <article v-for="message in assistant.messages" :key="message.id" class="message" :class="`is-${message.role}`" :aria-busy="message.status === 'streaming'">
          <p class="who">{{ message.role === 'user' ? 'You' : info.name }}</p>
          <template v-if="message.role === 'user'">
            <p class="user-text">{{ message.text }}</p>
            <ul v-if="message.attachments.length > 0" class="sent-files" aria-label="Attached files">
              <li v-for="label in message.attachments" :key="label"><FileText :size="12" :stroke-width="1.75" aria-hidden="true" />{{ label }}</li>
            </ul>
          </template>
          <template v-else>
            <template v-for="block in blocks(message)" :key="block.key">
              <!-- eslint-disable-next-line vue/no-v-html -- sanitized by renderMarkdown -->
              <div v-if="block.kind === 'text'" class="reply" v-html="html(block.key, block.text)"></div>
              <ApprovalCard
                v-else-if="block.kind === 'card'"
                class="card"
                :approval="block.approval"
                :blocked="assistant.blockedReason(block.approval)"
                @decide="assistant.decide(block.approval, $event)"
                @allow="assistant.allowSimilar(block.approval)"
                @undo="assistant.undo(block.approval)"
              />
              <details v-else-if="block.kind === 'agent'" class="fold agent">
                <summary>
                  <ChevronRight class="chevron" :size="12" :stroke-width="2" aria-hidden="true" />
                  <LoaderCircle v-if="block.agent.status === 'running'" class="spin" :size="12" :stroke-width="1.75" aria-hidden="true" />
                  <Bot v-else :size="12" :stroke-width="1.75" aria-hidden="true" />
                  <span class="fold-label">{{ block.agent.label }}</span>
                  <span class="fold-count">{{ agentStatus(block.agent) }}</span>
                </summary>
                <ul class="fold-list">
                  <li v-for="(label, i) in block.agent.activities" :key="i">{{ label }}</li>
                  <li v-if="block.agent.activities.length === 0">No steps yet.</li>
                </ul>
              </details>
              <p v-else-if="block.labels.length === 1" class="activity">{{ block.labels[0] }}</p>
              <details v-else class="fold">
                <summary>
                  <ChevronRight class="chevron" :size="12" :stroke-width="2" aria-hidden="true" />
                  <span class="fold-count">{{ block.labels.length }} steps</span>
                  <span class="fold-label">{{ block.labels[block.labels.length - 1] }}</span>
                </summary>
                <ul class="fold-list">
                  <li v-for="(label, i) in block.labels" :key="i">{{ label }}</li>
                </ul>
              </details>
            </template>
            <p v-if="message.pending" class="streaming">{{ message.pending }}</p>
            <button v-if="pendingCount(message) > 1" type="button" class="btn accept-all" @click="assistant.acceptAll(message)">
              Accept All ({{ pendingCount(message) }})
            </button>
            <p v-if="message.error" class="problem" role="alert">
              <CircleAlert :size="13" :stroke-width="1.75" aria-hidden="true" /><span>{{ message.error }}</span>
            </p>
            <template v-if="message.status === 'streaming'">
              <p v-if="message.approvals.some((a) => a.status === 'pending')" class="waiting">Waiting for your approval</p>
              <p v-else-if="stepText(message)" class="waiting">
                <LoaderCircle class="spin" :size="13" :stroke-width="1.75" aria-hidden="true" />{{ stepText(message) }}
              </p>
            </template>
            <p v-if="message.status === 'cancelled'" class="activity">Stopped.</p>
            <div v-if="message.status === 'done' && message.text" class="meta">
              <span>{{ [message.model, usageText(message.usage)].filter(Boolean).join(' · ') }}</span>
              <button type="button" class="icon-btn" title="Copy reply" aria-label="Copy reply" @click="copy(message)">
                <Copy :size="13" :stroke-width="1.75" aria-hidden="true" />
              </button>
            </div>
          </template>
        </article>
      </div>

      <form class="composer" @submit.prevent="send">
        <p v-if="restricted" class="problem">
          <CircleAlert :size="13" :stroke-width="1.75" aria-hidden="true" /><span>Assistants run only in trusted folders. Trust this folder to use one.</span>
        </p>
        <ul v-if="assistant.attachments.length > 0" class="chips" aria-label="Files to send">
          <li v-for="(a, i) in assistant.attachments" :key="attachmentLabel(a)" class="chip">
            <FileText :size="12" :stroke-width="1.75" aria-hidden="true" />
            <span class="chip-label" :title="attachmentLabel(a)">{{ attachmentLabel(a) }}</span>
            <button type="button" class="chip-remove" :aria-label="`Remove ${attachmentLabel(a)}`" @click="assistant.detach(i)">
              <X :size="11" :stroke-width="1.75" aria-hidden="true" />
            </button>
          </li>
        </ul>
        <label class="visually-hidden" for="assistant-input">Message</label>
        <textarea
          id="assistant-input"
          ref="input"
          v-model="assistant.draft"
          class="input"
          rows="3"
          :placeholder="`Message ${info.name} (${sendChord} to send)`"
          @keydown="onKey"
        ></textarea>
        <div class="options">
          <select
            class="field access"
            aria-label="Folder access"
            aria-describedby="assistant-access-hint"
            :title="accessHint"
            :value="assistant.effectiveAccess"
            :disabled="!assistant.folderAvailable || assistant.accessLocked"
            @change="onAccess"
          >
            <option v-for="level in levels" :key="level" :value="level">{{ accessLabel(level) }}</option>
          </select>
          <select
            class="field model"
            aria-label="Model"
            title="Model for the next message"
            :value="assistant.model"
            :disabled="assistant.running"
            @change="onModel"
          >
            <option value="">{{ defaultLabel }}</option>
            <option v-for="p in presets" :key="p.id" :value="p.id">{{ p.label }}</option>
            <option v-if="customModel" :value="customModel">{{ customModel }}</option>
            <option :value="OTHER_MODEL">Other model…</option>
          </select>
        </div>
        <p id="assistant-access-hint" class="hint">{{ accessHint }}</p>
        <label v-if="assistant.effectiveAccess === 'edit'" class="auto">
          <input type="checkbox" :checked="assistant.autoApprove" @change="onAutoApprove" />
          Accept changes without asking
        </label>
        <label v-if="assistant.effectiveAccess === 'edit'" class="auto">
          <input type="checkbox" :checked="assistant.autoCommands" @change="onAutoCommands" />
          Also run commands without asking
        </label>
        <p v-if="assistant.effectiveAccess === 'edit' && assistant.commandRules.length > 0" class="rules">
          <span>Allowed in this chat:</span>
          <span v-for="rule in assistant.commandRules" :key="rule" class="rule">
            <code>{{ rule }}</code>
            <button type="button" class="chip-remove" :aria-label="`Stop allowing ${rule}`" @click="assistant.removeCommandRule(rule)">
              <X :size="11" :stroke-width="1.75" aria-hidden="true" />
            </button>
          </span>
        </p>
        <div class="row">
          <button type="button" class="icon-btn" title="Attach the open file" aria-label="Attach the open file" @click="assistant.attachActiveFile()">
            <Paperclip :size="14" :stroke-width="1.75" aria-hidden="true" />
          </button>
          <button type="button" class="icon-btn" title="Attach the selected lines" aria-label="Attach the selected lines" @click="assistant.attachSelection()">
            <TextSelect :size="14" :stroke-width="1.75" aria-hidden="true" />
          </button>
          <span class="spacer"></span>
          <button v-if="assistant.running" type="button" class="btn" @click="assistant.cancel()">
            <Square :size="11" :stroke-width="2" aria-hidden="true" />Stop
          </button>
          <button v-else type="submit" class="btn btn--primary" :disabled="!canSend" :title="`Send (${sendChord})`">
            <ArrowUp :size="13" :stroke-width="2" aria-hidden="true" />Send
          </button>
        </div>
        <p class="disclosure">{{ disclosure }}</p>
      </form>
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

.provider {
  height: 22px;
  padding: 0 var(--space-1);
  font-size: var(--text-sm);
}

.note {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: var(--space-2) var(--space-3);
  color: var(--ink-muted);
  font-size: var(--text-sm);
}

.setup {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);

  p {
    margin: 0;
  }
}

.lead {
  color: var(--ink);
}

.note-text,
.intro {
  color: var(--ink-muted);
  font-size: var(--text-sm);
}

.log {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: var(--space-1) var(--space-3) var(--space-2);
}

.intro {
  margin: var(--space-1) 0 0;
}

.message {
  padding: var(--space-2) 0;

  p {
    margin: 0;
  }
}

.who {
  margin-bottom: 2px;
  color: var(--ink-muted);
  font-size: var(--text-xs);
  font-weight: 600;
}

// The person's turn sits in a quiet block; the reply runs on the pane itself.
.is-user {
  margin-top: var(--space-2);
  padding: 6px var(--space-2) var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--ground-hover);

  &:first-of-type {
    margin-top: var(--space-1);
  }
}

.user-text {
  color: var(--ink);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.sent-files {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 10px;
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
  color: var(--ink-muted);
  font-size: var(--text-xs);

  li {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
}

.is-assistant {
  color: var(--ink);
}

.streaming {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.waiting,
.activity {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
  color: var(--ink-muted);
  font-size: var(--text-sm);
}

.problem {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  margin-top: 4px;
  color: var(--ink);
  font-size: var(--text-sm);
  overflow-wrap: anywhere;

  svg {
    flex: none;
    margin-top: 2px;
    color: var(--rose);
  }
}

.meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 2px;
  color: var(--ink-muted);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}

.reply {
  overflow-wrap: anywhere;

  :deep(p),
  :deep(ul),
  :deep(ol),
  :deep(pre),
  :deep(blockquote),
  :deep(table) {
    margin: 0 0 var(--space-2);
  }

  :deep(> :last-child) {
    margin-bottom: 0;
  }

  :deep(ul),
  :deep(ol) {
    padding-left: 1.25em;
  }

  :deep(h1),
  :deep(h2),
  :deep(h3),
  :deep(h4) {
    margin: var(--space-2) 0 var(--space-1);
    font-size: var(--text-md);
    font-weight: 600;
  }

  :deep(code) {
    font-family: var(--font-code);
    font-size: 0.92em;
  }

  :deep(pre) {
    padding: var(--space-2);
    overflow-x: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    background: var(--ground-editor);
    font-size: var(--text-sm);
    line-height: 1.5;
  }

  :deep(a) {
    color: var(--ember-ink);
    text-underline-offset: 2px;
  }

  :deep(blockquote) {
    padding-left: var(--space-2);
    border-left: 2px solid var(--line-strong);
    color: var(--ink-muted);
  }

  // Wide tables scroll on their own instead of the whole conversation.
  :deep(table) {
    display: block;
    max-width: 100%;
    overflow-x: auto;
    border-collapse: collapse;
    font-size: var(--text-sm);
  }

  :deep(th),
  :deep(td) {
    min-width: 6em;
    padding: 2px 6px;
    border: 1px solid var(--line);
    overflow-wrap: break-word;
    vertical-align: top;
  }
}

.composer {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-2) var(--space-3);
  border-top: 1px solid var(--line);
  flex: none;

  p {
    margin: 0;
  }
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 1px 2px 1px 6px;
  border: 1px solid var(--line);
  border-radius: var(--radius-sm);
  background: var(--ground-hover);
  font-size: var(--text-xs);
  color: var(--ink);
}

.chip-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chip-remove {
  display: grid;
  place-items: center;
  width: 16px;
  height: 16px;
  padding: 0;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ink-muted);

  &:hover {
    color: var(--ink);
    background: var(--ground-active);
  }
}

.input {
  width: 100%;
  min-height: 56px;
  max-height: 240px;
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

.row {
  display: flex;
  align-items: center;
  gap: 2px;

  .btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
}

.spacer {
  flex: 1;
}

.options {
  display: flex;
  gap: var(--space-1);
}

.access,
.model {
  min-width: 0;
  height: 24px;
  padding: 0 var(--space-1);
  font-size: var(--text-sm);
}

.access {
  flex: 1 1 auto;
}

.model {
  flex: 0 1 150px;
}

.hint {
  color: var(--ink-muted);
  font-size: var(--text-xs);
}

.auto {
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--ink);
  font-size: var(--text-sm);
  user-select: none;

  input {
    margin: 0;
    accent-color: var(--ember);
  }
}

.rules {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  color: var(--ink-muted);
  font-size: var(--text-xs);
}

.rule {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  color: var(--ink);

  code {
    font-family: var(--font-code);
  }
}

.card,
.accept-all {
  margin-top: var(--space-2);
}

.reply + .reply,
.fold + .reply,
.activity + .reply,
.card + .reply {
  margin-top: var(--space-2);
}

.fold {
  margin-top: 4px;
  color: var(--ink-muted);
  font-size: var(--text-sm);

  summary {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    padding: 1px 0;
    border-radius: var(--radius-sm);
    list-style: none;
    cursor: pointer;

    &::-webkit-details-marker {
      display: none;
    }

    &:hover {
      color: var(--ink);
    }

    svg {
      flex: none;
    }
  }

  &[open] .chevron {
    transform: rotate(90deg);
  }
}

.chevron {
  transition: transform var(--duration) var(--ease-out);
}

.agent summary {
  color: var(--ink);
}

.fold-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.fold-count {
  flex: none;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.agent .fold-count::before {
  content: '·';
  margin-right: 6px;
}

.fold-list {
  margin: 2px 0 0 5px;
  padding: 0 0 0 12px;
  border-left: 1px solid var(--line);
  list-style: none;
  overflow-wrap: anywhere;

  li {
    padding: 1px 0;
  }
}

.disclosure {
  color: var(--ink-muted);
  font-size: var(--text-xs);
}

.spin {
  animation: spin 900ms linear infinite;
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

  .chevron {
    transition: none;
  }
}
</style>
