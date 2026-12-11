import { describe, expect, it } from 'vitest';
import { attachmentLabel, composePrompt, isSensitivePath } from '@/features/assistant/context';

describe('composePrompt', () => {
  it('sends the message alone when nothing is attached', () => {
    expect(composePrompt('  Why does this fail?  ', [])).toBe('Why does this fail?');
  });

  it('appends each attachment as a file block', () => {
    const prompt = composePrompt('Explain', [
      { path: 'src/a "b".ts', text: 'const a = 1;' },
      { path: 'src/c.ts', text: 'x', lines: [3, 4] },
    ]);
    expect(prompt).toBe('Explain\n\n<file path="src/a &quot;b&quot;.ts">\nconst a = 1;\n</file>\n\n<file path="src/c.ts" lines="3-4">\nx\n</file>');
  });
});

describe('attachmentLabel', () => {
  it('names a file, a line or a range', () => {
    expect(attachmentLabel({ path: 'a.ts', text: '' })).toBe('a.ts');
    expect(attachmentLabel({ path: 'a.ts', text: '', lines: [5, 5] })).toBe('a.ts:5');
    expect(attachmentLabel({ path: 'a.ts', text: '', lines: [5, 9] })).toBe('a.ts:5–9');
  });
});

describe('isSensitivePath', () => {
  it('flags files that usually hold secrets', () => {
    for (const path of ['.env', 'app/.env.local', 'keys/server.pem', '.ssh/id_ed25519', 'config/secrets.yml', 'aws/credentials', '.npmrc', 'infra/prod.tfvars']) {
      expect(isSensitivePath(path), path).toBe(true);
    }
  });

  it('leaves ordinary source files alone', () => {
    for (const path of ['src/main.ts', 'src/styles/tokens.scss', 'README.md', 'environment.ts', 'keyboard.ts']) {
      expect(isSensitivePath(path), path).toBe(false);
    }
  });
});
