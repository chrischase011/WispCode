import { defineStore } from 'pinia';
import { markRaw, ref, watch } from 'vue';
import { minimumContrast, terminalTheme } from '@/features/terminal/theme';
import type { SessionStatus, TerminalSession } from '@/features/terminal/session';
import { useLayout } from '@/stores/layout';
import { useNotices } from '@/stores/notices';
import { useSettings } from '@/stores/settings';
import { IpcError, ipc, isDesktop } from '@/services/ipc';
import type { TerminalProfile } from '@/types/ipc';

export interface TerminalTab {
  key: number;
  title: string;
  status: SessionStatus;
  exitCode: number | null;
}

export const useTerminals = defineStore('terminals', () => {
  const tabs = ref<TerminalTab[]>([]);
  const activeKey = ref<number | null>(null);
  const profiles = ref<TerminalProfile[]>([]);
  const profilesLoading = ref(false);
  const sessions = new Map<number, TerminalSession>();
  let nextKey = 1;

  const settings = useSettings();
  const layout = useLayout();
  const notices = useNotices();

  function options() {
    const values = settings.values;
    const fontFamily = getComputedStyle(document.documentElement).getPropertyValue('--font-code').trim() || 'monospace';
    return {
      fontFamily,
      fontSize: values['terminal.fontSize'],
      scrollback: values['terminal.scrollback'],
      theme: terminalTheme(settings.palette),
      minimumContrastRatio: minimumContrast(settings.theme.contrast),
      cursorBlink: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
      cursorStyle: 'bar' as const,
      ...(navigator.userAgent.includes('Windows') ? { windowsPty: { backend: 'conpty' as const } } : {}),
    };
  }

  watch(
    () => [settings.theme, settings.values['terminal.fontSize'], settings.values['terminal.scrollback']] as const,
    () => { for (const session of sessions.values()) session.setOptions(options()); },
  );

  function tab(key: number): TerminalTab | undefined {
    return tabs.value.find((t) => t.key === key);
  }

  function session(key: number): TerminalSession | undefined {
    return sessions.get(key);
  }

  /** Lists the shells installed on this machine; detection runs in the backend on demand. */
  async function loadProfiles(): Promise<void> {
    if (!isDesktop()) return;
    profilesLoading.value = true;
    try {
      profiles.value = await ipc.terminalProfiles(settings.values['terminal.shell'] || null);
    } catch {
      profiles.value = [];
    } finally {
      profilesLoading.value = false;
    }
  }

  /** Adds a terminal tab with `profile`, or the default profile when omitted. xterm loads on first use. */
  async function create(profile?: string | null): Promise<number | null> {
    if (!isDesktop()) {
      notices.warning('Terminals need the WispCode desktop app.');
      return null;
    }
    const { TerminalSession } = await import('@/features/terminal/session');
    const key = nextKey++;
    const chosen = profile === undefined ? settings.values['terminal.defaultProfile'] || null : profile;
    const launch = { profile: chosen, customShell: settings.values['terminal.shell'] || null };
    const created = new TerminalSession(options(), launch, {
      onStatus: (status, detail) => {
        const entry = tab(key);
        if (!entry) return;
        entry.status = status;
        if (detail.shell) entry.title = uniqueTitle(detail.shell, key);
        if (status === 'exited') {
          entry.exitCode = detail.code ?? null;
          if (detail.code === 0) close(key);
          else created.term.write(`\r\n\x1b[2mProcess exited${detail.code == null ? '' : ` with code ${detail.code}`}.\x1b[0m\r\n`);
        }
        if (status === 'failed') {
          const missing = detail.error instanceof IpcError && detail.error.kind === 'shellNotFound' && chosen !== null;
          const message = missing
            ? `The terminal profile "${chosen}" is not installed on this computer. Choose another with Terminal › Select Default Profile.`
            : detail.error instanceof IpcError
              ? detail.error.message
              : 'The shell could not start.';
          created.term.write(`\x1b[31m${message}\x1b[0m\r\n`);
          notices.error('The terminal could not start.', { detail: message });
        }
      },
    });
    sessions.set(key, markRaw(created));
    tabs.value.push({ key, title: 'Terminal', status: 'starting', exitCode: null });
    activeKey.value = key;
    layout.panelVisible = true;
    return key;
  }

  function uniqueTitle(shell: string, key: number): string {
    const taken = tabs.value.filter((t) => t.key !== key && t.title.replace(/ \d+$/, '') === shell).length;
    return taken === 0 ? shell : `${shell} ${taken + 1}`;
  }

  function activate(key: number): void {
    if (!tab(key)) return;
    activeKey.value = key;
    requestAnimationFrame(() => { sessions.get(key)?.focus(); });
  }

  function close(key: number): void {
    const index = tabs.value.findIndex((t) => t.key === key);
    if (index === -1) return;
    sessions.get(key)?.dispose();
    sessions.delete(key);
    tabs.value.splice(index, 1);
    if (activeKey.value === key) activeKey.value = tabs.value[Math.min(index, tabs.value.length - 1)]?.key ?? null;
    if (tabs.value.length === 0) layout.panelVisible = false;
  }

  function closeAll(): void {
    for (const key of tabs.value.map((t) => t.key)) close(key);
  }

  /** Shows the panel, opening a first terminal if there is none; hides it when already shown. */
  async function toggle(): Promise<void> {
    if (layout.panelVisible) {
      layout.panelVisible = false;
      return;
    }
    if (tabs.value.length === 0 && (await create()) === null) return;
    layout.panelVisible = true;
    if (activeKey.value !== null) activate(activeKey.value);
  }

  return { tabs, activeKey, profiles, profilesLoading, loadProfiles, session, create, activate, close, closeAll, toggle };
});
