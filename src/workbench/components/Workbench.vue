<script setup lang="ts">
import { defineAsyncComponent } from 'vue';
import Sash from '@/components/ui/Sash.vue';
import ExplorerPane from '@/features/explorer/components/ExplorerPane.vue';
import EditorArea from '@/features/editor/components/EditorArea.vue';
import MenuBar from './MenuBar.vue';
import TrustBanner from './TrustBanner.vue';
import { usePrompt } from '@/stores/prompt';
import { SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, useLayout } from '@/stores/layout';
import { useTerminals } from '@/stores/terminals';
import ActivityRail from './ActivityRail.vue';
import ConfirmDialog from './ConfirmDialog.vue';
import NoticeStack from './NoticeStack.vue';
import StatusBar from './StatusBar.vue';

// Opened on demand; not needed for first paint.
const SettingsPane = defineAsyncComponent(() => import('@/features/settings/components/SettingsPane.vue'));
const CommandPalette = defineAsyncComponent(() => import('@/features/command-palette/components/CommandPalette.vue'));
const ThemeEditor = defineAsyncComponent(() => import('@/features/themes/components/ThemeEditor.vue'));
const ThemePicker = defineAsyncComponent(() => import('@/features/themes/components/ThemePicker.vue'));
const PromptInput = defineAsyncComponent(() => import('./PromptInput.vue'));
const ProfilePicker = defineAsyncComponent(() => import('@/features/terminal/components/ProfilePicker.vue'));
const RecentPicker = defineAsyncComponent(() => import('./RecentPicker.vue'));
const TerminalPanel = defineAsyncComponent(() => import('@/features/terminal/components/TerminalPanel.vue'));

const layout = useLayout();
const terminals = useTerminals();
const prompt = usePrompt();
</script>

<template>
  <div class="workbench">
    <MenuBar />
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
      <div class="center">
        <TrustBanner />
        <EditorArea class="editor" />
        <!-- Stays mounted while hidden so shells keep running and keep their scrollback. -->
        <TerminalPanel v-if="terminals.tabs.length > 0" v-show="layout.panelVisible" />
      </div>
    </div>
    <StatusBar />
    <CommandPalette v-if="layout.paletteOpen" />
    <ThemePicker v-if="layout.themePickerOpen" />
    <RecentPicker v-if="layout.recentPickerOpen" />
    <ProfilePicker v-if="layout.profilePicker" :key="layout.profilePicker" />
    <PromptInput v-if="prompt.current" :key="prompt.current.label" />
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

.center {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-width: 0;
}

.editor {
  flex: 1;
  min-height: 0;
}
</style>
