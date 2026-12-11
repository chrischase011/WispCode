<script setup lang="ts">
import { ArrowUp, CircleAlert, Copy, FileText, LoaderCircle, Paperclip, SquarePen, Square, TextSelect, X } from 'lucide-vue-next';
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { renderMarkdown } from '@/features/markdown/render';
import { ipc } from '@/services/ipc';
import { isMac } from '@/services/keybindings';
import { PROVIDERS, useAssistant, type ChatMessage } from '@/stores/assistant';
import { useNotices } from '@/stores/notices';
import { useWorkspace } from '@/stores/workspace';
import type { AssistantProvider, AssistantUsage } from '@/types/ipc';
import { attachmentLabel } from '../context';

const assistant = useAssistant();
const workspace = useWorkspace();
const notices = useNotices();
const log = ref<HTMLElement | null>(null);
const input = ref<HTMLTextAreaElement | null>(null);

const info = computed(() => PROVIDERS[assistant.provider]);
const restricted = computed(() => workspace.info !== null && !workspace.info.trusted);
const canSend = computed(() => assistant.installed !== null && !restricted.value && !assistant.running && assistant.draft.trim() !== '');
const disclosure = computed(() => {
  const n = assistant.attachments.length;
  const files = n === 0 ? 'no files' : `${n} attached ${n === 1 ? 'file' : 'files'}`;
  return `Sends your message and ${files} to ${info.value.vendor} through ${info.value.tool}.`;
});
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
const rendered = new Map<number, { text: string; html: string }>();
function html(message: ChatMessage): string {
  const cached = rendered.get(message.id);
  if (cached?.text === message.text) return cached.html;
  const out = renderMarkdown(message.text);
  rendered.set(message.id, { text: message.text, html: out });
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
    return [assistant.messages.length, last?.text.length, last?.pending.length, last?.status];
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
        <p v-if="assistant.messages.length === 0" class="intro">
          Ask about code, an error or a design. Attach the files the question is about; {{ info.name }} sees nothing else from your folder and cannot change files.
        </p>
        <article v-for="message in assistant.messages" :key="message.id" class="message" :class="`is-${message.role}`" :aria-busy="message.status === 'streaming'">
          <template v-if="message.role === 'user'">
            <p class="user-text">{{ message.text }}</p>
            <ul v-if="message.attachments.length > 0" class="sent-files" aria-label="Attached files">
              <li v-for="label in message.attachments" :key="label"><FileText :size="12" :stroke-width="1.75" aria-hidden="true" />{{ label }}</li>
            </ul>
          </template>
          <template v-else>
            <!-- eslint-disable-next-line vue/no-v-html -- sanitized by renderMarkdown -->
            <div v-if="message.text" class="reply" v-html="html(message)"></div>
            <p v-if="message.pending" class="streaming">{{ message.pending }}</p>
            <p v-if="message.status === 'streaming' && !message.text && !message.pending" class="waiting">
              <LoaderCircle class="spin" :size="13" :stroke-width="1.75" aria-hidden="true" />Waiting for {{ info.name }}…
            </p>
            <p v-for="(activity, i) in message.activities" :key="i" class="activity">{{ activity }}</p>
            <p v-if="message.error" class="problem" role="alert">
              <CircleAlert :size="13" :stroke-width="1.75" aria-hidden="true" /><span>{{ message.error }}</span>
            </p>
            <p v-if="message.status === 'cancelled'" class="activity">Stopped.</p>
            <div v-if="message.status === 'done' && message.text" class="meta">
              <span>{{ usageText(message.usage) }}</span>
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

  & + & {
    border-top: 1px solid var(--line);
  }

  p {
    margin: 0;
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

  :deep(table) {
    border-collapse: collapse;
    font-size: var(--text-sm);
  }

  :deep(th),
  :deep(td) {
    padding: 2px 6px;
    border: 1px solid var(--line);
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
}
</style>
