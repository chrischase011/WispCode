<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import { usePrompt } from '@/stores/prompt';

const prompt = usePrompt();
const value = ref('');
const touched = ref(false);
const input = ref<HTMLInputElement | null>(null);
const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

const request = computed(() => prompt.current);
const problem = computed(() => (touched.value ? (request.value?.validate?.(value.value) ?? null) : null));

function finish(result: string | null): void {
  returnFocus?.focus();
  prompt.answer(result);
}

function submit(): void {
  touched.value = true;
  if (!value.value.trim() || request.value?.validate?.(value.value)) return;
  finish(request.value?.secret ? value.value : value.value.trim());
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === 'Enter') submit();
  else if (event.key === 'Escape') finish(null);
  else return;
  event.preventDefault();
  event.stopPropagation();
}

onMounted(() => {
  value.value = request.value?.value ?? '';
  void nextTick(() => {
    const field = input.value;
    if (!field) return;
    field.focus();
    const [start, end] = request.value?.selection ?? [0, value.value.length];
    field.setSelectionRange(start, end);
  });
});
</script>

<template>
  <div v-if="request" class="scrim" @mousedown.self="finish(null)">
    <div class="box" role="dialog" aria-modal="true" :aria-label="request.label">
      <input
        ref="input"
        v-model="value"
        class="field-input"
        :type="request.secret ? 'password' : 'text'"
        spellcheck="false"
        autocomplete="off"
        :aria-label="request.label"
        :placeholder="request.placeholder"
        :aria-invalid="problem !== null"
        aria-describedby="prompt-hint"
        @input="touched = true"
        @keydown="onKeyDown"
      />
      <p id="prompt-hint" class="hint" :class="{ 'is-error': problem }" :role="problem ? 'alert' : undefined">
        {{ problem ?? request.hint ?? 'Press Enter to confirm or Escape to cancel.' }}
      </p>
    </div>
  </div>
</template>

<style scoped lang="scss">
.scrim {
  position: fixed;
  inset: 0;
  z-index: 40;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding-top: 8vh;
}

.box {
  display: flex;
  flex-direction: column;
  width: min(520px, calc(100vw - 48px));
  background: var(--ground-raised);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-overlay);
  overflow: hidden;
  animation: rise var(--duration) var(--ease-out);
}

@keyframes rise {
  from {
    opacity: 0;
    transform: translateY(-4px);
  }
}

.field-input {
  height: 40px;
  padding: 0 var(--space-3);
  border: 0;
  border-bottom: 1px solid var(--line);
  background: transparent;
  font-size: var(--text-lg);
  user-select: text;
  caret-color: var(--ember);

  &:focus {
    outline: none;
  }

  &::placeholder {
    color: var(--ink-muted);
  }

  &[aria-invalid='true'] {
    border-bottom-color: var(--rose);
  }
}

.hint {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  color: var(--ink-muted);

  &.is-error {
    color: var(--rose);
  }
}
</style>
