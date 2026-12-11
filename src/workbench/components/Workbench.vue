<script setup lang="ts">
import { computed, defineAsyncComponent } from 'vue';
import Sash from '@/components/ui/Sash.vue';
import ExplorerPane from '@/features/explorer/components/ExplorerPane.vue';
import EditorArea from '@/features/editor/components/EditorArea.vue';
import { usePrompt } from '@/stores/prompt';
import { ASSISTANT_DEFAULT, ASSISTANT_MAX, ASSISTANT_MIN, SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, useLayout } from '@/stores/layout';
import { useSettings } from '@/stores/settings';
import { useTerminals } from '@/stores/terminals';
import ConfirmDialog from './ConfirmDialog.vue';
import NoticeStack from './NoticeStack.vue';
import SidebarNav from './SidebarNav.vue';
import StatusBar from './StatusBar.vue';
import TitleBar from './TitleBar.vue';
import TrustBanner from './TrustBanner.vue';

// Opened on demand; not needed for first paint.
const SettingsPane = defineAsyncComponent(() => import('@/features/settings/components/SettingsPane.vue'));
const SearchView = defineAsyncComponent(() => import('@/features/search/components/SearchView.vue'));
const ChangesView = defineAsyncComponent(() => import('@/features/git/components/ChangesView.vue'));
const ExtensionsView = defineAsyncComponent(() => import('@/features/extensions/components/ExtensionsView.vue'));
const AssistantView = defineAsyncComponent(() => import('@/features/assistant/components/AssistantView.vue'));
const CommandPalette = defineAsyncComponent(() => import('@/features/command-palette/components/CommandPalette.vue'));
const GoToFile = defineAsyncComponent(() => import('@/features/command-palette/components/GoToFile.vue'));
const LanguagePicker = defineAsyncComponent(() => import('@/features/editor/components/LanguagePicker.vue'));
const ThemeEditor = defineAsyncComponent(() => import('@/features/themes/components/ThemeEditor.vue'));
const ThemePicker = defineAsyncComponent(() => import('@/features/themes/components/ThemePicker.vue'));
const PromptInput = defineAsyncComponent(() => import('./PromptInput.vue'));
const ProfilePicker = defineAsyncComponent(() => import('@/features/terminal/components/ProfilePicker.vue'));
const RecentPicker = defineAsyncComponent(() => import('./RecentPicker.vue'));
const BottomPanel = defineAsyncComponent(() => import('./BottomPanel.vue'));

const layout = useLayout();
const terminals = useTerminals();
const prompt = usePrompt();
const settings = useSettings();

const sidebarShown = computed(() => layout.sidebarVisible && !layout.focusMode);
const panelShown = computed(() => layout.panelVisible && !layout.focusMode);
const assistantShown = computed(() => layout.assistantVisible && !layout.focusMode && settings.values['assistant.enabled']);
// The panel stays mounted while hidden once terminals exist, so shells keep running.
const panelMounted = computed(() => terminals.tabs.length > 0 || layout.panelVisible);

const viewNames: Record<string, string> = {
  explorer: 'Files',
  search: 'Search',
  changes: 'Changes',
  extensions: 'Extensions',
  settings: 'Settings',
  themeEditor: 'Theme editor',
};
</script>

<template>
  <div class="workbench" :class="{ 'is-focus': layout.focusMode }">
    <TitleBar />
    <div class="main">
      <aside v-show="sidebarShown" class="sidebar" :style="{ width: `${layout.sidebarWidth}px` }" aria-label="Side bar">
        <SidebarNav />
        <div id="sidebar-view" class="view" role="tabpanel" :aria-label="viewNames[layout.view]">
          <ExplorerPane v-if="layout.view === 'explorer'" />
          <SearchView v-else-if="layout.view === 'search'" />
          <ChangesView v-else-if="layout.view === 'changes'" />
          <ExtensionsView v-else-if="layout.view === 'extensions'" />
          <SettingsPane v-else-if="layout.view === 'settings'" />
          <ThemeEditor v-else />
        </div>
        <Sash
          :value="layout.sidebarWidth"
          :min="SIDEBAR_MIN"
          :max="SIDEBAR_MAX"
          :default-value="SIDEBAR_DEFAULT"
          label="Resize side bar"
          @resize="layout.setSidebarWidth"
        />
      </aside>
      <div class="center" :class="{ 'is-panel-max': panelShown && layout.panelMaximized }">
        <TrustBanner v-if="!layout.focusMode" />
        <EditorArea class="editor" />
        <BottomPanel v-if="panelMounted" v-show="panelShown" />
      </div>
      <aside v-if="assistantShown" class="assistant" :style="{ width: `${layout.assistantWidth}px` }" aria-label="Assistant">
        <AssistantView />
        <Sash
          :value="layout.assistantWidth"
          :min="ASSISTANT_MIN"
          :max="ASSISTANT_MAX"
          :default-value="ASSISTANT_DEFAULT"
          edge="start"
          label="Resize assistant"
          @resize="layout.setAssistantWidth"
        />
      </aside>
    </div>
    <StatusBar v-show="!layout.focusMode" />
    <CommandPalette v-if="layout.paletteOpen" />
    <GoToFile v-if="layout.quickOpenOpen" />
    <LanguagePicker v-if="layout.languagePickerOpen" />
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
  display: flex;
  flex-direction: column;
  flex: none;
  min-width: 0;
  background: var(--ground-side);
  border-right: 1px solid var(--line);
}

.assistant {
  position: relative;
  flex: none;
  min-width: 0;
  background: var(--ground-side);
  border-left: 1px solid var(--line);
}

.view {
  flex: 1;
  min-height: 0;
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

.center.is-panel-max .editor {
  display: none;
}
</style>
