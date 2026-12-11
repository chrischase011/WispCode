import { describe, expect, it } from 'vitest';
import { protocolLanguageId, serverFor } from '@/features/lsp/servers';
import { WorkspaceUris } from '@/features/lsp/uris';

describe('WorkspaceUris', () => {
  const windows = new WorkspaceUris('file:///C:/Users/me/My%20Project/', true);

  it('builds encoded URIs from workspace paths', () => {
    expect(windows.toUri('src/main file.ts')).toBe('file:///C:/Users/me/My%20Project/src/main%20file.ts');
    expect(windows.folder).toBe('file:///C:/Users/me/My%20Project');
  });

  it('reads back URIs in the spellings servers use', () => {
    expect(windows.toPath('file:///C:/Users/me/My%20Project/src/a.ts')).toBe('src/a.ts');
    expect(windows.toPath('file:///c%3A/Users/me/My%20Project/src/a.ts')).toBe('src/a.ts');
    expect(windows.toPath('file:///c:/users/ME/my%20project/src/a.ts')).toBe('src/a.ts');
  });

  it('refuses URIs outside the folder', () => {
    expect(windows.toPath('file:///C:/Users/me/Other/a.ts')).toBeNull();
    expect(windows.toPath('file:///C:/Users/me/My%20Project2/a.ts')).toBeNull();
    expect(windows.toPath('file:///C:/Users/me/My%20Project/')).toBeNull();
    expect(windows.toPath('https://example.com/a.ts')).toBeNull();
    expect(windows.toPath('file:///C:/Users/me/My%20Project/a/%2E%2E/b.ts')).toBe('b.ts');
    expect(windows.toPath('file:///C:/Users/me/My%20Project/../Other/a.ts')).toBeNull();
  });

  it('is case-sensitive where the file system is', () => {
    const unix = new WorkspaceUris('file:///home/me/proj', false);
    expect(unix.toPath('file:///home/me/proj/src/a.rs')).toBe('src/a.rs');
    expect(unix.toPath('file:///home/me/PROJ/src/a.rs')).toBeNull();
  });

  it('shows URIs as native paths', () => {
    expect(WorkspaceUris.display('file:///c%3A/Rust/lib.rs')).toBe('c:\\Rust\\lib.rs');
    expect(WorkspaceUris.display('file:///usr/lib/x.py')).toBe('/usr/lib/x.py');
  });
});

describe('servers', () => {
  it('maps languages to servers', () => {
    expect(serverFor('javascript')?.id).toBe('typescript');
    expect(serverFor('rust')?.id).toBe('rust');
    expect(serverFor('markdown')).toBeUndefined();
  });

  it('uses the protocol ids for JSX and TSX', () => {
    expect(protocolLanguageId('typescript', 'src/App.tsx')).toBe('typescriptreact');
    expect(protocolLanguageId('javascript', 'src/App.JSX')).toBe('javascriptreact');
    expect(protocolLanguageId('typescript', 'src/a.ts')).toBe('typescript');
  });
});
