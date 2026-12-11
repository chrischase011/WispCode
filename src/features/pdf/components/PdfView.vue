<script setup lang="ts">
import { LoaderCircle, Minus, MoveHorizontal, Plus, TriangleAlert } from 'lucide-vue-next';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { computed, markRaw, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { baseName } from '@/features/explorer/tree';
import { IpcError, ipc } from '@/services/ipc';
import { usePrompt } from '@/stores/prompt';

const props = defineProps<{ path: string }>();
const prompt = usePrompt();

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 5;
const PAGE_GAP = 12;
// Pages this far outside the viewport keep their pixels; farther ones are freed.
const KEEP_MARGIN = '1200px 0px';

interface PageBox {
  width: number;
  height: number;
}

const scroller = ref<HTMLElement | null>(null);
const state = ref<'loading' | 'ready' | 'error'>('loading');
const problem = ref('');
const pdf = shallowRef<PDFDocumentProxy | null>(null);
const boxes = shallowRef<PageBox[]>([]);
const zoom = ref(1);
const fitWidth = ref(true);
const currentPage = ref(1);
const canvases = new Map<number, HTMLCanvasElement>();
const rendered = new Map<number, number>();
const tasks = new Map<number, RenderTask>();
let task: PDFDocumentLoadingTask | null = null;
let observer: IntersectionObserver | null = null;
let resize: ResizeObserver | null = null;
const near = new Set<number>();

const percent = computed(() => `${Math.round(zoom.value * 100)}%`);

async function load(): Promise<void> {
  state.value = 'loading';
  try {
    const bytes = await ipc.readBytes(props.path);
    const pdfjs = await import('pdfjs-dist');
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
    task = pdfjs.getDocument({
      data: new Uint8Array(bytes),
      // The CSP does not allow WebAssembly; pdf.js falls back to its JS decoders.
      useWasm: false,
      wasmUrl: '/pdfjs/wasm/',
      cMapUrl: '/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/pdfjs/standard_fonts/',
      enableXfa: false,
    });
    task.onPassword = (update: (password: string) => void, reason: number) => {
      void prompt
        .ask({
          label: reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD ? 'Incorrect password. Try again.' : `Password for ${baseName(props.path)}`,
          placeholder: 'Password',
          secret: true,
        })
        .then((password) => {
          if (password === null) void task?.destroy();
          else update(password);
        });
    };
    const doc = markRaw(await task.promise);
    pdf.value = doc;
    const first = (await doc.getPage(1)).getViewport({ scale: 1 });
    boxes.value = Array.from({ length: doc.numPages }, () => ({ width: first.width, height: first.height }));
    state.value = 'ready';
    fit();
  } catch (error) {
    state.value = 'error';
    problem.value =
      error instanceof IpcError
        ? error.message
        : error instanceof Error && error.name === 'PasswordException'
          ? 'This PDF is protected by a password.'
          : error instanceof Error && error.name === 'InvalidPDFException'
            ? 'This file is not a valid PDF.'
            : 'The PDF could not be opened.';
  }
}

function fit(): void {
  const width = scroller.value?.clientWidth ?? 0;
  const page = boxes.value[0];
  if (!fitWidth.value || !page || width === 0) return;
  setZoom((width - 48) / page.width, true);
}

function setZoom(value: number, keepFit = false): void {
  const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
  if (!keepFit) fitWidth.value = false;
  if (Math.abs(next - zoom.value) < 0.001) return;
  const el = scroller.value;
  const ratio = el ? el.scrollTop / Math.max(1, el.scrollHeight) : 0;
  zoom.value = next;
  for (const t of tasks.values()) t.cancel();
  tasks.clear();
  rendered.clear();
  requestAnimationFrame(() => {
    if (el) el.scrollTop = ratio * el.scrollHeight;
    for (const index of near) void renderPage(index);
  });
}

function step(direction: 1 | -1): void {
  setZoom(Math.round((zoom.value + direction * 0.1) * 10) / 10);
}

function toggleFit(): void {
  fitWidth.value = true;
  fit();
}

async function renderPage(index: number): Promise<void> {
  const doc = pdf.value;
  const canvas = canvases.get(index);
  const scale = zoom.value;
  if (!doc || !canvas || rendered.get(index) === scale || tasks.has(index)) return;
  const page = await doc.getPage(index + 1);
  const base = page.getViewport({ scale: 1 });
  const box = boxes.value[index];
  if (box && (box.width !== base.width || box.height !== base.height)) {
    const next = [...boxes.value];
    next[index] = { width: base.width, height: base.height };
    boxes.value = next;
  }
  const ratio = window.devicePixelRatio || 1;
  const viewport = page.getViewport({ scale: scale * ratio });
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const job = page.render({ canvas, viewport });
  tasks.set(index, job);
  try {
    await job.promise;
    if (zoom.value === scale) rendered.set(index, scale);
  } catch {
    // Cancelled by a zoom change or by scrolling away.
  } finally {
    if (tasks.get(index) === job) tasks.delete(index);
  }
}

function release(index: number): void {
  tasks.get(index)?.cancel();
  tasks.delete(index);
  rendered.delete(index);
  const canvas = canvases.get(index);
  if (canvas) {
    canvas.width = 0;
    canvas.height = 0;
  }
}

function pageRef(index: number, el: unknown): void {
  const old = canvases.get(index);
  if (el instanceof HTMLCanvasElement) {
    if (old === el) return;
    canvases.set(index, el);
    observer?.observe(el);
  } else if (old) {
    observer?.unobserve(old);
    canvases.delete(index);
  }
}

function onScroll(): void {
  const el = scroller.value;
  if (!el) return;
  let top = PAGE_GAP;
  const middle = el.scrollTop + el.clientHeight / 3;
  for (let i = 0; i < boxes.value.length; i++) {
    const height = (boxes.value[i]?.height ?? 0) * zoom.value;
    if (top + height + PAGE_GAP > middle) {
      currentPage.value = i + 1;
      return;
    }
    top += height + PAGE_GAP;
  }
}

function onWheel(event: WheelEvent): void {
  if (!event.ctrlKey && !event.metaKey) return;
  event.preventDefault();
  setZoom(zoom.value * (event.deltaY < 0 ? 1.1 : 1 / 1.1));
}

function onKeyDown(event: KeyboardEvent): void {
  const mod = event.ctrlKey || event.metaKey;
  if (mod && (event.key === '=' || event.key === '+')) step(1);
  else if (mod && event.key === '-') step(-1);
  else if (mod && event.key === '0') toggleFit();
  else return;
  event.preventDefault();
}

onMounted(() => {
  observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const index = Number((entry.target as HTMLElement).dataset['index']);
        if (entry.isIntersecting) {
          near.add(index);
          void renderPage(index);
        } else {
          near.delete(index);
          release(index);
        }
      }
    },
    { root: scroller.value, rootMargin: KEEP_MARGIN },
  );
  for (const canvas of canvases.values()) observer.observe(canvas);
  resize = new ResizeObserver(fit);
  if (scroller.value) resize.observe(scroller.value);
  void load();
});

watch(() => props.path, () => {
  void destroy().then(load);
});

async function destroy(): Promise<void> {
  for (const t of tasks.values()) t.cancel();
  tasks.clear();
  rendered.clear();
  near.clear();
  boxes.value = [];
  const old = task;
  task = null;
  pdf.value = null;
  await old?.destroy();
}

onBeforeUnmount(() => {
  observer?.disconnect();
  resize?.disconnect();
  void destroy();
});
</script>

<template>
  <div class="pdf" :aria-label="`PDF ${path}`">
    <div class="toolbar" role="toolbar" aria-label="PDF view">
      <span class="pages" aria-live="polite">
        <template v-if="state === 'ready'">Page {{ currentPage }} of {{ boxes.length }}</template>
      </span>
      <div class="zoom">
        <button type="button" class="icon-btn" title="Zoom out (Ctrl+-)" aria-label="Zoom out" :disabled="state !== 'ready'" @click="step(-1)">
          <Minus :size="14" :stroke-width="1.75" aria-hidden="true" />
        </button>
        <span class="percent" aria-label="Zoom level">{{ percent }}</span>
        <button type="button" class="icon-btn" title="Zoom in (Ctrl+=)" aria-label="Zoom in" :disabled="state !== 'ready'" @click="step(1)">
          <Plus :size="14" :stroke-width="1.75" aria-hidden="true" />
        </button>
        <button
          type="button"
          class="fit"
          :aria-pressed="fitWidth"
          title="Fit page width (Ctrl+0)"
          :disabled="state !== 'ready'"
          @click="toggleFit"
        >
          <MoveHorizontal :size="14" :stroke-width="1.75" aria-hidden="true" />Fit width
        </button>
      </div>
    </div>
    <div ref="scroller" class="scroller" tabindex="0" @scroll.passive="onScroll" @wheel="onWheel" @keydown="onKeyDown">
      <p v-if="state === 'loading'" class="message">
        <LoaderCircle class="spin" :size="14" :stroke-width="1.75" aria-hidden="true" />Opening {{ path }}…
      </p>
      <p v-else-if="state === 'error'" class="message is-error" role="alert">
        <TriangleAlert :size="14" :stroke-width="1.75" aria-hidden="true" />{{ problem }}
      </p>
      <div v-else class="pages-list" :style="{ gap: `${PAGE_GAP}px`, padding: `${PAGE_GAP}px` }">
        <canvas
          v-for="(box, index) in boxes"
          :key="index"
          :ref="(el) => pageRef(index, el)"
          class="page"
          :data-index="index"
          role="img"
          :aria-label="`Page ${index + 1}`"
          :style="{ width: `${box.width * zoom}px`, height: `${box.height * zoom}px` }"
        ></canvas>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.pdf {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  background: var(--ground-side);
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  height: var(--panel-bar-height);
  flex: none;
  padding: 0 var(--space-2);
  font-size: var(--text-sm);
  color: var(--ink-muted);
  border-bottom: 1px solid var(--line);
  font-variant-numeric: tabular-nums;
}

.zoom {
  display: flex;
  align-items: center;
  gap: 2px;
}

.percent {
  min-width: 44px;
  text-align: center;
}

.fit {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  margin-left: var(--space-1);
  padding: 0 var(--space-2);
  color: inherit;
  font-size: inherit;
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);

  &:hover:not(:disabled) {
    color: var(--ink);
    background: var(--ground-hover);
  }

  &[aria-pressed='true'] {
    color: var(--ink);
    border-color: var(--line-strong);
  }
}

.scroller {
  flex: 1;
  min-height: 0;
  overflow: auto;

  &:focus-visible {
    outline-offset: -2px;
  }
}

.pages-list {
  display: flex;
  flex-direction: column;
  align-items: center;
  width: max-content;
  min-width: 100%;
}

.page {
  display: block;
  flex: none;
  // PDF pages are paper: always white, whatever the theme.
  background: #fff;
  border: 1px solid var(--line);
}

.message {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: var(--space-5);
  color: var(--ink-muted);
  font-size: var(--text-sm);

  &.is-error :deep(svg) {
    color: var(--rose);
  }
}

.spin {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}
</style>
