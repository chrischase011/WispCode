import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import vue from '@vitejs/plugin-vue';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// Tauri sets TAURI_DEV_HOST when developing against a remote device.
const host = process.env['TAURI_DEV_HOST'];
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8')) as { version: string };

// pdf.js loads these at runtime by URL. WASM is off (see PdfView), so only the JS decoders ship.
const PDFJS_ROOT = fileURLToPath(new URL('./node_modules/pdfjs-dist/', import.meta.url));
const PDFJS_ASSETS: Record<string, (name: string) => boolean> = {
  cmaps: (name) => name.endsWith('.bcmap'),
  standard_fonts: (name) => /\.(pfb|ttf)$/.test(name),
  wasm: (name) => name.endsWith('_nowasm_fallback.js'),
};
const MIME: Record<string, string> = { '.js': 'text/javascript', '.ttf': 'font/ttf' };

function pdfjsAssets(): Plugin {
  return {
    name: 'wisp-pdfjs-assets',
    configureServer(server) {
      server.middlewares.use('/pdfjs', (req, res, next) => {
        const [dir, name, ...rest] = (req.url ?? '').split('?')[0]?.split('/').filter(Boolean) ?? [];
        const allowed = dir ? PDFJS_ASSETS[dir] : undefined;
        if (!dir || !name || rest.length > 0 || !allowed?.(name)) { next(); return; }
        res.setHeader('Content-Type', MIME[extname(name)] ?? 'application/octet-stream');
        res.end(readFileSync(join(PDFJS_ROOT, dir, name)));
      });
    },
    generateBundle() {
      for (const [dir, allowed] of Object.entries(PDFJS_ASSETS)) {
        for (const name of readdirSync(join(PDFJS_ROOT, dir)).filter(allowed)) {
          this.emitFile({ type: 'asset', fileName: `pdfjs/${dir}/${name}`, source: readFileSync(join(PDFJS_ROOT, dir, name)) });
        }
      }
    },
  };
}

export default defineConfig({
  plugins: [vue(), pdfjsAssets()],
  define: {
    __APP_VERSION__: JSON.stringify(version),
  },
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  // Keep Rust compiler output visible in the terminal.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host ?? false,
    ...(host ? { ws: { protocol: 'ws', host, port: 1421 } } : {}),
    watch: {
      ignored: ['**/src-tauri/**'],
    },
  },
  build: {
    // WebView2 (Windows) and WebKitGTK/WKWebView on supported OS versions.
    target: ['es2022', 'chrome120', 'safari16'],
    sourcemap: false,
    chunkSizeWarningLimit: 4096,
  },
  test: {
    environment: 'happy-dom',
    include: ['tests/**/*.{test,spec}.ts'],
  },
});
