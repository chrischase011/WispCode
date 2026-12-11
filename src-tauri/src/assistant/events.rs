//! Turns each provider's JSON Lines output into one small event shape for the
//! frontend. Unknown lines are ignored, so newer CLI versions can add events.

use serde::Serialize;
use serde_json::Value;

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    input_tokens: Option<u64>,
    output_tokens: Option<u64>,
    cost_usd: Option<f64>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum AssistantEvent {
    /// The provider's id for this conversation, used to continue it.
    Session {
        id: String,
    },
    /// Streamed text of the reply being written.
    Delta {
        text: String,
    },
    /// A finished reply message; it replaces the deltas streamed before it.
    Message {
        text: String,
    },
    /// Something the assistant did or tried besides replying.
    Activity {
        label: String,
    },
    Done {
        usage: Usage,
    },
    Failed {
        message: String,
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

/// Claude Code `--output-format stream-json --verbose --include-partial-messages`.
pub fn claude(line: &Value) -> Vec<AssistantEvent> {
    match line.get("type").and_then(Value::as_str) {
        Some("system") if line.get("subtype").and_then(Value::as_str) == Some("init") => {
            text(line, "session_id")
                .map(|id| vec![AssistantEvent::Session { id }])
                .unwrap_or_default()
        }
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
            if !reply.is_empty() {
                events.push(AssistantEvent::Message {
                    text: reply.join("\n\n"),
                });
            }
            for tool in blocks.iter().filter(|b| b["type"] == "tool_use") {
                let name = text(tool, "name").unwrap_or_else(|| "a tool".into());
                events.push(AssistantEvent::Activity {
                    label: format!("Asked to use {name}, which is turned off."),
                });
            }
            events
        }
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
                    label: format!(
                        "Ran a command: {}",
                        text(item, "command").unwrap_or_default()
                    ),
                }],
                Some("file_change") => vec![AssistantEvent::Activity {
                    label: "Tried to change files, which is turned off.".into(),
                }],
                Some("error") => vec![AssistantEvent::Activity {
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

    #[test]
    fn reads_claude_stream() {
        assert_eq!(
            claude(&json!({"type": "system", "subtype": "init", "session_id": "abc"})),
            [AssistantEvent::Session { id: "abc".into() }]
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
                AssistantEvent::Activity {
                    label: "Asked to use Read, which is turned off.".into()
                }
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
