<script setup lang="ts">
import { defineAsyncComponent } from 'vue';
import Sash from '@/components/ui/Sash.vue';
import ExplorerPane from '@/features/explorer/components/ExplorerPane.vue';
import EditorArea from '@/features/editor/components/EditorArea.vue';
import { SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, useLayout } from '@/stores/layout';
import ActivityRail from './ActivityRail.vue';
import ConfirmDialog from './ConfirmDialog.vue';
import NoticeStack from './NoticeStack.vue';
import StatusBar from './StatusBar.vue';

// Opened on demand; not needed for first paint.
const SettingsPane = defineAsyncComponent(() => import('@/features/settings/components/SettingsPane.vue'));
const CommandPalette = defineAsyncComponent(() => import('@/features/command-palette/components/CommandPalette.vue'));
const ThemeEditor = defineAsyncComponent(() => import('@/features/themes/components/ThemeEditor.vue'));
const ThemePicker = defineAsyncComponent(() => import('@/features/themes/components/ThemePicker.vue'));

const layout = useLayout();
</script>

<template>
  <div class="workbench">
    <div class="main">
      <ActivityRail />
      <aside
        v-show="layout.sidebarVisible"
        class="sidebar"
        :style="{ width: `${layout.sidebarWidth}px` }"
        :aria-label="{ explorer: 'Explorer', settings: 'Settings', themeEditor: 'Theme editor' }[layout.view]"
      >
        <ExplorerPane v-if="layout.view === 'explorer'" />
        <SettingsPane v-else-if="layout.view === 'settings'" />
        <ThemeEditor v-else />
        <Sash
          :value="layout.sidebarWidth"
          :min="SIDEBAR_MIN"
          :max="SIDEBAR_MAX"
          :default-value="SIDEBAR_DEFAULT"
          label="Resize side bar"
          @resize="layout.setSidebarWidth"
        />
      </aside>
      <EditorArea class="editor" />
    </div>
    <StatusBar />
    <CommandPalette v-if="layout.paletteOpen" />
    <ThemePicker v-if="layout.themePickerOpen" />
    <ConfirmDialog />
    <NoticeStack />
  </div>
</template>

<style scoped lang="scss">
.workbench {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.main {
  display: flex;
  flex: 1;
  min-height: 0;
}

.sidebar {
  position: relative;
  flex: none;
  min-width: 0;
  background: var(--ground-side);
  border-right: 1px solid var(--line);
}

.editor {
  flex: 1;
}
</style>
