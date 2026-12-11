import type { IBuffer, IBufferCell, IBufferCellPosition, ILink, ILinkProvider, Terminal } from '@xterm/xterm';
import type { ResolvedPath } from '@/types/ipc';

export interface PathTarget {
  kind: 'path';
  resolved: ResolvedPath;
  line?: number;
  column?: number;
}

export type LinkTarget = { kind: 'url'; url: string } | PathTarget;

export interface PathCandidate {
  /** String offsets in the line, end exclusive. */
  start: number;
  end: number;
  path: string;
  line?: number;
  column?: number;
}

const MAX_CANDIDATES = 32;
const MAX_PATH_LENGTH = 1024;
const MAX_WRAPPED_ROWS = 20;
const TOKEN = /[^\s"'`<>|()[\]{}]+/g;
const POSITION_SUFFIX = /^(.+?)(?::(\d+)(?::(\d+))?)?$/;
const PAREN_POSITION = /^\((\d+),\s*(\d+)\)/;
const FILE_NAME = /^[\w.@+-]*[\w@+-]\.[A-Za-z][\w]*$/;

/** Finds text that may be a file path, with an optional `:line:col` or `(line,col)` position. */
export function findPathCandidates(text: string): PathCandidate[] {
  const found: PathCandidate[] = [];
  for (const match of text.matchAll(TOKEN)) {
    if (found.length >= MAX_CANDIDATES) break;
    let token = match[0];
    const start = match.index;
    if (token.includes('://')) continue;
    token = token.replace(/[.,;:!?]+$/, '');
    const parts = POSITION_SUFFIX.exec(token);
    if (!parts?.[1]) continue;
    const path = parts[1];
    const looksLikePath = /[\\/]/.test(path) ? /\w/.test(path) : FILE_NAME.test(path);
    if (!looksLikePath || path.startsWith('-') || path.length > MAX_PATH_LENGTH) continue;
    const candidate: PathCandidate = { start, end: start + path.length, path };
    const after = PAREN_POSITION.exec(text.slice(start + match[0].length));
    const line = parts[2] ?? after?.[1];
    const column = parts[3] ?? after?.[2];
    if (line) candidate.line = Number(line);
    if (column) candidate.column = Number(column);
    found.push(candidate);
  }
  return found;
}

/** The text of a wrapped line around buffer row `row` (0-based), with the cell under each string index. */
export function logicalLine(buffer: IBuffer, row: number): { text: string; cells: IBufferCellPosition[] } {
  let first = row;
  while (first > 0 && row - first < MAX_WRAPPED_ROWS && buffer.getLine(first)?.isWrapped) first--;
  let last = row;
  while (last - first < MAX_WRAPPED_ROWS && buffer.getLine(last + 1)?.isWrapped) last++;
  let text = '';
  const cells: IBufferCellPosition[] = [];
  let cell: IBufferCell | undefined;
  for (let y = first; y <= last; y++) {
    const line = buffer.getLine(y);
    if (!line) break;
    for (let x = 0; x < line.length; x++) {
      cell = line.getCell(x, cell);
      if (!cell) break;
      // The second half of a wide character has no text of its own.
      if (cell.getWidth() === 0) continue;
      const chars = cell.getChars() || ' ';
      text += chars;
      for (let i = 0; i < chars.length; i++) cells.push({ x: x + 1, y: y + 1 });
    }
  }
  return { text, cells };
}

type Resolve = (paths: string[]) => Promise<(ResolvedPath | null)[]>;

const CACHE_MS = 5000;
const CACHE_LIMIT = 300;

/** Memoises path checks briefly, since xterm asks again on every hover. */
export function cachedResolver(resolve: Resolve): Resolve {
  const cache = new Map<string, { at: number; value: ResolvedPath | null }>();
  return async (paths) => {
    const now = Date.now();
    const missing = paths.filter((p) => {
      const hit = cache.get(p);
      return !hit || now - hit.at > CACHE_MS;
    });
    if (missing.length > 0) {
      const results = await resolve(missing);
      if (cache.size > CACHE_LIMIT) cache.clear();
      missing.forEach((p, i) => cache.set(p, { at: now, value: results[i] ?? null }));
    }
    return paths.map((p) => cache.get(p)?.value ?? null);
  };
}

/** Underlines paths that exist; activation goes to `follow`, hover text to `hint`. */
export function pathLinkProvider(
  term: Terminal,
  resolve: Resolve,
  follow: (event: MouseEvent, target: LinkTarget) => void,
  hint: (target: LinkTarget | null) => void,
): ILinkProvider {
  return {
    provideLinks(y, callback) {
      const { text, cells } = logicalLine(term.buffer.active, y - 1);
      const found = findPathCandidates(text);
      if (found.length === 0) {
        callback(undefined);
        return;
      }
      resolve(found.map((f) => f.path)).then(
        (results) => {
          const links: ILink[] = [];
          found.forEach((f, i) => {
            const resolved = results[i];
            const start = cells[f.start];
            const end = cells[f.end - 1];
            if (!resolved || !start || !end || end.y < y || start.y > y) return;
            const target: PathTarget = { kind: 'path', resolved };
            if (f.line !== undefined) target.line = f.line;
            if (f.column !== undefined) target.column = f.column;
            links.push({
              range: { start, end },
              text: f.path,
              activate: (event) => { follow(event, target); },
              hover: () => { hint(target); },
              leave: () => { hint(null); },
            });
          });
          callback(links.length > 0 ? links : undefined);
        },
        () => { callback(undefined); },
      );
    },
  };
}
