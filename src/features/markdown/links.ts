/** A link inside a Markdown document, resolved for the workbench. */
export type MarkdownLink =
  | { kind: 'web'; url: string }
  | { kind: 'anchor'; id: string }
  | { kind: 'file'; path: string }
  | { kind: 'none' };

/**
 * Resolves `href` as written in the document at workspace path `from`. Relative
 * targets resolve against its folder and `/` against the workspace root; targets
 * that leave the workspace, and schemes other than http(s), resolve to `none`.
 */
export function resolveLink(from: string, href: string): MarkdownLink {
  const raw = href.trim();
  if (!raw) return { kind: 'none' };
  if (raw.startsWith('#')) return { kind: 'anchor', id: decode(raw.slice(1)) };
  if (/^[a-z][a-z\d+.-]*:/i.test(raw)) {
    return /^https?:\/\//i.test(raw) ? { kind: 'web', url: raw } : { kind: 'none' };
  }
  if (raw.startsWith('//')) return { kind: 'none' };
  const target = decode(raw.split(/[?#]/, 1)[0] ?? '');
  const base = target.startsWith('/') ? [] : from.split('/').slice(0, -1);
  const parts = [...base];
  for (const segment of target.split(/[\\/]/)) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (parts.length === 0) return { kind: 'none' };
      parts.pop();
    } else {
      parts.push(segment);
    }
  }
  return parts.length > 0 ? { kind: 'file', path: parts.join('/') } : { kind: 'none' };
}

function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** GitHub-style heading id: lower case, punctuation dropped, spaces to hyphens. */
export function slug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}
