import { defineStore } from 'pinia';
import { ref, watch } from 'vue';

export type SidebarView = 'explorer' | 'settings' | 'themeEditor';

const STORAGE_KEY = 'wisp.layout.v1';
export const SIDEBAR_MIN = 180;
export const SIDEBAR_MAX = 560;
export const SIDEBAR_DEFAULT = 264;
export const PANEL_MIN = 100;
export const PANEL_MAX = 900;
export const PANEL_DEFAULT = 240;

interface StoredLayout {
  sidebarVisible: boolean;
  sidebarWidth: number;
  view: SidebarView;
  panelVisible: boolean;
  panelHeight: number;
}

function clampWidth(width: number): number {
  return Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, width)));
}

function clampPanel(height: number): number {
  return Math.round(Math.min(PANEL_MAX, Math.max(PANEL_MIN, height)));
}

function readStored(): StoredLayout {
  const fallback: StoredLayout = { sidebarVisible: true, sidebarWidth: SIDEBAR_DEFAULT, view: 'explorer', panelVisible: false, panelHeight: PANEL_DEFAULT };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<StoredLayout>;
    return {
      sidebarVisible: typeof parsed.sidebarVisible === 'boolean' ? parsed.sidebarVisible : fallback.sidebarVisible,
      sidebarWidth: typeof parsed.sidebarWidth === 'number' ? clampWidth(parsed.sidebarWidth) : fallback.sidebarWidth,
      view: parsed.view === 'settings' ? 'settings' : 'explorer',
      panelVisible: false,
      panelHeight: typeof parsed.panelHeight === 'number' ? clampPanel(parsed.panelHeight) : fallback.panelHeight,
    };
  } catch {
    return fallback;
  }
}

/** Window layout that is not a user setting: panel sizes and visibility. */
export const useLayout = defineStore('layout', () => {
  const stored = readStored();
  const sidebarVisible = ref(stored.sidebarVisible);
  const sidebarWidth = ref(stored.sidebarWidth);
  const view = ref<SidebarView>(stored.view);
  const panelVisible = ref(stored.panelVisible);
  const panelHeight = ref(stored.panelHeight);
  const paletteOpen = ref(false);
  const themePickerOpen = ref(false);
  const recentPickerOpen = ref(false);
  /** Terminal profile pick list: launch a terminal, or choose the default. */
  const profilePicker = ref<'launch' | 'default' | null>(null);

  watch([sidebarVisible, sidebarWidth, view, panelHeight], () => {
    const value: StoredLayout = {
      sidebarVisible: sidebarVisible.value,
      sidebarWidth: sidebarWidth.value,
      view: view.value,
      panelVisible: false,
      panelHeight: panelHeight.value,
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

  /** Shows a view; selecting the visible view again hides the side bar. */
  function toggleView(next: SidebarView): void {
    if (sidebarVisible.value && view.value === next) {
      sidebarVisible.value = false;
    } else {
      view.value = next;
      sidebarVisible.value = true;
    }
  }

  function setPanelHeight(height: number): void {
    panelHeight.value = clampPanel(height);
  }

  function showView(next: SidebarView): void {
    view.value = next;
    sidebarVisible.value = true;
  }

  return {
    sidebarVisible,
    sidebarWidth,
    view,
    panelVisible,
    panelHeight,
    paletteOpen,
    themePickerOpen,
    recentPickerOpen,
    profilePicker,
    setSidebarWidth,
    setPanelHeight,
    toggleView,
    showView,
  };
});
