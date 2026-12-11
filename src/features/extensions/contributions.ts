/**
 * Validation for the files a declarative extension contributes. Everything here is
 * untrusted data: it is checked for shape and size and never evaluated as code.
 */
import type * as Monaco from 'monaco-editor/editor/editor.api';

const MAX_SNIPPETS = 1000;
const MAX_SNIPPET_CHARS = 10_000;
const MAX_PREFIX_CHARS = 80;
const MAX_ERRORS = 10;

export interface Snippet {
  name: string;
  prefixes: string[];
  body: string;
  description?: string;
}

export interface Parsed<T> {
  value: T | null;
  errors: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function strings(value: unknown): string[] | null {
  if (isString(value)) return [value];
  return Array.isArray(value) && value.every(isString) ? value : null;
}

function push(errors: string[], message: string): void {
  if (errors.length < MAX_ERRORS) errors.push(message);
}

/** Reads `{ "Name": { "prefix": "log", "body": ["line", "line"], "description": "…" } }`. */
export function parseSnippets(raw: unknown): Parsed<Snippet[]> {
  if (!isRecord(raw)) return { value: null, errors: ['A snippets file must contain a JSON object.'] };
  const errors: string[] = [];
  const snippets: Snippet[] = [];
  for (const [name, entry] of Object.entries(raw)) {
    if (snippets.length >= MAX_SNIPPETS) {
      push(errors, `Only the first ${MAX_SNIPPETS} snippets are used.`);
      break;
    }
    if (!isRecord(entry)) {
      push(errors, `"${name}" must be an object.`);
      continue;
    }
    const prefixes = strings(entry['prefix'])?.map((p) => p.trim()).filter((p) => p !== '' && p.length <= MAX_PREFIX_CHARS);
    const lines = strings(entry['body']);
    const description = entry['description'];
    if (!prefixes || prefixes.length === 0) {
      push(errors, `"${name}" needs a "prefix" of up to ${MAX_PREFIX_CHARS} characters.`);
      continue;
    }
    if (!lines) {
      push(errors, `"${name}" needs a "body" string or array of strings.`);
      continue;
    }
    const body = lines.join('\n');
    if (body.length > MAX_SNIPPET_CHARS) {
      push(errors, `"${name}" is longer than ${MAX_SNIPPET_CHARS.toLocaleString()} characters.`);
      continue;
    }
    snippets.push({ name, prefixes, body, ...(isString(description) && description.trim() ? { description: description.trim() } : {}) });
  }
  return { value: snippets, errors };
}

function pair(value: unknown): [string, string] | null {
  if (!Array.isArray(value) || value.length !== 2) return null;
  const [open, close]: unknown[] = value;
  return isString(open) && isString(close) ? [open, close] : null;
}

function pairs(value: unknown, field: string, errors: string[]): Monaco.languages.CharacterPair[] | undefined {
  if (value === undefined) return undefined;
  const list = Array.isArray(value) ? value.map(pair) : null;
  if (!list || list.some((p) => p === null)) {
    push(errors, `"${field}" must be a list of [open, close] pairs.`);
    return undefined;
  }
  return list.filter((p) => p !== null);
}

function autoPairs(value: unknown, field: string, errors: string[]): Monaco.languages.IAutoClosingPairConditional[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) {
    push(errors, `"${field}" must be a list.`);
    return undefined;
  }
  const out: Monaco.languages.IAutoClosingPairConditional[] = [];
  for (const item of value) {
    const asPair = pair(item);
    if (asPair) {
      out.push({ open: asPair[0], close: asPair[1] });
    } else if (isRecord(item) && isString(item['open']) && isString(item['close'])) {
      const notIn = strings(item['notIn']);
      out.push({ open: item['open'], close: item['close'], ...(notIn ? { notIn } : {}) });
    } else {
      push(errors, `"${field}" has an entry that is not a pair.`);
    }
  }
  return out;
}

/** Comments, brackets and auto-closing pairs. Fields that hold regular expressions are not read. */
export function parseLanguageConfiguration(raw: unknown): Parsed<Monaco.languages.LanguageConfiguration> {
  if (!isRecord(raw)) return { value: null, errors: ['A language configuration must contain a JSON object.'] };
  const errors: string[] = [];
  const config: Monaco.languages.LanguageConfiguration = {};
  const comments = raw['comments'];
  if (isRecord(comments)) {
    const line = comments['lineComment'];
    const block = pair(comments['blockComment']);
    config.comments = { ...(isString(line) ? { lineComment: line } : {}), ...(block ? { blockComment: block } : {}) };
  } else if (comments !== undefined) {
    push(errors, '"comments" must be an object.');
  }
  const brackets = pairs(raw['brackets'], 'brackets', errors);
  if (brackets) config.brackets = brackets;
  const closing = autoPairs(raw['autoClosingPairs'], 'autoClosingPairs', errors);
  if (closing) config.autoClosingPairs = closing;
  const surrounding = autoPairs(raw['surroundingPairs'], 'surroundingPairs', errors);
  if (surrounding) config.surroundingPairs = surrounding;
  return { value: config, errors };
}

/**
 * Checks the outline of a Monarch grammar: a `tokenizer` object whose states are lists
 * of rules. Monaco compiles the rules and rejects any it cannot use.
 */
export function parseGrammar(raw: unknown): Parsed<Monaco.languages.IMonarchLanguage> {
  if (!isRecord(raw)) return { value: null, errors: ['A grammar must contain a JSON object.'] };
  const tokenizer = raw['tokenizer'];
  if (!isRecord(tokenizer) || Object.keys(tokenizer).length === 0) {
    return { value: null, errors: ['A grammar needs a "tokenizer" object with at least one state.'] };
  }
  const bad = Object.entries(tokenizer).find(([, rules]) => !Array.isArray(rules));
  if (bad) return { value: null, errors: [`Tokenizer state "${bad[0]}" must be a list of rules.`] };
  // The outline matches IMonarchLanguage; rule contents are Monaco's to check.
  return { value: raw as unknown as Monaco.languages.IMonarchLanguage, errors: [] };
}
