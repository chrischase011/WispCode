import { defineStore } from 'pinia';
import { shallowRef } from 'vue';

export interface PromptRequest {
  label: string;
  placeholder: string;
  /** Text shown under the input, such as where the item will be created. */
  hint?: string;
  /** Hides the typed text, for passwords. */
  secret?: boolean;
  /** Text the field starts with. */
  value?: string;
  /** Characters of `value` selected at first, as [start, end). Defaults to all. */
  selection?: [number, number];
  /** Returns a message when the value cannot be used. */
  validate?: (value: string) => string | null;
}

interface PendingPrompt extends PromptRequest {
  resolve: (value: string | null) => void;
}

/** A single-line text request, such as a new file name. Resolves to null when cancelled. */
export const usePrompt = defineStore('prompt', () => {
  const current = shallowRef<PendingPrompt | null>(null);

  function ask(request: PromptRequest): Promise<string | null> {
    current.value?.resolve(null);
    return new Promise((resolve) => {
      current.value = { ...request, resolve };
    });
  }

  function answer(value: string | null): void {
    const pending = current.value;
    current.value = null;
    pending?.resolve(value);
  }

  return { current, ask, answer };
});
