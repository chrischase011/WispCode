import { describe, expect, it, vi } from 'vitest';
import { readThemeEntries, userThemeId } from '@/stores/themes';

vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));

const file = (fileName: string, content: string | null, error: string | null = null) => ({ fileName, content, error });
const valid = JSON.stringify({ format: 'wisp-theme', version: 1, name: 'Dusk', scheme: 'dark', extra: true });

describe('readThemeEntries', () => {
  it('splits files into themes, broken files and warnings', () => {
    const result = readThemeEntries([
      file('Dusk.json', valid),
      file('broken.json', '{ nope'),
      file('wrong.json', JSON.stringify({ format: 'wisp-theme', version: 1, name: 'W', scheme: 'dim' })),
      file('huge.json', null, 'The file is over 256 KB.'),
    ]);
    expect(result.themes.map((t) => t.id)).toEqual(['user:Dusk']);
    expect(result.warnings.get('user:Dusk')).toHaveLength(1);
    expect(result.broken.map((b) => b.fileName)).toEqual(['broken.json', 'wrong.json', 'huge.json']);
    expect(result.broken[0]?.errors[0]).toMatch(/not valid JSON/);
    expect(result.broken[2]?.errors).toEqual(['The file is over 256 KB.']);
  });
});

describe('userThemeId', () => {
  it('drops the extension', () => {
    expect(userThemeId('Night Shift.JSON')).toBe('user:Night Shift');
  });
});
