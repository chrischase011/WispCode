/**
 * Syntax definitions for common files that Monaco's basic languages leave as
 * plain text (JSON, Vue, TOML, dotenv, ignore files), and extra file names for
 * languages Monaco already has. Highlighting only: no validation or formatting.
 */
import type * as Monaco from 'monaco-editor/editor/editor.api';

type Monarch = Monaco.languages.IMonarchLanguage;
type Config = Monaco.languages.LanguageConfiguration;

export interface LanguageDefinition {
  info: Monaco.languages.ILanguageExtensionPoint;
  tokens: Monarch;
  config: Config;
}

const blockComment = [
  [/\*\//, 'comment', '@pop'],
  [/[^*]+/, 'comment'],
  [/\*/, 'comment'],
] satisfies Monarch['tokenizer'][string];

function jsonTokens(): Monarch {
  return {
    defaultToken: '',
    tokenPostfix: '.json',
    tokenizer: {
      root: [
        [/"(?:[^"\\]|\\.)*"(?=\s*:)/, 'string.key'],
        [/"(?:[^"\\]|\\.)*"/, 'string.value'],
        [/"(?:[^"\\]|\\.)*$/, 'string.invalid'],
        [/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/, 'number'],
        [/\b(?:true|false|null)\b/, 'keyword'],
        [/\/\/.*$/, 'comment'],
        [/\/\*/, 'comment', '@comment'],
        [/[{}[\]]/, '@brackets'],
        [/[,:]/, 'delimiter'],
        [/\s+/, ''],
      ],
      comment: blockComment,
    },
  };
}

const jsonConfig: Config = {
  comments: { lineComment: '//', blockComment: ['/*', '*/'] },
  brackets: [['{', '}'], ['[', ']']],
  autoClosingPairs: [
    { open: '{', close: '}', notIn: ['string'] },
    { open: '[', close: ']', notIn: ['string'] },
    { open: '"', close: '"', notIn: ['string'] },
  ],
};

const vueTokens: Monarch = {
  defaultToken: '',
  tokenPostfix: '.vue',
  tokenizer: {
    root: [
      [/<!--/, 'comment', '@comment'],
      [/(<)(script)\b/, ['delimiter', { token: 'tag', next: '@block.script.javascript' }]],
      [/(<)(style)\b/, ['delimiter', { token: 'tag', next: '@block.style.css' }]],
      [/(<\/?)([\w\-.:]+)/, ['delimiter', { token: 'tag', next: '@tag' }]],
      [/\{\{/, { token: 'delimiter.bracket', next: '@interpolation', nextEmbedded: 'typescript' }],
      [/[^<{]+/, ''],
      [/[<{]/, ''],
    ],
    comment: [
      [/-->/, 'comment', '@pop'],
      [/[^-]+/, 'comment'],
      [/-/, 'comment'],
    ],
    // After <script or <style; $S2 is the tag, $S3 the language of its body.
    block: [
      [/(lang)(\s*=\s*)(["'])(ts|tsx)(["'])/, ['attribute.name', 'delimiter', 'attribute.value', 'attribute.value', { token: 'attribute.value', switchTo: '@block.$S2.typescript' }]],
      [/(lang)(\s*=\s*)(["'])(scss|sass)(["'])/, ['attribute.name', 'delimiter', 'attribute.value', 'attribute.value', { token: 'attribute.value', switchTo: '@block.$S2.scss' }]],
      [/(lang)(\s*=\s*)(["'])(less)(["'])/, ['attribute.name', 'delimiter', 'attribute.value', 'attribute.value', { token: 'attribute.value', switchTo: '@block.$S2.less' }]],
      [/>/, { token: 'delimiter', next: '@embedded.$S2', nextEmbedded: '$S3' }],
      [/"[^"]*"|'[^']*'/, 'attribute.value'],
      [/[\w-]+/, 'attribute.name'],
      [/=/, 'delimiter'],
      [/\s+/, ''],
      [/(<\/)(script|style)(\s*>)/, ['delimiter', 'tag', { token: 'delimiter', next: '@pop' }]],
    ],
    embedded: [
      [/<\/(?:script|style)/, { token: '@rematch', next: '@pop', nextEmbedded: '@pop' }],
      [/[^<]+/, ''],
      [/</, ''],
    ],
    tag: [
      [/\/?>/, { token: 'delimiter', next: '@pop' }],
      // Directives and bindings hold expressions: v-if="…", :prop="…", @click="…", #slot="…".
      [/((?:v-[\w-]+|[:@#])[\w\-.:[\]]*)(\s*=\s*)(")/, ['attribute.name', 'delimiter', { token: 'delimiter', next: '@expressionDouble', nextEmbedded: 'typescript' }]],
      [/((?:v-[\w-]+|[:@#])[\w\-.:[\]]*)(\s*=\s*)(')/, ['attribute.name', 'delimiter', { token: 'delimiter', next: '@expressionSingle', nextEmbedded: 'typescript' }]],
      [/[\w\-.:@#[\]]+/, 'attribute.name'],
      [/=/, 'delimiter'],
      [/"[^"]*"|'[^']*'/, 'attribute.value'],
      [/\s+/, ''],
    ],
    expressionDouble: [
      [/"/, { token: 'delimiter', next: '@pop', nextEmbedded: '@pop' }],
      [/[^"]+/, ''],
    ],
    expressionSingle: [
      [/'/, { token: 'delimiter', next: '@pop', nextEmbedded: '@pop' }],
      [/[^']+/, ''],
    ],
    interpolation: [
      [/\}\}/, { token: 'delimiter.bracket', next: '@pop', nextEmbedded: '@pop' }],
      [/[^}]+/, ''],
      [/\}/, ''],
    ],
  },
};

const vueConfig: Config = {
  comments: { blockComment: ['<!--', '-->'] },
  brackets: [['<!--', '-->'], ['<', '>'], ['{', '}'], ['(', ')'], ['[', ']']],
  autoClosingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '(', close: ')' },
    { open: '"', close: '"' },
    { open: "'", close: "'" },
  ],
};

const tomlTokens: Monarch = {
  defaultToken: '',
  tokenPostfix: '.toml',
  tokenizer: {
    root: [
      [/^\s*\[\[[^\]]*\]\]/, 'type'],
      [/^\s*\[[^\]]*\]/, 'type'],
      [/#.*$/, 'comment'],
      [/[A-Za-z0-9_-]+(?=\s*(?:\.|=))/, 'attribute.name'],
      [/"""/, 'string', '@multilineBasic'],
      [/'''/, 'string', '@multilineLiteral'],
      [/"(?:[^"\\]|\\.)*"(?=\s*=)/, 'attribute.name'],
      [/"(?:[^"\\]|\\.)*"/, 'string'],
      [/'[^']*'/, 'string'],
      [/\b(?:true|false)\b/, 'keyword'],
      [/\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?/, 'number'],
      [/[+-]?(?:0x[\da-fA-F_]+|0o[0-7_]+|0b[01_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?|inf|nan)\b/, 'number'],
      [/[{}[\]]/, '@brackets'],
      [/[=,.]/, 'delimiter'],
      [/\s+/, ''],
    ],
    multilineBasic: [
      [/"""/, 'string', '@pop'],
      [/\\./, 'string.escape'],
      [/[^"\\]+/, 'string'],
      [/["\\]/, 'string'],
    ],
    multilineLiteral: [
      [/'''/, 'string', '@pop'],
      [/[^']+/, 'string'],
      [/'/, 'string'],
    ],
  },
};

const hashConfig: Config = {
  comments: { lineComment: '#' },
  brackets: [['{', '}'], ['[', ']']],
  autoClosingPairs: [
    { open: '{', close: '}' },
    { open: '[', close: ']' },
    { open: '"', close: '"' },
    { open: "'", close: "'" },
  ],
};

const dotenvTokens: Monarch = {
  defaultToken: '',
  tokenPostfix: '.dotenv',
  tokenizer: {
    root: [
      [/^\s*#.*$/, 'comment'],
      [/^(\s*)(export)(\s+)/, ['', 'keyword', '']],
      [/^\s*[A-Za-z_][\w.-]*(?=\s*=)/, 'attribute.name'],
      [/=/, 'delimiter'],
      [/"(?:[^"\\]|\\.)*"/, 'string'],
      [/'[^']*'/, 'string'],
      [/\$\{[^}]*\}|\$\w+/, 'variable.predefined'],
      [/\s+#.*$/, 'comment'],
      [/[^\s#"'$]+/, 'string'],
      [/\s+/, ''],
    ],
  },
};

const ignoreTokens: Monarch = {
  defaultToken: '',
  tokenPostfix: '.ignore',
  tokenizer: {
    root: [
      [/^\s*#.*$/, 'comment'],
      [/^!/, 'keyword'],
      [/\*\*|[*?]/, 'keyword'],
      [/\[[^\]]*\]/, 'keyword'],
      [/\//, 'delimiter'],
      [/[^*?/![#]+/, ''],
      [/./, ''],
    ],
  },
};

export const LANGUAGES: readonly LanguageDefinition[] = [
  {
    info: {
      id: 'json',
      aliases: ['JSON', 'json'],
      extensions: ['.json', '.webmanifest', '.har', '.geojson', '.map'],
      filenames: ['.babelrc', '.prettierrc', '.stylelintrc', 'composer.lock', 'flake.lock'],
      mimetypes: ['application/json'],
    },
    tokens: jsonTokens(),
    config: jsonConfig,
  },
  {
    info: {
      id: 'jsonc',
      aliases: ['JSON with Comments', 'jsonc'],
      extensions: ['.jsonc', '.json5', '.code-workspace'],
      filenames: ['tsconfig.json', 'jsconfig.json', '.eslintrc.json', 'settings.json', 'tasks.json', 'launch.json', 'extensions.json', 'devcontainer.json', 'tauri.conf.json'],
      filenamePatterns: ['tsconfig.*.json', 'tauri.*.conf.json'],
    },
    tokens: jsonTokens(),
    config: jsonConfig,
  },
  {
    info: { id: 'vue', aliases: ['Vue', 'vue'], extensions: ['.vue'] },
    tokens: vueTokens,
    config: vueConfig,
  },
  {
    info: { id: 'toml', aliases: ['TOML', 'toml'], extensions: ['.toml'], filenames: ['Cargo.lock', 'Pipfile', 'poetry.lock', 'uv.lock'] },
    tokens: tomlTokens,
    config: hashConfig,
  },
  {
    info: { id: 'dotenv', aliases: ['Environment Variables', 'dotenv'], extensions: ['.env'], filenames: ['.env'], filenamePatterns: ['.env.*'] },
    tokens: dotenvTokens,
    config: hashConfig,
  },
  {
    info: {
      id: 'ignore',
      aliases: ['Ignore File', 'ignore'],
      filenames: ['.gitignore', '.dockerignore', '.npmignore', '.prettierignore', '.eslintignore', '.ignore', '.rgignore'],
    },
    tokens: ignoreTokens,
    config: { comments: { lineComment: '#' } },
  },
];

/** More names for languages Monaco already defines; registering an existing id adds to it. */
export const EXTRA_NAMES: readonly Monaco.languages.ILanguageExtensionPoint[] = [
  { id: 'shell', extensions: ['.zsh', '.ksh'], filenames: ['.bashrc', '.bash_profile', '.zshrc', '.profile', '.envrc'] },
  { id: 'ini', extensions: ['.cfg', '.conf'], filenames: ['.npmrc', '.yarnrc', '.gitmodules', '.flake8', '.pylintrc'] },
  { id: 'dockerfile', filenamePatterns: ['Dockerfile.*', '*.Dockerfile', 'Containerfile'] },
  { id: 'xml', extensions: ['.svg', '.csproj', '.props', '.targets', '.plist', '.xaml', '.resx'] },
  { id: 'yaml', filenames: ['.clang-format', '.prettierrc.yml'] },
];

export function registerLanguages(monaco: typeof Monaco): void {
  for (const { info, tokens, config } of LANGUAGES) {
    monaco.languages.register(info);
    monaco.languages.setMonarchTokensProvider(info.id, tokens);
    monaco.languages.setLanguageConfiguration(info.id, config);
  }
  for (const names of EXTRA_NAMES) monaco.languages.register(names);
}
