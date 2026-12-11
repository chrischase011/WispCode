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

  it('accepts theme ids and migrates the old scheme values', () => {
    expect(validateSettings({ 'workbench.theme': 'contrast-dark' }).settings['workbench.theme']).toBe('contrast-dark');
    expect(validateSettings({ 'workbench.theme': 'user:Night Shift' }).settings['workbench.theme']).toBe('user:Night Shift');
    expect(validateSettings({ 'workbench.theme': 'dark' }).settings['workbench.theme']).toBe('graphite-dark');
    expect(validateSettings({ 'workbench.preferredLightTheme': 'light' }).settings['workbench.preferredLightTheme']).toBe('graphite-light');
    for (const bad of ['user:../x', 'user:a/b', 'user:', 'user:a\u0001']) {
      expect(validateSettings({ 'workbench.theme': bad }).rejected, bad).toEqual(['workbench.theme']);
    }
  });

  it('rounds stepped numbers', () => {
    expect(validateSettings({ 'editor.fontSize': 13.6 }).settings['editor.fontSize']).toBe(14);
  });

  it('validates terminal settings', () => {
    const { settings, rejected } = validateSettings({
      'terminal.shell': '  C:\\Tools\\nu.exe ',
      'terminal.fontSize': 4,
      'terminal.scrollback': 12345,
    });
    expect(settings['terminal.shell']).toBe('C:\\Tools\\nu.exe');
    expect(settings['terminal.fontSize']).toBe(defaults['terminal.fontSize']);
    expect(settings['terminal.scrollback']).toBe(12300);
    expect(rejected).toEqual(['terminal.fontSize']);
  });

  it('validates auto save and language server settings', () => {
    const { settings, rejected } = validateSettings({
      'files.autoSave': 'afterDelay',
      'files.autoSaveDelay': 50,
      'editor.languageServers': false,
    });
    expect(settings['files.autoSave']).toBe('afterDelay');
    expect(settings['files.autoSaveDelay']).toBe(defaults['files.autoSaveDelay']);
    expect(settings['editor.languageServers']).toBe(false);
    expect(rejected).toEqual(['files.autoSaveDelay']);
    expect(validateSettings({ 'files.autoSave': 'always' }).rejected).toEqual(['files.autoSave']);
    expect(defaults['files.autoSave']).toBe('off');
    expect(defaults['editor.languageServers']).toBe(true);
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
