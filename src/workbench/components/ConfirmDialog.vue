<script setup lang="ts">
import { nextTick, ref, watch } from 'vue';
import { useDialog } from '@/stores/dialog';

const dialog = useDialog();
const element = ref<HTMLDialogElement | null>(null);

watch(
  () => dialog.current,
  async (current) => {
    await nextTick();
    const el = element.value;
    if (!el) return;
    if (current && !el.open) {
      el.showModal();
      // Start on the primary action; Escape still cancels.
      el.querySelector<HTMLButtonElement>('[data-kind="primary"]')?.focus();
    } else if (!current && el.open) {
      el.close();
    }
  },
);

function onCancel(event: Event): void {
  event.preventDefault();
  if (dialog.current) dialog.answer(dialog.current.cancelId);
}
</script>

<template>
  <dialog
    ref="element"
    class="dialog"
    aria-labelledby="dialog-title"
    aria-describedby="dialog-message"
    @cancel="onCancel"
  >
    <template v-if="dialog.current">
      <h2 id="dialog-title" class="title">{{ dialog.current.title }}</h2>
      <p id="dialog-message" class="message">{{ dialog.current.message }}</p>
      <p v-if="dialog.current.detail" class="detail">{{ dialog.current.detail }}</p>
      <div class="buttons">
        <button
          v-for="button in dialog.current.buttons"
          :key="button.id"
          type="button"
          class="btn"
          :class="{ 'btn--primary': button.kind === 'primary', 'btn--danger': button.kind === 'danger' }"
          :data-kind="button.kind ?? 'default'"
          @click="dialog.answer(button.id)"
        >
          {{ button.label }}
        </button>
      </div>
    </template>
  </dialog>
</template>

<style scoped lang="scss">
.dialog {
  width: min(440px, calc(100vw - 48px));
  padding: var(--space-5);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-md);
  background: var(--ground-raised);
  color: var(--ink);
  box-shadow: var(--shadow-overlay);
}

.dialog::backdrop {
  background: var(--scrim);
}

.dialog[open] {
  animation: rise var(--duration) var(--ease-out);
}

@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
}

.title {
  margin: 0 0 var(--space-2);
  font-size: var(--text-lg);
  font-weight: 600;
  overflow-wrap: anywhere;
}

.message {
  margin: 0;
  color: var(--ink);
}

.detail {
  margin: var(--space-2) 0 0;
  font-size: var(--text-sm);
  color: var(--ink-muted);
  overflow-wrap: anywhere;
  user-select: text;
}

.buttons {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-top: var(--space-5);
}
</style>
