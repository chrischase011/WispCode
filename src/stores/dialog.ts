import { defineStore } from 'pinia';
import { shallowRef } from 'vue';

export interface DialogButton {
  id: string;
  label: string;
  /** `primary` is the default action; `danger` discards work. */
  kind?: 'primary' | 'danger' | 'default';
}

export interface DialogRequest {
  title: string;
  message: string;
  detail?: string;
  buttons: DialogButton[];
  /** Returned when the person presses Escape or closes the dialog. */
  cancelId: string;
}

interface PendingDialog extends DialogRequest {
  resolve: (buttonId: string) => void;
}

/**
 * In-app modal dialogs for consequential choices (unsaved changes, conflicts).
 * Requests queue so two prompts never overlap.
 */
export const useDialog = defineStore('dialog', () => {
  const current = shallowRef<PendingDialog | null>(null);
  const queue: PendingDialog[] = [];

  function ask(request: DialogRequest): Promise<string> {
    return new Promise((resolve) => {
      const pending = { ...request, resolve };
      if (current.value) queue.push(pending);
      else current.value = pending;
    });
  }

  function answer(buttonId: string): void {
    const pending = current.value;
    if (!pending) return;
    current.value = queue.shift() ?? null;
    pending.resolve(buttonId);
  }

  return { current, ask, answer };
});
