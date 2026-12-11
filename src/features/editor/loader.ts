type MonacoModule = typeof import('./monaco');

let pending: Promise<MonacoModule> | null = null;

/** Loads Monaco once, the first time a file is opened. */
export function loadMonaco(): Promise<MonacoModule> {
  pending ??= import('./monaco').catch((error: unknown) => {
    // Allow a retry if the chunk failed to load.
    pending = null;
    throw error;
  });
  return pending;
}
