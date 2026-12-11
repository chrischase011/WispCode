import { describe, expect, it } from 'vitest';
import { nameProblem } from '@/features/explorer/names';

describe('nameProblem', () => {
  it('accepts ordinary names', () => {
    for (const ok of ['main.ts', '.env.example', 'données', 'COM10', 'console.log']) expect(nameProblem(ok), ok).toBeNull();
  });

  it('explains names the backend would refuse', () => {
    expect(nameProblem('  ')).toMatch(/Enter a name/);
    expect(nameProblem('a/b')).toMatch(/cannot contain/);
    expect(nameProblem('notes.')).toMatch(/dot or a space/);
    expect(nameProblem('nul.txt')).toMatch(/reserved by Windows/);
    expect(nameProblem('..')).toMatch(/reserved/);
  });
});
