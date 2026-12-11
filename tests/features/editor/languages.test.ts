import { describe, expect, it } from 'vitest';
import { EXTRA_NAMES, LANGUAGES } from '@/features/editor/languages';

type Rule = unknown[];

function targets(action: unknown): string[] {
  if (Array.isArray(action)) return action.flatMap(targets);
  if (typeof action === 'object' && action !== null) {
    const { next, switchTo } = action as { next?: string; switchTo?: string };
    return [next, switchTo].filter((t): t is string => typeof t === 'string');
  }
  return [];
}

describe('language definitions', () => {
  it.each(LANGUAGES.map((l) => [l.info.id, l] as const))('%s only moves to states it defines', (_id, language) => {
    const states = new Set(Object.keys(language.tokens.tokenizer));
    for (const rules of Object.values(language.tokens.tokenizer)) {
      for (const rule of rules as Rule[]) {
        for (const target of targets(rule.slice(1))) {
          if (target === '@pop' || target === '@push' || target === '@popall') continue;
          const state = target.replace(/^@/, '').split('.')[0] ?? '';
          expect(states.has(state), `${target} in ${language.info.id}`).toBe(true);
        }
      }
    }
  });

  it('gives every new language a distinct id', () => {
    const ids = LANGUAGES.map((l) => l.info.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('only extends languages without redefining the new ones', () => {
    const ids = new Set(LANGUAGES.map((l) => l.info.id));
    for (const extra of EXTRA_NAMES) expect(ids.has(extra.id)).toBe(false);
  });

  it('treats tsconfig.json as JSON with comments', () => {
    const jsonc = LANGUAGES.find((l) => l.info.id === 'jsonc');
    expect(jsonc?.info.filenames).toContain('tsconfig.json');
  });
});
