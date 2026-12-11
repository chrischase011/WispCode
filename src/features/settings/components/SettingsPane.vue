<script setup lang="ts">
import { CircleAlert } from 'lucide-vue-next';
import { ref } from 'vue';
import { useDialog } from '@/stores/dialog';
import { useSettings } from '@/stores/settings';
import { DEFAULT_FONT_FAMILY, type SettingKey } from '../schema';

const settings = useSettings();
const dialog = useDialog();
const invalid = ref(new Set<SettingKey>());

function commit(key: SettingKey, value: unknown): void {
  const ok = settings.update(key, value);
  const next = new Set(invalid.value);
  if (ok) next.delete(key);
  else next.add(key);
  invalid.value = next;
}

function onNumber(key: SettingKey, event: Event): void {
  const raw = (event.target as HTMLInputElement).value;
  commit(key, raw.trim() === '' ? Number.NaN : Number(raw));
}

function onText(key: SettingKey, event: Event): void {
  commit(key, (event.target as HTMLInputElement).value);
}

function onSelect(key: SettingKey, event: Event): void {
  commit(key, (event.target as HTMLSelectElement).value);
}

function onCheck(key: SettingKey, event: Event): void {
  commit(key, (event.target as HTMLInputElement).checked);
}

async function resetAll(): Promise<void> {
  const choice = await dialog.ask({
    title: 'Reset all settings?',
    message: 'Every setting returns to its default value.',
    buttons: [
      { id: 'reset', label: 'Reset', kind: 'danger' },
      { id: 'cancel', label: 'Cancel', kind: 'primary' },
    ],
    cancelId: 'cancel',
  });
  if (choice === 'reset') {
    settings.reset();
    invalid.value = new Set();
  }
}

const themes = [
  { value: 'system', label: 'System' },
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
] as const;
</script>

<template>
  <section class="pane" aria-labelledby="settings-heading">
    <header class="pane-header">
      <h2 id="settings-heading" class="title">Settings</h2>
    </header>

    <div class="body">
      <fieldset class="group">
        <legend>Appearance</legend>
        <div class="setting">
          <span id="theme-label" class="label">Theme</span>
          <div class="segmented" role="radiogroup" aria-labelledby="theme-label">
            <label v-for="t in themes" :key="t.value" :class="{ 'is-on': settings.values['workbench.theme'] === t.value }">
              <input
                type="radio"
                name="theme"
                :value="t.value"
                :checked="settings.values['workbench.theme'] === t.value"
                @change="commit('workbench.theme', t.value)"
              />
              {{ t.label }}
            </label>
          </div>
        </div>
      </fieldset>

      <fieldset class="group">
        <legend>Editor</legend>
        <div class="setting">
          <label class="label" for="s-font">Font family</label>
          <input
            id="s-font"
            class="field mono"
            type="text"
            spellcheck="false"
            :value="settings.values['editor.fontFamily']"
            :placeholder="DEFAULT_FONT_FAMILY"
            :aria-invalid="invalid.has('editor.fontFamily')"
            aria-describedby="s-font-help"
            @change="onText('editor.fontFamily', $event)"
          />
          <p id="s-font-help" class="help">A CSS font list. The first installed font is used.</p>
        </div>
        <div class="row">
          <div class="setting">
            <label class="label" for="s-size">Font size</label>
            <input id="s-size" class="field" type="number" min="8" max="40" step="1" :value="settings.values['editor.fontSize']" :aria-invalid="invalid.has('editor.fontSize')" @change="onNumber('editor.fontSize', $event)" />
          </div>
          <div class="setting">
            <label class="label" for="s-lh">Line height</label>
            <input id="s-lh" class="field" type="number" min="1" max="3" step="0.05" :value="settings.values['editor.lineHeight']" :aria-invalid="invalid.has('editor.lineHeight')" @change="onNumber('editor.lineHeight', $event)" />
          </div>
          <div class="setting">
            <label class="label" for="s-tab">Tab size</label>
            <input id="s-tab" class="field" type="number" min="1" max="8" step="1" :value="settings.values['editor.tabSize']" :aria-invalid="invalid.has('editor.tabSize')" @change="onNumber('editor.tabSize', $event)" />
          </div>
        </div>
        <p v-if="invalid.has('editor.fontSize') || invalid.has('editor.lineHeight') || invalid.has('editor.tabSize')" class="error" role="alert">
          <CircleAlert :size="14" :stroke-width="1.75" aria-hidden="true" />
          Font size must be 8–40, line height 1–3, and tab size 1–8.
        </p>
        <label class="check">
          <input type="checkbox" :checked="settings.values['editor.insertSpaces']" @change="onCheck('editor.insertSpaces', $event)" />
          Indent with spaces
        </label>
        <div class="row">
          <div class="setting">
            <label class="label" for="s-wrap">Word wrap</label>
            <select id="s-wrap" class="field" :value="settings.values['editor.wordWrap']" @change="onSelect('editor.wordWrap', $event)">
              <option value="off">Off</option>
              <option value="on">On</option>
            </select>
          </div>
          <div class="setting">
            <label class="label" for="s-ln">Line numbers</label>
            <select id="s-ln" class="field" :value="settings.values['editor.lineNumbers']" @change="onSelect('editor.lineNumbers', $event)">
              <option value="on">On</option>
              <option value="relative">Relative</option>
              <option value="off">Off</option>
            </select>
          </div>
        </div>
        <div class="setting">
          <label class="label" for="s-ws">Show whitespace</label>
          <select id="s-ws" class="field" :value="settings.values['editor.renderWhitespace']" @change="onSelect('editor.renderWhitespace', $event)">
            <option value="none">Never</option>
            <option value="selection">In selections</option>
            <option value="all">Always</option>
          </select>
        </div>
        <label class="check">
          <input type="checkbox" :checked="settings.values['editor.minimap']" @change="onCheck('editor.minimap', $event)" />
          Show minimap
        </label>
      </fieldset>

      <fieldset class="group">
        <legend>Files</legend>
        <label class="check">
          <input type="checkbox" :checked="settings.values['files.trimTrailingWhitespace']" @change="onCheck('files.trimTrailingWhitespace', $event)" />
          Trim trailing whitespace on save
        </label>
        <label class="check">
          <input type="checkbox" :checked="settings.values['files.insertFinalNewline']" @change="onCheck('files.insertFinalNewline', $event)" />
          End files with a newline on save
        </label>
      </fieldset>

      <fieldset class="group">
        <legend>Explorer</legend>
        <div class="setting">
          <label class="label" for="s-hidden">Hidden names</label>
          <input
            id="s-hidden"
            class="field"
            type="text"
            spellcheck="false"
            :value="settings.values['explorer.hiddenNames']"
            aria-describedby="s-hidden-help"
            @change="onText('explorer.hiddenNames', $event)"
          />
          <p id="s-hidden-help" class="help">Comma-separated file and folder names to hide.</p>
        </div>
      </fieldset>

      <div class="footer">
        <button type="button" class="btn" @click="resetAll">Reset all settings</button>
      </div>
    </div>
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
  padding: 0 var(--space-3) var(--space-5);
}

.group {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  margin: 0 0 var(--space-5);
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

.setting {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(72px, 1fr));
  gap: var(--space-2);
}

.label {
  font-size: var(--text-sm);
  color: var(--ink);
}

.help {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--ink-muted);
}

.error {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  font-size: var(--text-sm);
  color: var(--rose);
}

.error svg {
  flex: none;
}

.mono {
  font-family: var(--font-code);
  font-size: var(--text-sm);
}

select.field {
  appearance: none;
  padding-right: 24px;
  background-image: linear-gradient(45deg, transparent 50%, var(--ink-muted) 50%), linear-gradient(135deg, var(--ink-muted) 50%, transparent 50%);
  background-position: calc(100% - 13px) 12px, calc(100% - 9px) 12px;
  background-size: 4px 4px;
  background-repeat: no-repeat;
}

.check {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

input[type='checkbox'],
input[type='radio'] {
  accent-color: var(--ember-strong);
}

.check input {
  width: 14px;
  height: 14px;
  margin: 0;
}

.segmented {
  display: inline-flex;
  padding: 2px;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-sm);
  align-self: flex-start;
}

.segmented label {
  position: relative;
  padding: 3px var(--space-3);
  border-radius: 3px;
  color: var(--ink-muted);
}

.segmented label.is-on {
  background: var(--ground-active);
  color: var(--ink);
}

.segmented input {
  position: absolute;
  opacity: 0;
  inset: 0;
  margin: 0;
}

.segmented label:has(input:focus-visible) {
  outline: 2px solid var(--ember);
  outline-offset: -2px;
}

.footer {
  padding-top: var(--space-2);
}
</style>
