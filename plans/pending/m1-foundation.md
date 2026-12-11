# Milestone 1: Foundation (workbench, files, editor)

Status: approved 2026-12-11.

Goal: a WispCode build a client can install on Windows that opens a folder, browses it lazily,
edits files in Monaco tabs, saves them safely, and never loses unsaved work. Everything shown in
the UI works; features not built yet are not shown.

## Phases

### Phase 1: Scaffold and toolchain
Verified when: `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, `cargo clippy -- -D warnings`
and `cargo test` all pass, and `pnpm tauri dev` opens an empty window.
Files to touch: `package.json`, `pnpm-lock.yaml`, `vite.config.ts`, `tsconfig*.json`,
`eslint.config.js`, `src/main.ts`, `src/App.vue`, `src-tauri/**`.

#### Step 1.1: Tauri 2 + Vue 3 + TS strict scaffold (Size: M)
- Acceptance: pinned deps, lockfiles present, strict TS, restrictive CSP, minimal capabilities.
- Verification: `pnpm typecheck && pnpm build && cargo clippy --all-targets -- -D warnings`
- Test seams: Vitest smoke test, Rust unit test.
- Blocked by: none

### Phase 2: Workbench shell
Verified when: shell renders in both themes, panels resize/hide/restore by mouse and keyboard,
command palette runs registered commands, focus is always visible.
Files to touch: `src/workbench/**`, `src/themes/**`, `src/services/commands/**`,
`src/features/command-palette/**`.

#### Step 2.1: Design tokens and themes (Size: S)
- Acceptance: CSS variable tokens, light + dark, reduced-motion respected, WCAG AA contrast.
- Verification: `pnpm test` (contrast unit test on token pairs).
- Blocked by: 1.1

#### Step 2.2: Layout with resizable, collapsible regions (Size: M)
- Acceptance: sidebar and bottom panel resize, collapse and restore; sizes persist.
- Verification: `pnpm test` (layout store), manual check in `pnpm tauri dev`.
- Blocked by: 2.1

#### Step 2.3: Command registry, keybindings, command palette (Size: M)
- Acceptance: one registry feeds palette and shortcuts; no duplicate ids; fuzzy match.
- Verification: `pnpm test` (registry + matcher unit tests).
- Blocked by: 2.2

### Phase 3: Workspace and explorer
Verified when: a folder opens through the native dialog, tree loads one level at a time, large
folders stay smooth, paths outside the workspace are rejected by Rust.
Files to touch: `src-tauri/src/filesystem/**`, `src-tauri/src/workspace/**`,
`src/features/explorer/**`, `src/services/ipc/**`.

#### Step 3.1: Rust workspace scope and directory listing (Size: M)
- Acceptance: canonicalized scope check, symlink-escape rejected, structured errors.
- Verification: `cargo test` (path traversal, symlink, Unicode path cases).
- Blocked by: 1.1

#### Step 3.2: Lazy, virtualized explorer tree (Size: M)
- Acceptance: expand on demand, keyboard navigation (arrows, Enter), ARIA tree roles.
- Verification: `pnpm test` (tree model), manual 10k-entry folder check.
- Blocked by: 2.2, 3.1

### Phase 4: Editor
Verified when: files open in tabs, edits mark tabs dirty, Ctrl+S writes atomically, closing a dirty
tab or the window asks first, externally changed files are not silently overwritten.
Files to touch: `src/features/editor/**`, `src-tauri/src/filesystem/**`.

#### Step 4.1: Monaco integration with lazy languages (Size: M)
- Acceptance: Monaco outside Vue reactivity, one editor instance, model per document, workers lazy.
- Verification: `pnpm build` bundle report, manual open of .ts/.rs/.json/.md files.
- Blocked by: 2.2

#### Step 4.2: Read, save, dirty tracking, conflict detection (Size: M)
- Acceptance: atomic write, mtime/size conflict check before save, binary/huge files refused politely.
- Verification: `cargo test` (atomic write, conflict) + `pnpm test` (document store).
- Blocked by: 3.1, 4.1

#### Step 4.3: Close protection (Size: S)
- Acceptance: tab close and window close prompt on dirty buffers; Save / Don't Save / Cancel.
- Verification: manual check in `pnpm tauri dev`.
- Blocked by: 4.2

### Phase 5: Settings
Verified when: theme, font size and font family change live and survive restart; corrupt
settings file falls back to defaults with a visible notice.
Files to touch: `src-tauri/src/settings/**`, `src/features/settings/**`.

#### Step 5.1: Versioned JSON settings with validation (Size: S)
- Blocked by: 1.1, 2.1

## Decision log
| Decision | Chosen option | Why |
| --- | --- | --- |
| Stack | As listed in CLAUDE.md section 3 | Project rule |
| Scope | M1 as planned; terminal + search in M2 | User choice 2026-12-11 |
| Visual identity | Graphite & Ember: warm graphite neutrals, single ember accent | User choice 2026-12-11 |
| License | MIT | User choice 2026-12-11 |
| Platforms | Windows verified; macOS/Linux kept portable, reported unverified | User choice 2026-12-11 |
| Monaco loading | `monaco-editor` ESM with selected languages, local workers | No CDN; offline; smaller bundle |
| Tree virtualization | Hand-written fixed-row-height virtualizer | Avoids a dependency for ~100 lines |
| Atomic write | Write temp file in same dir, fsync, rename | Crash-safe saves |

| Repo layout | Repo is `wispcode-project/`; CLAUDE.md, PRODUCT.md, `.impeccable/` live in the outer `wispcode/` folder, untracked | User rule 2026-12-11 |
| Tests location | `tests/` mirroring `src/` | User rule 2026-12-11 |
| UI fonts | System UI stack for chrome; user's monospace for code; no bundled fonts | Smaller app, native feel |
| Monaco features | Core editor + selected features; no TS/CSS/HTML/JSON workers; `links` excluded | Language intelligence comes from LSP; links would open URLs in the app window |
| Folder picker | Native dialog opened from Rust; the webview never names a root path | Least privilege |

## Not yet specified
- Milestone 2 (requested 2026-12-11): integrated terminal, and built-in extensions: Claude Code, Codex, and IntelliSense for TypeScript, JavaScript, Vue, React, Rust, PHP, C#, Python. Questions asked before planning; separate projects, if any, go in the outer `wispcode/` folder.
- Later: project search (ripgrep), Git, third-party extension installation. Fog, researched at pickup.
- Code signing and auto-update: need the client's certificate and update host.

## Always / Never
- Always: real data, working controls, keyboard access, both themes, tests for logic.
- Never in M1: terminal, search, Git, extensions, LSP, AI, telemetry, auto-update, placeholder UI.

## Progress
| Phase | Status |
| --- | --- |
| 1 Scaffold | done: typecheck, lint, 33 Vitest tests, build, clippy, 27 Rust tests pass |
| 2 Workbench | built; finish review running; light theme, palette, dialogs not yet captured in the running app |
| 3 Explorer | done; verified in the running app on this repo |
| 4 Editor | built; open, tabs, highlighting verified in the running app; save conflict and close prompts covered by Rust tests, not yet exercised in the UI |
| 5 Settings | built; not yet exercised in the running app |
