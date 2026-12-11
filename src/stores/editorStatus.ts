import { defineStore } from 'pinia';
import { ref } from 'vue';

/** Cursor and language details of the focused editor, for the status bar. */
export const useEditorStatus = defineStore('editorStatus', () => {
  const line = ref(1);
  const column = ref(1);
  const selected = ref(0);
  const languageName = ref('');
  /** Problems reported for open files, across every model. */
  const errors = ref(0);
  const warnings = ref(0);
  return { line, column, selected, languageName, errors, warnings };
});
