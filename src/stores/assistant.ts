import { defineStore } from 'pinia';
import { Channel } from '@tauri-apps/api/core';
import { computed, ref, shallowRef } from 'vue';
import { attachmentLabel, composePrompt, isSensitivePath, MAX_ATTACHMENT_CHARS, MAX_ATTACHMENTS, MAX_PROMPT_CHARS, type Attachment } from '@/features/assistant/context';
import { IpcError, ipc, isDesktop } from '@/services/ipc';
import { useDialog } from '@/stores/dialog';
import { useDocuments } from '@/stores/documents';
import { useEditorStatus } from '@/stores/editorStatus';
import { useNotices } from '@/stores/notices';
import { useSettings } from '@/stores/settings';
import type { AssistantEvent, AssistantProvider, AssistantUsage, DetectedAssistant } from '@/types/ipc';

export const PROVIDERS: Record<AssistantProvider, { name: string; vendor: string; tool: string; install: string }> = {
  claude: { name: 'Claude', vendor: 'Anthropic', tool: 'Claude Code', install: 'Install Claude Code, then run "claude" once in a terminal to sign in.' },
  codex: { name: 'Codex', vendor: 'OpenAI', tool: 'Codex CLI', install: 'Install the Codex CLI, then run "codex login" once in a terminal to sign in.' },
};

export interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  /** Finished text; for a reply being written, the messages completed so far. */
  text: string;
  /** Text streamed since the last completed message. */
  pending: string;
  attachments: string[];
  status: 'streaming' | 'done' | 'failed' | 'cancelled';
  activities: string[];
  usage: AssistantUsage | null;
  error: string | null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** One conversation with an optional assistant, run through its own CLI. */
export const useAssistant = defineStore('assistant', () => {
  const settings = useSettings();
  /** Null until the first check. */
  const detected = shallowRef<readonly DetectedAssistant[] | null>(null);
  const messages = ref<ChatMessage[]>([]);
  const draft = ref('');
  const attachments = ref<Attachment[]>([]);
  const session = ref<string | null>(null);
  const runId = ref<number | null>(null);
  const sending = ref(false);
  let nextId = 1;

  const provider = computed<AssistantProvider>(() => settings.values['assistant.provider']);
  const installed = computed(() => detected.value?.find((d) => d.provider === provider.value) ?? null);
  const running = computed(() => sending.value || runId.value !== null);

  async function detect(): Promise<void> {
    if (!isDesktop()) {
      detected.value = [];
      return;
    }
    try {
      detected.value = await ipc.assistantDetect();
    } catch {
      detected.value = [];
    }
  }

  function newChat(): void {
    if (runId.value !== null) void cancel();
    messages.value = [];
    session.value = null;
  }

  function setProvider(next: AssistantProvider): void {
    if (next === provider.value || running.value) return;
    settings.update('assistant.provider', next);
    newChat();
  }

  async function confirmSensitive(path: string): Promise<boolean> {
    const choice = await useDialog().ask({
      title: `Attach ${path.split('/').pop() ?? path}?`,
      message: 'This file may hold keys, passwords or tokens. Its contents would be sent to the assistant provider.',
      buttons: [
        { id: 'attach', label: 'Attach Anyway', kind: 'danger' },
        { id: 'cancel', label: 'Cancel' },
      ],
      cancelId: 'cancel',
    });
    return choice === 'attach';
  }

  async function attach(attachment: Attachment): Promise<void> {
    const notices = useNotices();
    const label = attachmentLabel(attachment);
    if (attachments.value.some((a) => attachmentLabel(a) === label)) return;
    if (attachments.value.length >= MAX_ATTACHMENTS) {
      notices.warning(`A message can carry up to ${MAX_ATTACHMENTS} attachments.`);
      return;
    }
    if (attachment.text.length > MAX_ATTACHMENT_CHARS) {
      notices.warning(`${label} is too long to attach. Select the part you need and attach the selection.`);
      return;
    }
    if (isSensitivePath(attachment.path) && !(await confirmSensitive(attachment.path))) return;
    attachments.value = [...attachments.value, attachment];
  }

  /** Attaches the active file as it is in the editor, including unsaved edits. */
  async function attachActiveFile(): Promise<void> {
    const documents = useDocuments();
    const path = documents.activePath;
    const model = path ? documents.model(path) : null;
    if (!path || !model) {
      useNotices().info('Open a file to attach it.');
      return;
    }
    await attach({ path, text: model.getValue() });
  }

  async function attachSelection(): Promise<void> {
    const selection = useEditorStatus().selection;
    const model = selection ? useDocuments().model(selection.path) : null;
    if (!selection || !model) {
      useNotices().info('Select lines in the editor to attach them.');
      return;
    }
    const [start, end] = selection.lines;
    const last = Math.min(end, model.getLineCount());
    const text = model.getValueInRange({ startLineNumber: start, startColumn: 1, endLineNumber: last, endColumn: model.getLineMaxColumn(last) });
    await attach({ path: selection.path, text, lines: [start, last] });
  }

  function detach(index: number): void {
    attachments.value = attachments.value.filter((_, i) => i !== index);
  }

  function apply(reply: ChatMessage, event: AssistantEvent): void {
    switch (event.type) {
      case 'session':
        session.value = event.id;
        break;
      case 'delta':
        reply.pending += event.text;
        break;
      case 'message':
        reply.text = reply.text ? `${reply.text}\n\n${event.text}` : event.text;
        reply.pending = '';
        break;
      case 'activity':
        reply.activities.push(event.label);
        break;
      case 'done':
        reply.usage = event.usage;
        reply.status = 'done';
        runId.value = null;
        break;
      case 'failed':
        reply.error = event.message;
        reply.status = 'failed';
        runId.value = null;
        break;
    }
  }

  function failureText(error: unknown): string {
    if (error instanceof IpcError) {
      if (error.kind === 'assistantMissing') return `${PROVIDERS[provider.value].tool} was not found on your PATH. ${PROVIDERS[provider.value].install}`;
      if (error.kind === 'assistantRestricted') return 'Assistants run only in trusted folders. Trust this folder to use one.';
    }
    return errorText(error);
  }

  async function send(): Promise<void> {
    const text = draft.value.trim();
    if (!text || running.value || !isDesktop()) return;
    const prompt = composePrompt(text, attachments.value);
    if (prompt.length > MAX_PROMPT_CHARS) {
      useNotices().warning('The message and its attachments are too long. Remove an attachment or attach a selection instead.');
      return;
    }
    const chosen = provider.value;
    messages.value.push({ id: nextId++, role: 'user', text, pending: '', attachments: attachments.value.map(attachmentLabel), status: 'done', activities: [], usage: null, error: null });
    messages.value.push({ id: nextId++, role: 'assistant', text: '', pending: '', attachments: [], status: 'streaming', activities: [], usage: null, error: null });
    // The reactive copy, so updates from the channel re-render.
    const reply = messages.value[messages.value.length - 1];
    if (!reply) return;
    draft.value = '';
    attachments.value = [];
    sending.value = true;
    const channel = new Channel<AssistantEvent>();
    channel.onmessage = (event) => {
      if (reply.status === 'streaming') apply(reply, event);
    };
    try {
      const id = await ipc.assistantSend({ provider: chosen, session: session.value, prompt }, channel);
      if (reply.status === 'streaming') runId.value = id;
      // Stopped while starting: end the run that has just begun.
      else if (reply.status === 'cancelled') void ipc.assistantCancel(id).catch(() => undefined);
    } catch (error) {
      reply.status = 'failed';
      reply.error = failureText(error);
    } finally {
      sending.value = false;
    }
  }

  async function cancel(): Promise<void> {
    const id = runId.value;
    runId.value = null;
    const reply = messages.value.findLast((m) => m.role === 'assistant');
    if (reply?.status === 'streaming') reply.status = 'cancelled';
    if (id !== null) await ipc.assistantCancel(id).catch(() => undefined);
  }

  return { detected, messages, draft, attachments, session, provider, installed, running, detect, newChat, setProvider, attachActiveFile, attachSelection, detach, send, cancel };
});
