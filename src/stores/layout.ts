import { defineStore } from 'pinia';
import { ref, watch } from 'vue';

export type SidebarView = 'explorer' | 'settings' | 'themeEditor';

const STORAGE_KEY = 'wisp.layout.v1';
export const SIDEBAR_MIN = 180;
export const SIDEBAR_MAX = 560;
export const SIDEBAR_DEFAULT = 264;

interface StoredLayout {
  sidebarVisible: boolean;
  sidebarWidth: number;
  view: SidebarView;
}

function clampWidth(width: number): number {
  return Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, width)));
}

function readStored(): StoredLayout {
  const fallback: StoredLayout = { sidebarVisible: true, sidebarWidth: SIDEBAR_DEFAULT, view: 'explorer' };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<StoredLayout>;
    return {
      sidebarVisible: typeof parsed.sidebarVisible === 'boolean' ? parsed.sidebarVisible : fallback.sidebarVisible,
      sidebarWidth: typeof parsed.sidebarWidth === 'number' ? clampWidth(parsed.sidebarWidth) : fallback.sidebarWidth,
      view: parsed.view === 'settings' ? 'settings' : 'explorer',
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
  const paletteOpen = ref(false);
  const themePickerOpen = ref(false);

  watch([sidebarVisible, sidebarWidth, view], () => {
    const value: StoredLayout = { sidebarVisible: sidebarVisible.value, sidebarWidth: sidebarWidth.value, view: view.value };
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

  function showView(next: SidebarView): void {
    view.value = next;
    sidebarVisible.value = true;
  }

  return { sidebarVisible, sidebarWidth, view, paletteOpen, themePickerOpen, setSidebarWidth, toggleView, showView };
});
