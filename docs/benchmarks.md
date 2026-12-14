# Benchmarks

How WispCode compares with VS Code on one machine and one public repository. The script is [scripts/bench/bench.ps1](../scripts/bench/bench.ps1) and runs on Windows.

## Results

Measured on 2026-12-14. Median of five runs.

| | Start to file shown | Idle memory | Idle CPU | Processes |
| --- | --- | --- | --- | --- |
| WispCode 1.1.0, language servers off | 1.18 s | 122 MB | 0.09% | 7 |
| VS Code 1.150.0, language servers off | 1.92 s | 731 MB | 0.29% | 12 |
| WispCode 1.1.0, language servers on | 1.37 s | 691 MB | 0.13% | 13 |
| VS Code 1.150.0, language servers on | 1.77 s | 1,105 MB | 0.24% | 15 |

With language servers on, most of WispCode's memory is the TypeScript server it starts, the same `tsserver` that VS Code runs. VS Code's total includes its own TypeScript server and its built-in `copilot-runtime` process.

Setup:

- Laptop with an Intel Core i5-13420H, 32 GB RAM and an NVIDIA GeForce RTX 2050, on Windows 11 build 26300.
- WebView2 158.0.4370.61.
- WispCode release build of tag `v1.1.0`.
- VS Code 1.150.0 (user install).
- `typescript-language-server` 4.4.1 with TypeScript 5.9.3 for WispCode.
- Repository: [excalidraw](https://github.com/excalidraw/excalidraw) at commit `3eeb602`, 1,469 tracked files, with `packages/excalidraw/scene/Renderer.ts` open.

The machine was in light use during the runs, so start times carry some noise. WispCode may also have reopened one or two extra tabs left from setting up the test.

## Method

- **Repository:** a public TypeScript repository at a fixed commit, opened as a folder, with one `.ts` file open in the editor.
- **Start time:** from launching the program to the window title showing the open file. That is when the folder is loaded and the file's tab is shown. It does not wait for the language server.
- **Idle memory:** after 45 seconds of settling, the private working set of every process the editor started, added up: WebView2 or Electron helpers, Git and language servers included. This is the "Memory" column in Task Manager.
- **Idle CPU:** CPU time used by the same process tree over the next 30 seconds, as a share of the whole machine.
- **Runs:** one warm-up launch that is not counted, then five counted runs. The tables show the median. These are warm starts; nothing is measured straight after a reboot.
- **Language servers on:** WispCode uses `typescript-language-server` from PATH. VS Code uses its built-in TypeScript support.
- **Language servers off:** WispCode's "Use installed language servers" setting is off. VS Code is started with `--disable-extension vscode.typescript-language-features`.
- **VS Code profile:** a fresh profile with no personal extensions or settings. Its welcome page, workspace trust prompt, telemetry and update checks are turned off.
- **WispCode state:** the script points WispCode's recent-folder, trust and settings files at the test folder and restores the originals afterwards. WispCode remembers open tabs per folder, so on the first warm-up you open the test file by hand once.

Project-wide search is timed by hand, because neither editor's search box can be driven by a script. Both editors search with ripgrep's engine, so that row is expected to be close.

## Limits

- One machine and one repository. Other hardware, folders and extensions will give other numbers.
- The window title is a proxy for "ready to type". Both editors set it once the file's tab exists, but neither proves the text is painted at that moment.
- Memory on Windows is hard to compare exactly: shared pages are left out of private working set, and the two editors share different amounts.
