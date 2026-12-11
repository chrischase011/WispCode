import { Channel } from '@tauri-apps/api/core';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal, type ITerminalOptions } from '@xterm/xterm';
import { ipc } from '@/services/ipc';
import { isMac } from '@/services/keybindings';
import { cachedResolver, pathLinkProvider, type LinkTarget } from './links';
import type { TerminalExit } from '@/types/ipc';

export type SessionStatus = 'starting' | 'running' | 'exited' | 'failed';

export interface SessionEvents {
  onStatus: (status: SessionStatus, detail: { shell?: string; code?: number | null; error?: unknown }) => void;
  /** A link was Ctrl+clicked (Cmd+click on macOS). */
  onLink: (target: LinkTarget) => void;
}

const MODIFIER = isMac ? 'Cmd' : 'Ctrl';
const FILE_MANAGER = isMac ? 'Finder' : navigator.userAgent.includes('Windows') ? 'File Explorer' : 'the file manager';

function hintFor(target: LinkTarget): string {
  if (target.kind === 'url') return `Follow link (${MODIFIER} + click)`;
  if (target.resolved.kind === 'external') return `Show in ${FILE_MANAGER} (${MODIFIER} + click)`;
  return target.resolved.directory ? `Show in Files (${MODIFIER} + click)` : `Open in editor (${MODIFIER} + click)`;
}

const RESIZE_DELAY_MS = 60;

/** One shell: an xterm view wired to a native PTY, with acknowledged output so a flood never outruns rendering. */
export class TerminalSession {
  readonly term: Terminal;
  private readonly fit = new FitAddon();
  private readonly output = new Channel<ArrayBuffer>();
  private readonly exit = new Channel<TerminalExit>();
  private id: number | null = null;
  private unacked = 0;
  private writing: Promise<void> = Promise.resolve();
  private pendingInput = '';
  private resizeTimer: ReturnType<typeof setTimeout> | null = null;
  private observer: ResizeObserver | null = null;
  private disposed = false;
  private spawned = false;
  status: SessionStatus = 'starting';

  constructor(
    options: ITerminalOptions,
    private readonly launch: { profile: string | null; customShell: string | null; cwd: string | null },
    private readonly events: SessionEvents,
  ) {
    const follow = (event: MouseEvent, target: LinkTarget): void => {
      if (isMac ? event.metaKey : event.ctrlKey) this.events.onLink(target);
    };
    const followUrl = (event: MouseEvent, url: string): void => { follow(event, { kind: 'url', url }); };
    const urlHint = { hover: () => { this.setHint({ kind: 'url', url: '' }); }, leave: () => { this.setHint(null); } };
    this.term = new Terminal({
      allowProposedApi: false,
      ...options,
      // OSC 8 hyperlinks; only http(s) reach the handler.
      linkHandler: { activate: followUrl, ...urlHint, allowNonHttpProtocols: false },
    });
    this.term.loadAddon(this.fit);
    this.term.loadAddon(new WebLinksAddon(followUrl, urlHint));
    const resolve = cachedResolver((paths) => ipc.terminalResolvePaths(launch.cwd, paths));
    this.term.registerLinkProvider(pathLinkProvider(this.term, resolve, follow, (target) => { this.setHint(target); }));
    this.term.attachCustomKeyEventHandler((event) => this.handleKey(event));
    this.term.onData((data) => { this.send(data); });
    this.term.onResize(({ cols, rows }) => { this.scheduleResize(cols, rows); });
    this.output.onmessage = (chunk) => {
      const bytes = new Uint8Array(chunk);
      this.term.write(bytes, () => { this.ack(bytes.byteLength); });
    };
    this.exit.onmessage = ({ code }) => {
      this.id = null;
      this.setStatus('exited', { code });
    };
  }

  /** Shows the view in `element`; the first call also starts the shell sized to it. A remount only moves the view. */
  async start(element: HTMLElement): Promise<void> {
    if (this.disposed) return;
    this.term.open(element);
    this.observer?.disconnect();
    this.observer = new ResizeObserver(() => { this.refit(); });
    this.observer.observe(element);
    this.refit();
    if (this.spawned) return;
    this.spawned = true;
    try {
      const request = { cols: this.term.cols, rows: this.term.rows, ...this.launch };
      const info = await ipc.terminalSpawn(request, this.output, this.exit);
      if (this.isDisposed()) {
        void ipc.terminalKill(info.id).catch(() => undefined);
        return;
      }
      // Exit can race ahead of the spawn reply for a shell that ends at once.
      if (this.status === 'exited') return;
      this.id = info.id;
      this.setStatus('running', { shell: info.shell });
      if (this.unacked > 0) this.ack(0);
      if (this.pendingInput) this.send('');
    } catch (error) {
      this.setStatus('failed', { error });
    }
  }

  refit(): void {
    const element = this.term.element;
    if (!element || element.clientWidth === 0 || element.clientHeight === 0) return;
    this.fit.fit();
  }

  focus(): void {
    this.term.focus();
  }

  setOptions(options: ITerminalOptions): void {
    Object.assign(this.term.options, options);
    this.refit();
  }

  /** Ends the shell and frees the view. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.observer?.disconnect();
    this.output.onmessage = () => undefined;
    this.exit.onmessage = () => undefined;
    if (this.id !== null) void ipc.terminalKill(this.id).catch(() => undefined);
    this.id = null;
    this.term.dispose();
  }

  private setHint(target: LinkTarget | null): void {
    const element = this.term.element;
    if (!element) return;
    if (target) element.title = hintFor(target);
    else element.removeAttribute('title');
  }

  // A method call, so narrowing from before an await does not hide a dispose that happened during it.
  private isDisposed(): boolean {
    return this.disposed;
  }

  private setStatus(status: SessionStatus, detail: Parameters<SessionEvents['onStatus']>[1] = {}): void {
    this.status = status;
    if (!this.disposed) this.events.onStatus(status, detail);
  }

  private ack(bytes: number): void {
    this.unacked += bytes;
    if (this.id === null || this.unacked === 0) return;
    const count = this.unacked;
    this.unacked = 0;
    void ipc.terminalAck(this.id, count).catch(() => undefined);
  }

  // Writes run one at a time so keystrokes reach the shell in order; input typed meanwhile is coalesced.
  private send(data: string): void {
    this.pendingInput += data;
    if (this.id === null || !this.pendingInput) return;
    const id = this.id;
    this.writing = this.writing.then(async () => {
      const chunk = this.pendingInput;
      this.pendingInput = '';
      if (chunk) await ipc.terminalWrite(id, chunk).catch(() => undefined);
    });
  }

  private scheduleResize(cols: number, rows: number): void {
    if (this.resizeTimer) clearTimeout(this.resizeTimer);
    this.resizeTimer = setTimeout(() => {
      this.resizeTimer = null;
      if (this.id !== null) void ipc.terminalResize(this.id, cols, rows).catch(() => undefined);
    }, RESIZE_DELAY_MS);
  }

  // Returning false hands the key back to the webview, which fires the copy or paste event xterm listens for.
  private handleKey(event: KeyboardEvent): boolean {
    if (event.type !== 'keydown' || event.altKey || event.metaKey || !event.ctrlKey) return true;
    const key = event.key.toLowerCase();
    if (key === 'c' && (event.shiftKey || this.term.hasSelection())) return false;
    if (key === 'v') return false;
    return true;
  }
}
