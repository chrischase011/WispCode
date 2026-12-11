//! Codex through `codex app-server`, its documented JSON-RPC interface over standard
//! input and output. Used when Codex may change the folder: it runs in its
//! workspace-write sandbox with the `untrusted` approval policy, and every file
//! change and command it asks for is put to the person.
//!
//! Not yet exercised against a real Codex installation; the message shapes follow
//! the app-server protocol documentation.

use std::collections::HashMap;
use std::path::PathBuf;

use serde_json::{json, Value};

use super::events::{AssistantEvent, Usage};
use super::review::{current_text, relative_in, ProposedFile, Snapshot};

const INITIALIZE: u64 = 1;
const THREAD: u64 = 2;
const TURN: u64 = 3;

/// What the driver should do after a message from Codex.
#[derive(Debug, PartialEq)]
pub enum Action {
    Send(Value),
    Emit(AssistantEvent),
    /// Put file changes to the person; answer request `request` with the decision.
    AskFiles {
        request: Value,
        item: String,
        files: Vec<ProposedFile>,
        snapshots: Vec<Snapshot>,
        risky: bool,
    },
    AskCommand {
        request: Value,
        command: String,
        reason: Option<String>,
        risky: bool,
    },
    /// The file change `item` was written.
    Applied(String),
    Finish,
}

pub struct Session {
    root: PathBuf,
    thread: Option<String>,
    model: Option<String>,
    prompt: String,
    /// Proposed changes by item id, as announced before their approval request.
    changes: HashMap<String, Value>,
    usage: Usage,
}

pub fn decision(request: &Value, accept: bool) -> Value {
    json!({ "id": request, "result": { "decision": if accept { "accept" } else { "decline" } } })
}

fn text(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(Value::as_str).map(str::to_owned)
}

fn message_of(value: &Value) -> String {
    text(value, "message").unwrap_or_else(|| "Codex reported an error.".into())
}

impl Session {
    pub fn new(
        root: PathBuf,
        thread: Option<String>,
        model: Option<String>,
        prompt: String,
    ) -> Self {
        Self {
            root,
            thread,
            model,
            prompt,
            changes: HashMap::new(),
            usage: Usage::default(),
        }
    }

    pub fn initialize(&self) -> Value {
        json!({
            "id": INITIALIZE,
            "method": "initialize",
            "params": { "clientInfo": { "name": "wispcode", "title": "WispCode", "version": env!("CARGO_PKG_VERSION") } }
        })
    }

    fn open_thread(&self) -> Value {
        let mut params = json!({
            "cwd": self.root,
            "approvalPolicy": "untrusted",
            "sandbox": "workspace-write",
        });
        if let Some(model) = &self.model {
            params["model"] = json!(model);
        }
        match &self.thread {
            Some(id) => {
                params["threadId"] = json!(id);
                json!({ "id": THREAD, "method": "thread/resume", "params": params })
            }
            None => json!({ "id": THREAD, "method": "thread/start", "params": params }),
        }
    }

    fn start_turn(&self, thread: &str) -> Value {
        json!({
            "id": TURN,
            "method": "turn/start",
            "params": { "threadId": thread, "input": [{ "type": "text", "text": self.prompt }] }
        })
    }

    pub fn on_message(&mut self, message: &Value) -> Vec<Action> {
        match (
            message.get("method").and_then(Value::as_str),
            message.get("id"),
        ) {
            (Some(method), Some(id)) => self.on_request(method, id, &message["params"]),
            (Some(method), None) => self.on_notification(method, &message["params"]),
            (None, Some(id)) => self.on_response(id.as_u64(), message),
            (None, None) => Vec::new(),
        }
    }

    fn on_response(&mut self, id: Option<u64>, message: &Value) -> Vec<Action> {
        if let Some(error) = message.get("error") {
            return vec![
                Action::Emit(AssistantEvent::Failed {
                    message: message_of(error),
                }),
                Action::Finish,
            ];
        }
        let result = &message["result"];
        match id {
            Some(INITIALIZE) => vec![
                Action::Send(json!({ "method": "initialized" })),
                Action::Send(self.open_thread()),
            ],
            Some(THREAD) => {
                let Some(thread) = text(&result["thread"], "id") else {
                    return vec![
                        Action::Emit(AssistantEvent::Failed {
                            message: "Codex did not start a conversation.".into(),
                        }),
                        Action::Finish,
                    ];
                };
                let mut actions =
                    vec![Action::Emit(AssistantEvent::Session { id: thread.clone() })];
                if let Some(name) = text(result, "model") {
                    actions.push(Action::Emit(AssistantEvent::Model { name }));
                }
                actions.push(Action::Send(self.start_turn(&thread)));
                self.thread = Some(thread);
                actions
            }
            _ => Vec::new(),
        }
    }

    fn on_request(&mut self, method: &str, id: &Value, params: &Value) -> Vec<Action> {
        match method {
            "item/fileChange/requestApproval" => {
                let item = text(params, "itemId").unwrap_or_default();
                let changes = self.changes.get(&item).cloned().unwrap_or(Value::Null);
                let (files, snapshots, unreadable) = self.proposed(&changes);
                vec![Action::AskFiles {
                    request: id.clone(),
                    item,
                    risky: unreadable || files.is_empty(),
                    files,
                    snapshots,
                }]
            }
            "item/commandExecution/requestApproval" => {
                let command =
                    text(params, "command").unwrap_or_else(|| "(command not shown)".into());
                let extra = |key: &str| params.get(key).is_some_and(|v| !v.is_null());
                let risky = extra("networkApprovalContext")
                    || extra("additionalPermissions")
                    || extra("proposedNetworkPolicyAmendments");
                vec![Action::AskCommand {
                    request: id.clone(),
                    command,
                    reason: text(params, "reason"),
                    risky,
                }]
            }
            _ => vec![Action::Send(json!({
                "id": id,
                "error": { "code": -32601, "message": "WispCode does not support this request." }
            }))],
        }
    }

    /// Files a change item touches, as proposals and snapshots for undo.
    fn proposed(&self, changes: &Value) -> (Vec<ProposedFile>, Vec<Snapshot>, bool) {
        let mut files = Vec::new();
        let mut snapshots = Vec::new();
        let mut unreadable = false;
        for change in changes.as_array().into_iter().flatten() {
            let raw = text(change, "path").unwrap_or_default();
            let patch = text(change, "diff");
            let Some((full, path)) = relative_in(&self.root, &raw) else {
                unreadable = true;
                files.push(ProposedFile {
                    path: raw,
                    before: None,
                    after: None,
                    patch,
                });
                continue;
            };
            let (before, bom) = match current_text(&full) {
                Ok(Some((text, bom))) => (Some(text), bom),
                Ok(None) => (None, false),
                Err(_) => {
                    unreadable = true;
                    (None, false)
                }
            };
            files.push(ProposedFile {
                path: path.clone(),
                before: before.clone(),
                after: None,
                patch,
            });
            snapshots.push(Snapshot {
                path,
                before,
                bom,
                after: None,
            });
        }
        (files, snapshots, unreadable)
    }

    fn on_notification(&mut self, method: &str, params: &Value) -> Vec<Action> {
        match method {
            "item/agentMessage/delta" => text(params, "delta")
                .map(|text| vec![Action::Emit(AssistantEvent::Delta { text })])
                .unwrap_or_default(),
            "item/started" | "item/completed" => {
                self.on_item(method == "item/completed", &params["item"])
            }
            "item/fileChange/patchUpdated" => {
                if let Some(item) = text(params, "itemId") {
                    self.changes.insert(item, params["changes"].clone());
                }
                Vec::new()
            }
            "thread/tokenUsage/updated" => {
                let usage = &params["tokenUsage"];
                let counts = if usage["last"].is_object() {
                    &usage["last"]
                } else {
                    &usage["total"]
                };
                self.usage = Usage::tokens(
                    counts["inputTokens"].as_u64(),
                    counts["outputTokens"].as_u64(),
                );
                Vec::new()
            }
            "turn/completed" => {
                let turn = &params["turn"];
                let event = match turn["status"].as_str() {
                    Some("failed") => AssistantEvent::Failed {
                        message: message_of(&turn["error"]),
                    },
                    Some("interrupted") => AssistantEvent::Failed {
                        message: "Codex stopped before finishing.".into(),
                    },
                    _ => AssistantEvent::Done {
                        usage: self.usage.clone(),
                    },
                };
                vec![Action::Emit(event), Action::Finish]
            }
            "error" if params["willRetry"] != true => {
                vec![Action::Emit(AssistantEvent::Activity {
                    label: message_of(&params["error"]),
                })]
            }
            _ => Vec::new(),
        }
    }

    fn on_item(&mut self, completed: bool, item: &Value) -> Vec<Action> {
        let id = text(item, "id").unwrap_or_default();
        match item["type"].as_str() {
            Some("fileChange") => {
                self.changes.insert(id.clone(), item["changes"].clone());
                if completed && item["status"] == "completed" {
                    vec![Action::Applied(id)]
                } else {
                    Vec::new()
                }
            }
            Some("agentMessage") if completed => text(item, "text")
                .map(|text| vec![Action::Emit(AssistantEvent::Message { text })])
                .unwrap_or_default(),
            Some("commandExecution") if completed => {
                let command = text(item, "command").unwrap_or_default();
                let label = match item["exitCode"].as_i64() {
                    Some(0) | None => format!("Ran {command}"),
                    Some(code) => format!("Ran {command} (exit code {code})"),
                };
                vec![Action::Emit(AssistantEvent::Activity { label })]
            }
            _ => Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::Path;

    fn session(root: &Path) -> Session {
        Session::new(
            root.to_path_buf(),
            None,
            Some("gpt-x".into()),
            "Fix it".into(),
        )
    }

    #[test]
    fn starts_a_thread_then_a_turn() {
        let mut s = session(Path::new("/work"));
        assert_eq!(s.initialize()["method"], "initialize");
        let after_init = s.on_message(&json!({"id": 1, "result": {}}));
        assert_eq!(
            after_init[0],
            Action::Send(json!({"method": "initialized"}))
        );
        let Action::Send(open) = &after_init[1] else {
            panic!()
        };
        assert_eq!(open["method"], "thread/start");
        assert_eq!(open["params"]["approvalPolicy"], "untrusted");
        assert_eq!(open["params"]["sandbox"], "workspace-write");
        assert_eq!(open["params"]["model"], "gpt-x");

        let started = s
            .on_message(&json!({"id": 2, "result": {"thread": {"id": "thr_1"}, "model": "gpt-x"}}));
        assert_eq!(
            started[0],
            Action::Emit(AssistantEvent::Session { id: "thr_1".into() })
        );
        assert_eq!(
            started[1],
            Action::Emit(AssistantEvent::Model {
                name: "gpt-x".into()
            })
        );
        let Action::Send(turn) = &started[2] else {
            panic!()
        };
        assert_eq!(turn["params"]["threadId"], "thr_1");
        assert_eq!(turn["params"]["input"][0]["text"], "Fix it");
    }

    #[test]
    fn resumes_an_existing_thread() {
        let mut s = Session::new(
            PathBuf::from("/work"),
            Some("thr_9".into()),
            None,
            "x".into(),
        );
        let actions = s.on_message(&json!({"id": 1, "result": {}}));
        let Action::Send(open) = &actions[1] else {
            panic!()
        };
        assert_eq!(open["method"], "thread/resume");
        assert_eq!(open["params"]["threadId"], "thr_9");
    }

    #[test]
    fn streams_text_and_finishes() {
        let mut s = session(Path::new("/work"));
        assert_eq!(
            s.on_message(&json!({"method": "item/agentMessage/delta", "params": {"delta": "Hi"}})),
            [Action::Emit(AssistantEvent::Delta { text: "Hi".into() })]
        );
        s.on_message(&json!({"method": "thread/tokenUsage/updated", "params": {"tokenUsage": {"last": {"inputTokens": 5, "outputTokens": 2}}}}));
        let done = s.on_message(&json!({"method": "turn/completed", "params": {"turn": {"id": "t", "status": "completed"}}}));
        assert_eq!(
            done[0],
            Action::Emit(AssistantEvent::Done {
                usage: Usage::tokens(Some(5), Some(2))
            })
        );
        assert_eq!(done[1], Action::Finish);
        let failed = s.on_message(&json!({"id": 3, "error": {"message": "bad model"}}));
        assert_eq!(
            failed[0],
            Action::Emit(AssistantEvent::Failed {
                message: "bad model".into()
            })
        );
    }

    #[test]
    fn asks_for_file_changes_and_commands() {
        let dir = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(dir.path()).unwrap();
        fs::write(root.join("a.txt"), "old\n").unwrap();
        let mut s = session(&root);
        let path = root.join("a.txt").to_string_lossy().into_owned();
        s.on_message(&json!({"method": "item/started", "params": {"item": {"type": "fileChange", "id": "it1", "status": "inProgress", "changes": [{"path": path, "kind": {"type": "update"}, "diff": "@@ -1 +1 @@\n-old\n+new\n"}]}}}));
        let asked = s.on_message(&json!({"id": 40, "method": "item/fileChange/requestApproval", "params": {"itemId": "it1", "threadId": "t", "turnId": "u", "startedAtMs": 1}}));
        let Action::AskFiles {
            request,
            item,
            files,
            risky,
            snapshots,
        } = &asked[0]
        else {
            panic!()
        };
        assert_eq!((request, item.as_str(), *risky), (&json!(40), "it1", false));
        assert_eq!(files[0].path, "a.txt");
        assert_eq!(files[0].before.as_deref(), Some("old\n"));
        assert_eq!(snapshots.len(), 1);
        assert_eq!(
            decision(request, true),
            json!({"id": 40, "result": {"decision": "accept"}})
        );

        let unknown = s.on_message(&json!({"id": 41, "method": "item/fileChange/requestApproval", "params": {"itemId": "nope"}}));
        assert!(matches!(&unknown[0], Action::AskFiles { risky: true, .. }));

        let command = s.on_message(&json!({"id": 42, "method": "item/commandExecution/requestApproval", "params": {"itemId": "c", "command": "npm test", "networkApprovalContext": {"host": "x"}}}));
        assert!(
            matches!(&command[0], Action::AskCommand { risky: true, command, .. } if command == "npm test")
        );

        let applied = s.on_message(&json!({"method": "item/completed", "params": {"item": {"type": "fileChange", "id": "it1", "status": "completed", "changes": []}}}));
        assert_eq!(applied, [Action::Applied("it1".into())]);

        let other =
            s.on_message(&json!({"id": 43, "method": "item/tool/requestUserInput", "params": {}}));
        assert!(matches!(&other[0], Action::Send(v) if v["error"]["code"] == -32601));
    }
}
