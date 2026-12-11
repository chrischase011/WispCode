<script setup lang="ts">
import { CircleAlert, CircleCheck, Info, TriangleAlert, X } from 'lucide-vue-next';
import { useNotices, type NoticeKind } from '@/stores/notices';

const notices = useNotices();

const icons: Record<NoticeKind, typeof Info> = {
  info: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  error: CircleAlert,
};

const labels: Record<NoticeKind, string> = {
  info: 'Information',
  success: 'Done',
  warning: 'Warning',
  error: 'Error',
};
</script>

<template>
  <div class="stack" aria-live="polite" aria-relevant="additions">
    <TransitionGroup name="notice">
      <div
        v-for="notice in notices.items"
        :key="notice.id"
        class="notice"
        :class="`notice--${notice.kind}`"
        :role="notice.kind === 'error' ? 'alert' : 'status'"
      >
        <component :is="icons[notice.kind]" class="icon" :size="16" :stroke-width="1.75" :aria-label="labels[notice.kind]" />
        <div class="body">
          <p class="message">{{ notice.message }}</p>
          <p v-if="notice.detail" class="detail">{{ notice.detail }}</p>
          <button
            v-if="notice.action"
            type="button"
            class="btn action"
            @click="notice.action.run(); notices.dismiss(notice.id)"
          >
            {{ notice.action.label }}
          </button>
        </div>
        <button type="button" class="icon-btn" aria-label="Dismiss" title="Dismiss" @click="notices.dismiss(notice.id)">
          <X :size="14" :stroke-width="1.75" aria-hidden="true" />
        </button>
      </div>
    </TransitionGroup>
  </div>
</template>

<style scoped lang="scss">
.stack {
  position: fixed;
  right: var(--space-3);
  bottom: calc(var(--status-height) + var(--space-3));
  z-index: 30;
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: var(--space-2);
  pointer-events: none;
}

.notice {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  width: min(380px, calc(100vw - 32px));
  padding: var(--space-2) var(--space-2) var(--space-2) var(--space-3);
  background: var(--ground-raised);
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-md);
  box-shadow: var(--shadow-overlay);
  pointer-events: auto;
}

.icon {
  flex: none;
  margin-top: 2px;
}

.notice--info .icon {
  color: var(--ink-muted);
}

.notice--success .icon {
  color: var(--sage);
}

.notice--warning .icon {
  color: var(--ochre);
}

.notice--error .icon {
  color: var(--rose);
}

.body {
  flex: 1;
  min-width: 0;
  padding-top: 1px;
}

.message,
.detail {
  margin: 0;
  overflow-wrap: anywhere;
  user-select: text;
}

.detail {
  margin-top: 2px;
  font-size: var(--text-sm);
  color: var(--ink-muted);
}

.action {
  height: 24px;
  margin-top: var(--space-2);
  font-size: var(--text-sm);
}

.notice-enter-active,
.notice-leave-active {
  transition: opacity var(--duration) var(--ease-out), transform var(--duration) var(--ease-out);
}

.notice-enter-from,
.notice-leave-to {
  opacity: 0;
  transform: translateY(6px);
}
</style>
