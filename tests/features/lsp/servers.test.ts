import { describe, expect, it } from 'vitest';
import { serverInfo } from '@/features/lsp/servers';

describe('language server options', () => {
  it('starts one TypeScript server and never downloads typings', () => {
    expect(serverInfo('typescript').initializationOptions).toEqual({
      disableAutomaticTypingAcquisition: true,
      tsserver: { useSyntaxServer: 'never' },
    });
  });
});
