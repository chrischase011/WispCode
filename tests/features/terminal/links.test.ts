import { describe, expect, it, vi } from 'vitest';
import { cachedResolver, findPathCandidates } from '@/features/terminal/links';

const paths = (text: string) => findPathCandidates(text).map((c) => c.path);

describe('findPathCandidates', () => {
  it('finds relative, absolute and Windows paths', () => {
    expect(paths('error in src/main.ts and ./lib/a.rs')).toEqual(['src/main.ts', './lib/a.rs']);
    expect(paths('wrote C:\\Users\\me\\out.log')).toEqual(['C:\\Users\\me\\out.log']);
    expect(paths('see /var/log/app.log.')).toEqual(['/var/log/app.log']);
    expect(paths('open README.md now')).toEqual(['README.md']);
  });

  it('reads line and column suffixes', () => {
    expect(findPathCandidates('src/a.ts:12:5: error')[0]).toMatchObject({ path: 'src/a.ts', line: 12, column: 5 });
    expect(findPathCandidates('src/a.ts(7,3): error TS2322')[0]).toMatchObject({ path: 'src/a.ts', line: 7, column: 3 });
    expect(findPathCandidates('at "C:\\x\\b.js:9"')[0]).toMatchObject({ path: 'C:\\x\\b.js', line: 9 });
  });

  it('gives string offsets that cover only the path', () => {
    const [found] = findPathCandidates('  > src/a.ts:3');
    expect(found).toMatchObject({ start: 4, end: 12 });
  });

  it('ignores URLs, versions, flags and plain words', () => {
    expect(paths('Local: http://localhost:3000/ Nuxt 4.5.2 v3.4.4 --host -o=x Vite')).toEqual([]);
  });
});

describe('cachedResolver', () => {
  it('asks only for paths it has not seen recently', async () => {
    const resolve = vi.fn((list: string[]) => Promise.resolve(list.map(() => null)));
    const cached = cachedResolver(resolve);
    await cached(['a.ts', 'b.ts']);
    await cached(['b.ts', 'c.ts']);
    expect(resolve.mock.calls).toEqual([[['a.ts', 'b.ts']], [['c.ts']]]);
  });
});
