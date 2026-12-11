import { describe, expect, it } from 'vitest';
import { Connection, ErrorCodes, isCancellation, ResponseError, type CancelToken } from '@/features/lsp/jsonrpc';

function harness() {
  const batches: string[][] = [];
  let release: (() => void) | null = null;
  let hold = false;
  const connection = new Connection(
    (messages) => {
      batches.push(messages);
      if (!hold) return Promise.resolve();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    },
    () => undefined,
  );
  const sent = () => batches.flat().map((m) => JSON.parse(m) as Record<string, unknown>);
  return {
    connection,
    batches,
    sent,
    holdSends: () => {
      hold = true;
    },
    release: () => {
      hold = false;
      release?.();
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('Connection', () => {
  it('matches responses to requests', async () => {
    const { connection, sent } = harness();
    const answer = connection.request<number>('sum', [1, 2]);
    await flush();
    const [request] = sent();
    expect(request).toMatchObject({ jsonrpc: '2.0', method: 'sum', params: [1, 2] });
    connection.receive({ jsonrpc: '2.0', id: request?.id, result: 3 });
    await expect(answer).resolves.toBe(3);
  });

  it('rejects with the server error', async () => {
    const { connection, sent } = harness();
    const answer = connection.request('fail', null);
    await flush();
    connection.receive({ jsonrpc: '2.0', id: sent()[0]?.id, error: { code: -32602, message: 'bad params' } });
    await expect(answer).rejects.toMatchObject({ code: -32602, message: 'bad params' });
  });

  it('keeps messages in order and batches them while a send is in flight', async () => {
    const { connection, batches, holdSends, release } = harness();
    holdSends();
    connection.notify('a', 1);
    connection.notify('b', 2);
    connection.notify('c', 3);
    await flush();
    release();
    await flush();
    expect(batches.map((b) => b.map((m) => (JSON.parse(m) as { method: string }).method))).toEqual([['a'], ['b', 'c']]);
  });

  it('answers server requests and reports unknown methods', async () => {
    const { connection, sent } = harness();
    connection.onRequest('workspace/configuration', () => [null]);
    connection.receive({ jsonrpc: '2.0', id: 'x', method: 'workspace/configuration', params: {} });
    connection.receive({ jsonrpc: '2.0', id: 7, method: 'unknown/method' });
    await flush();
    expect(sent()).toEqual([
      { jsonrpc: '2.0', id: 7, error: { code: ErrorCodes.MethodNotFound, message: 'Unhandled method unknown/method' } },
      { jsonrpc: '2.0', id: 'x', result: [null] },
    ]);
  });

  it('dispatches notifications and ignores malformed messages', () => {
    const { connection } = harness();
    const seen: unknown[] = [];
    connection.onNotification('note', (params) => seen.push(params));
    connection.receive({ jsonrpc: '2.0', method: 'note', params: { a: 1 } });
    connection.receive(null);
    connection.receive([1, 2]);
    connection.receive({ id: 999, result: 1 });
    expect(seen).toEqual([{ a: 1 }]);
  });

  it('cancels a request and tells the server', async () => {
    const { connection, sent } = harness();
    let cancel: () => void = () => undefined;
    const token: CancelToken = {
      isCancellationRequested: false,
      onCancellationRequested: (listener) => {
        cancel = listener;
        return { dispose: () => undefined };
      },
    };
    const answer = connection.request('slow', null, token);
    cancel();
    await expect(answer).rejects.toSatisfy(isCancellation);
    await flush();
    expect(sent()[1]).toMatchObject({ method: '$/cancelRequest', params: { id: sent()[0]?.id } });
  });

  it('fails pending requests on close and refuses new ones', async () => {
    const { connection } = harness();
    const answer = connection.request('slow', null);
    connection.close();
    await expect(answer).rejects.toBeInstanceOf(ResponseError);
    await expect(connection.request('later', null)).rejects.toBeInstanceOf(ResponseError);
  });
});
