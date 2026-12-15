import type { LSPAny } from 'vscode-languageserver-protocol';
import type { LanguageServerId } from '@/types/ipc';

export interface ServerInfo {
  id: LanguageServerId;
  name: string;
  /** Monaco language ids this server handles. */
  languages: readonly string[];
  /** How to install a server the backend will find on PATH. */
  install: string;
  initializationOptions?: LSPAny;
}

export const SERVERS: readonly ServerInfo[] = [
  {
    id: 'typescript',
    name: 'TypeScript',
    languages: ['typescript', 'javascript'],
    install: 'npm install -g typescript typescript-language-server',
    // One tsserver instead of two, and no background @types downloads from npm.
    initializationOptions: { disableAutomaticTypingAcquisition: true, tsserver: { useSyntaxServer: 'never' } },
  },
  {
    id: 'rust',
    name: 'Rust',
    languages: ['rust'],
    install: 'rustup component add rust-analyzer',
  },
  {
    id: 'python',
    name: 'Python',
    languages: ['python'],
    install: 'npm install -g pyright   (or: pip install python-lsp-server)',
  },
];

export function serverFor(languageId: string): ServerInfo | undefined {
  return SERVERS.find((s) => s.languages.includes(languageId));
}

export function serverInfo(id: LanguageServerId): ServerInfo {
  const info = SERVERS.find((s) => s.id === id);
  if (!info) throw new Error(`Unknown language server ${id}`);
  return info;
}

/** The protocol's language id; Monaco files JSX and TSX under its plain JS and TS ids. */
export function protocolLanguageId(languageId: string, path: string): string {
  const lower = path.toLowerCase();
  if (languageId === 'typescript' && lower.endsWith('.tsx')) return 'typescriptreact';
  if (languageId === 'javascript' && lower.endsWith('.jsx')) return 'javascriptreact';
  return languageId;
}
