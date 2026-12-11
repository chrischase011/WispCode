/** Line diffs for reviewing proposed changes: from before/after text, or from a unified patch. */

export interface DiffRow {
  kind: 'context' | 'add' | 'remove' | 'gap';
  text: string;
}

export interface DiffPreview {
  rows: DiffRow[];
  added: number;
  removed: number;
}

const CONTEXT = 3;
/** Above this many cells the middle is shown as removed then added, without alignment. */
const MAX_CELLS = 4_000_000;

function splitLines(text: string | null): string[] {
  if (text === null || text === '') return [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Edit script for the differing middle, by longest common subsequence. */
function middle(a: readonly string[], b: readonly string[]): DiffRow[] {
  if (a.length * b.length > MAX_CELLS) {
    return [...a.map((text): DiffRow => ({ kind: 'remove', text })), ...b.map((text): DiffRow => ({ kind: 'add', text }))];
  }
  const width = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i * width + j] = a[i] === b[j] ? (lcs[(i + 1) * width + j + 1] ?? 0) + 1 : Math.max(lcs[(i + 1) * width + j] ?? 0, lcs[i * width + j + 1] ?? 0);
    }
  }
  const rows: DiffRow[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      rows.push({ kind: 'context', text: a[i] ?? '' });
      i++;
      j++;
    } else if (i < a.length && (j === b.length || (lcs[(i + 1) * width + j] ?? 0) >= (lcs[i * width + j + 1] ?? 0))) {
      rows.push({ kind: 'remove', text: a[i] ?? '' });
      i++;
    } else {
      rows.push({ kind: 'add', text: b[j] ?? '' });
      j++;
    }
  }
  return rows;
}

/** Keeps `CONTEXT` unchanged lines around each change; longer stretches become a gap. */
function trimContext(rows: readonly DiffRow[]): DiffRow[] {
  const near = rows.map(() => false);
  rows.forEach((row, index) => {
    if (row.kind === 'context') return;
    for (let k = Math.max(0, index - CONTEXT); k <= Math.min(rows.length - 1, index + CONTEXT); k++) near[k] = true;
  });
  const out: DiffRow[] = [];
  let skipped = 0;
  rows.forEach((row, index) => {
    if (near[index]) {
      if (skipped > 0) out.push({ kind: 'gap', text: `${skipped} unchanged ${skipped === 1 ? 'line' : 'lines'}` });
      skipped = 0;
      out.push(row);
    } else {
      skipped++;
    }
  });
  if (skipped > 0 && out.length > 0) out.push({ kind: 'gap', text: `${skipped} unchanged ${skipped === 1 ? 'line' : 'lines'}` });
  return out;
}

function counted(rows: DiffRow[]): DiffPreview {
  return {
    rows,
    added: rows.filter((r) => r.kind === 'add').length,
    removed: rows.filter((r) => r.kind === 'remove').length,
  };
}

/** `before` null is a new file. */
export function diffTexts(before: string | null, after: string | null): DiffPreview {
  const a = splitLines(before);
  const b = splitLines(after);
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < a.length - prefix && suffix < b.length - prefix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) suffix++;
  const rows: DiffRow[] = [
    ...a.slice(0, prefix).map((text): DiffRow => ({ kind: 'context', text })),
    ...middle(a.slice(prefix, a.length - suffix), b.slice(prefix, b.length - suffix)),
    ...a.slice(a.length - suffix).map((text): DiffRow => ({ kind: 'context', text })),
  ];
  return counted(trimContext(rows));
}

/** Reads a unified diff as a provider wrote it. File headers are dropped. */
export function diffPatch(patch: string): DiffPreview {
  const rows: DiffRow[] = [];
  for (const line of splitLines(patch)) {
    if (line.startsWith('+++') || line.startsWith('---') || line.startsWith('\\') || line.startsWith('diff ') || line.startsWith('index ')) continue;
    if (line.startsWith('@@')) {
      if (rows.length > 0) rows.push({ kind: 'gap', text: '…' });
    } else if (line.startsWith('+')) rows.push({ kind: 'add', text: line.slice(1) });
    else if (line.startsWith('-')) rows.push({ kind: 'remove', text: line.slice(1) });
    else rows.push({ kind: 'context', text: line.startsWith(' ') ? line.slice(1) : line });
  }
  return counted(rows);
}
