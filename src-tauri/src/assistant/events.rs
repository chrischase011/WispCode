//! Turns each provider's JSON Lines output into one small event shape for the
//! frontend. Unknown lines are ignored, so newer CLI versions can add events.

use std::collections::HashSet;
use std::path::Path;

use serde::Serialize;
use serde_json::Value;

use super::review::Proposal;

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    input_tokens: Option<u64>,
    output_tokens: Option<u64>,
    cost_usd: Option<f64>,
}

impl Usage {
    pub fn tokens(input_tokens: Option<u64>, output_tokens: Option<u64>) -> Self {
        Self {
            input_tokens,
            output_tokens,
            cost_usd: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum AssistantEvent {
    /// The provider's id for this conversation, used to continue it.
    Session {
        id: String,
    },
    /// The model answering, as the provider names it.
    Model {
        name: String,
    },
    /// Streamed text of the reply being written.
    Delta {
        text: String,
    },
    /// A finished reply message; it replaces the deltas streamed before it.
    Message {
        text: String,
    },
    /// Something the assistant did or tried besides replying. `agent` is the helper
    /// agent that did it, or None for the main conversation.
    Activity {
        label: String,
        agent: Option<String>,
    },
    /// Claude started a helper agent; its activities carry this id.
    Agent {
        id: String,
        label: String,
    },
    AgentDone {
        id: String,
        failed: bool,
    },
    Done {
        usage: Usage,
    },
    Failed {
        message: String,
    },
    /// A file change or command waiting for the person; answer with `assistant_decide`.
    Approval {
        id: u64,
        proposal: Proposal,
    },
}

impl AssistantEvent {
    pub fn is_final(&self) -> bool {
        matches!(self, Self::Done { .. } | Self::Failed { .. })
    }
}

fn text(value: &Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(Value::as_str)
        .map(str::to_owned)
        .filter(|s| !s.is_empty())
}

fn number(value: &Value, key: &str) -> Option<u64> {
    value.get(key).and_then(Value::as_u64)
}

/// What a Claude tool call did, in words. `folder` is set when it may read the folder.
fn claude_activity(tool: &Value, folder: Option<&Path>) -> String {
    let name = text(tool, "name").unwrap_or_else(|| "a tool".into());
    let Some(folder) = folder else {
        return format!("Asked to use {name}, which is turned off.");
    };
    let input = &tool["input"];
    match name.as_str() {
        "Read" => match text(input, "file_path") {
            Some(path) => format!("Read {}", relative(&path, folder)),
            None => "Read a file".into(),
        },
        "Edit" | "Write" => match text(input, "file_path") {
            Some(path) => format!("Proposed a change to {}", relative(&path, folder)),
            None => "Proposed a file change".into(),
        },
        "Bash" | "PowerShell" => match text(input, "command") {
            Some(command) => {
                let line: String = command
                    .lines()
                    .next()
                    .unwrap_or_default()
                    .chars()
                    .take(120)
                    .collect();
                format!("Asked to run {line}")
            }
            None => "Asked to run a command".into(),
        },
        "Glob" => match text(input, "pattern") {
            Some(pattern) => format!("Listed files matching {pattern}"),
            None => "Listed files".into(),
        },
        _ => format!("Asked to use {name}, which is turned off."),
    }
}

fn relative(path: &str, folder: &Path) -> String {
    Path::new(path)
        .strip_prefix(folder)
        .map(|p| p.to_string_lossy().replace('\\', "/"))
        .unwrap_or_else(|_| path.to_owned())
}

/// First line of a refused or failed tool call, kept short.
fn tool_problem(result: &Value) -> String {
    let content = &result["content"];
    let message = content.as_str().map(str::to_owned).or_else(|| {
        content
            .as_array()
            .and_then(|parts| parts.iter().find_map(|p| text(p, "text")))
    });
    let line = message
        .as_deref()
        .and_then(|m| m.lines().map(str::trim).find(|l| !l.is_empty()))
        .unwrap_or("A tool call was refused or failed.");
    let short: String = line.chars().take(160).collect();
    format!("Not allowed or failed: {short}")
}

/// An activity of the main conversation.
pub fn activity(label: String) -> AssistantEvent {
    AssistantEvent::Activity { label, agent: None }
}

fn agent_label(input: &Value) -> String {
    let kind = text(input, "subagent_type").unwrap_or_else(|| "general-purpose".into());
    match text(input, "description") {
        Some(description) => {
            let short: String = description.chars().take(120).collect();
            format!("{short} ({kind})")
        }
        None => format!("A {kind} agent"),
    }
}

/// Claude Code `--output-format stream-json --verbose --include-partial-messages`.
/// `agents` holds the ids of helper agents still running, across lines.
pub fn claude(
    line: &Value,
    folder: Option<&Path>,
    agents: &mut HashSet<String>,
) -> Vec<AssistantEvent> {
    // Lines from inside a helper agent name the Agent call that started it.
    let parent = text(line, "parent_tool_use_id");
    match line.get("type").and_then(Value::as_str) {
        Some("system") if line.get("subtype").and_then(Value::as_str) == Some("init") => {
            let session = text(line, "session_id").map(|id| AssistantEvent::Session { id });
            let model = text(line, "model").map(|name| AssistantEvent::Model { name });
            session.into_iter().chain(model).collect()
        }
        Some("stream_event") if parent.is_some() => Vec::new(),
        Some("stream_event") => {
            let event = &line["event"];
            let delta = &event["delta"];
            if event["type"] == "content_block_delta" && delta["type"] == "text_delta" {
                text(delta, "text")
                    .map(|text| vec![AssistantEvent::Delta { text }])
                    .unwrap_or_default()
            } else {
                Vec::new()
            }
        }
        Some("assistant") => {
            let blocks = line["message"]["content"]
                .as_array()
                .cloned()
                .unwrap_or_default();
            let mut events = Vec::new();
            let reply: Vec<String> = blocks
                .iter()
                .filter(|b| b["type"] == "text")
                .filter_map(|b| text(b, "text"))
                .collect();
            // A helper agent's own text is its working; the main reply reports the result.
            if !reply.is_empty() && parent.is_none() {
                events.push(AssistantEvent::Message {
                    text: reply.join("\n\n"),
                });
            }
            for tool in blocks.iter().filter(|b| b["type"] == "tool_use") {
                let name = tool["name"].as_str().unwrap_or_default();
                match (name, text(tool, "id"), folder) {
                    ("Agent" | "Task", Some(id), Some(_)) => {
                        agents.insert(id.clone());
                        events.push(AssistantEvent::Agent {
                            id,
                            label: agent_label(&tool["input"]),
                        });
                    }
                    _ => events.push(AssistantEvent::Activity {
                        label: claude_activity(tool, folder),
                        agent: parent.clone(),
                    }),
                }
            }
            events
        }
        Some("user") => line["message"]["content"]
            .as_array()
            .map(|blocks| {
                blocks
                    .iter()
                    .filter(|b| b["type"] == "tool_result")
                    .filter_map(|b| {
                        let failed = b["is_error"] == true;
                        let id = text(b, "tool_use_id").filter(|id| agents.remove(id));
                        match id {
                            Some(id) => Some(AssistantEvent::AgentDone { id, failed }),
                            None if failed => Some(AssistantEvent::Activity {
                                label: tool_problem(b),
                                agent: parent.clone(),
                            }),
                            None => None,
                        }
                    })
                    .collect()
            })
            .unwrap_or_default(),
        Some("result") => {
            let failed = line["is_error"].as_bool().unwrap_or(false)
                || line.get("subtype").and_then(Value::as_str) != Some("success");
            if failed {
                let message = text(line, "result")
                    .or_else(|| {
                        line["errors"].as_array().map(|errors| {
                            errors
                                .iter()
                                .filter_map(Value::as_str)
                                .collect::<Vec<_>>()
                                .join(" ")
                        })
                    })
                    .filter(|m| !m.is_empty())
                    .or_else(|| text(line, "subtype"))
                    .unwrap_or_else(|| "Claude Code reported an error.".into());
                vec![AssistantEvent::Failed { message }]
            } else {
                let usage = &line["usage"];
                vec![AssistantEvent::Done {
                    usage: Usage {
                        input_tokens: number(usage, "input_tokens"),
                        output_tokens: number(usage, "output_tokens"),
                        cost_usd: line["total_cost_usd"].as_f64(),
                    },
                }]
            }
        }
        _ => Vec::new(),
    }
}

/// Codex `exec --json`.
pub fn codex(line: &Value) -> Vec<AssistantEvent> {
    match line.get("type").and_then(Value::as_str) {
        Some("thread.started") => text(line, "thread_id")
            .map(|id| vec![AssistantEvent::Session { id }])
            .unwrap_or_default(),
        Some("item.completed") => {
            let item = &line["item"];
            match item.get("type").and_then(Value::as_str) {
                Some("agent_message") => text(item, "text")
                    .map(|text| vec![AssistantEvent::Message { text }])
                    .unwrap_or_default(),
                Some("command_execution") => vec![AssistantEvent::Activity {
                    agent: None,
                    label: format!(
                        "Ran a command: {}",
                        text(item, "command").unwrap_or_default()
                    ),
                }],
                Some("file_change") => vec![AssistantEvent::Activity {
                    agent: None,
                    label: "Tried to change files, which is turned off.".into(),
                }],
                Some("error") => vec![AssistantEvent::Activity {
                    agent: None,
                    label: text(item, "message")
                        .unwrap_or_else(|| "Codex reported a problem.".into()),
                }],
                _ => Vec::new(),
            }
        }
        Some("turn.completed") => {
            let usage = &line["usage"];
            vec![AssistantEvent::Done {
                usage: Usage {
                    input_tokens: number(usage, "input_tokens"),
                    output_tokens: number(usage, "output_tokens"),
                    cost_usd: None,
                },
            }]
        }
        Some("turn.failed") => vec![AssistantEvent::Failed {
            message: text(&line["error"], "message").unwrap_or_else(|| "The turn failed.".into()),
        }],
        Some("error") => vec![AssistantEvent::Failed {
            message: text(line, "message").unwrap_or_else(|| "Codex reported an error.".into()),
        }],
        _ => Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn claude(line: &Value) -> Vec<AssistantEvent> {
        super::claude(line, None, &mut HashSet::new())
    }

    fn act(label: &str, agent: Option<&str>) -> AssistantEvent {
        AssistantEvent::Activity {
            label: label.into(),
            agent: agent.map(str::to_owned),
        }
    }

    #[test]
    fn describes_folder_reads() {
        let folder = if cfg!(windows) {
            Path::new(r"C:\work\app")
        } else {
            Path::new("/work/app")
        };
        let file = if cfg!(windows) {
            r"C:\work\app\src\main.ts"
        } else {
            "/work/app/src/main.ts"
        };
        let line = json!({"type": "assistant", "message": {"content": [
            {"type": "tool_use", "name": "Read", "input": {"file_path": file}},
            {"type": "tool_use", "name": "Glob", "input": {"pattern": "apps/api/**/*.ts"}},
            {"type": "tool_use", "name": "Bash", "input": {"command": "ls\nrm x"}},
            {"type": "tool_use", "name": "WebFetch", "input": {}}
        ]}});
        assert_eq!(
            super::claude(&line, Some(folder), &mut HashSet::new()),
            [
                act("Read src/main.ts", None),
                act("Listed files matching apps/api/**/*.ts", None),
                act("Asked to run ls", None),
                act("Asked to use WebFetch, which is turned off.", None),
            ]
        );
        let refused = json!({"type": "user", "message": {"content": [
            {"type": "tool_result", "is_error": true, "content": "Permission to read .env has been denied.\nmore"},
            {"type": "tool_result", "content": "file text"}
        ]}});
        assert_eq!(
            super::claude(&refused, Some(folder), &mut HashSet::new()),
            [act(
                "Not allowed or failed: Permission to read .env has been denied.",
                None
            )]
        );
    }

    #[test]
    fn follows_helper_agents() {
        let folder = Path::new("/work/app");
        let mut agents = HashSet::new();
        let mut parse = |line: Value| super::claude(&line, Some(folder), &mut agents);
        assert_eq!(
            parse(
                json!({"type": "assistant", "parent_tool_use_id": null, "message": {"content": [
                    {"type": "tool_use", "id": "t1", "name": "Agent", "input": {"description": "Find usages", "subagent_type": "Explore", "prompt": "…"}}
                ]}})
            ),
            [AssistantEvent::Agent {
                id: "t1".into(),
                label: "Find usages (Explore)".into()
            }]
        );
        assert!(parse(json!({"type": "stream_event", "parent_tool_use_id": "t1", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "x"}}})).is_empty());
        assert_eq!(
            parse(
                json!({"type": "assistant", "parent_tool_use_id": "t1", "message": {"content": [
                    {"type": "text", "text": "Looking"},
                    {"type": "tool_use", "id": "t2", "name": "Glob", "input": {"pattern": "**/*.ts"}}
                ]}})
            ),
            [act("Listed files matching **/*.ts", Some("t1"))]
        );
        assert_eq!(
            parse(
                json!({"type": "user", "parent_tool_use_id": "t1", "message": {"content": [
                    {"type": "tool_result", "tool_use_id": "t2", "is_error": true, "content": "Grep is turned off"}
                ]}})
            ),
            [act("Not allowed or failed: Grep is turned off", Some("t1"))]
        );
        assert_eq!(
            parse(
                json!({"type": "user", "parent_tool_use_id": null, "message": {"content": [
                    {"type": "tool_result", "tool_use_id": "t1", "content": "Found 3"}
                ]}})
            ),
            [AssistantEvent::AgentDone {
                id: "t1".into(),
                failed: false
            }]
        );
        assert!(agents.is_empty());
    }

    #[test]
    fn reads_claude_stream() {
        assert_eq!(
            claude(&json!({"type": "system", "subtype": "init", "session_id": "abc"})),
            [AssistantEvent::Session { id: "abc".into() }]
        );
        assert_eq!(
            claude(
                &json!({"type": "system", "subtype": "init", "session_id": "abc", "model": "claude-opus-5-5"})
            ),
            [
                AssistantEvent::Session { id: "abc".into() },
                AssistantEvent::Model {
                    name: "claude-opus-5-5".into()
                }
            ]
        );
        assert_eq!(
            claude(
                &json!({"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "text_delta", "text": "Hel"}}})
            ),
            [AssistantEvent::Delta { text: "Hel".into() }]
        );
        assert!(claude(&json!({"type": "stream_event", "event": {"type": "content_block_delta", "delta": {"type": "thinking_delta", "thinking": "x"}}})).is_empty());
        assert_eq!(
            claude(&json!({"type": "assistant", "message": {"content": [
                {"type": "text", "text": "Hello"},
                {"type": "tool_use", "name": "Read"}
            ]}})),
            [
                AssistantEvent::Message {
                    text: "Hello".into()
                },
                act("Asked to use Read, which is turned off.", None)
            ]
        );
        assert_eq!(
            claude(
                &json!({"type": "result", "subtype": "success", "is_error": false, "total_cost_usd": 0.25, "usage": {"input_tokens": 10, "output_tokens": 4}})
            ),
            [AssistantEvent::Done {
                usage: Usage {
                    input_tokens: Some(10),
                    output_tokens: Some(4),
                    cost_usd: Some(0.25)
                }
            }]
        );
        assert_eq!(
            claude(
                &json!({"type": "result", "subtype": "success", "is_error": true, "result": "Invalid API key"})
            ),
            [AssistantEvent::Failed {
                message: "Invalid API key".into()
            }]
        );
        assert!(claude(&json!({"type": "system", "subtype": "api_retry"})).is_empty());
    }

    #[test]
    fn reads_codex_stream() {
        assert_eq!(
            codex(&json!({"type": "thread.started", "thread_id": "t-1"})),
            [AssistantEvent::Session { id: "t-1".into() }]
        );
        assert_eq!(
            codex(
                &json!({"type": "item.completed", "item": {"id": "item_1", "type": "agent_message", "text": "Done."}})
            ),
            [AssistantEvent::Message {
                text: "Done.".into()
            }]
        );
        assert!(codex(
            &json!({"type": "item.completed", "item": {"type": "reasoning", "text": "…"}})
        )
        .is_empty());
        assert_eq!(
            codex(
                &json!({"type": "turn.completed", "usage": {"input_tokens": 7, "cached_input_tokens": 2, "output_tokens": 3}})
            ),
            [AssistantEvent::Done {
                usage: Usage {
                    input_tokens: Some(7),
                    output_tokens: Some(3),
                    cost_usd: None
                }
            }]
        );
        assert_eq!(
            codex(&json!({"type": "turn.failed", "error": {"message": "quota"}})),
            [AssistantEvent::Failed {
                message: "quota".into()
            }]
        );
    }
}
