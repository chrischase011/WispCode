import { defineStore } from 'pinia';
import { computed, ref, shallowRef, triggerRef } from 'vue';

export type OutputLevel = 'info' | 'warning' | 'error';
export type OutputChannel = 'WispCode' | 'Git' | 'Search' | 'Language Servers' | 'Extensions';

export const OUTPUT_CHANNELS: readonly OutputChannel[] = ['WispCode', 'Git', 'Search', 'Language Servers', 'Extensions'];
/** Lines kept per channel; older lines are dropped. */
export const OUTPUT_LIMIT = 1000;

export interface OutputLine {
  id: number;
  at: number;
  level: OutputLevel;
  text: string;
}

/** The app's own log, shown in the Output panel. Bounded per channel and never written to disk. */
export const useOutput = defineStore('output', () => {
  // Lines are immutable once written, so a shallow ref with manual triggers is enough.
  const lines = shallowRef(new Map<OutputChannel, OutputLine[]>(OUTPUT_CHANNELS.map((c) => [c, []])));
  const channel = ref<OutputChannel>('WispCode');
  const unseenErrors = ref(0);
  let nextId = 1;

  const current = computed(() => lines.value.get(channel.value) ?? []);

  function append(target: OutputChannel, level: OutputLevel, text: string): void {
    const list = lines.value.get(target);
    if (!list) return;
    list.push({ id: nextId++, at: Date.now(), level, text });
    if (list.length > OUTPUT_LIMIT) list.splice(0, list.length - OUTPUT_LIMIT);
    if (level === 'error') unseenErrors.value++;
    triggerRef(lines);
  }

  function clear(target: OutputChannel = channel.value): void {
    lines.value.set(target, []);
    triggerRef(lines);
  }

  function markSeen(): void {
    unseenErrors.value = 0;
  }

  return {
    channel,
    current,
    unseenErrors,
    info: (target: OutputChannel, text: string) => { append(target, 'info', text); },
    warning: (target: OutputChannel, text: string) => { append(target, 'warning', text); },
    error: (target: OutputChannel, text: string) => { append(target, 'error', text); },
    lineCount: (target: OutputChannel) => lines.value.get(target)?.length ?? 0,
    clear,
    markSeen,
  };
});
