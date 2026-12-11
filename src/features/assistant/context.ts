/** What a message sends to an assistant: the person's text plus files they attached. */

export const MAX_ATTACHMENTS = 8;
export const MAX_ATTACHMENT_CHARS = 200_000;
export const MAX_PROMPT_CHARS = 500_000;

export interface Attachment {
  path: string;
  text: string;
  /** Present when only these lines (1-based, inclusive) are attached. */
  lines?: [number, number];
}

const SENSITIVE_NAMES = new Set(['.npmrc', '.pypirc', '.netrc', '.git-credentials', 'auth.json', '.htpasswd', 'known_hosts', 'authorized_keys']);
const SENSITIVE_EXTENSIONS = /\.(pem|key|p12|pfx|jks|keystore|kdbx|gpg|asc|ovpn|tfvars|tfstate)$/i;
const SENSITIVE_PATTERNS = [/^\.env($|\.)/i, /^id_(rsa|dsa|ecdsa|ed25519)/i, /secret/i, /credential/i];

/** True for files that commonly hold keys, passwords or tokens. */
export function isSensitivePath(path: string): boolean {
  const name = path.split('/').pop() ?? path;
  return SENSITIVE_NAMES.has(name.toLowerCase()) || SENSITIVE_EXTENSIONS.test(name) || SENSITIVE_PATTERNS.some((p) => p.test(name));
}

export function attachmentLabel(attachment: Attachment): string {
  const { path, lines } = attachment;
  if (!lines) return path;
  return lines[0] === lines[1] ? `${path}:${lines[0]}` : `${path}:${lines[0]}–${lines[1]}`;
}

function attribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

/** The message, followed by each attachment in a `<file>` block the model can cite. */
export function composePrompt(message: string, attachments: readonly Attachment[]): string {
  const blocks = attachments.map((a) => {
    const lines = a.lines ? ` lines="${a.lines[0]}-${a.lines[1]}"` : '';
    return `<file path="${attribute(a.path)}"${lines}>\n${a.text}\n</file>`;
  });
  return [message.trim(), ...blocks].join('\n\n');
}
