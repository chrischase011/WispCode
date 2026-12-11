type MonacoModule = typeof import('./monaco');

let pending: Promise<MonacoModule> | null = null;

/** Loads Monaco once, the first time a file is opened. */
export function loadMonaco(): Promise<MonacoModule> {
  pending ??= Promise.all([import('./monaco'), import('@/features/extensions/editor')])
    .then(([module, extensions]) => {
      // Before any model exists, so extension file names pick the right language.
      extensions.startExtensionContributions(module.monaco);
      void import('@/features/lsp/manager').then((lsp) => {
        lsp.initLanguageServers();
      });
      void import('./autoSave').then((autoSave) => {
        autoSave.startAutoSave();
      });
      void import('@/features/git/gutter').then((gutter) => {
        gutter.startGitGutter();
      });
      return module;
    })
    .catch((error: unknown) => {
    // Allow a retry if the chunk failed to load.
    pending = null;
    throw error;
  });
  return pending;
}
