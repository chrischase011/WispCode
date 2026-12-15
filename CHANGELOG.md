# Changelog

## Unreleased

### Language servers

- The TypeScript server uses about 110 MB less memory. WispCode now runs one `tsserver` instead of two, and it no longer downloads `@types` packages from npm in the background. Install the types a project needs with your package manager.

## 1.1.0

### Assistant

- Claude can start helper agents with **Read this folder** and **Read and edit this folder**. Only the built-in general-purpose, Explore and Plan agents run, and only in the foreground. Their file changes and commands are reviewed like the rest of the chat.
- Replies keep their order. Text, steps and changes appear as they happened, so the answer comes after the last step. Routine steps fold into one line that you can expand.
- WispCode now checks Claude's file reads and edits itself, for the chat and its helper agents. Files outside the open folder and files that may hold secrets are refused, and Grep stays off.

### Settings

- Trusted folders open in their own dialog, with a filter once the list grows.

## 1.0.0

The first release of WispCode: a lightweight, local-first desktop code editor.

### Editor and workspace

- Open a folder, browse a lazily loaded file tree and reopen recent folders. Tabs are restored per folder.
- Monaco editor with syntax highlighting, sticky scroll, find and replace, word wrap, and line-ending and BOM controls.
- Split editor groups, pinned tabs, drag to reorder, and Close Others, Close to the Right and Close All.
- Unsaved tabs show a dot. Closing one asks to save, discard or cancel.
- Atomic saves, Auto Save, and detection of files changed or deleted on disk.
- Explorer: create, rename, move, delete and drag and drop. Files ignored by Git are dimmed.
- Markdown preview and a PDF viewer.
- Command palette, menu bar and quick open, with keyboard shortcuts for every command.

### Tools

- Integrated terminal with multiple sessions, shell detection, saved profiles and clickable file links.
- Project-wide search with match case, whole word, regular expressions and file filters.
- Replace with an inline preview. You can apply it to all results, to one file or to one line. Files with unsaved edits are skipped.
- Git: a Changes view with side-by-side or inline diffs, stage, unstage, discard and commit, and change markers in the editor margin.
- Language servers you install, such as `typescript-language-server`, `rust-analyzer` and `pyright`:
  - completions, hover and signature help
  - diagnostics
  - go to definition, references and rename
  - formatting and code actions

### Look and settings

- Graphite Dark and Graphite Light themes with a blue accent, plus High Contrast Dark and Light.
- Your own themes as JSON files, reloaded live, and a visual theme editor with contrast checks.
- Validated settings for font, size, indentation, wrapping, whitespace and more.
- Extensions that add color themes, snippets and languages. Extensions contain data only and never run code.

### Safety

- Workspace trust: an untrusted folder opens in Restricted Mode. Git, language servers and assistants stay off until you trust it.
- No account, no telemetry and no cloud service required.

### Optional assistants

- Claude Code and Codex in a resizable pane beside the editor, using your own installed and signed-in CLI.
- Folder access per chat: attached files only, read the folder (Claude), or read and edit the folder.
- Every proposed file change shows as a diff:
  - Accept, Reject or Accept All, and Undo after accepting.
  - Changes to files with unsaved edits are held back until you save or revert them.
- Commands need approval. "Accept and Allow" covers later commands that start the same way. An opt-in setting runs every command without asking.
- Files that often hold secrets, such as `.env` files and private keys, are blocked from the assistant's file tools.
- Choose the model for each provider.
- Codex folder access is experimental.

### Known limitations

- Installers are not code-signed. Windows SmartScreen and macOS Gatekeeper warn on first launch.
- macOS and Linux builds are produced automatically but have not been tested by hand.
- Language servers are not bundled. Install the ones you need.
