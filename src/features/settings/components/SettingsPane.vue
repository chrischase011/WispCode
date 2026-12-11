<script setup lang="ts">
import { CircleAlert, X } from 'lucide-vue-next';
import { computed, onMounted, ref } from 'vue';
import { commands } from '@/services/commands';
import { useDialog } from '@/stores/dialog';
import { useSettings } from '@/stores/settings';
import { useThemes } from '@/stores/themes';
import { useWorkspace } from '@/stores/workspace';
import { useTerminals } from '@/stores/terminals';
import { DEFAULT_FONT_FAMILY, type SettingKey } from '../schema';

const settings = useSettings();
const themes = useThemes();
const dialog = useDialog();
const workspace = useWorkspace();

const terminals = useTerminals();

onMounted(() => {
  void workspace.refreshTrusted();
  void terminals.loadProfiles();
});

const missingProfile = computed(() => {
  const id = settings.values['terminal.defaultProfile'];
  return id && !terminals.profilesLoading && !terminals.profiles.some((p) => p.id === id) ? id : null;
});

function onShellPath(event: Event): void {
  onText('terminal.shell', event);
  void terminals.loadProfiles();
}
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

// A chosen theme whose file is broken or gone still shows in the list.
const missingChoice = computed(() => {
  const id = settings.values['workbench.theme'];
  return id === 'system' || themes.find(id) ? null : id.replace(/^(user|ext):/, '');
});
const followsSystem = computed(() => settings.values['workbench.theme'] === 'system');
const darkThemes = computed(() => themes.all.filter((t) => t.palette.scheme === 'dark'));
const lightThemes = computed(() => themes.all.filter((t) => t.palette.scheme === 'light'));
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
          <label class="label" for="s-theme">Color theme</label>
          <select id="s-theme" class="field" :value="settings.values['workbench.theme']" @change="onSelect('workbench.theme', $event)">
            <option value="system">Match system</option>
            <option v-if="missingChoice" :value="settings.values['workbench.theme']" disabled>{{ missingChoice }} (unavailable)</option>
            <optgroup label="Built-in">
              <option v-for="t in themes.builtin" :key="t.id" :value="t.id">{{ t.name }}</option>
            </optgroup>
            <optgroup v-if="themes.user.length > 0" label="Your themes">
              <option v-for="t in themes.user" :key="t.id" :value="t.id">{{ t.name }}</option>
            </optgroup>
          </select>
        </div>
        <div v-if="followsSystem" class="row">
          <div class="setting">
            <label class="label" for="s-theme-dark">When dark</label>
            <select id="s-theme-dark" class="field" :value="settings.values['workbench.preferredDarkTheme']" @change="onSelect('workbench.preferredDarkTheme', $event)">
              <option v-for="t in darkThemes" :key="t.id" :value="t.id">{{ t.name }}</option>
            </select>
          </div>
          <div class="setting">
            <label class="label" for="s-theme-light">When light</label>
            <select id="s-theme-light" class="field" :value="settings.values['workbench.preferredLightTheme']" @change="onSelect('workbench.preferredLightTheme', $event)">
              <option v-for="t in lightThemes" :key="t.id" :value="t.id">{{ t.name }}</option>
            </select>
          </div>
        </div>
        <div class="actions">
          <button type="button" class="btn" @click="commands.execute('theme.edit')">Edit colors</button>
          <button type="button" class="btn" :disabled="!commands.isEnabled('theme.newFromCurrent')" @click="commands.execute('theme.newFromCurrent')">New theme from current</button>
          <button type="button" class="btn" :disabled="!commands.isEnabled('theme.openFolder')" @click="commands.execute('theme.openFolder')">Open themes folder</button>
        </div>
        <ul v-if="themes.broken.length > 0" class="problems" aria-label="Themes that could not be loaded">
          <li v-for="b in themes.broken" :key="b.id" class="error">
            <CircleAlert :size="14" :stroke-width="1.75" aria-hidden="true" />
            <span><span class="mono">{{ b.fileName }}</span>: {{ b.errors[0] }}</span>
          </li>
        </ul>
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
        <label class="check">
          <input
            type="checkbox"
            :checked="settings.values['editor.languageServers']"
            aria-describedby="s-lsp-help"
            @change="onCheck('editor.languageServers', $event)"
          />
          Use installed language servers
        </label>
        <p id="s-lsp-help" class="help">
          Completions, hover, diagnostics and navigation for TypeScript, JavaScript, Rust and Python, from servers found on your PATH. They run only in trusted folders.
        </p>
      </fieldset>

      <fieldset class="group">
        <legend>Files</legend>
        <div class="setting">
          <label class="label" for="s-autosave">Auto save</label>
          <select id="s-autosave" class="field" :value="settings.values['files.autoSave']" @change="onSelect('files.autoSave', $event)">
            <option value="off">Off</option>
            <option value="afterDelay">After a delay</option>
            <option value="onFocusChange">When focus leaves the file</option>
          </select>
        </div>
        <div v-if="settings.values['files.autoSave'] === 'afterDelay'" class="setting">
          <label class="label" for="s-autosave-delay">Auto save delay (ms)</label>
          <input
            id="s-autosave-delay"
            class="field"
            type="number"
            min="200"
            max="60000"
            step="100"
            :value="settings.values['files.autoSaveDelay']"
            @change="onNumber('files.autoSaveDelay', $event)"
          />
        </div>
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

      <fieldset class="group">
        <legend>Terminal</legend>
        <div class="setting">
          <label class="label" for="s-profile">Default terminal</label>
          <select id="s-profile" class="field" :value="settings.values['terminal.defaultProfile']" @change="onSelect('terminal.defaultProfile', $event)">
            <option value="">Automatic</option>
            <option v-for="profile in terminals.profiles" :key="profile.id" :value="profile.id">{{ profile.name }}</option>
            <option v-if="missingProfile" :value="missingProfile" disabled>{{ missingProfile }} (not installed)</option>
          </select>
          <p class="help">Used by New Terminal. Detected from the shells installed on this computer.</p>
        </div>
        <div class="setting">
          <label class="label" for="s-shell">Custom shell path</label>
          <input
            id="s-shell"
            class="field"
            type="text"
            spellcheck="false"
            placeholder="For example C:\Tools\nu.exe"
            :value="settings.values['terminal.shell']"
            :aria-invalid="invalid.has('terminal.shell')"
            aria-describedby="s-shell-help"
            @change="onShellPath"
          />
          <p id="s-shell-help" class="help">Any other shell. Once set, it appears in the list as a profile.</p>
        </div>
        <div class="row">
          <div class="setting">
            <label class="label" for="s-term-size">Font size</label>
            <input id="s-term-size" class="field" type="number" min="8" max="40" step="1" :value="settings.values['terminal.fontSize']" :aria-invalid="invalid.has('terminal.fontSize')" @change="onNumber('terminal.fontSize', $event)" />
          </div>
          <div class="setting">
            <label class="label" for="s-scrollback">Scrollback lines</label>
            <input id="s-scrollback" class="field" type="number" min="100" max="100000" step="100" :value="settings.values['terminal.scrollback']" :aria-invalid="invalid.has('terminal.scrollback')" @change="onNumber('terminal.scrollback', $event)" />
          </div>
        </div>
        <p v-if="invalid.has('terminal.fontSize') || invalid.has('terminal.scrollback')" class="error" role="alert">
          <CircleAlert :size="14" :stroke-width="1.75" aria-hidden="true" />
          Font size must be 8–40 and scrollback 100–100,000 lines.
        </p>
      </fieldset>

      <fieldset class="group">
        <legend>Assistant</legend>
        <label class="check">
          <input
            type="checkbox"
            :checked="settings.values['assistant.enabled']"
            aria-describedby="s-assistant-help"
            @change="onCheck('assistant.enabled', $event)"
          />
          Show the assistant
        </label>
        <p id="s-assistant-help" class="help">
          Chat with Claude or Codex through their command-line tools, if you have them installed and signed in. Nothing is sent until you send a message, and only the files you attach go with it.
        </p>
      </fieldset>

      <fieldset class="group">
        <legend>Workspace trust</legend>
        <p class="help">Language servers and assistants run only in trusted folders. Subfolders of a trusted folder are trusted too.</p>
        <ul v-if="workspace.trustedFolders.length" class="trusted" aria-label="Trusted folders">
          <li v-for="folder in workspace.trustedFolders" :key="folder" class="trusted-row">
            <span class="trusted-path" :title="folder">{{ folder }}</span>
            <button type="button" class="icon-btn" :aria-label="`Stop trusting ${folder}`" title="Stop trusting" @click="workspace.removeTrusted(folder)">
              <X :size="14" :stroke-width="1.75" aria-hidden="true" />
            </button>
          </li>
        </ul>
        <p v-else class="help">No folders are trusted.</p>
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

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.problems {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.footer {
  padding-top: var(--space-2);
}
.trusted {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.trusted-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 26px;
  padding-left: var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--ground-hover);
}

.trusted-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--font-code);
  font-size: var(--text-xs);
}
</style>
