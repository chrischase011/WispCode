# Benchmarks

How WispCode compares with VS Code on one machine and one public repository. The script is [scripts/bench/bench.ps1](../scripts/bench/bench.ps1) and runs on Windows.

## Results

Measured on 2026-12-15. Median of five runs, except the last row, which is the median of three.

| | Start to file shown (warm) | Idle memory | CPU while settling, average | CPU while settling, peak | Idle CPU | Processes |
| --- | --- | --- | --- | --- | --- | --- |
| WispCode 1.1.0, language servers off | 1.05 s | 118 MB | 0.09% | 1.7% | 0.02% | 7 |
| VS Code 1.150.0, language servers off | 1.58 s | 716 MB | 2.25% | 33.7% | 0.21% | 12 |
| WispCode 1.1.0, language servers on | 1.14 s | 628 MB | 1.02% | 20.1% | 0.05% | 13 |
| VS Code 1.150.0, language servers on | 1.89 s | 1,105 MB | 4.10% | 43.7% | 0.17% | 15 |
| WispCode after 1.1.0, language servers on | 1.14 s | 514 MB | 0.93% | 16.8% | 0.04% | 11 |

CPU figures are a share of the whole machine (12 logical cores), so a 33.7% peak is about four cores busy for one second.

With language servers on, most of WispCode's memory is the TypeScript server, the same `tsserver` that VS Code runs. On this repository it holds about 380 MB of type information, which no setting reduces without breaking type checking. VS Code's total also includes its built-in `copilot-runtime` process.

The last row is the change made after 1.1.0: WispCode now runs one `tsserver` instead of two (`useSyntaxServer: "never"`) and turns off automatic type acquisition, which downloaded `@types` packages from npm in the background. That saved 114 MB and two processes. Completion, hover and diagnostics were checked to still work, and the first diagnostics arrived as fast as before.

Setup:

- Laptop with an Intel Core i5-13420H, 32 GB RAM and an NVIDIA GeForce RTX 2050, on Windows 11 build 26300.
- WebView2 158.0.4370.61.
- WispCode release builds of tag `v1.1.0` and of `main` after it.
- VS Code 1.150.0 (user install).
- `typescript-language-server` 4.4.1 for WispCode, which used the repository's own TypeScript 5.9.3. VS Code used the TypeScript version it ships with.
- Repository: [excalidraw](https://github.com/excalidraw/excalidraw) at commit `3eeb602`, 1,469 tracked files, dependencies installed with `pnpm install --ignore-scripts --frozen-lockfile`, with `packages/excalidraw/scene/Renderer.ts` open.

The machine was in light use during the runs, so start times carry some noise.

## Method

- **Repository:** a public TypeScript repository at a fixed commit with its dependencies installed, opened as a folder, with one `.ts` file open in the editor.
- **Start time:** from launching the program to the window title showing the open file. That is when the folder is loaded and the file's tab is shown. It does not wait for the language server.
- **CPU while settling:** for 90 seconds after the file is shown, CPU time of every process the editor started is sampled once a second. This covers the language server loading and checking the project. The table shows the average over the 90 seconds and the busiest second.
- **Idle memory:** after those 90 seconds, the private working set of every process the editor started, added up: WebView2 or Electron helpers, Git and language servers included. This is the "Memory" column in Task Manager.
- **Idle CPU:** CPU time used by the same process tree over the next 30 seconds, as a share of the whole machine.
- **Runs:** one warm-up launch that is not counted, then the counted runs. The tables show the median. These are warm starts; nothing is measured straight after a reboot.
- **Language servers on:** WispCode uses `typescript-language-server` from PATH. VS Code uses its built-in TypeScript support.
- **Language servers off:** WispCode's "Use installed language servers" setting is off. VS Code is started with `--disable-extension vscode.typescript-language-features`.
- **VS Code profile:** a fresh profile with no personal extensions or settings. Its welcome page, workspace trust prompt, telemetry and update checks are turned off.
- **WispCode state:** the script points WispCode's recent-folder, trust and settings files at the test folder and restores the originals afterwards. WispCode remembers open tabs per folder, so on the first warm-up you may need to open the test file by hand once.

Project-wide search is timed by hand, because neither editor's search box can be driven by a script. Both editors search with ripgrep's engine, so that row is expected to be close.

## Limits

- One machine and one repository. Other hardware, folders and extensions will give other numbers.
- The window title is a proxy for "ready to type". Both editors set it once the file's tab exists, but neither proves the text is painted at that moment.
- Memory on Windows is hard to compare exactly: shared pages are left out of private working set, and the two editors share different amounts.
- A fresh VS Code profile has no extensions installed; a typical setup with extensions uses more.
