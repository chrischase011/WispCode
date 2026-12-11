//! Claude Code asks before each file change through a PreToolUse HTTP hook. This is
//! the endpoint: it listens on the loopback interface only, accepts a request only
//! with the token of a running message, and answers once the person has decided.

use std::collections::hash_map::RandomState;
use std::collections::HashMap;
use std::hash::{BuildHasher, Hasher};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use tauri::ipc::Channel;

use super::events::AssistantEvent;
use super::review::{claude_change, Proposal, Reviews};
use crate::error::{AppError, AppResult};

const MAX_HEADER_BYTES: usize = 16 * 1024;
const MAX_BODY_BYTES: usize = 8 * 1024 * 1024;
pub const PATH: &str = "/pre-tool-use";
pub const TOKEN_VAR: &str = "WISPCODE_HOOK_TOKEN";

#[derive(Clone)]
pub struct HookRun {
    pub run: u64,
    pub root: PathBuf,
    pub events: Channel<AssistantEvent>,
}

type Runs = Arc<Mutex<HashMap<String, HookRun>>>;

pub struct HookServer {
    port: OnceLock<u16>,
    runs: Runs,
}

impl Default for HookServer {
    fn default() -> Self {
        Self {
            port: OnceLock::new(),
            runs: Arc::new(Mutex::new(HashMap::new())),
        }
    }
}

/// 128 bits from the standard library's randomly keyed hasher.
pub fn new_token() -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let part = |salt: u64| {
        let mut hasher = RandomState::new().build_hasher();
        hasher.write_u128(now);
        hasher.write_u64(salt);
        hasher.finish()
    };
    format!("{:016x}{:016x}", part(1), part(2))
}

impl HookServer {
    /// Starts listening on first use and returns the port.
    pub fn start(&self, reviews: Arc<Reviews>) -> AppResult<u16> {
        if let Some(port) = self.port.get() {
            return Ok(*port);
        }
        let listener =
            TcpListener::bind(("127.0.0.1", 0)).map_err(|_| AppError::AssistantFailed)?;
        let port = listener.local_addr()?.port();
        let runs = Arc::clone(&self.runs);
        thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let runs = Arc::clone(&runs);
                let reviews = Arc::clone(&reviews);
                thread::spawn(move || handle(stream, &runs, &reviews));
            }
        });
        Ok(*self.port.get_or_init(|| port))
    }

    pub fn register(&self, token: String, run: HookRun) {
        if let Ok(mut runs) = self.runs.lock() {
            runs.insert(token, run);
        }
    }

    pub fn unregister(&self, token: &str) {
        if let Ok(mut runs) = self.runs.lock() {
            runs.remove(token);
        }
    }
}

/// The `--settings` JSON that sends file changes and commands to this server. The token
/// is read from the environment, so it never appears on a command line.
const MATCHER: &str = "Edit|Write|Bash|PowerShell";

pub fn settings(port: u16) -> String {
    json!({
        "hooks": {
            "PreToolUse": [{
                "matcher": MATCHER,
                "hooks": [{
                    "type": "http",
                    "url": format!("http://127.0.0.1:{port}{PATH}"),
                    "timeout": super::review::DECISION_TIMEOUT.as_secs(),
                    "headers": { "Authorization": format!("Bearer ${TOKEN_VAR}") },
                    "allowedEnvVars": [TOKEN_VAR],
                    "onFailure": "block"
                }]
            }]
        }
    })
    .to_string()
}

struct Request {
    method: String,
    path: String,
    token: Option<String>,
    body: Vec<u8>,
}

fn read_request(stream: &TcpStream) -> Option<Request> {
    let mut reader = BufReader::new(stream.take((MAX_HEADER_BYTES + MAX_BODY_BYTES) as u64));
    let mut line = String::new();
    reader.read_line(&mut line).ok()?;
    let mut parts = line.split_whitespace();
    let method = parts.next()?.to_owned();
    let path = parts.next()?.to_owned();
    let mut length = 0usize;
    let mut chunked = false;
    let mut token = None;
    let mut header_bytes = line.len();
    loop {
        line.clear();
        header_bytes += reader.read_line(&mut line).ok()?;
        if header_bytes > MAX_HEADER_BYTES {
            return None;
        }
        let trimmed = line.trim_end();
        if trimmed.is_empty() {
            break;
        }
        let (name, value) = trimmed.split_once(':')?;
        let value = value.trim();
        match name.trim().to_ascii_lowercase().as_str() {
            "content-length" => length = value.parse().ok()?,
            "transfer-encoding" => chunked = value.eq_ignore_ascii_case("chunked"),
            "authorization" => token = value.strip_prefix("Bearer ").map(str::to_owned),
            _ => {}
        }
    }
    let body = if chunked {
        read_chunked(&mut reader)?
    } else {
        if length > MAX_BODY_BYTES {
            return None;
        }
        let mut body = vec![0; length];
        reader.read_exact(&mut body).ok()?;
        body
    };
    Some(Request {
        method,
        path,
        token,
        body,
    })
}

fn read_chunked(reader: &mut impl BufRead) -> Option<Vec<u8>> {
    let mut body = Vec::new();
    loop {
        let mut size = String::new();
        reader.read_line(&mut size).ok()?;
        let size = usize::from_str_radix(size.trim().split(';').next()?, 16).ok()?;
        if size == 0 {
            return Some(body);
        }
        if body.len() + size > MAX_BODY_BYTES {
            return None;
        }
        let start = body.len();
        body.resize(start + size, 0);
        reader.read_exact(&mut body[start..]).ok()?;
        let mut end = [0u8; 2];
        reader.read_exact(&mut end).ok()?;
    }
}

fn respond(mut stream: &TcpStream, status: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

fn decision(allow: bool, reason: &str) -> String {
    json!({
        "hookSpecificOutput": {
            "hookEventName": "PreToolUse",
            "permissionDecision": if allow { "allow" } else { "deny" },
            "permissionDecisionReason": reason,
        }
    })
    .to_string()
}

/// Claude Code runs commands without a sandbox on every platform WispCode sets up, so each one always asks.
fn claude_command(input: &Value) -> Result<Proposal, String> {
    if input["run_in_background"].as_bool().unwrap_or(false) {
        return Err(
            "Background commands are not allowed in WispCode. Run it in the foreground.".into(),
        );
    }
    let command = input["command"]
        .as_str()
        .map(str::trim)
        .filter(|c| !c.is_empty())
        .ok_or("The command is missing.")?;
    if command.len() > MAX_COMMAND_BYTES {
        return Err("The command is too long to review in WispCode.".into());
    }
    let reason = input["description"]
        .as_str()
        .map(str::trim)
        .filter(|d| !d.is_empty())
        .map(str::to_owned);
    Ok(Proposal::Command {
        command: command.to_owned(),
        reason,
        risky: true,
    })
}

const MAX_COMMAND_BYTES: usize = 16 * 1024;

fn handle(stream: TcpStream, runs: &Runs, reviews: &Reviews) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(10)));
    let Some(request) = read_request(&stream) else {
        respond(&stream, "400 Bad Request", "{}");
        return;
    };
    if request.method != "POST" || request.path != PATH {
        respond(&stream, "404 Not Found", "{}");
        return;
    }
    let run = request
        .token
        .and_then(|t| runs.lock().ok().and_then(|r| r.get(&t).cloned()));
    // No answer at all: the hook fails, and onFailure "block" stops the call.
    let Some(run) = run else {
        respond(&stream, "401 Unauthorized", "{}");
        return;
    };
    let Ok(body) = serde_json::from_slice::<Value>(&request.body) else {
        respond(
            &stream,
            "200 OK",
            &decision(false, "WispCode could not read the request."),
        );
        return;
    };
    let tool = body["tool_name"].as_str().unwrap_or_default();
    let input = &body["tool_input"];
    let (snapshots, proposal) = if matches!(tool, "Bash" | "PowerShell") {
        match claude_command(input) {
            Ok(proposal) => (Vec::new(), proposal),
            Err(reason) => {
                respond(&stream, "200 OK", &decision(false, &reason));
                return;
            }
        }
    } else {
        match claude_change(&run.root, tool, input) {
            Ok((file, snapshot)) => (
                vec![snapshot],
                Proposal::Files {
                    files: vec![file],
                    risky: false,
                },
            ),
            Err(reason) => {
                respond(&stream, "200 OK", &decision(false, &reason));
                return;
            }
        }
    };
    let (id, answer) = reviews.ask(run.run, snapshots);
    let _ = run.events.send(AssistantEvent::Approval { id, proposal });
    let accepted = reviews.wait(id, &answer);
    let reply = if accepted {
        decision(true, "The person accepted this in WispCode.")
    } else {
        decision(
            false,
            "The person rejected this in WispCode. Do not retry it unchanged.",
        )
    };
    respond(&stream, "200 OK", &reply);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn reads_chunked_bodies() {
        let mut input = Cursor::new(b"5\r\nhello\r\n6\r\n world\r\n0\r\n\r\n".to_vec());
        assert_eq!(read_chunked(&mut input).unwrap(), b"hello world");
    }

    #[test]
    fn commands_always_ask_and_never_run_in_the_background() {
        let proposal =
            claude_command(&json!({ "command": " cargo test ", "description": "Run tests" }))
                .unwrap();
        assert_eq!(
            proposal,
            Proposal::Command {
                command: "cargo test".into(),
                reason: Some("Run tests".into()),
                risky: true,
            }
        );
        assert!(
            claude_command(&json!({ "command": "npm run dev", "run_in_background": true }))
                .is_err()
        );
        assert!(claude_command(&json!({ "command": "  " })).is_err());
    }

    #[test]
    fn makes_distinct_tokens() {
        let a = new_token();
        assert_eq!(a.len(), 32);
        assert_ne!(a, new_token());
    }

    #[test]
    fn hook_settings_keep_the_token_out_of_the_url() {
        let settings: Value = serde_json::from_str(&settings(4321)).unwrap();
        let hook = &settings["hooks"]["PreToolUse"][0];
        assert_eq!(hook["matcher"], "Edit|Write|Bash|PowerShell");
        assert_eq!(
            hook["hooks"][0]["url"],
            "http://127.0.0.1:4321/pre-tool-use"
        );
        assert_eq!(hook["hooks"][0]["onFailure"], "block");
        assert_eq!(
            hook["hooks"][0]["headers"]["Authorization"],
            "Bearer $WISPCODE_HOOK_TOKEN"
        );
    }

    #[test]
    fn answers_only_with_a_known_token() {
        let reviews = Arc::new(Reviews::default());
        let server = HookServer::default();
        let port = server.start(Arc::clone(&reviews)).unwrap();
        let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
        let body = r#"{"tool_name":"Write","tool_input":{"file_path":"a.txt","content":"x"}}"#;
        write!(
            stream,
            "POST {PATH} HTTP/1.1\r\nAuthorization: Bearer nope\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        )
        .unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        assert!(response.starts_with("HTTP/1.1 401"));
    }
}
