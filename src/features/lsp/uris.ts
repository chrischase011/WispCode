/**
 * Maps between workspace-relative paths, which the editor uses, and the absolute
 * `file:` URIs that language servers use.
 */

/** Servers differ in how they spell the same file, e.g. `file:///C:/a` and `file:///c%3A/a`. */
function normalize(uri: string, caseInsensitive: boolean): string | null {
  if (!uri.startsWith('file://')) return null;
  let path: string;
  try {
    path = decodeURIComponent(new URL(uri).pathname);
  } catch {
    return null;
  }
  path = path.replace(/^\/([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}:`);
  if (!path.endsWith('/')) path += '/';
  return caseInsensitive ? path.toLowerCase() : path;
}

export class WorkspaceUris {
  private readonly root: string;
  private readonly rootKey: string;

  /** `rootUri` is the folder's URI as the backend reported it, with or without a trailing slash. */
  constructor(rootUri: string, private readonly caseInsensitive: boolean) {
    this.root = rootUri.endsWith('/') ? rootUri : `${rootUri}/`;
    this.rootKey = normalize(this.root, caseInsensitive) ?? '';
  }

  /** The folder's URI without a trailing slash, for `workspaceFolders`. */
  get folder(): string {
    return this.root.slice(0, -1);
  }

  toUri(path: string): string {
    return this.root + path.split('/').map(encodeURIComponent).join('/');
  }

  /** The workspace-relative path for a server URI, or null when it is outside the folder. */
  toPath(uri: string): string | null {
    if (!this.rootKey) return null;
    const exact = normalize(uri, false);
    const key = normalize(uri, this.caseInsensitive);
    if (!exact || !key?.startsWith(this.rootKey)) return null;
    const relative = exact.slice(this.rootKey.length).replace(/\/$/, '');
    if (!relative || relative.split('/').some((part) => part === '..' || part === '.')) return null;
    return relative;
  }

  /** An absolute path for display, from a server URI. */
  static display(uri: string): string {
    try {
      const path = decodeURIComponent(new URL(uri).pathname);
      return /^\/[A-Za-z]:/.test(path) ? path.slice(1).replaceAll('/', '\\') : path;
    } catch {
      return uri;
    }
  }
}
