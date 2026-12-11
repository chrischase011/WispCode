<script setup lang="ts">
import { ChevronRight } from 'lucide-vue-next';
import { computed } from 'vue';
import { useExplorer } from '@/stores/explorer';
import { useLayout } from '@/stores/layout';

const props = defineProps<{ path: string }>();
const explorer = useExplorer();
const layout = useLayout();

const parts = computed(() => {
  const names = props.path.split('/');
  return names.map((name, i) => ({ name, path: names.slice(0, i + 1).join('/'), last: i === names.length - 1 }));
});

async function reveal(path: string): Promise<void> {
  layout.showView('explorer');
  await explorer.reveal(path);
}
</script>

<template>
  <nav class="crumbs" aria-label="File path">
    <ol>
      <li v-for="part in parts" :key="part.path">
        <button v-if="!part.last" type="button" class="crumb" :title="`Show ${part.path} in Files`" @click="reveal(part.path)">
          {{ part.name }}
        </button>
        <span v-else class="crumb current" aria-current="location">{{ part.name }}</span>
        <ChevronRight v-if="!part.last" class="sep" :size="12" :stroke-width="1.75" aria-hidden="true" />
      </li>
    </ol>
  </nav>
</template>

<style scoped lang="scss">
.crumbs {
  height: 24px;
  flex: none;
  overflow: hidden;
  background: var(--ground-editor);
}

ol {
  display: flex;
  align-items: center;
  height: 100%;
  margin: 0;
  padding: 0 var(--space-2);
  list-style: none;
  overflow-x: auto;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }
}

li {
  display: flex;
  align-items: center;
  flex: none;
}

.crumb {
  height: 20px;
  padding: 0 var(--space-1);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--ink-muted);
  font-size: var(--text-sm);
  line-height: 20px;
  white-space: nowrap;
}

button.crumb:hover {
  color: var(--ink);
  background: var(--ground-hover);
}

button.crumb:focus-visible {
  outline-offset: -2px;
}

.current {
  color: var(--ink);
}

.sep {
  color: var(--ink-muted);
}
</style>
