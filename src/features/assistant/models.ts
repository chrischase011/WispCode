import type { AssistantProvider } from '@/types/ipc';

/** Aliases the provider's CLI resolves to its latest model of that family. An empty id means the CLI's own default. */
export const MODEL_PRESETS: Record<AssistantProvider, readonly { id: string; label: string }[]> = {
  claude: [
    { id: 'fable', label: 'Fable' },
    { id: 'opus', label: 'Opus' },
    { id: 'sonnet', label: 'Sonnet' },
    { id: 'haiku', label: 'Haiku' },
  ],
  codex: [],
};

/** Same rule as the backend: a plain model name or alias, never an option. */
export function isModelName(value: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9._:/@[\]-]{0,99}$/.test(value);
}
