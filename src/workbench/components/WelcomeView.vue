<script setup lang="ts">
import { X } from 'lucide-vue-next';
import KeyChord from '@/components/ui/KeyChord.vue';
import WispMark from '@/components/ui/WispMark.vue';
import { commands } from '@/services/commands';
import { useWorkspace } from '@/stores/workspace';
import { useWorkbench } from '../useWorkbench';

const workspace = useWorkspace();
const { openRecent } = useWorkbench();

const shortcuts = [
  { label: 'Show all commands', chord: 'Mod+Shift+P' },
  { label: 'Open folder', chord: 'Mod+O' },
  { label: 'Settings', chord: 'Mod+,' },
];
</script>

<template>
  <div class="welcome">
    <div class="column">
      <header class="brand">
        <WispMark :size="40" />
        <h1>WispCode</h1>
      </header>

      <section class="start" aria-labelledby="start-heading">
        <h2 id="start-heading" class="visually-hidden">Start</h2>
        <button type="button" class="btn btn--primary open" :disabled="workspace.busy" @click="commands.execute('workspace.open')">
          Open Folder
          <KeyChord chord="Mod+O" class="chord" />
        </button>
      </section>

      <section v-if="workspace.recent.length" class="recent" aria-labelledby="recent-heading">
        <h2 id="recent-heading">Recent folders</h2>
        <ul>
          <li v-for="item in workspace.recent" :key="item.path">
            <button type="button" class="recent-open" :disabled="workspace.busy" @click="openRecent(item.path)">
              <span class="recent-name">{{ item.name }}</span>
              <span class="recent-path">{{ item.path }}</span>
            </button>
            <button
              type="button"
              class="icon-btn forget"
              :aria-label="`Remove ${item.name} from recent folders`"
              title="Remove from list"
              @click="workspace.forgetRecent(item.path)"
            >
              <X :size="14" :stroke-width="1.75" aria-hidden="true" />
            </button>
          </li>
        </ul>
      </section>

      <section class="keys" aria-labelledby="keys-heading">
        <h2 id="keys-heading">Keyboard</h2>
        <dl>
          <template v-for="s in shortcuts" :key="s.chord">
            <dt>{{ s.label }}</dt>
            <dd><KeyChord :chord="s.chord" /></dd>
          </template>
        </dl>
      </section>
    </div>
  </div>
</template>

<style scoped lang="scss">
.welcome {
  position: absolute;
  inset: 0;
  overflow: auto;
  background: var(--ground-editor);
}

.column {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
  max-width: 520px;
  padding: clamp(32px, 14vh, 140px) var(--space-6) var(--space-6) clamp(32px, 9vw, 120px);
}

.brand {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

h1 {
  margin: 0;
  font-size: var(--text-xl);
  font-weight: 600;
  letter-spacing: -0.01em;
}

h2 {
  margin: 0 0 var(--space-2);
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--ink-muted);
}

.open {
  height: 32px;
  padding: 0 var(--space-3) 0 var(--space-4);
}

.open .chord :deep(kbd) {
  color: var(--on-ember);
  background: transparent;
  border-color: color-mix(in srgb, var(--on-ember) 35%, transparent);
}

ul {
  margin: 0;
  padding: 0;
  list-style: none;
}

li {
  display: flex;
  align-items: center;
  border-radius: var(--radius-sm);
}

li:hover {
  background: var(--ground-hover);
}

.recent-open {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: baseline;
  gap: var(--space-3);
  height: 28px;
  padding: 0 var(--space-2);
  border: 0;
  background: transparent;
  text-align: left;
}

.recent-name {
  color: var(--ember-ink);
  white-space: nowrap;
}

.recent-path {
  overflow: hidden;
  color: var(--ink-muted);
  font-size: var(--text-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
  direction: rtl;
  text-align: left;
}

.forget {
  opacity: 0;
  margin-right: 2px;
}

li:hover .forget,
.forget:focus-visible {
  opacity: 1;
}

dl {
  display: grid;
  grid-template-columns: max-content max-content;
  gap: var(--space-2) var(--space-6);
  margin: 0;
}

dt {
  color: var(--ink-muted);
}

dd {
  margin: 0;
}
</style>
