# WispCode extensions

A WispCode extension adds **color themes, snippets and language definitions**. Extensions are data only: WispCode never runs code from an extension, and it refuses manifests that declare code (`main`, `activationEvents`) or ask for permissions.

This page describes manifest version 1.

## Installing

1. Open the Extensions view (**View → Extensions**, or <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>X</kbd>).
2. Choose **Install from Folder…** and pick the folder that contains `wisp-extension.json`.
3. Check the summary and confirm.

WispCode copies only the manifest and the files it lists into its own extensions folder, so you can delete or change the source folder afterwards. Installing an extension with the same `publisher.name` replaces the installed copy.

From the Extensions view you can disable, enable or uninstall each extension.

## Folder layout

```text
dusk-theme/
├── wisp-extension.json
├── themes/
│   └── dusk.json
├── snippets/
│   └── typescript.json
└── languages/
    ├── dusk-config.json
    └── dusk-grammar.json
```

## Manifest: `wisp-extension.json`

```json
{
  "manifestVersion": 1,
  "publisher": "acme",
  "name": "dusk",
  "displayName": "Dusk",
  "version": "1.0.0",
  "description": "A warm evening theme and the Dusk config language.",
  "license": "MIT",
  "engines": { "wispcode": "^0.1.0" },
  "contributes": {
    "themes": [{ "path": "themes/dusk.json" }],
    "snippets": [{ "language": "typescript", "path": "snippets/typescript.json" }],
    "languages": [
      {
        "id": "dusk",
        "aliases": ["Dusk"],
        "extensions": [".dusk"],
        "filenames": ["Duskfile"],
        "configuration": "languages/dusk-config.json",
        "grammar": "languages/dusk-grammar.json"
      }
    ]
  }
}
```

| Field | Rules |
| --- | --- |
| `manifestVersion` | Must be `1`. |
| `publisher`, `name` | Lowercase letters, digits and hyphens, up to 64 characters each. Together they form the id `publisher.name`. |
| `version` | A semantic version, such as `1.2.0`. |
| `engines.wispcode` | A version range, such as `^0.1.0` or `>=0.1.0`. WispCode refuses extensions that do not match its version. |
| `displayName`, `description`, `license` | Optional. Up to 80, 500 and 64 characters. |
| `contributes` | At least one theme, snippet file or language. Up to 32 of each kind. Unknown contribution kinds are refused. |

### File rules

- Every listed path is relative to the extension folder, uses forward slashes, and ends in `.json`.
- Names cannot start with a dot or contain `..`, `\`, `:` or other characters that are not portable across Windows, macOS and Linux.
- Paths that resolve outside the folder, including through symbolic links, are refused.
- Each file is at most 1 MB, an extension holds at most 64 files and 8 MB in total, and every file is UTF-8 text.

## Themes

A theme file uses the same format as the files in your own themes folder (`"format": "wisp-theme"`, `"version": 1`). The quickest way to start one is **Preferences: New Theme from Current**, which writes a complete file you can edit and then copy into your extension.

Extension themes appear in the theme picker with the extension's name. To change one, open it in the theme editor; your edits are saved as a copy in your own themes folder.

## Snippets

A snippet file maps names to snippets:

```json
{
  "Log a value": {
    "prefix": ["log", "clg"],
    "body": ["console.log($1);", "$0"],
    "description": "console.log with the cursor inside"
  }
}
```

- `prefix` is a string or a list of strings, each up to 80 characters.
- `body` is a string or a list of lines. It uses snippet syntax: `$1`, `${1:default}` and `$0` for the final cursor position.
- The snippets appear in completions for the file's language, named by `language` in the manifest.

## Languages

A language contribution adds a new language id with its file extensions and file names.

- `configuration` (optional) names a file with `comments` (`lineComment`, `blockComment`), `brackets`, `autoClosingPairs` and `surroundingPairs`. Other fields are ignored.
- `grammar` (optional) names a [Monarch](https://microsoft.github.io/monaco-editor/monarch.html) grammar written as JSON, with regular expressions as strings:

```json
{
  "defaultToken": "",
  "tokenizer": {
    "root": [
      ["#.*$", "comment"],
      ["\\b(true|false)\\b", "keyword"],
      ["\\d+", "number"],
      ["\"[^\"]*\"", "string"]
    ]
  }
}
```

If the id is a language WispCode already knows (such as `json` or `rust`), only the file extensions and names are added; its grammar and configuration are not replaced.

Grammars, configurations and snippet files are read the first time a file needs them. Problems with them are shown under the extension in the Extensions view and in the **Extensions** output channel.

## Limits of this version

- Install from a folder only; there is no package archive or registry yet.
- Disabling or uninstalling a language removes its highlighting and snippets at once. Its file associations stay until WispCode restarts.
- Grammars run in the editor. A grammar with very slow regular expressions can make typing slow in files of that language; disable the extension if that happens.
