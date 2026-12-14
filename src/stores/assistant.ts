import { defineStore } from 'pinia';
import { Channel } from '@tauri-apps/api/core';
import { computed, ref, shallowRef, watch } from 'vue';
import { commandRule, matchesRule } from '@/features/assistant/commands';
import { attachmentLabel, composePrompt, isSensitivePath, MAX_ATTACHMENT_CHARS, MAX_ATTACHMENTS, MAX_PROMPT_CHARS, type Attachment } from '@/features/assistant/context';
import { IpcError, ipc, isDesktop } from '@/services/ipc';
import { useDialog } from '@/stores/dialog';
import { useDocuments } from '@/stores/documents';
import { useEditorStatus } from '@/stores/editorStatus';
import { useNotices } from '@/stores/notices';
import { useSettings } from '@/stores/settings';
import { useWorkspace } from '@/stores/workspace';
import type { AssistantAccess, AssistantEvent, AssistantProposal, AssistantProvider, AssistantUsage, DetectedAssistant } from '@/types/ipc';

export const PROVIDERS: Record<AssistantProvider, { name: string; vendor: string; tool: string; install: string }> = {
  claude: { name: 'Claude', vendor: 'Anthropic', tool: 'Claude Code', install: 'Install Claude Code, then run "claude" once in a terminal to sign in.' },
  codex: { name: 'Codex', vendor: 'OpenAI', tool: 'Codex CLI', install: 'Install the Codex CLI, then run "codex login" once in a terminal to sign in.' },
};

/** Access levels each provider offers. Codex reads files only by running commands, so it has no read-only level. */
export const ACCESS_LEVELS: Record<AssistantProvider, readonly AssistantAccess[]> = {
  claude: ['attach', 'read', 'edit'],
  codex: ['attach', 'edit'],
};

export interface Approval {
  id: number;
  proposal: AssistantProposal;
  status: 'pending' | 'accepted' | 'rejected' | 'expired' | 'undone';
  /** Accepted by auto-approve rather than by hand. */
  auto: boolean;
}

/** A helper agent Claude started for part of the task, with what it did. */
export interface HelperAgent {
  id: string;
  label: string;
  status: 'running' | 'done' | 'failed';
  activities: string[];
}

/** A reply in the order it happened: text, steps and approvals interleaved. */
export type ReplyPart =
  | { kind: 'text'; text: string }
  | { kind: 'activity'; label: string }
  | { kind: 'approval'; id: number }
  | { kind: 'agent'; agent: HelperAgent };

export interface ChatMessage {
  id: number;
  role: 'user' | 'assistant';
  /** All finished text, for copying; `parts` keeps it in order with the steps. */
  text: string;
  /** Text streamed since the last completed message. */
  pending: string;
  attachments: string[];
  status: 'streaming' | 'done' | 'failed' | 'cancelled';
  parts: ReplyPart[];
  approvals: Approval[];
  /** What a running reply is doing, for the status line. */
  step: 'thinking' | 'writing' | 'running';
  /** The model that answered, once known; until then the one asked for. */
  model: string | null;
  usage: AssistantUsage | null;
  error: string | null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function fileName(path: string): string {
  return path.split('/').pop() ?? path;
}

/** One conversation with an optional assistant, run through its own CLI. */
export const useAssistant = defineStore('assistant', () => {
  const settings = useSettings();
  const workspace = useWorkspace();
  /** Null until the first check. */
  const detected = shallowRef<readonly DetectedAssistant[] | null>(null);
  const messages = ref<ChatMessage[]>([]);
  const draft = ref('');
  const attachments = ref<Attachment[]>([]);
  const session = ref<string | null>(null);
  const runId = ref<number | null>(null);
  const sending = ref(false);
  /** What the assistant may use of the open folder. Back to attach-only for each new folder. */
  const access = ref<AssistantAccess>('attach');
  /** Accepts proposals without asking, for this chat only. */
  const autoApprove = ref(false);
  /** Runs every command without asking, for this chat only. */
  const autoCommands = ref(false);
  /** "Allow similar" rules granted in this chat. */
  const commandRules = ref<string[]>([]);
  let nextId = 1;

  const provider = computed<AssistantProvider>(() => settings.values['assistant.provider']);
  /** Empty means the CLI's own default. */
  const model = computed(() => settings.values[provider.value === 'claude' ? 'assistant.claudeModel' : 'assistant.codexModel']);
  /** What the default resolved to on the last reply that used it. */
  const defaultModel = ref<string | null>(null);
  const installed = computed(() => detected.value?.find((d) => d.provider === provider.value) ?? null);
  const running = computed(() => sending.value || runId.value !== null);
  /** Folder access needs an open, trusted folder. */
  const folderAvailable = computed(() => workspace.info !== null && workspace.info.trusted);
  /** A conversation keeps the access it started with, since its session lives in that folder. */
  const accessLocked = computed(() => running.value || messages.value.length > 0);
  const effectiveAccess = computed<AssistantAccess>(() => (folderAvailable.value && ACCESS_LEVELS[provider.value].includes(access.value) ? access.value : 'attach'));

  // A conversation that used one folder cannot continue in another.
  watch(
    () => workspace.info?.displayPath ?? null,
    () => {
      if (access.value !== 'attach') newChat();
      access.value = 'attach';
      resetGrants();
    },
  );

  function setAccess(next: AssistantAccess): void {
    if (accessLocked.value || !ACCESS_LEVELS[provider.value].includes(next)) return;
    if (next !== 'attach' && !folderAvailable.value) return;
    access.value = next;
    if (next !== 'edit') resetGrants();
  }

  function resetGrants(): void {
    autoApprove.value = false;
    autoCommands.value = false;
    commandRules.value = [];
  }

  function acceptWaiting(): void {
    for (const reply of messages.value) {
      for (const approval of reply.approvals) if (approval.status === 'pending' && canAutoAccept(approval)) void decide(approval, true, true);
    }
  }

  async function setAutoCommands(next: boolean): Promise<void> {
    if (!next) {
      autoCommands.value = false;
      return;
    }
    const name = PROVIDERS[provider.value].name;
    const sandbox =
      provider.value === 'claude'
        ? 'Claude Code runs commands with your full permissions and no sandbox, so a command can delete files anywhere, use the network and read secrets such as .env files.'
        : 'This includes commands that ask Codex to leave its sandbox for network access or extra permissions.';
    const choice = await useDialog().ask({
      title: 'Run commands without asking?',
      message: `${name} will run every command it asks for, without asking, for the rest of this chat. ${sandbox}`,
      detail: 'Turn this on only for a project and a task you trust.',
      buttons: [
        { id: 'on', label: 'Run Without Asking', kind: 'danger' },
        { id: 'cancel', label: 'Cancel', kind: 'primary' },
      ],
      cancelId: 'cancel',
    });
    if (choice !== 'on') return;
    autoCommands.value = true;
    acceptWaiting();
  }

  /** Accepts a command and later ones that start the same way, for this chat. */
  async function allowSimilar(approval: Approval): Promise<void> {
    if (approval.proposal.kind !== 'command') return;
    const rule = commandRule(approval.proposal.command);
    if (rule === null) return;
    if (!commandRules.value.includes(rule)) commandRules.value = [...commandRules.value, rule];
    await decide(approval, true);
    acceptWaiting();
  }

  function removeCommandRule(rule: string): void {
    commandRules.value = commandRules.value.filter((r) => r !== rule);
  }

  async function setAutoApprove(next: boolean): Promise<void> {
    if (!next) {
      autoApprove.value = false;
      return;
    }
    const name = PROVIDERS[provider.value].name;
    const commands = provider.value === 'codex' ? ' and run commands in its sandbox' : '';
    const stillAsk = provider.value === 'codex' ? 'Commands that need network or extra permissions' : 'Commands';
    const choice = await useDialog().ask({
      title: 'Turn on auto-approve?',
      message: `${name} will change files in ${workspace.info?.name ?? 'this folder'}${commands} without asking, for the rest of this chat. ${stillAsk} and files with unsaved edits still ask. Each file change can be undone.`,
      buttons: [
        { id: 'on', label: 'Turn On', kind: 'primary' },
        { id: 'cancel', label: 'Cancel' },
      ],
      cancelId: 'cancel',
    });
    if (choice !== 'on') return;
    autoApprove.value = true;
    acceptWaiting();
  }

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
    resetGrants();
  }

  function setModel(next: string): void {
    settings.update(provider.value === 'claude' ? 'assistant.claudeModel' : 'assistant.codexModel', next);
  }

  function setProvider(next: AssistantProvider): void {
    if (next === provider.value || running.value) return;
    settings.update('assistant.provider', next);
    defaultModel.value = null;
    newChat();
    if (!ACCESS_LEVELS[next].includes(access.value)) access.value = 'attach';
  }

  async function confirmSensitive(path: string): Promise<boolean> {
    const choice = await useDialog().ask({
      title: `Attach ${fileName(path)}?`,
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

  /** Why a proposal cannot be accepted right now, or null. */
  function blockedReason(approval: Approval): string | null {
    if (approval.proposal.kind !== 'files') return null;
    const documents = useDocuments();
    const dirty = approval.proposal.files.find((f) => documents.find(f.path)?.dirty);
    return dirty ? `${fileName(dirty.path)} has unsaved changes. Save or revert them first.` : null;
  }

  async function decide(approval: Approval, accept: boolean, auto = false): Promise<void> {
    if (approval.status !== 'pending') return;
    if (accept) {
      const reason = blockedReason(approval);
      if (reason) {
        useNotices().warning(reason);
        return;
      }
    }
    approval.status = accept ? 'accepted' : 'rejected';
    approval.auto = auto;
    if (accept && approval.proposal.kind === 'command') {
      const reply = messages.value.find((m) => m.approvals.includes(approval));
      if (reply?.status === 'streaming') reply.step = 'running';
    }
    try {
      if (!(await ipc.assistantDecide(approval.id, accept))) approval.status = 'expired';
    } catch (error) {
      approval.status = 'expired';
      useNotices().error(`Could not answer ${PROVIDERS[provider.value].name}. ${errorText(error)}`);
    }
  }

  async function acceptAll(reply: ChatMessage): Promise<void> {
    for (const approval of reply.approvals.filter((a) => a.status === 'pending' && blockedReason(a) === null)) {
      await decide(approval, true);
    }
  }

  async function undo(approval: Approval): Promise<void> {
    if (approval.status !== 'accepted' || approval.proposal.kind !== 'files') return;
    try {
      await ipc.assistantUndo(approval.id);
      approval.status = 'undone';
    } catch (error) {
      const notices = useNotices();
      if (error instanceof IpcError && error.kind === 'conflict') notices.warning('The file changed after this edit, so it was not undone.');
      else if (error instanceof IpcError && error.kind === 'notFound') notices.warning('This change can no longer be undone.');
      else notices.error(`Could not undo the change. ${errorText(error)}`);
    }
  }

  function canAutoAccept(approval: Approval): boolean {
    if (blockedReason(approval) !== null) return false;
    const proposal = approval.proposal;
    if (proposal.kind === 'command') {
      if (autoCommands.value || commandRules.value.some((rule) => matchesRule(proposal.command, rule))) return true;
    }
    return autoApprove.value && !proposal.risky;
  }

  function expirePending(reply: ChatMessage): void {
    for (const approval of reply.approvals) if (approval.status === 'pending') approval.status = 'expired';
  }

  function findAgent(reply: ChatMessage, id: string): HelperAgent | undefined {
    for (const part of reply.parts) if (part.kind === 'agent' && part.agent.id === id) return part.agent;
    return undefined;
  }

  /** A finished turn leaves no helper agent running. */
  function settleAgents(reply: ChatMessage, status: 'done' | 'failed'): void {
    for (const part of reply.parts) if (part.kind === 'agent' && part.agent.status === 'running') part.agent.status = status;
  }

  function apply(reply: ChatMessage, event: AssistantEvent, usedDefault: boolean): void {
    switch (event.type) {
      case 'session':
        session.value = event.id;
        break;
      case 'model':
        reply.model = event.name;
        if (usedDefault) defaultModel.value = event.name;
        break;
      case 'delta':
        reply.pending += event.text;
        reply.step = 'writing';
        break;
      case 'message':
        reply.text = reply.text ? `${reply.text}\n\n${event.text}` : event.text;
        reply.parts.push({ kind: 'text', text: event.text });
        reply.pending = '';
        reply.step = 'thinking';
        break;
      case 'activity': {
        const agent = event.agent === null ? undefined : findAgent(reply, event.agent);
        if (agent) agent.activities.push(event.label);
        else reply.parts.push({ kind: 'activity', label: event.label });
        reply.step = 'thinking';
        break;
      }
      case 'agent':
        reply.parts.push({ kind: 'agent', agent: { id: event.id, label: event.label, status: 'running', activities: [] } });
        reply.step = 'thinking';
        break;
      case 'agentDone': {
        const agent = findAgent(reply, event.id);
        if (agent) agent.status = event.failed ? 'failed' : 'done';
        break;
      }
      case 'approval': {
        reply.step = 'thinking';
        reply.approvals.push({ id: event.id, proposal: event.proposal, status: 'pending', auto: false });
        reply.parts.push({ kind: 'approval', id: event.id });
        // The reactive copy, so later status changes re-render.
        const approval = reply.approvals[reply.approvals.length - 1];
        if (approval && canAutoAccept(approval)) void decide(approval, true, true);
        break;
      }
      case 'done':
        reply.usage = event.usage;
        reply.status = 'done';
        expirePending(reply);
        settleAgents(reply, 'done');
        runId.value = null;
        break;
      case 'failed':
        reply.error = event.message;
        reply.status = 'failed';
        expirePending(reply);
        settleAgents(reply, 'failed');
        runId.value = null;
        break;
    }
  }

  function failureText(error: unknown): string {
    if (error instanceof IpcError) {
      if (error.kind === 'assistantMissing') return `${PROVIDERS[provider.value].tool} was not found on your PATH. ${PROVIDERS[provider.value].install}`;
      if (error.kind === 'assistantRestricted') return 'Assistants run only in trusted folders. Trust this folder to use one.';
      if (error.kind === 'noWorkspace') return 'Open a folder first, or switch to attached files only.';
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
    const chosenModel = model.value || null;
    const base = { pending: '', parts: [], approvals: [], step: 'thinking' as const, usage: null, error: null };
    messages.value.push({ ...base, id: nextId++, role: 'user', text, attachments: attachments.value.map(attachmentLabel), status: 'done', model: null });
    messages.value.push({ ...base, id: nextId++, role: 'assistant', text: '', attachments: [], status: 'streaming', model: chosenModel });
    // The reactive copy, so updates from the channel re-render.
    const reply = messages.value[messages.value.length - 1];
    if (!reply) return;
    draft.value = '';
    attachments.value = [];
    sending.value = true;
    const channel = new Channel<AssistantEvent>();
    channel.onmessage = (event) => {
      if (reply.status === 'streaming') apply(reply, event, chosenModel === null);
    };
    try {
      const id = await ipc.assistantSend({ provider: chosen, session: session.value, prompt, access: effectiveAccess.value, model: chosenModel }, channel);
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
    if (reply?.status === 'streaming') {
      reply.status = 'cancelled';
      expirePending(reply);
      settleAgents(reply, 'failed');
    }
    if (id !== null) await ipc.assistantCancel(id).catch(() => undefined);
  }

  return {
    detected,
    messages,
    draft,
    attachments,
    session,
    provider,
    model,
    defaultModel,
    installed,
    running,
    access,
    effectiveAccess,
    autoApprove,
    autoCommands,
    commandRules,
    folderAvailable,
    accessLocked,
    detect,
    newChat,
    setProvider,
    setModel,
    setAccess,
    setAutoApprove,
    setAutoCommands,
    allowSimilar,
    removeCommandRule,
    attachActiveFile,
    attachSelection,
    detach,
    blockedReason,
    decide,
    acceptAll,
    undo,
    send,
    cancel,
  };
});
