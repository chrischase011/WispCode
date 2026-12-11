import { describe, expect, it } from 'vitest';
import { parseGrammar, parseLanguageConfiguration, parseSnippets } from '@/features/extensions/contributions';
import { contributionSummary, extensionThemeId } from '@/stores/extensions';
import type { ExtensionManifest } from '@/types/ipc';

describe('parseSnippets', () => {
  it('reads prefixes and joins body lines', () => {
    const parsed = parseSnippets({
      Log: { prefix: ['log', ' clg '], body: ['console.log($1);', '$0'], description: 'Log a value' },
      Todo: { prefix: 'todo', body: '// TODO: $0' },
    });
    expect(parsed.errors).toEqual([]);
    expect(parsed.value).toEqual([
      { name: 'Log', prefixes: ['log', 'clg'], body: 'console.log($1);\n$0', description: 'Log a value' },
      { name: 'Todo', prefixes: ['todo'], body: '// TODO: $0' },
    ]);
  });

  it('skips malformed entries and explains why', () => {
    const parsed = parseSnippets({ A: { body: 'x' }, B: { prefix: 'b', body: 3 }, C: 'nope', D: { prefix: 'd', body: 'ok' } });
    expect(parsed.value?.map((s) => s.name)).toEqual(['D']);
    expect(parsed.errors).toHaveLength(3);
    expect(parseSnippets([]).value).toBeNull();
  });

  it('refuses very long bodies', () => {
    const parsed = parseSnippets({ Big: { prefix: 'big', body: 'x'.repeat(10_001) } });
    expect(parsed.value).toEqual([]);
    expect(parsed.errors[0]).toMatch(/longer than/);
  });
});

describe('parseLanguageConfiguration', () => {
  it('keeps comments, brackets and pairs and ignores other fields', () => {
    const parsed = parseLanguageConfiguration({
      comments: { lineComment: '#', blockComment: ['/*', '*/'] },
      brackets: [['{', '}']],
      autoClosingPairs: [['(', ')'], { open: '"', close: '"', notIn: ['string'] }],
      wordPattern: '(a+)+$',
      onEnterRules: [{ beforeText: '.*' }],
    });
    expect(parsed.errors).toEqual([]);
    expect(parsed.value).toEqual({
      comments: { lineComment: '#', blockComment: ['/*', '*/'] },
      brackets: [['{', '}']],
      autoClosingPairs: [{ open: '(', close: ')' }, { open: '"', close: '"', notIn: ['string'] }],
    });
  });

  it('reports fields with the wrong shape', () => {
    const parsed = parseLanguageConfiguration({ brackets: [['{']], comments: 'x' });
    expect(parsed.errors).toHaveLength(2);
    expect(parsed.value).toEqual({});
  });
});

describe('parseGrammar', () => {
  it('accepts a tokenizer with rule lists', () => {
    const grammar = { tokenizer: { root: [['\\d+', 'number']] } };
    expect(parseGrammar(grammar).value).toBe(grammar);
  });

  it('rejects a grammar without states', () => {
    expect(parseGrammar({}).value).toBeNull();
    expect(parseGrammar({ tokenizer: {} }).value).toBeNull();
    expect(parseGrammar({ tokenizer: { root: 'x' } }).errors[0]).toMatch(/root/);
  });
});

describe('extension helpers', () => {
  const manifest: ExtensionManifest = {
    manifestVersion: 1,
    publisher: 'acme',
    name: 'dusk',
    version: '1.0.0',
    engines: { wispcode: '^0.1.0' },
    contributes: {
      themes: [{ path: 'a.json' }, { path: 'b.json' }],
      snippets: [{ language: 'typescript', path: 's.json' }],
      languages: [{ id: 'dusk', aliases: [], extensions: ['.dusk'], filenames: [] }],
    },
  };

  it('summarises contributions', () => {
    expect(contributionSummary(manifest)).toBe('2 themes, 1 language, 1 snippet file');
  });

  it('names extension themes by extension and path', () => {
    expect(extensionThemeId('acme.dusk', 'themes/night.json')).toBe('ext:acme.dusk/themes/night');
  });
});
