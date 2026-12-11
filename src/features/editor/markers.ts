import type { loadMonaco } from './loader';
import type { useEditorStatus } from '@/stores/editorStatus';

type MonacoApi = Awaited<ReturnType<typeof loadMonaco>>['monaco'];

let watching = false;

/** Keeps the status bar's problem counts current; one listener serves every editor. */
export function watchMarkers(monaco: MonacoApi, status: ReturnType<typeof useEditorStatus>): void {
  if (watching) return;
  watching = true;
  monaco.editor.onDidChangeMarkers(() => {
    const markers = monaco.editor.getModelMarkers({});
    status.errors = markers.filter((m) => m.severity === monaco.MarkerSeverity.Error).length;
    status.warnings = markers.filter((m) => m.severity === monaco.MarkerSeverity.Warning).length;
  });
}
