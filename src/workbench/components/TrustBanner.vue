<script setup lang="ts">
import { ShieldAlert, X } from 'lucide-vue-next';
import { computed } from 'vue';
import { commands } from '@/services/commands';
import { useWorkspace } from '@/stores/workspace';

const workspace = useWorkspace();
const shown = computed(() => {
  const info = workspace.info;
  return info !== null && !info.trusted && !workspace.bannerDismissed.has(info.displayPath);
});
</script>

<template>
  <div v-if="shown" class="banner" role="status">
    <ShieldAlert class="icon" :size="14" :stroke-width="1.75" aria-hidden="true" />
    <span class="text">Restricted Mode: language servers and assistants stay off in this folder until you trust it. Editing works as usual.</span>
    <button type="button" class="btn" @click="commands.execute('workspace.trust')">Trust folder…</button>
    <button type="button" class="icon-btn" aria-label="Dismiss" title="Dismiss" @click="workspace.dismissBanner()">
      <X :size="14" :stroke-width="1.75" aria-hidden="true" />
    </button>
  </div>
</template>

<style scoped lang="scss">
.banner {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 32px;
  flex: none;
  padding: 2px var(--space-2) 2px var(--space-3);
  font-size: var(--text-sm);
  color: var(--ink);
  background: var(--ground-side);
  border-bottom: 1px solid var(--line);
}

.icon {
  flex: none;
  color: var(--ochre);
}

.text {
  flex: 1;
}

.btn {
  height: 24px;
  font-size: var(--text-sm);
}
</style>
