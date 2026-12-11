import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAssistant } from '@/stores/assistant';
import type { AssistantEvent, AssistantRequest } from '@/types/ipc';

type Listener = (event: AssistantEvent) => void;

const ipc = vi.hoisted(() => ({
  assistantDetect: vi.fn(),
  assistantSend: vi.fn(),
  assistantCancel: vi.fn(() => Promise.resolve(null)),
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

describe('assistant store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    ipc.assistantDetect.mockResolvedValue([{ provider: 'claude', program: 'claude.cmd' }]);
  });

  it('streams a reply and continues the same session', async () => {
    const store = useAssistant();
    const { emit, request } = await start(store, 'Hello');
    expect(request).toEqual({ provider: 'claude', session: null, prompt: 'Hello' });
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
});
