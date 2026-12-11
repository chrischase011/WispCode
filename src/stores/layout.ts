import { defineStore } from 'pinia';
import { ref, watch } from 'vue';

export type SidebarView = 'explorer' | 'search' | 'changes' | 'extensions' | 'assistant' | 'settings' | 'themeEditor';
export type PanelView = 'terminal' | 'output';

const STORAGE_KEY = 'wisp.layout.v2';
const LEGACY_KEY = 'wisp.layout.v1';
export const SIDEBAR_MIN = 180;
export const SIDEBAR_MAX = 560;
export const SIDEBAR_DEFAULT = 264;
export const PANEL_MIN = 100;
export const PANEL_MAX = 900;
export const PANEL_DEFAULT = 240;

const VIEWS: readonly SidebarView[] = ['explorer', 'search', 'changes', 'extensions', 'assistant', 'settings'];

export interface StoredLayout {
  sidebarVisible: boolean;
  sidebarWidth: number;
  view: SidebarView;
  panelHeight: number;
  panelView: PanelView;
  breadcrumbs: boolean;
}

function clampWidth(width: number): number {
  return Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, width)));
}

function clampPanel(height: number): number {
  return Math.round(Math.min(PANEL_MAX, Math.max(PANEL_MIN, height)));
}

export function parseStoredLayout(raw: string | null): StoredLayout {
  const fallback: StoredLayout = {
    sidebarVisible: true,
    sidebarWidth: SIDEBAR_DEFAULT,
    view: 'explorer',
    panelHeight: PANEL_DEFAULT,
    panelView: 'terminal',
    breadcrumbs: true,
  };
  if (!raw) return fallback;
  try {
    const parsed = JSON.parse(raw) as Partial<Record<keyof StoredLayout, unknown>>;
    return {
      sidebarVisible: typeof parsed.sidebarVisible === 'boolean' ? parsed.sidebarVisible : fallback.sidebarVisible,
      sidebarWidth: typeof parsed.sidebarWidth === 'number' ? clampWidth(parsed.sidebarWidth) : fallback.sidebarWidth,
      view: VIEWS.includes(parsed.view as SidebarView) ? (parsed.view as SidebarView) : fallback.view,
      panelHeight: typeof parsed.panelHeight === 'number' ? clampPanel(parsed.panelHeight) : fallback.panelHeight,
      panelView: parsed.panelView === 'output' ? 'output' : 'terminal',
      breadcrumbs: typeof parsed.breadcrumbs === 'boolean' ? parsed.breadcrumbs : fallback.breadcrumbs,
    };
  } catch {
    return fallback;
  }
}

function readStored(): StoredLayout {
  try {
    return parseStoredLayout(localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_KEY));
  } catch {
    return parseStoredLayout(null);
  }
}

/** Window layout that is not a user setting: which parts show, and their sizes. */
export const useLayout = defineStore('layout', () => {
  const stored = readStored();
  const sidebarVisible = ref(stored.sidebarVisible);
  const sidebarWidth = ref(stored.sidebarWidth);
  const view = ref<SidebarView>(stored.view);
  // Terminals do not survive a restart, so the panel starts hidden.
  const panelVisible = ref(false);
  const panelHeight = ref(stored.panelHeight);
  const panelView = ref<PanelView>(stored.panelView);
  const panelMaximized = ref(false);
  const breadcrumbs = ref(stored.breadcrumbs);
  /** Hides everything but the editor; not remembered across restarts. */
  const focusMode = ref(false);
  const paletteOpen = ref(false);
  /** Go to File pick list. */
  const quickOpenOpen = ref(false);
  const themePickerOpen = ref(false);
  const recentPickerOpen = ref(false);
  const languagePickerOpen = ref(false);
  /** Terminal profile pick list: launch a terminal, or choose the default. */
  const profilePicker = ref<'launch' | 'default' | null>(null);

  watch([sidebarVisible, sidebarWidth, view, panelHeight, panelView, breadcrumbs], () => {
    const value: StoredLayout = {
      sidebarVisible: sidebarVisible.value,
      sidebarWidth: sidebarWidth.value,
      view: view.value === 'themeEditor' ? 'settings' : view.value,
      panelHeight: panelHeight.value,
      panelView: panelView.value,
      breadcrumbs: breadcrumbs.value,
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    } catch {
      // Storage can be unavailable or full; layout then simply is not remembered.
    }
  });

  function setSidebarWidth(width: number): void {
    sidebarWidth.value = clampWidth(width);
  }

  function setPanelHeight(height: number): void {
    panelHeight.value = clampPanel(height);
  }

  function showView(next: SidebarView): void {
    focusMode.value = false;
    view.value = next;
    sidebarVisible.value = true;
  }

  /** Shows a view; selecting the visible view again hides the side bar. */
  function toggleView(next: SidebarView): void {
    if (sidebarVisible.value && !focusMode.value && view.value === next) {
      sidebarVisible.value = false;
    } else {
      showView(next);
    }
  }

  function showPanel(next: PanelView): void {
    focusMode.value = false;
    panelView.value = next;
    panelVisible.value = true;
  }

  function hidePanel(): void {
    panelVisible.value = false;
    panelMaximized.value = false;
  }

  return {
    sidebarVisible,
    sidebarWidth,
    view,
    panelVisible,
    panelHeight,
    panelView,
    panelMaximized,
    breadcrumbs,
    focusMode,
    paletteOpen,
    quickOpenOpen,
    themePickerOpen,
    recentPickerOpen,
    languagePickerOpen,
    profilePicker,
    setSidebarWidth,
    setPanelHeight,
    toggleView,
    showView,
    showPanel,
    hidePanel,
  };
});
