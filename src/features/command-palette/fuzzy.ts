export interface FuzzyMatch {
  score: number;
  /** Indexes of matched characters in the candidate, for highlighting. */
  positions: number[];
}

function isWordStart(text: string, index: number): boolean {
  if (index === 0) return true;
  const prev = text.charAt(index - 1);
  const char = text.charAt(index);
  return /[\s:/._-]/.test(prev) || (prev === prev.toLowerCase() && char !== char.toLowerCase());
}

/**
 * Case-insensitive subsequence match. Characters that start words or follow the
 * previous match score higher, so "sv" ranks "Save" above "Reveal in Sidebar".
 * Returns null when the query is not a subsequence of the candidate.
 */
export function fuzzyMatch(query: string, candidate: string): FuzzyMatch | null {
  const q = query.trim().toLowerCase();
  if (q === '') return { score: 0, positions: [] };
  const text = candidate.toLowerCase();
  const positions: number[] = [];
  let score = 0;
  let from = 0;
  let previous = -2;

  for (const char of q) {
    if (char === ' ') continue;
    let index = text.indexOf(char, from);
    // Prefer a later occurrence that starts a word if the next one does not.
    if (index !== -1 && !isWordStart(candidate, index)) {
      let probe = text.indexOf(char, index + 1);
      while (probe !== -1) {
        if (isWordStart(candidate, probe)) {
          index = probe;
          break;
        }
        probe = text.indexOf(char, probe + 1);
      }
    }
    if (index === -1) return null;
    score += 1;
    if (index === previous + 1) score += 4;
    if (isWordStart(candidate, index)) score += 6;
    if (index === 0) score += 3;
    positions.push(index);
    previous = index;
    from = index + 1;
  }
  // Shorter candidates are tighter matches.
  score -= candidate.length * 0.05;
  return { score, positions };
}

/** Splits text into highlighted and plain runs for rendering. */
export function highlightRuns(text: string, positions: readonly number[]): { text: string; match: boolean }[] {
  const marked = new Set(positions);
  const runs: { text: string; match: boolean }[] = [];
  for (let i = 0; i < text.length; i++) {
    const match = marked.has(i);
    const last = runs.at(-1);
    if (last && last.match === match) last.text += text.charAt(i);
    else runs.push({ text: text.charAt(i), match });
  }
  return runs;
}
