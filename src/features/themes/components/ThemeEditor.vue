<script lang="ts">
import { shallowRef } from 'vue';
import type { Theme } from '@/themes/palette';

// The draft outlives the view, so switching side-bar views keeps unsaved edits.
const draft = shallowRef<Theme | null>(null);
</script>

<script setup lang="ts">
import { CircleAlert, CircleCheck } from 'lucide-vue-next';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ipc } from '@/services/ipc';
import { useDialog } from '@/stores/dialog';
import { useLayout } from '@/stores/layout';
import { useNotices } from '@/stores/notices';
import { useSettings } from '@/stores/settings';
import { useThemes } from '@/stores/themes';
import { contrastChecks, formatColor, parseColor } from '@/themes/contrast';
import { toThemeFile } from '@/themes/format';
import type { ColorKey, SyntaxKey } from '@/themes/palette';

const settings = useSettings();
const themes = useThemes();
const layout = useLayout();
const notices = useNotices();
const dialog = useDialog();

const saving = ref(false);
const invalid = ref(new Set<string>());

type Field = { key: ColorKey; label: string; alpha?: true } | { key: SyntaxKey; label: string; syntax: true };

const GROUPS: { title: string; fields: Field[] }[] = [
  { title: 'Planes', fields: [{ key: 'rail', label: 'Rail' }, { key: 'side', label: 'Side bar' }, { key: 'editor', label: 'Editor' }, { key: 'raised', label: 'Overlays' }] },
  { title: 'Lines', fields: [{ key: 'line', label: 'Hairline' }, { key: 'lineStrong', label: 'Strong line' }] },
  { title: 'Text', fields: [{ key: 'ink', label: 'Text' }, { key: 'inkMuted', label: 'Muted text' }, { key: 'inkFaint', label: 'Disabled text' }, { key: 'gutter', label: 'Line numbers' }] },
  { title: 'Accent', fields: [{ key: 'ember', label: 'Accent' }, { key: 'emberInk', label: 'Accent text' }, { key: 'emberStrong', label: 'Button' }, { key: 'onEmber', label: 'Button text' }] },
  {
    title: 'Washes',
    fields: [
      { key: 'hover', label: 'Hover', alpha: true },
      { key: 'active', label: 'Active', alpha: true },
      { key: 'emberWash', label: 'Accent wash', alpha: true },
      { key: 'selection', label: 'Selection', alpha: true },
      { key: 'scrim', label: 'Dialog backdrop', alpha: true },
    ],
  },
  { title: 'Status', fields: [{ key: 'sage', label: 'Success' }, { key: 'ochre', label: 'Warning' }, { key: 'rose', label: 'Error' }] },
  {
    title: 'Syntax',
    fields: (['comment', 'keyword', 'string', 'number', 'type', 'function', 'tag', 'attribute', 'regexp', 'delimiter', 'invalid'] as const).map((key) => ({
      key,
      label: `${key.charAt(0).toUpperCase()}${key.slice(1)}`,
      syntax: true as const,
    })),
  },
];

const editingFile = computed(() => (draft.value?.source === 'user' ? `${draft.value.id.slice('user:'.length)}.json` : null));
const checks = computed(() => (draft.value ? contrastChecks(draft.value.palette, draft.value.contrast) : []));
const failing = computed(() => checks.value.filter((c) => !c.pass));
const dirty = computed(() => draft.value !== null && JSON.stringify(draft.value) !== JSON.stringify(themes.find(draft.value.id) ?? null));

function begin(): void {
  draft.value = structuredClone(settings.theme);
  if (draft.value.source === 'builtin') draft.value = { ...draft.value, name: `${draft.value.name} Copy` };
}

function valueOf(field: Field): string {
  const palette = draft.value?.palette;
  if (!palette) return '';
  return 'syntax' in field ? palette.syntax[field.key] : palette[field.key];
}

function hexOf(field: Field): string {
  const c = parseColor(valueOf(field));
  return c ? formatColor({ ...c, a: 1 }) : '#000000';
}

function setColor(field: Field, raw: string): void {
  const current = draft.value;
  if (!current) return;
  const id = field.key;
  const parsed = parseColor(raw);
  const next = new Set(invalid.value);
  if (!parsed || (parsed.a < 1 && !('alpha' in field))) {
    next.add(id);
    invalid.value = next;
    return;
  }
  next.delete(id);
  invalid.value = next;
  const color = formatColor(parsed);
  const palette = 'syntax' in field ? { ...current.palette, syntax: { ...current.palette.syntax, [field.key]: color } } : { ...current.palette, [field.key]: color };
  draft.value = { ...current, palette };
}

function setName(event: Event): void {
  const name = (event.target as HTMLInputElement).value.trim();
  if (draft.value && name) draft.value = { ...draft.value, name: name.slice(0, 60) };
}

async function save(): Promise<void> {
  const current = draft.value;
  if (!current || saving.value) return;
  saving.value = true;
  try {
    if (editingFile.value) {
      await ipc.themesSave(editingFile.value, `${JSON.stringify(toThemeFile(current), null, 2)}\n`, false);
      await themes.load();
      await themes.startWatching();
      settings.update('workbench.theme', current.id);
      draft.value = structuredClone(themes.find(current.id) ?? current);
    } else {
      const id = await themes.createFrom(current, current.name);
      settings.update('workbench.theme', id);
      draft.value = structuredClone(themes.find(id) ?? null);
    }
    notices.success('Theme saved.');
  } catch (error) {
    notices.error('The theme could not be saved.', { detail: error instanceof Error ? error.message : undefined });
  } finally {
    saving.value = false;
  }
}

async function discard(): Promise<void> {
  if (dirty.value) {
    const choice = await dialog.ask({
      title: 'Discard theme changes?',
      message: 'Your unsaved color changes will be lost.',
      buttons: [
        { id: 'discard', label: 'Discard', kind: 'danger' },
        { id: 'cancel', label: 'Keep editing', kind: 'primary' },
      ],
      cancelId: 'cancel',
    });
    if (choice !== 'discard') return;
  }
  draft.value = null;
  settings.setPreview(null);
  layout.showView('settings');
}

watch(draft, (theme) => {
  settings.setPreview(theme);
});

onMounted(() => {
  if (!draft.value) begin();
  settings.setPreview(draft.value);
});

onBeforeUnmount(() => {
  settings.setPreview(null);
});
</script>

<template>
  <section class="pane" aria-labelledby="theme-editor-heading">
    <header class="pane-header">
      <h2 id="theme-editor-heading" class="title">Theme editor</h2>
    </header>

    <div v-if="draft" class="body">
      <div class="setting">
        <label class="label" for="te-name">Name</label>
        <input id="te-name" class="field" type="text" maxlength="60" :value="draft.name" @change="setName" />
        <p class="help">
          <template v-if="editingFile">Saves to <span class="mono">{{ editingFile }}</span> in your themes folder.</template>
          <template v-else>Built-in themes stay as they are; saving creates a new theme file.</template>
        </p>
      </div>

      <section class="contrast" aria-label="Contrast check">
        <p v-if="failing.length === 0" class="ok">
          <CircleCheck :size="14" :stroke-width="1.75" aria-hidden="true" />
          All {{ checks.length }} color pairs meet {{ draft.contrast === 'high' ? 'AAA' : 'AA' }} contrast.
        </p>
        <template v-else>
          <p class="error">
            <CircleAlert :size="14" :stroke-width="1.75" aria-hidden="true" />
            {{ failing.length }} of {{ checks.length }} color pairs are below the contrast target.
          </p>
          <ul class="failures">
            <li v-for="c in failing" :key="c.label">
              <span>{{ c.label }}</span>
              <span class="ratio">{{ c.ratio.toFixed(2) }} / {{ c.minimum }}</span>
            </li>
          </ul>
        </template>
      </section>

      <fieldset v-for="group in GROUPS" :key="group.title" class="group">
        <legend>{{ group.title }}</legend>
        <div v-for="field in group.fields" :key="field.key" class="color">
          <input
            v-if="!('alpha' in field)"
            class="swatch"
            type="color"
            :value="hexOf(field)"
            :aria-label="`${field.label} color picker`"
            @input="setColor(field, ($event.target as HTMLInputElement).value)"
          />
          <span v-else class="swatch chip" :style="{ background: valueOf(field) }" aria-hidden="true"></span>
          <label class="name" :for="`te-${field.key}`">{{ field.label }}</label>
          <input
            :id="`te-${field.key}`"
            class="field mono hex"
            type="text"
            spellcheck="false"
            :value="valueOf(field)"
            :aria-invalid="invalid.has(field.key)"
            @change="setColor(field, ($event.target as HTMLInputElement).value)"
          />
        </div>
      </fieldset>
    </div>

    <footer v-if="draft" class="footer">
      <button type="button" class="btn btn--primary" :disabled="saving || invalid.size > 0" @click="save">
        {{ editingFile ? 'Save' : 'Save as new theme' }}
      </button>
      <button type="button" class="btn" @click="discard">Close</button>
    </footer>
  </section>
</template>

<style scoped lang="scss">
.pane {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
}

.pane-header {
  display: flex;
  align-items: center;
  height: var(--tab-height);
  padding: 0 var(--space-3);
  flex: none;
}

.title {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}

.body {
  flex: 1;
  overflow-y: auto;
  padding: 0 var(--space-3) var(--space-4);
}

.setting {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin-bottom: var(--space-4);
}

.label {
  font-size: var(--text-sm);
}

.help {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--ink-muted);
}

.mono {
  font-family: var(--font-code);
  font-size: var(--text-sm);
}

.contrast {
  margin-bottom: var(--space-5);

  p {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0;
    font-size: var(--text-sm);
  }

  svg {
    flex: none;
  }
}

.ok svg {
  color: var(--sage);
}

.error {
  color: var(--rose);
}

.failures {
  margin: var(--space-2) 0 0;
  padding: 0;
  list-style: none;
  font-size: var(--text-xs);
  color: var(--ink-muted);

  li {
    display: flex;
    justify-content: space-between;
    gap: var(--space-2);
    padding: 2px 0;
  }
}

.ratio {
  font-variant-numeric: tabular-nums;
}

.group {
  margin: 0 0 var(--space-4);
  padding: 0;
  border: 0;
}

legend {
  margin-bottom: var(--space-2);
  padding: 0;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--ink-muted);
}

.color {
  display: grid;
  grid-template-columns: 22px 1fr minmax(0, 104px);
  align-items: center;
  gap: var(--space-2);
  min-height: 28px;
}

.swatch {
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-sm);
  background: none;
  cursor: pointer;

  &::-webkit-color-swatch-wrapper {
    padding: 0;
  }

  &::-webkit-color-swatch {
    border: 0;
    border-radius: 3px;
  }
}

.chip {
  cursor: default;
}

.name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--text-sm);
}

.hex {
  height: 24px;
  padding: 0 6px;
}

.footer {
  display: flex;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-top: 1px solid var(--line);
  flex: none;
}
</style>
