import type * as Monaco from 'monaco-editor/editor/editor.api';
import { watch } from 'vue';
import { useExtensions, type ContributedLanguage, type ContributedSnippets } from '@/stores/extensions';
import { parseGrammar, parseLanguageConfiguration, parseSnippets, type Snippet } from './contributions';

type MonacoApi = typeof Monaco;

let started = false;

/**
 * Keeps Monaco in step with enabled extensions. Grammars, configurations and snippet
 * files are read the first time they are needed. Monaco cannot forget a language id,
 * so a removed language keeps its file associations, without highlighting, until restart.
 */
export function startExtensionContributions(monaco: MonacoApi): void {
  if (started) return;
  started = true;
  const store = useExtensions();
  const active = new Map<string, Monaco.IDisposable[]>();
  const builtin = new Set(monaco.languages.getLanguages().map((l) => l.id));
  const registered = new Set<string>();

  function languageDisposables(lang: ContributedLanguage): Monaco.IDisposable[] {
    if (builtin.has(lang.id)) {
      monaco.languages.register({ id: lang.id, extensions: lang.extensions, filenames: lang.filenames });
      if (lang.grammar || lang.configuration) {
        store.report(lang.extensionId, `"${lang.id}" is a built-in language, so only its file names are used.`);
      }
      return [];
    }
    if (!registered.has(lang.id)) {
      registered.add(lang.id);
      monaco.languages.register({ id: lang.id, aliases: lang.aliases, extensions: lang.extensions, filenames: lang.filenames });
    }
    const disposables: Monaco.IDisposable[] = [];
    const { grammar, configuration } = lang;
    if (grammar) {
      disposables.push(
        monaco.languages.registerTokensProviderFactory(lang.id, {
          create: async () => {
            const parsed = parseGrammar(await store.readJson(lang.extensionId, grammar));
            for (const error of parsed.errors) store.report(lang.extensionId, `${grammar}: ${error}`);
            return parsed.value;
          },
        }),
      );
    }
    if (configuration) {
      let disposed = false;
      disposables.push({ dispose: () => { disposed = true; } });
      disposables.push(
        monaco.languages.onLanguage(lang.id, () => {
          void store.readJson(lang.extensionId, configuration).then((raw) => {
            if (disposed || raw === undefined) return;
            const parsed = parseLanguageConfiguration(raw);
            for (const error of parsed.errors) store.report(lang.extensionId, `${configuration}: ${error}`);
            if (parsed.value) disposables.push(monaco.languages.setLanguageConfiguration(lang.id, parsed.value));
          });
        }),
      );
    }
    return disposables;
  }

  function snippetProvider(set: ContributedSnippets): Monaco.IDisposable {
    let loading: Promise<Snippet[]> | null = null;
    const load = () =>
      (loading ??= store.readJson(set.extensionId, set.path).then((raw) => {
        if (raw === undefined) return [];
        const parsed = parseSnippets(raw);
        for (const error of parsed.errors) store.report(set.extensionId, `${set.path}: ${error}`);
        return parsed.value ?? [];
      }));
    return monaco.languages.registerCompletionItemProvider(set.language, {
      provideCompletionItems: async (model, position) => {
        const snippets = await load();
        const word = model.getWordUntilPosition(position);
        const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
        return {
          suggestions: snippets.flatMap((s) =>
            s.prefixes.map((prefix) => ({
              label: { label: prefix, description: s.name },
              kind: monaco.languages.CompletionItemKind.Snippet,
              detail: s.description ?? s.name,
              documentation: { value: `\`\`\`\n${s.body}\n\`\`\`` },
              insertText: s.body,
              insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
              range,
            })),
          ),
        };
      },
    });
  }

  function apply(): void {
    const wanted = new Map<string, () => Monaco.IDisposable[]>();
    for (const lang of store.languages) wanted.set(`language:${lang.key}`, () => languageDisposables(lang));
    for (const set of store.snippets) wanted.set(`snippets:${set.key}`, () => [snippetProvider(set)]);
    for (const [key, disposables] of active) {
      if (wanted.has(key)) continue;
      for (const d of disposables) d.dispose();
      active.delete(key);
    }
    for (const [key, make] of wanted) if (!active.has(key)) active.set(key, make());
  }

  watch(() => [store.languages, store.snippets], apply, { immediate: true });
}
