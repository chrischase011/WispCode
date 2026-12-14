import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { useAssistant } from '@/stores/assistant';
import { useDialog } from '@/stores/dialog';
import { useDocuments, type OpenDocument } from '@/stores/documents';
import { useWorkspace } from '@/stores/workspace';
import type { AssistantEvent, AssistantProposal, AssistantRequest } from '@/types/ipc';

type Listener = (event: AssistantEvent) => void;

const ipc = vi.hoisted(() => ({
  assistantDetect: vi.fn(),
  assistantSend: vi.fn(),
  assistantCancel: vi.fn(() => Promise.resolve(null)),
  assistantDecide: vi.fn(() => Promise.resolve(true)),
  assistantUndo: vi.fn(() => Promise.resolve(null)),
  settingsSave: vi.fn(() => Promise.resolve(null)),
}));

vi.mock('@/features/editor/loader', () => ({ loadMonaco: vi.fn() }));
vi.mock('@/services/ipc', () => ({
  ipc,
  IpcError: class extends Error {
    kind = 'unknown';
  },
  isDesktop: () => true,
}));
vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {
    onmessage: Listener = () => undefined;
  },
}));

/** Starts a send and returns the channel listener the store registered. */
async function start(store: ReturnType<typeof useAssistant>, text: string): Promise<{ emit: Listener; request: AssistantRequest }> {
  let emit: Listener = () => undefined;
  let request: AssistantRequest | undefined;
  ipc.assistantSend.mockImplementationOnce((req: AssistantRequest, channel: { onmessage: Listener }) => {
    request = req;
    emit = (event) => { channel.onmessage(event); };
    return Promise.resolve(7);
  });
  store.draft = text;
  await store.send();
  if (!request) throw new Error('not sent');
  return { emit, request };
}

function change(path: string, risky = false): AssistantProposal {
  return { kind: 'files', files: [{ path, before: 'a\n', after: 'b\n', patch: null }], risky };
}

async function trustFolder(): Promise<void> {
  useWorkspace().info = { name: 'app', displayPath: 'C:/work/app', trusted: true };
  await nextTick();
}

/** Lets the store's pending decide calls settle. */
async function settle(): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe('assistant store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    ipc.assistantDetect.mockResolvedValue([{ provider: 'claude', program: 'claude.cmd' }]);
  });

  it('streams a reply and continues the same session', async () => {
    const store = useAssistant();
    const { emit, request } = await start(store, 'Hello');
    expect(request).toEqual({ provider: 'claude', session: null, prompt: 'Hello', access: 'attach', model: null });
    expect(store.running).toBe(true);

    emit({ type: 'session', id: 's-1' });
    emit({ type: 'delta', text: 'Hi ' });
    emit({ type: 'delta', text: 'there' });
    const reply = store.messages[1];
    expect(reply?.pending).toBe('Hi there');
    emit({ type: 'message', text: 'Hi there.' });
    emit({ type: 'done', usage: { inputTokens: 3, outputTokens: 2, costUsd: null } });
    expect(reply).toMatchObject({ text: 'Hi there.', pending: '', status: 'done' });
    expect(store.running).toBe(false);

    const next = await start(store, 'Again');
    expect(next.request.session).toBe('s-1');
  });

  it('keeps text, steps and approvals in the order they arrived', async () => {
    const store = useAssistant();
    await trustFolder();
    store.setAccess('edit');
    const { emit } = await start(store, 'Fix it');
    emit({ type: 'message', text: 'Looking.' });
    emit({ type: 'activity', label: 'Read src/a.ts', agent: null });
    emit({ type: 'approval', id: 1, proposal: change('src/a.ts') });
    emit({ type: 'message', text: 'Done.' });
    emit({ type: 'done', usage: { inputTokens: null, outputTokens: null, costUsd: null } });
    const reply = store.messages[1];
    expect(reply?.parts).toEqual([
      { kind: 'text', text: 'Looking.' },
      { kind: 'activity', label: 'Read src/a.ts' },
      { kind: 'approval', id: 1 },
      { kind: 'text', text: 'Done.' },
    ]);
    expect(reply?.text).toBe('Looking.\n\nDone.');
  });

  it('groups a helper agent’s steps under it and settles it when the turn ends', async () => {
    const store = useAssistant();
    await trustFolder();
    store.setAccess('read');
    const { emit } = await start(store, 'Where is auth?');
    emit({ type: 'agent', id: 't1', label: 'Find auth (Explore)' });
    emit({ type: 'activity', label: 'Read src/auth.ts', agent: 't1' });
    emit({ type: 'agent', id: 't2', label: 'Find tests (Explore)' });
    emit({ type: 'agentDone', id: 't1', failed: false });
    emit({ type: 'activity', label: 'Listed files', agent: 'unknown' });
    emit({ type: 'done', usage: { inputTokens: null, outputTokens: null, costUsd: null } });
    expect(store.messages[1]?.parts).toEqual([
      { kind: 'agent', agent: { id: 't1', label: 'Find auth (Explore)', status: 'done', activities: ['Read src/auth.ts'] } },
      { kind: 'agent', agent: { id: 't2', label: 'Find tests (Explore)', status: 'done', activities: [] } },
      { kind: 'activity', label: 'Listed files' },
    ]);
  });

  it('marks a failed reply and accepts no later events for it', async () => {
    const store = useAssistant();
    const { emit } = await start(store, 'Hello');
    emit({ type: 'failed', message: 'Invalid API key' });
    emit({ type: 'message', text: 'late' });
    expect(store.messages[1]).toMatchObject({ status: 'failed', error: 'Invalid API key', text: '' });
  });

  it('stops a run, including one stopped before it finished starting', async () => {
    const store = useAssistant();
    await start(store, 'Hello');
    await store.cancel();
    expect(ipc.assistantCancel).toHaveBeenCalledWith(7);
    expect(store.messages[1]?.status).toBe('cancelled');

    let resolve: (id: number) => void = () => undefined;
    ipc.assistantSend.mockImplementationOnce(() => new Promise<number>((r) => { resolve = r; }));
    store.draft = 'Slow';
    const sending = store.send();
    await store.cancel();
    resolve(9);
    await sending;
    expect(ipc.assistantCancel).toHaveBeenLastCalledWith(9);
  });

  it('starts over when the provider changes', async () => {
    const store = useAssistant();
    const { emit } = await start(store, 'Hello');
    emit({ type: 'session', id: 's-1' });
    emit({ type: 'done', usage: { inputTokens: null, outputTokens: null, costUsd: null } });
    store.setProvider('codex');
    expect(store.provider).toBe('codex');
    expect(store.messages).toEqual([]);
    expect(store.session).toBeNull();
  });

  it('uses the folder only when allowed, and locks the choice for the chat', async () => {
    const store = useAssistant();
    const workspace = useWorkspace();
    store.setAccess('read');
    expect(store.effectiveAccess).toBe('attach');

    workspace.info = { name: 'app', displayPath: 'C:/work/app', trusted: false };
    store.setAccess('read');
    expect(store.effectiveAccess).toBe('attach');

    workspace.info = { name: 'app', displayPath: 'C:/work/app', trusted: true };
    await nextTick();
    store.setAccess('read');
    expect(store.effectiveAccess).toBe('read');
    const { request } = await start(store, 'What is in apps/api?');
    expect(request.access).toBe('read');
    store.setAccess('edit');
    expect(store.access).toBe('read');
  });

  it('goes back to attached files and starts over when the folder changes', async () => {
    const store = useAssistant();
    const workspace = useWorkspace();
    await trustFolder();
    store.setAccess('edit');
    await start(store, 'Hello');
    workspace.info = { name: 'other', displayPath: 'C:/work/other', trusted: true };
    await nextTick();
    expect(store.access).toBe('attach');
    expect(store.autoApprove).toBe(false);
    expect(store.messages).toEqual([]);
  });

  it('sends the chosen model and shows the one that answered', async () => {
    const store = useAssistant();
    store.setModel('opus');
    const { emit, request } = await start(store, 'Hello');
    expect(request.model).toBe('opus');
    expect(store.messages[1]?.model).toBe('opus');
    emit({ type: 'model', name: 'claude-opus-5-5' });
    expect(store.messages[1]?.model).toBe('claude-opus-5-5');
    expect(store.defaultModel).toBeNull();
    emit({ type: 'done', usage: { inputTokens: null, outputTokens: null, costUsd: null } });

    store.setModel('');
    const next = await start(store, 'Again');
    expect(next.request.model).toBeNull();
    next.emit({ type: 'model', name: 'claude-fable-5-2' });
    expect(store.defaultModel).toBe('claude-fable-5-2');
  });

  it('offers Codex no read-only level, but keeps edit access', async () => {
    const store = useAssistant();
    await trustFolder();
    store.setAccess('read');
    store.setProvider('codex');
    expect(store.access).toBe('attach');
    store.setAccess('read');
    expect(store.access).toBe('attach');
    store.setAccess('edit');
    expect(store.effectiveAccess).toBe('edit');
  });

  it('asks for each change and answers the one chosen', async () => {
    const store = useAssistant();
    await trustFolder();
    store.setAccess('edit');
    const { emit } = await start(store, 'Fix it');
    emit({ type: 'approval', id: 1, proposal: change('src/a.ts') });
    emit({ type: 'approval', id: 2, proposal: change('src/b.ts') });
    const reply = store.messages[1];
    expect(reply?.approvals.map((a) => a.status)).toEqual(['pending', 'pending']);

    const [first, second] = reply?.approvals ?? [];
    if (!reply || !first || !second) throw new Error('no approvals');
    await store.decide(second, false);
    expect(ipc.assistantDecide).toHaveBeenCalledWith(2, false);
    expect(second.status).toBe('rejected');

    await store.acceptAll(reply);
    expect(ipc.assistantDecide).toHaveBeenLastCalledWith(1, true);
    expect(first).toMatchObject({ status: 'accepted', auto: false });

    await store.undo(first);
    expect(ipc.assistantUndo).toHaveBeenCalledWith(1);
    expect(first.status).toBe('undone');
  });

  it('marks a change expired when the run no longer waits for it', async () => {
    const store = useAssistant();
    await trustFolder();
    store.setAccess('edit');
    const { emit } = await start(store, 'Fix it');
    emit({ type: 'approval', id: 1, proposal: change('src/a.ts') });
    emit({ type: 'approval', id: 2, proposal: change('src/b.ts') });
    const [first] = store.messages[1]?.approvals ?? [];
    if (!first) throw new Error('no approval');
    ipc.assistantDecide.mockResolvedValueOnce(false);
    await store.decide(first, true);
    expect(first.status).toBe('expired');

    emit({ type: 'done', usage: { inputTokens: null, outputTokens: null, costUsd: null } });
    expect(store.messages[1]?.approvals.map((a) => a.status)).toEqual(['expired', 'expired']);
  });

  it('will not accept a change to a file with unsaved edits', async () => {
    const store = useAssistant();
    await trustFolder();
    store.setAccess('edit');
    useDocuments().docs.push({ path: 'src/a.ts', dirty: true } as OpenDocument);
    const { emit } = await start(store, 'Fix it');
    emit({ type: 'approval', id: 1, proposal: change('src/a.ts') });
    const [approval] = store.messages[1]?.approvals ?? [];
    if (!approval) throw new Error('no approval');
    expect(store.blockedReason(approval)).toContain('a.ts has unsaved changes');
    await store.decide(approval, true);
    expect(approval.status).toBe('pending');
    expect(ipc.assistantDecide).not.toHaveBeenCalled();
  });

  it('auto-approves safe changes once confirmed, but still asks for risky ones', async () => {
    const store = useAssistant();
    await trustFolder();
    store.setAccess('edit');
    const { emit } = await start(store, 'Fix it');
    emit({ type: 'approval', id: 1, proposal: change('src/a.ts') });

    const turningOn = store.setAutoApprove(true);
    useDialog().answer('on');
    await turningOn;
    await settle();
    expect(store.autoApprove).toBe(true);
    expect(store.messages[1]?.approvals[0]).toMatchObject({ status: 'accepted', auto: true });

    emit({ type: 'approval', id: 2, proposal: change('src/b.ts') });
    emit({ type: 'approval', id: 3, proposal: { kind: 'command', command: 'curl example.com', reason: null, risky: true } });
    await settle();
    expect(store.messages[1]?.approvals.map((a) => a.status)).toEqual(['accepted', 'accepted', 'pending']);

    store.newChat();
    expect(store.autoApprove).toBe(false);
  });

  it('keeps auto-approve off when the confirmation is cancelled', async () => {
    const store = useAssistant();
    await trustFolder();
    store.setAccess('edit');
    const turningOn = store.setAutoApprove(true);
    useDialog().answer('cancel');
    await turningOn;
    expect(store.autoApprove).toBe(false);
  });
});
