import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useDialog } from '@/stores/dialog';
import { useDocuments, type OpenDocument } from '@/stores/documents';

// The close logic never needs Monaco or the native side; keep both out of the test.
vi.mock('@/features/editor/loader', () => ({ loadMonaco: vi.fn() }));
vi.mock('@/services/ipc', () => ({ ipc: {}, IpcError: class extends Error {}, isDesktop: () => false }));

function doc(path: string, dirty = false): OpenDocument {
  return {
    path,
    name: path,
    languageId: 'plaintext',
    dirty,
    readonly: false,
    bom: false,
    eol: 'lf',
    disk: 'synced',
    saving: false,
    large: false,
  };
}

function setup(paths: string[], options: { active?: string; dirty?: string[] } = {}) {
  const documents = useDocuments();
  for (const p of paths) documents.docs.push(doc(p, options.dirty?.includes(p) ?? false));
  documents.activePath = options.active ?? paths[0] ?? null;
  return documents;
}

const open = (documents: ReturnType<typeof useDocuments>) => documents.docs.map((d) => d.path);

describe('documents close actions', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('closes the tabs to the right of the target and keeps it active', async () => {
    const documents = setup(['a', 'b', 'c', 'd'], { active: 'd' });
    expect(await documents.closeToRight('b')).toBe(true);
    expect(open(documents)).toEqual(['a', 'b']);
    expect(documents.activePath).toBe('b');
  });

  it('keeps the active tab when it is left of the target', async () => {
    const documents = setup(['a', 'b', 'c'], { active: 'a' });
    await documents.closeToRight('b');
    expect(open(documents)).toEqual(['a', 'b']);
    expect(documents.activePath).toBe('a');
  });

  it('does nothing for the last tab', async () => {
    const documents = setup(['a', 'b']);
    const ask = vi.spyOn(useDialog(), 'ask');
    expect(await documents.closeToRight('b')).toBe(true);
    expect(open(documents)).toEqual(['a', 'b']);
    expect(ask).not.toHaveBeenCalled();
  });

  it('closes every other tab and activates the kept one', async () => {
    const documents = setup(['a', 'b', 'c'], { active: 'a' });
    expect(await documents.closeOthers('b')).toBe(true);
    expect(open(documents)).toEqual(['b']);
    expect(documents.activePath).toBe('b');
  });

  it('asks once for all unsaved tabs being closed, and closes them on discard', async () => {
    const documents = setup(['a', 'b', 'c'], { dirty: ['b', 'c'] });
    const ask = vi.spyOn(useDialog(), 'ask').mockResolvedValue('discard');
    expect(await documents.closeAll()).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(ask.mock.calls[0]?.[0].title).toBe('Save changes to 2 files?');
    expect(open(documents)).toEqual([]);
    expect(documents.activePath).toBeNull();
  });

  it('only asks about unsaved tabs that are actually closing', async () => {
    const documents = setup(['a', 'b', 'c'], { dirty: ['a', 'c'] });
    const ask = vi.spyOn(useDialog(), 'ask').mockResolvedValue('discard');
    await documents.closeToRight('a');
    expect(ask.mock.calls[0]?.[0].title).toBe('Save changes to c?');
    expect(open(documents)).toEqual(['a']);
  });

  it('closes nothing when the person cancels', async () => {
    const documents = setup(['a', 'b', 'c'], { dirty: ['c'] });
    vi.spyOn(useDialog(), 'ask').mockResolvedValue('cancel');
    expect(await documents.closeOthers('a')).toBe(false);
    expect(open(documents)).toEqual(['a', 'b', 'c']);
  });
});
