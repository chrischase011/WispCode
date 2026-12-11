import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick } from 'vue';
import { useDocuments, type OpenDocument } from '@/stores/documents';
import { useSearch } from '@/stores/search';
import type { FileMatches, ReplaceSummary, ReplaceTarget, SearchRequest } from '@/types/ipc';

const ipc = vi.hoisted(() => ({
  searchText: vi.fn(),
  searchReplace: vi.fn(),
  searchCancel: vi.fn(() => Promise.resolve(null)),
  stat: vi.fn(() => Promise.resolve(null)),
  gitStatus: vi.fn(() => Promise.resolve(null)),
}));

vi.mock('@/features/editor/loader', () => ({ loadMonaco: vi.fn() }));
vi.mock('@/services/ipc', () => ({ ipc, IpcError: class extends Error {}, isDesktop: () => true }));
vi.mock('@tauri-apps/api/core', () => ({
  Channel: class {
    onmessage: (batch: FileMatches[]) => void = () => undefined;
  },
}));

const version = { mtimeMs: 1, size: 10 };

function file(path: string, lines: number[]): FileMatches {
  return {
    path,
    version,
    matches: lines.map((line) => ({ line, preview: 'wisp', ranges: [[0, 4]], column: 1, replacements: ['will'] })),
  };
}

const found = [file('a.ts', [1, 4]), file('b.ts', [2]), file('c.ts', [3])];

function doc(path: string, dirty: boolean): OpenDocument {
  return { path, name: path, kind: 'text', languageId: 'plaintext', dirty, readonly: false, bom: false, eol: 'lf', disk: 'synced', saving: false, large: false };
}

async function searched() {
  ipc.searchText.mockImplementation((_request: SearchRequest, channel: { onmessage: (batch: FileMatches[]) => void }) => {
    channel.onmessage(found);
    return Promise.resolve({ files: 3, matches: 4, truncated: false, cancelled: false });
  });
  const search = useSearch();
  search.query = 'wisp';
  search.replaceOpen = true;
  search.replacement = 'will';
  // Let the form watcher schedule its search, which run() then supersedes.
  await nextTick();
  await search.run();
  return search;
}

describe('search replace', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
    vi.clearAllMocks();
    ipc.searchReplace.mockResolvedValue({ files: 1, replacements: 1, skipped: [] } satisfies ReplaceSummary);
  });

  it('asks for replacement previews only while replace is open', async () => {
    const search = await searched();
    expect(ipc.searchText.mock.calls[0]?.[0]).toMatchObject({ query: 'wisp', replacement: 'will' });
    search.replaceOpen = false;
    await search.run();
    expect(ipc.searchText.mock.calls[1]?.[0]).not.toHaveProperty('replacement');
  });

  it('sends the shown lines and skips open files with unsaved edits', async () => {
    const search = await searched();
    const documents = useDocuments();
    documents.attach(doc('b.ts', true), documents.activeGroupId, false);
    documents.attach(doc('c.ts', false), documents.activeGroupId, false);
    search.dismissLine('a.ts', 4);
    await search.replace();
    const [request, targets] = ipc.searchReplace.mock.calls[0] as [SearchRequest, ReplaceTarget[]];
    expect(request.replacement).toBe('will');
    expect(targets).toEqual([
      { path: 'a.ts', version, lines: [1] },
      { path: 'c.ts', version, lines: [3] },
    ]);
  });

  it('does not replace while typed changes wait for a new search', async () => {
    const search = await searched();
    search.replacement = 'other';
    search.schedule();
    expect(search.canReplace).toBe(false);
    await search.replace();
    expect(ipc.searchReplace).not.toHaveBeenCalled();
    search.cancel();
  });

  it('drops a file once its last line is dismissed', async () => {
    const search = await searched();
    search.dismissLine('b.ts', 2);
    expect(search.results.map((f) => f.path)).toEqual(['a.ts', 'c.ts']);
  });
});
