# Assistant

WispCode can talk to Claude Code or the Codex CLI in a pane beside the editor. The assistant is optional. Nothing starts until you send a message, and **Settings › Assistant** turns it off.

WispCode runs the CLI you installed and signed in to. It never sees your sign-in, and it sends nothing to a provider until you send a message.

## Folder access

The access menu under the message box sets what the assistant may use from the open folder. The choice is fixed for the chat. Start a new chat to change it. Opening another folder resets it to **Attached files only**. Folder access needs a trusted folder.

| Level | Claude | Codex | What it allows |
| --- | --- | --- | --- |
| Attached files only | Yes | Yes | The assistant sees only your message and the files or selections you attach. |
| Read this folder | Yes | No | Claude can list and read files in the folder. It cannot change files or run commands. |
| Read and edit this folder | Yes | Yes | The assistant can propose changes and ask to run commands. Nothing is written or run until you accept it. |

Codex reads files only by running commands, so it has no read-only level.

At every level, Claude's file tools are blocked from reading or editing files that often hold secrets, such as `.env` files, private keys and credential files. A command can still read them, so check each command before you accept it.

## Helper agents

With **Read this folder** or **Read and edit this folder**, Claude can start helper agents for part of a task, such as a broad search. Each one shows in the chat with its steps folded under it.

- Only Claude Code's built-in general-purpose, Explore and Plan agents can start. Custom agents from `.claude/agents` folders are refused, because they can bring their own tools, hooks and servers.
- Helper agents run in the foreground. Background agents are refused.
- A helper agent has the same tools and limits as the chat, and its changes and commands are reviewed the same way.
- Codex has no helper agents in WispCode.

## Reviewing changes

With **Read and edit this folder**, each proposed change appears in the chat as a diff:

- **Accept** writes the change. **Reject** tells the assistant it was declined.
- **Accept All** accepts every waiting change in the reply.
- **Undo** restores the file as it was, or moves a new file to the trash. Undo is refused if the file has changed since.
- You cannot accept a change to a file with unsaved edits. Save or revert the file first.
- A change that is still waiting when the reply ends, or after 30 minutes, expires and is not written.

The assistant can also ask to run a command. The request shows the command, and the command runs only after you accept it. Background commands are refused.

The reply keeps its order: text, steps and changes appear as they happened, so the final answer comes after the last step. Steps such as files read and commands run without asking are folded into one line, which you can expand.

## Auto-approve

**Accept changes without asking** accepts changes as they arrive, after you confirm. It lasts for the current chat only. It never accepts:

- a change to a file with unsaved edits
- a Claude command, because Claude Code runs commands without a sandbox
- a Codex command that asks for network access or extra permissions

Commands have two options of their own, also for the current chat only:

- **Accept and Allow** on a command card runs that command and every later command that starts with the same program and subcommand, such as `pnpm test` or `git status`. The button appears only for a single plain command. Commands with `;`, `&`, `|`, `>`, `<` or `$(` never match a rule, and programs that run any string they are given, such as `bash`, `powershell` or `cmd`, get no rule. Allowed rules are listed under the message box, and you can remove them there.
- **Also run commands without asking** runs every command without asking, after a separate warning. Claude Code runs commands with your full permissions and no sandbox, so turn this on only for a project and a task you trust.

## Limits

- Codex folder access is experimental. It follows the documented Codex app-server protocol but has not been tested widely.
- Diffs show in the chat only. There is no side-by-side view yet.
