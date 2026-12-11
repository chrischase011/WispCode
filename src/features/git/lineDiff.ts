/**
 * Line-level changes between a file's staged text and the editor's text, for the
 * change markers beside line numbers. Myers' O(ND) diff, bounded by `maxEdits`.
 */

export interface LineChange {
  kind: 'added' | 'modified' | 'deleted';
  /** 1-based lines in the new text. A deletion sits after `start`; 0 means before line 1. */
  start: number;
  end: number;
}

type Op = 'equal' | 'insert' | 'delete';

/** Returns null when the texts differ by more than `maxEdits` lines. */
export function diffLines(before: readonly string[], after: readonly string[], maxEdits = 2000): LineChange[] | null {
  let prefix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]
  ) {
    suffix++;
  }
  const a = before.slice(prefix, before.length - suffix);
  const b = after.slice(prefix, after.length - suffix);
  const ops = myers(a, b, maxEdits);
  if (!ops) return null;
  return group(ops, prefix);
}

function myers(a: readonly string[], b: readonly string[], maxEdits: number): Op[] | null {
  const n = a.length;
  const m = b.length;
  if (n === 0) return new Array<Op>(m).fill('insert');
  if (m === 0) return new Array<Op>(n).fill('delete');
  const limit = Math.min(n + m, maxEdits);
  const offset = limit + 1;
  const v = new Int32Array(2 * limit + 3);
  const trace: Int32Array[] = [];
  let done = -1;
  for (let d = 0; d <= limit && done < 0; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && (v[offset + k - 1] ?? 0) < (v[offset + k + 1] ?? 0));
      let x = down ? (v[offset + k + 1] ?? 0) : (v[offset + k - 1] ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= n && y >= m) {
        done = d;
        break;
      }
    }
  }
  if (done < 0) return null;

  const ops: Op[] = [];
  let x = n;
  let y = m;
  for (let d = done; d >= 0; d--) {
    const row = trace[d];
    if (!row) break;
    const k = x - y;
    const down = k === -d || (k !== d && (row[offset + k - 1] ?? 0) < (row[offset + k + 1] ?? 0));
    const prevK = down ? k + 1 : k - 1;
    const prevX = row[offset + prevK] ?? 0;
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push('equal');
      x--;
      y--;
    }
    if (d > 0) ops.push(x === prevX ? 'insert' : 'delete');
    x = prevX;
    y = prevY;
  }
  return ops.reverse();
}

function group(ops: readonly Op[], prefix: number): LineChange[] {
  const changes: LineChange[] = [];
  let y = prefix;
  let i = 0;
  while (i < ops.length) {
    if (ops[i] === 'equal') {
      y++;
      i++;
      continue;
    }
    const start = y;
    let inserted = 0;
    let deleted = 0;
    while (i < ops.length && ops[i] !== 'equal') {
      if (ops[i] === 'insert') inserted++;
      else deleted++;
      i++;
    }
    y += inserted;
    if (inserted === 0) changes.push({ kind: 'deleted', start, end: start });
    else changes.push({ kind: deleted > 0 ? 'modified' : 'added', start: start + 1, end: start + inserted });
  }
  return changes;
}
