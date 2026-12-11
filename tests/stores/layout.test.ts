import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import { ASSISTANT_DEFAULT, ASSISTANT_MAX, ASSISTANT_MIN, parseStoredLayout, useLayout } from '@/stores/layout';

describe('parseStoredLayout', () => {
  it('clamps the assistant width and defaults it when missing', () => {
    expect(parseStoredLayout(JSON.stringify({ assistantWidth: 5000 })).assistantWidth).toBe(ASSISTANT_MAX);
    expect(parseStoredLayout(JSON.stringify({ assistantWidth: 10 })).assistantWidth).toBe(ASSISTANT_MIN);
    expect(parseStoredLayout(JSON.stringify({})).assistantWidth).toBe(ASSISTANT_DEFAULT);
  });

  it('falls back to Files when the stored view was the old assistant tab', () => {
    expect(parseStoredLayout(JSON.stringify({ view: 'assistant' })).view).toBe('explorer');
  });
});

describe('assistant pane', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
  });

  it('starts hidden and toggles without touching the side bar', () => {
    const layout = useLayout();
    layout.showView('explorer');
    expect(layout.assistantVisible).toBe(false);
    layout.toggleAssistant();
    expect(layout.assistantVisible).toBe(true);
    expect(layout.sidebarVisible).toBe(true);
    expect(layout.view).toBe('explorer');
    layout.toggleAssistant();
    expect(layout.assistantVisible).toBe(false);
  });

  it('leaves focus mode when opened from it', () => {
    const layout = useLayout();
    layout.assistantVisible = true;
    layout.focusMode = true;
    layout.toggleAssistant();
    expect(layout.focusMode).toBe(false);
    expect(layout.assistantVisible).toBe(true);
  });

  it('clamps the width it is given', () => {
    const layout = useLayout();
    layout.setAssistantWidth(99999);
    expect(layout.assistantWidth).toBe(ASSISTANT_MAX);
  });
});
