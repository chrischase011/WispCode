/** JSON-RPC 2.0 over a batched, ordered transport, as the language server protocol uses it. */

export const ErrorCodes = {
  MethodNotFound: -32601,
  InternalError: -32603,
  RequestCancelled: -32800,
  ContentModified: -32801,
} as const;

export class ResponseError extends Error {
  readonly code: number;

  constructor(code: number, message: string) {
    super(message);
    this.name = 'ResponseError';
    this.code = code;
  }
}

/** True for errors that only mean the answer is no longer wanted or valid. */
export function isCancellation(error: unknown): boolean {
  return (
    error instanceof ResponseError &&
    (error.code === ErrorCodes.RequestCancelled || error.code === ErrorCodes.ContentModified)
  );
}

/** The part of Monaco's CancellationToken this module needs. */
export interface CancelToken {
  readonly isCancellationRequested: boolean;
  onCancellationRequested: (listener: () => void) => { dispose(): void };
}

type RequestHandler = (params: unknown) => unknown;
type NotificationHandler = (params: unknown) => void;

interface Pending {
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}

interface Message {
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  params?: unknown;
  result?: unknown;
  error?: { code?: unknown; message?: unknown };
}

export class Connection {
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private readonly requestHandlers = new Map<string, RequestHandler>();
  private readonly notificationHandlers = new Map<string, NotificationHandler>();
  private queue: string[] = [];
  private flushing = false;
  private closed = false;

  /**
   * `send` must deliver a batch in order and resolve once it is handed over; the next
   * batch waits for it, which keeps document changes in order.
   */
  constructor(
    private readonly send: (messages: string[]) => Promise<void>,
    private readonly onSendError: (error: unknown) => void,
  ) {}

  request<R>(method: string, params: unknown, token?: CancelToken): Promise<R> {
    if (this.closed) return Promise.reject(new ResponseError(ErrorCodes.InternalError, 'The language server has stopped.'));
    const id = this.nextId++;
    return new Promise<R>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
      this.post({ jsonrpc: '2.0', id, method, params });
      if (!token) return;
      const cancel = (): void => {
        if (!this.pending.delete(id)) return;
        this.notify('$/cancelRequest', { id });
        reject(new ResponseError(ErrorCodes.RequestCancelled, 'Cancelled.'));
      };
      if (token.isCancellationRequested) cancel();
      else token.onCancellationRequested(cancel);
    });
  }

  notify(method: string, params: unknown): void {
    if (this.closed) return;
    this.post({ jsonrpc: '2.0', method, params });
  }

  onRequest(method: string, handler: RequestHandler): void {
    this.requestHandlers.set(method, handler);
  }

  onNotification(method: string, handler: NotificationHandler): void {
    this.notificationHandlers.set(method, handler);
  }

  /** Handles one message from the server. */
  receive(raw: unknown): void {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return;
    const message = raw as Message;
    if (typeof message.method === 'string') {
      if (message.id === undefined) this.notificationHandlers.get(message.method)?.(message.params);
      else void this.answer(message.id, message.method, message.params);
      return;
    }
    if (typeof message.id !== 'number') return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    if (message.error) {
      const code = typeof message.error.code === 'number' ? message.error.code : ErrorCodes.InternalError;
      const text = typeof message.error.message === 'string' ? message.error.message : 'The request failed.';
      pending.reject(new ResponseError(code, text));
    } else {
      pending.resolve(message.result ?? null);
    }
  }

  /** Fails every outstanding request; later calls are refused. */
  close(): void {
    this.closed = true;
    this.queue = [];
    for (const pending of this.pending.values()) {
      pending.reject(new ResponseError(ErrorCodes.InternalError, 'The language server has stopped.'));
    }
    this.pending.clear();
  }

  private async answer(id: unknown, method: string, params: unknown): Promise<void> {
    if (typeof id !== 'number' && typeof id !== 'string') return;
    const handler = this.requestHandlers.get(method);
    if (!handler) {
      this.post({ jsonrpc: '2.0', id, error: { code: ErrorCodes.MethodNotFound, message: `Unhandled method ${method}` } });
      return;
    }
    try {
      const result = await handler(params);
      this.post({ jsonrpc: '2.0', id, result: result ?? null });
    } catch (error) {
      const text = error instanceof Error ? error.message : 'The request failed.';
      this.post({ jsonrpc: '2.0', id, error: { code: ErrorCodes.InternalError, message: text } });
    }
  }

  private post(message: object): void {
    if (this.closed) return;
    this.queue.push(JSON.stringify(message));
    void this.flush();
  }

  private async flush(): Promise<void> {
    if (this.flushing) return;
    this.flushing = true;
    try {
      while (this.queue.length > 0 && !this.closed) {
        const batch = this.queue;
        this.queue = [];
        try {
          await this.send(batch);
        } catch (error) {
          this.onSendError(error);
        }
      }
    } finally {
      this.flushing = false;
    }
  }
}
