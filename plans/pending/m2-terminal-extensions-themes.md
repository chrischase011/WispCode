# Milestone 2: Themes, terminal, built-in extensions

Status: in progress. M1 closed except the finish re-review verdict, which needs manual captures (light, welcome, palette, dirty tab, minimum size).

Goal: WispCode ships theme selection with user-made themes, an integrated terminal, and its first
built-in extensions: IntelliSense for TypeScript, JavaScript, React, Vue, Rust, PHP, C# and
Python through language servers, plus Claude Code and Codex assistants. Every optional process
starts only when the person needs it, and nothing runs in an untrusted folder.

## Phases (risk-first; each phase lands green on its own)

### Phase 1: Themes
Verified when: four built-in themes switch live; a user theme JSON file appears in the picker,
reloads on save, and shows contrast warnings; an invalid file shows a clear error and never
breaks the window.

#### Step 1.1: Theme format and registry (Size: M)
- Acceptance: versioned theme JSON (`wisp-theme` v1: name, scheme, workbench colors, syntax colors) validated in TS; built-ins Graphite & Ember dark/light and High Contrast dark/light; `palette.ts` becomes the built-in theme source.
- Verification: `pnpm test` (schema validation, contrast checks for all built-ins).
- Files: `src/themes/**`, `tests/themes/**`.
- Blocked by: M1 closed.

#### Step 1.2: User themes folder with live reload (Size: M)
- Acceptance: Rust lists, reads and watches `<config>/themes/*.json` with `notify` (themes folder only, debounced); size cap; errors are structured.
- Verification: `cargo test` (listing, size cap, malformed file), manual live edit.
- Files: `src-tauri/src/themes/**`, `src/stores/themes.ts`.
- Blocked by: 1.1.

#### Step 1.3: Theme picker (Size: S)
- Acceptance: settings shows themes by group (built-in, user); command "Select Color Theme" previews on arrow keys and restores on Escape; "Open Themes Folder" and "New Theme from Current" commands.
- Blocked by: 1.2.

#### Step 1.4: Visual theme editor (Size: M)
- Acceptance: editor view with color fields grouped by area, live preview, per-pair contrast readout, saves the same JSON format.
- Blocked by: 1.3.

### Phase 2: Integrated terminal
Verified when: several terminals run the user's shell in the folder root, resize correctly,
stream output without freezing the UI, and every shell process ends when its tab, the folder,
or the app closes.

#### Step 2.1: PTY sessions in Rust (Size: M)
- Acceptance: `portable-pty` sessions with structured args, shell detection (Windows: pwsh, powershell, cmd; Unix: `$SHELL`), output batched over a Tauri channel with backpressure, process-tree cleanup.
- Verification: `cargo test` (spawn, echo, resize, kill, cleanup on drop).
- Files: `src-tauri/src/terminal/**`.
- Blocked by: M1 closed.

#### Step 2.2: Terminal panel (Size: M)
- Acceptance: bottom panel with `@xterm/xterm`, tabs per session, resizable, theme-aware, scrollback limit setting, keyboard focus moves between editor and terminal.
- Blocked by: 2.1, 1.1.

### Phase 3: Workspace trust
Verified when: opening an unfamiliar folder starts no language server or assistant until the
person trusts it; the choice is remembered per folder and can be revoked.

#### Step 3.1: Trust store and prompt (Size: S)
- Files: `src-tauri/src/workspace/**`, `src/workbench/**`.
- Blocked by: M1 closed.

### Phase 4: Built-in extension model
Verified when: an Extensions view lists the built-in extensions with status (ready, tool
missing with the exact install command, disabled) and enable/disable survives restart.

#### Step 4.1: Declarative manifest v1 and registry (Size: M)
- Acceptance: manifest kinds `theme`, `languageServer`, `assistant`; validated; built-ins shipped in the app; no executable extension code.
- Blocked by: 1.1, 3.1.

#### Step 4.2: Extensions view (Size: S)
- Blocked by: 4.1.

### Phase 5: Language intelligence (LSP)
Verified when: in a trusted folder, opening a file of each supported language starts its server
once, and completion, hover, diagnostics, go to definition, references, rename, signature help
and formatting work; a missing server shows its install command; idle servers stop.

#### Step 5.1: LSP process supervisor and JSON-RPC in Rust (Size: L, split at pickup)
- Acceptance: lazy start per (folder, server), Content-Length framing, request cancellation, crash restart with backoff, shutdown on folder close and idle timeout, stderr captured to a bounded log.
- Files: `src-tauri/src/lsp/**`.
- Blocked by: 3.1, 4.1.

#### Step 5.2: Monaco bridge (Size: M)
- Acceptance: providers for completion, hover, signature help, definition, references, rename, formatting; diagnostics as markers; incremental document sync.
- Blocked by: 5.1.

#### Step 5.3: Built-in server definitions and detection (Size: M)
- Servers: typescript-language-server (TS, JS, JSX, TSX), Vue language tools, rust-analyzer, basedpyright, phpactor, csharp-ls. All MIT or Apache-2.0.
- Detection: PATH, rustup, the project's own `node_modules/typescript`; missing tools show the install command. WispCode downloads nothing.
- Blocked by: 5.2.

### Phase 6: Assistant core
Verified when: the assistant panel streams a reply, attaches only the files the person chose,
shows proposed edits as diffs to accept or reject per file without touching unsaved work, and
asks before every shell command.

#### Step 6.1: Provider interface, sessions, panel (Size: M)
#### Step 6.2: Diff review and apply (Size: M)
#### Step 6.3: Approval flow for tool requests (Size: S)
- Blocked by: 3.1, 4.1.

### Phase 7: Claude Code and Codex through the user's installed CLIs
#### Step 7.1: Claude Code provider (Size: M)
#### Step 7.2: Codex provider (Size: M)
- Uses each CLI's documented structured streaming mode; the user's own sign-in and plan; no keys stored by WispCode.
- Blocked by: 6.3.

### Phase 8: API-key providers
#### Step 8.1: Anthropic and OpenAI API providers (Size: M)
- Keys in the OS credential store, requests made from Rust over TLS, cost and rate-limit errors shown plainly.
- Blocked by: 6.3.

## Decision log
| Decision | Chosen option | Why |
| --- | --- | --- |
| LSP install | Detect installed servers and show install commands; no downloads | User choice 2026-12-11; smallest and safest |
| LSP server set | typescript-language-server, Vue language tools, rust-analyzer, basedpyright, phpactor, csharp-ls | User choice; all permissively licensed |
| Assistant connection | Both: user's installed `claude`/`codex` CLIs, and direct API keys | User choice 2026-12-11 |
| First assistant scope | Chat, attachments, reviewable diffs, approval for every command | User choice 2026-12-11 |
| Theme authoring | JSON theme files with live reload, then a visual editor on the same format | User choice 2026-12-11 |
| Built-in themes | Graphite & Ember dark/light, High Contrast dark/light | User choice 2026-12-11 |
| Extension kinds | Declarative manifests only (theme, languageServer, assistant) | CLAUDE.md: start declarative; no untrusted executable code |
| Separate projects | Any sidecar project goes in the outer `wispcode/` folder | User rule 2026-12-11 |

## Not yet specified
- Phase 5: how the Vue language tools pair with the TypeScript server in the current Vue tooling release (hybrid mode plugin). Fog, researched against official docs at pickup.
- Phase 7: exact stream protocol of the installed `claude` CLI (stream-json input/output, permission prompts) and of `codex` (app-server JSON-RPC or exec JSON). Fog, researched against official docs at pickup.
- Phase 8: model list and pricing display; read from provider docs at pickup.

## Always / Never
- Always: start optional processes on demand, stop them when idle or on folder close, show missing tools honestly, keep keys out of the frontend and logs.
- Never: bundle Node or language servers, download or run code without the person's action, start servers or agents in an untrusted folder, let model output run commands without approval.

## Progress
| Phase | Status |
| --- | --- |
| 1 Themes | done 2026-12-11: format, 4 built-ins, themes folder with live reload, picker with preview, visual editor; verified live (user theme, live edit, broken file, High Contrast Dark). Visual editor not yet clicked through in the app. |
| 2 Terminal | not started |
| 3 Workspace trust | not started |
| 4 Extension model | not started |
| 5 LSP | not started |
| 6 Assistant core | not started |
| 7 CLI providers | not started |
| 8 API providers | not started |
