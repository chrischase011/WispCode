import { describe, expect, it } from 'vitest';
import { defaults, parseHiddenNames, serializeSettings, validateSettings } from '@/features/settings/schema';

describe('validateSettings', () => {
  it('fills defaults for an empty file', () => {
    const { settings, rejected } = validateSettings({});
    expect(settings).toEqual(defaults);
    expect(rejected).toEqual([]);
  });

  it('accepts valid values and rejects invalid ones', () => {
    const { settings, rejected } = validateSettings({
      'editor.fontSize': 16,
      'editor.tabSize': 99,
      'workbench.theme': 'neon',
      'editor.minimap': 'yes',
    });
    expect(settings['editor.fontSize']).toBe(16);
    expect(settings['editor.tabSize']).toBe(defaults['editor.tabSize']);
    expect(settings['workbench.theme']).toBe('system');
    expect(rejected.sort()).toEqual(['editor.minimap', 'editor.tabSize', 'workbench.theme']);
  });

  it('rounds stepped numbers', () => {
    expect(validateSettings({ 'editor.fontSize': 13.6 }).settings['editor.fontSize']).toBe(14);
  });

  it('rejects an empty font family', () => {
    expect(validateSettings({ 'editor.fontFamily': '   ' }).rejected).toEqual(['editor.fontFamily']);
  });

  it('keeps unknown keys for round trips', () => {
    const { settings, unknown } = validateSettings({ 'future.setting': [1, 2] });
    expect(serializeSettings(settings, unknown)).toEqual({ 'future.setting': [1, 2] });
  });

  it('stores only changed values', () => {
    const { settings, unknown } = validateSettings({ 'editor.fontSize': 18 });
    expect(serializeSettings(settings, unknown)).toEqual({ 'editor.fontSize': 18 });
  });
});

describe('parseHiddenNames', () => {
  it('splits and trims', () => {
    expect([...parseHiddenNames(' .git, node_modules ,,')]).toEqual(['.git', 'node_modules']);
  });
});
