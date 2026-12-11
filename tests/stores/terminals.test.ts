import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvents } from '@/features/terminal/session';
import { useLayout } from '@/stores/layout';
import { useSettings } from '@/stores/settings';
import { useTerminals } from '@/stores/terminals';

const desktop = vi.hoisted(() => ({ value: true }));
const created = vi.hoisted(
  () => [] as { events: SessionEvents; launch: { profile: string | null }; dispose: () => void; write: (text: string) => void }[],
);

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));
vi.mock('@/services/ipc', () => ({ ipc: {}, IpcError: class extends Error {}, isDesktop: () => desktop.value }));
vi.mock('@/features/terminal/session', () => ({
  TerminalSession: class {
    term: { write: (text: string) => void };
    dispose = vi.fn();
    setOptions = vi.fn();
    focus = vi.fn();
    constructor(_options: unknown, launch: { profile: string | null }, events: SessionEvents) {
      this.term = { write: vi.fn() };
      created.push({ events, launch, dispose: this.dispose, write: this.term.write });
    }
  },
}));

describe('terminals store', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    created.length = 0;
    desktop.value = true;
  });

  it('opens a terminal and shows the panel on first toggle, then hides it', async () => {
    const terminals = useTerminals();
    const layout = useLayout();
    await terminals.toggle();
    expect(terminals.tabs).toHaveLength(1);
    expect(layout.panelVisible).toBe(true);
    await terminals.toggle();
    expect(layout.panelVisible).toBe(false);
    expect(terminals.tabs).toHaveLength(1);
  });

  it('names tabs after the shell and numbers repeats', async () => {
    const terminals = useTerminals();
    await terminals.create();
    await terminals.create();
    created[0]?.events.onStatus('running', { shell: 'pwsh' });
    created[1]?.events.onStatus('running', { shell: 'pwsh' });
    expect(terminals.tabs.map((t) => t.title)).toEqual(['pwsh', 'pwsh 2']);
  });

  it('closes a tab whose shell exits cleanly and keeps one that failed', async () => {
    const terminals = useTerminals();
    await terminals.create();
    await terminals.create();
    created[0]?.events.onStatus('exited', { code: 0 });
    created[1]?.events.onStatus('exited', { code: 2 });
    expect(created[0]?.dispose).toHaveBeenCalledOnce();
    expect(terminals.tabs).toHaveLength(1);
    expect(terminals.tabs[0]?.exitCode).toBe(2);
    expect(created[1]?.write).toHaveBeenCalledWith(expect.stringContaining('code 2'));
  });

  it('moves focus to a neighbour and hides the panel after the last close', async () => {
    const terminals = useTerminals();
    const layout = useLayout();
    const a = await terminals.create();
    const b = await terminals.create();
    expect(terminals.activeKey).toBe(b);
    if (b !== null) terminals.close(b);
    expect(terminals.activeKey).toBe(a);
    terminals.closeAll();
    expect(terminals.tabs).toEqual([]);
    expect(layout.panelVisible).toBe(false);
  });

  it('starts the default profile unless one is given', async () => {
    const terminals = useTerminals();
    await terminals.create();
    useSettings().update('terminal.defaultProfile', 'git-bash');
    await terminals.create();
    await terminals.create('cmd');
    expect(created.map((c) => c.launch.profile)).toEqual([null, 'git-bash', 'cmd']);
  });

  it('does nothing outside the desktop app', async () => {
    desktop.value = false;
    const terminals = useTerminals();
    expect(await terminals.create()).toBeNull();
    expect(terminals.tabs).toEqual([]);
  });
});
