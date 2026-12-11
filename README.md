# WispCode

A lightweight, local-first desktop code editor. WispCode is built for developers who want a fast, quiet, keyboard-friendly editor that respects their machine: low memory, no account, no telemetry, and no cloud service required to edit code.

> **Status: 1.0.** Windows is the tested platform. macOS and Linux installers are built automatically for each release but have not yet been tested by hand.

## Download

Download from the [WispCode website](https://chrischase011.github.io/WispCode/), or take the installers for Windows, macOS and Linux from the latest [GitHub release](https://github.com/chrischase011/WispCode/releases).

The installers are not code-signed yet:

- **Windows:** SmartScreen may show "Windows protected your PC". Choose **More info**, then **Run anyway**.
- **macOS:** the first launch is blocked. Open **System Settings › Privacy & Security** and choose **Open Anyway**.
- **Linux:** use the `.deb` package or make the `.AppImage` executable.

## Features

Available now:

- **Workspace:** open a folder, a lazily loaded file tree, recent folders, and tabs restored per folder.
- **Editing:** a Monaco editor with syntax highlighting, sticky scroll, find and replace, and line-ending and BOM controls.
- **Safe saving:** atomic writes, detection of files changed or deleted on disk, and prompts before unsaved work is lost.
- **Tabs:** drag to reorder, plus Close, Close Others, Close to the Right and Close All from the tab context menu.
- **Command palette:** every action in one searchable list, with its keyboard shortcut.
- **Themes:**
  - Built-in themes: Graphite (dark and light) and High Contrast (dark and light, WCAG AAA text contrast).
  - Your own themes as JSON files, reloaded live as you save them.
  - A visual theme editor with a contrast check for every color pair.
- **Settings:** validated settings for editor font, size, indentation, wrapping, whitespace and more.
- **Search and replace:** project-wide search with match case, whole word, regular expressions and file filters. Replace shows each change inline, works on all results, one file or one line, and skips files with unsaved edits or files changed since the search.
- **Git:** a Changes view with side-by-side or inline diffs, stage, unstage, discard and commit, plus change markers in the editor margin.
- **Extensions:** install color themes, snippets and languages from a folder. Extensions contain data only and never run code. See [docs/extensions.md](docs/extensions.md).
- **Terminal:** multiple sessions with your own shell, shell profiles and clickable file links.
- **Workspace trust:** an untrusted folder opens in Restricted Mode, where Git, language servers and assistants stay off until you trust it.
- **Language intelligence:** completions, hover, diagnostics and go to definition through language servers you install, such as `typescript-language-server`, `rust-analyzer` and `pyright`.
- **Assistants (optional):** Claude Code and Codex (Claude Code and Codex) in a pane beside the editor. They can read or edit the open folder when you allow it, and every change or command waits for your approval. Nothing runs until you send a message, and Settings can turn them off. Codex folder access is experimental. See [docs/assistant.md](docs/assistant.md).

## Building from source

### Prerequisites

- [Node.js](https://nodejs.org/) 24 or newer, with [pnpm](https://pnpm.io/) 12
- [Rust](https://rustup.rs/) 1.92 or newer
- The [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform. On Windows this means WebView2, which ships with Windows 11.

### Run in development

```sh
pnpm install
pnpm tauri dev
```

The first run compiles the Rust backend and takes a few minutes; later runs are fast.

### Build installers

```sh
pnpm tauri build
```

Installers are written to `src-tauri/target/release/bundle/`.

## Checks

| Command | What it runs |
| --- | --- |
| `pnpm typecheck` | TypeScript and Vue type checking |
| `pnpm lint` | ESLint |
| `pnpm test` | Frontend unit tests (Vitest) |
| `pnpm build` | Type check and production frontend build |
| `pnpm check:rust` | `cargo fmt --check`, Clippy with warnings as errors, and Rust tests |

## Custom themes

Themes live in the `themes` folder of WispCode's configuration directory. Run **Preferences: Open Themes Folder** from the command palette to open it. A theme file only needs a name and a scheme; any color it leaves out comes from the built-in theme it extends:

```json
{
  "format": "wisp-theme",
  "version": 1,
  "name": "Night Shift",
  "scheme": "dark",
  "colors": { "editor": "#14171c", "ember": "#6cb6ff" },
  "syntax": { "keyword": "#c4a7ff" }
}
```

**Preferences: New Theme from Current** writes a complete file to start from. **Preferences: Edit Current Theme** opens the visual editor.

## Project layout

```text
src/                Vue 3 + TypeScript workbench
  features/         Feature areas (editor, explorer, settings, themes, command palette)
    */components/   Vue components for that feature
  stores/           Pinia stores for shared state
  services/         IPC, commands and keybindings
  themes/           Theme format, built-in themes and contrast checks
  styles/           Global SCSS partials and design tokens
src-tauri/          Rust backend (Tauri 2): file access, settings, themes, terminal
tests/              Frontend tests, mirroring src/
```

The webview never receives broad file system access. All file operations go through typed commands in the Rust backend, which keep every path inside the open folder.

## License

MIT. See [LICENSE.md](LICENSE.md).
