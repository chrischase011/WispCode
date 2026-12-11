<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue';
import Workbench from '@/workbench/components/Workbench.vue';
import { useWorkbench } from '@/workbench/useWorkbench';

const workbench = useWorkbench();
const disposeCommands = workbench.registerCommands();
workbench.installWatchers();
let removeWindowHandlers: (() => void) | null = null;

onMounted(async () => {
  removeWindowHandlers = await workbench.installWindowHandlers();
  await workbench.startup();
});

onBeforeUnmount(() => {
  disposeCommands();
  removeWindowHandlers?.();
});
</script>

<template>
  <Workbench />
</template>
