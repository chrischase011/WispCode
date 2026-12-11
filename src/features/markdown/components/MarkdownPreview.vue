<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { loadMonaco } from '@/features/editor/loader';
import { ipc } from '@/services/ipc';
import { useDocuments } from '@/stores/documents';
import { useNotices } from '@/stores/notices';
import { resolveLink, slug } from '../links';
import { renderMarkdown } from '../render';

const props = defineProps<{ path: string }>();
const documents = useDocuments();
const notices = useNotices();

const RENDER_DELAY_MS = 150;
const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};

const root = ref<HTMLElement | null>(null);
const html = ref('');
let timer: ReturnType<typeof setTimeout> | null = null;
let subscription: { dispose(): void } | null = null;
// Workspace images become blob URLs once per preview; the CSP blocks remote ones.
const images = new Map<string, Promise<string | null>>();

function render(): void {
  const text = documents.model(props.path)?.getValue() ?? '';
  html.value = renderMarkdown(text);
  void nextTick(decorate);
}

function schedule(): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    render();
  }, RENDER_DELAY_MS);
}

function imageUrl(path: string): Promise<string | null> {
  let url = images.get(path);
  if (!url) {
    const type = IMAGE_TYPES[path.split('.').pop()?.toLowerCase() ?? ''];
    url = type
      ? ipc.readBytes(path).then(
          (bytes) => URL.createObjectURL(new Blob([bytes], { type })),
          () => null,
        )
      : Promise.resolve(null);
    images.set(path, url);
  }
  return url;
}

async function decorate(): Promise<void> {
  const element = root.value;
  if (!element) return;
  for (const heading of element.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6')) {
    heading.id = `md-${slug(heading.textContent)}`;
  }
  for (const img of element.querySelectorAll('img')) {
    const link = resolveLink(props.path, img.getAttribute('src') ?? '');
    if (link.kind === 'file') {
      img.removeAttribute('src');
      void imageUrl(link.path).then((url) => {
        if (url) img.src = url;
      });
    } else {
      img.removeAttribute('src');
      img.title = link.kind === 'web' ? 'Remote images are not loaded.' : 'This image could not be found.';
    }
  }
  const blocks = [...element.querySelectorAll<HTMLElement>('pre > code[class*="language-"]')];
  if (blocks.length === 0) return;
  const { monaco } = await loadMonaco();
  const languages = monaco.languages.getLanguages();
  for (const block of blocks) {
    const name = /language-([\w+#.-]+)/.exec(block.className)?.[1]?.toLowerCase();
    const language = name
      ? languages.find((l) => l.id === name || l.aliases?.some((a) => a.toLowerCase() === name) || l.extensions?.includes(`.${name}`))
      : undefined;
    if (!language) continue;
    // colorize, not colorizeElement: the latter switches every editor to Monaco's light theme.
    const text = block.textContent;
    void monaco.editor.colorize(text, language.id, { tabSize: 4 }).then((colored) => {
      if (block.isConnected && block.textContent === text) block.innerHTML = colored;
    });
  }
}

function onClick(event: MouseEvent): void {
  const anchor = (event.target as Element | null)?.closest('a');
  if (!anchor) return;
  event.preventDefault();
  const link = resolveLink(props.path, anchor.getAttribute('href') ?? '');
  if (link.kind === 'anchor') {
    root.value?.querySelector(`#${CSS.escape(`md-${slug(link.id)}`)}`)?.scrollIntoView({ block: 'start' });
  } else if (link.kind === 'web') {
    ipc.openUrl(link.url).catch((error: unknown) => {
      notices.error('The link could not be opened.', { detail: error instanceof Error ? error.message : String(error) });
    });
  } else if (link.kind === 'file') {
    void documents.open(link.path);
  }
}

watch(() => props.path, () => {
  attach();
  render();
});

function attach(): void {
  subscription?.dispose();
  subscription = documents.model(props.path)?.onDidChangeContent(schedule) ?? null;
}

onMounted(() => {
  attach();
  render();
});

onBeforeUnmount(() => {
  if (timer) clearTimeout(timer);
  subscription?.dispose();
  for (const url of images.values()) void url.then((u) => { if (u) URL.revokeObjectURL(u); });
});
</script>

<template>
  <!-- eslint-disable-next-line vue/no-v-html -- sanitized by renderMarkdown -->
  <article ref="root" class="markdown" tabindex="0" :aria-label="`Preview of ${path}`" @click="onClick" v-html="html"></article>
</template>

<style scoped lang="scss">
.markdown {
  position: absolute;
  inset: 0;
  overflow: auto;
  padding: var(--space-5) max(var(--space-5), calc((100% - 78ch) / 2));
  color: var(--ink);
  font-size: var(--text-md);
  line-height: 1.65;
  background: var(--ground-editor);

  &:focus-visible {
    outline-offset: -2px;
  }

  :deep(h1),
  :deep(h2),
  :deep(h3),
  :deep(h4) {
    margin: 1.6em 0 0.5em;
    line-height: 1.25;
    font-weight: 600;
  }

  :deep(h1) {
    font-size: var(--text-xl);
    padding-bottom: 0.3em;
    border-bottom: 1px solid var(--line);
  }

  :deep(h2) {
    font-size: var(--text-lg);
    padding-bottom: 0.25em;
    border-bottom: 1px solid var(--line);
  }

  :deep(h3),
  :deep(h4) {
    font-size: var(--text-md);
  }

  :deep(> :first-child) {
    margin-top: 0;
  }

  :deep(p),
  :deep(ul),
  :deep(ol),
  :deep(blockquote),
  :deep(pre),
  :deep(table) {
    margin: 0 0 1em;
  }

  :deep(a) {
    color: var(--ink);
    text-decoration-color: var(--ink-muted);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
  }

  :deep(code) {
    font-family: var(--font-code);
    font-size: 0.92em;
    padding: 0.1em 0.35em;
    background: var(--ground-hover);
    border-radius: var(--radius-sm);
  }

  :deep(pre) {
    overflow: auto;
    padding: var(--space-3);
    background: var(--ground-side);
    border: 1px solid var(--line);
    border-radius: var(--radius-md);
    line-height: 1.5;
  }

  :deep(pre code) {
    padding: 0;
    background: none;
    font-size: var(--text-sm);
  }

  :deep(blockquote) {
    padding: 0 var(--space-3);
    color: var(--ink-muted);
    border-left: 2px solid var(--line-strong);
  }

  :deep(table) {
    border-collapse: collapse;
    display: block;
    overflow: auto;
  }

  :deep(th),
  :deep(td) {
    padding: var(--space-1) var(--space-3);
    border: 1px solid var(--line);
  }

  :deep(th) {
    font-weight: 600;
    background: var(--ground-hover);
  }

  :deep(img) {
    max-width: 100%;
  }

  :deep(hr) {
    border: 0;
    border-top: 1px solid var(--line);
    margin: 1.5em 0;
  }

  :deep(li > input[type='checkbox']) {
    margin: 0 0.4em 0 0;
    vertical-align: middle;
  }
}
</style>
