import { defineStore } from 'pinia';
import { ref } from 'vue';
import { useOutput } from './output';

export type NoticeKind = 'info' | 'success' | 'warning' | 'error';

export interface NoticeAction {
  label: string;
  run: () => void | Promise<void>;
}

export interface Notice {
  id: number;
  kind: NoticeKind;
  message: string;
  detail?: string;
  action?: NoticeAction;
}

interface NoticeOptions {
  detail?: string | undefined;
  action?: NoticeAction | undefined;
}

const AUTO_DISMISS_MS: Record<NoticeKind, number | null> = {
  info: 5000,
  success: 4000,
  // Problems stay until the person dismisses them.
  warning: null,
  error: null,
};

const MAX_NOTICES = 4;

/** Short, non-blocking messages shown at the bottom right of the window. */
export const useNotices = defineStore('notices', () => {
  const items = ref<Notice[]>([]);
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  let nextId = 1;

  function dismiss(id: number): void {
    const timer = timers.get(id);
    if (timer) clearTimeout(timer);
    timers.delete(id);
    items.value = items.value.filter((n) => n.id !== id);
  }

  function show(kind: NoticeKind, message: string, options: NoticeOptions = {}): number {
    // Repeating the same message refreshes it instead of stacking duplicates.
    const duplicate = items.value.find((n) => n.kind === kind && n.message === message);
    if (duplicate) dismiss(duplicate.id);

    const id = nextId++;
    const notice: Notice = { id, kind, message };
    if (options.detail !== undefined) notice.detail = options.detail;
    if (options.action !== undefined) notice.action = options.action;
    items.value = [...items.value, notice].slice(-MAX_NOTICES);

    const delay = AUTO_DISMISS_MS[kind];
    if (delay !== null) timers.set(id, setTimeout(() => { dismiss(id); }, delay));
    // Kept in the Output panel so a dismissed message can still be read.
    const logged = options.detail ? `${message}\n${options.detail}` : message;
    useOutput()[kind === 'success' ? 'info' : kind]('WispCode', logged);
    return id;
  }

  return {
    items,
    dismiss,
    info: (message: string, detail?: string) => show('info', message, detail === undefined ? {} : { detail }),
    success: (message: string) => show('success', message),
    warning: (message: string, options?: NoticeOptions) => show('warning', message, options),
    error: (message: string, options?: NoticeOptions) => show('error', message, options),
  };
});
