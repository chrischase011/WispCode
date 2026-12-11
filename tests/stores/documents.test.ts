import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useDialog } from '@/stores/dialog';
import { diffKey, diffTarget, documentKind, filePathOf, useDocuments, type OpenDocument } from '@/stores/documents';

// The close logic never needs Monaco or the native side; keep both out of the test.
vi.mock('@/features/editor/loader', () => ({ loadMonaco: vi.fn() }));
vi.mock('@/services/ipc', () => ({ ipc: {}, IpcError: class extends Error {}, isDesktop: () => false }));

function doc(path: string, dirty = false): OpenDocument {
  return {
    path,
    name: path,
    kind: 'text',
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

function setup(paths: string[], options: { active?: string; dirty?: string[]; pinned?: string[] } = {}) {
  const documents = useDocuments();
  for (const p of paths) documents.attach(doc(p, options.dirty?.includes(p) ?? false), documents.activeGroupId, false);
  for (const p of options.pinned ?? []) documents.pin(p, true);
  const active = options.active ?? paths[0];
  if (active) documents.activate(active);
  return documents;
}

/** Tab order of the active group. */
const open = (documents: ReturnType<typeof useDocuments>) => documents.activeGroup?.tabs.map((t) => t.path) ?? [];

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

  it('leaves pinned tabs open on Close Others and Close to the Right', async () => {
    const documents = setup(['a', 'b', 'c'], { pinned: ['c'], active: 'a' });
    expect(open(documents)).toEqual(['c', 'a', 'b']);
    await documents.closeOthers('b');
    expect(open(documents)).toEqual(['c', 'b']);
    await documents.closeToRight('c');
    expect(open(documents)).toEqual(['c']);
  });

  it('keeps pinned tabs on Close All Editors but not when switching folders', async () => {
    const documents = setup(['a', 'b'], { pinned: ['a'] });
    await documents.closeAll({ includePinned: false });
    expect(open(documents)).toEqual(['a']);
    await documents.closeAll();
    expect(documents.docs).toEqual([]);
  });
});

describe('editor groups', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('splits the active file into a new group that shares the document', () => {
    const documents = setup(['a', 'b'], { active: 'b' });
    const first = documents.activeGroupId;
    const second = documents.split();
    expect(second).not.toBeNull();
    expect(documents.groups.map((g) => g.tabs.map((t) => t.path))).toEqual([['a', 'b'], ['b']]);
    expect(documents.activeGroupId).toBe(second);
    expect(documents.docs.map((d) => d.path)).toEqual(['a', 'b']);
    documents.focusGroup(first);
    expect(documents.activePath).toBe('b');
  });

  it('does not ask about unsaved changes while another group still shows the file', async () => {
    const documents = setup(['a'], { dirty: ['a'] });
    const second = documents.split();
    const ask = vi.spyOn(useDialog(), 'ask');
    expect(await documents.close('a', second ?? 0)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    expect(documents.groups).toHaveLength(1);
    expect(documents.find('a')).toBeDefined();
  });

  it('asks when the last view of an unsaved file closes', async () => {
    const documents = setup(['a'], { dirty: ['a'] });
    const ask = vi.spyOn(useDialog(), 'ask').mockResolvedValue('cancel');
    expect(await documents.close('a')).toBe(false);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(documents.find('a')).toBeDefined();
  });

  it('moves a tab to another group and removes the emptied group', () => {
    const documents = setup(['a', 'b'], { active: 'a' });
    const first = documents.activeGroupId;
    const second = documents.split() ?? 0;
    documents.focusGroup(first);
    documents.moveToGroup('b', first, second);
    expect(documents.groups.map((g) => g.tabs.map((t) => t.path))).toEqual([['a'], ['a', 'b']]);
    documents.moveToGroup('a', first, second);
    expect(documents.groups).toHaveLength(1);
    expect(documents.activePath).toBe('a');
  });

  it('allows at most three groups', () => {
    const documents = setup(['a']);
    expect(documents.split()).not.toBeNull();
    expect(documents.split()).not.toBeNull();
    expect(documents.split()).toBeNull();
  });
});

describe('deleted files', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('closes clean documents under a deleted folder and keeps unsaved ones marked deleted', () => {
    const documents = setup(['src/a.ts', 'src/b.ts', 'srcx.ts', 'other.ts'], { dirty: ['src/b.ts'] });
    documents.forgetDeleted('src');
    expect(open(documents)).toEqual(['src/b.ts', 'srcx.ts', 'other.ts']);
    expect(documents.find('src/b.ts')?.disk).toBe('deleted');
    expect(documents.find('src/a.ts')).toBeUndefined();
  });
});

describe('diff document keys', () => {
  it('round-trips the file and side', () => {
    expect(diffTarget(diffKey('src/a b/[x].ts', true))).toEqual({ path: 'src/a b/[x].ts', staged: true });
    expect(diffTarget(diffKey('README.md', false))).toEqual({ path: 'README.md', staged: false });
  });

  it('treats ordinary paths and malformed keys as files', () => {
    expect(diffTarget('src/main.ts')).toBeNull();
    expect(diffTarget('diff:other/a.ts')).toBeNull();
    expect(diffTarget('diff:staged/')).toBeNull();
    expect(diffTarget('diff:staged')).toBeNull();
  });

  it('maps a diff tab back to its file and kind', () => {
    const key = diffKey('docs/guide.pdf', false);
    expect(filePathOf(key)).toBe('docs/guide.pdf');
    expect(filePathOf('docs/guide.pdf')).toBe('docs/guide.pdf');
    expect(documentKind(key)).toBe('diff');
    expect(documentKind('docs/guide.pdf')).toBe('pdf');
  });
});
