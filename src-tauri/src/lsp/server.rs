//! One running language server: its process tree and the threads that move its messages.

use std::io::{BufRead, BufReader, BufWriter, Read};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{sync_channel, SyncSender, TrySendError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use super::transport::{read_frame, write_frame, Frame};
use crate::error::{AppError, AppResult};
use crate::terminal::tree::ProcessTree;

/// Queued messages per server; a full queue means the server stopped reading.
const QUEUE: usize = 1024;
const MAX_LOG_LINE: u64 = 4096;
const EXIT_GRACE: Duration = Duration::from_secs(3);

pub struct Server {
    outgoing: Mutex<Option<SyncSender<Vec<u8>>>>,
    child: Arc<Mutex<Child>>,
    tree: ProcessTree,
}

pub struct Callbacks {
    /// Receives each message body, already checked to be valid JSON.
    pub message: Box<dyn Fn(String) -> bool + Send>,
    pub log: Box<dyn Fn(String) + Send + Sync>,
    pub exit: Box<dyn FnOnce(Option<i32>) + Send>,
}

impl Server {
    pub fn spawn(
        program: &Path,
        args: &[&str],
        cwd: &Path,
        callbacks: Callbacks,
    ) -> AppResult<Arc<Self>> {
        let mut command = Command::new(program);
        command
            .args(args)
            .current_dir(cwd)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            command.creation_flags(CREATE_NO_WINDOW);
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            // Its own process group, so stopping it also stops what it started.
            command.process_group(0);
        }
        let mut child = command.spawn().map_err(|err| match err.kind() {
            std::io::ErrorKind::NotFound => AppError::LanguageServerMissing,
            _ => AppError::LanguageServerFailed,
        })?;
        let tree = ProcessTree::adopt(Some(child.id()));
        let (Some(stdin), Some(stdout), Some(stderr)) =
            (child.stdin.take(), child.stdout.take(), child.stderr.take())
        else {
            let _ = child.kill();
            let _ = child.wait();
            return Err(AppError::LanguageServerFailed);
        };

        let (sender, receiver) = sync_channel::<Vec<u8>>(QUEUE);
        thread::spawn(move || {
            let mut writer = BufWriter::new(stdin);
            for body in receiver {
                if write_frame(&mut writer, &body).is_err() {
                    break;
                }
            }
        });

        let log = Arc::new(callbacks.log);
        let stderr_log = Arc::clone(&log);
        thread::spawn(move || {
            let mut reader = BufReader::new(stderr);
            let mut line = Vec::new();
            loop {
                line.clear();
                match reader
                    .by_ref()
                    .take(MAX_LOG_LINE)
                    .read_until(b'\n', &mut line)
                {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        let text = String::from_utf8_lossy(&line);
                        let text = text.trim_end();
                        if !text.is_empty() {
                            stderr_log(text.to_owned());
                        }
                    }
                }
            }
        });

        let child = Arc::new(Mutex::new(child));
        let waiter = Arc::clone(&child);
        let message = callbacks.message;
        let exit = callbacks.exit;
        thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            loop {
                match read_frame(&mut reader) {
                    Ok(Some(Frame::Body(body))) => {
                        // Tauri evaluates small JSON channel payloads as script, so only
                        // well-formed JSON may pass; anything else could inject code.
                        if serde_json::from_slice::<serde::de::IgnoredAny>(&body).is_err() {
                            log("Dropped a message that was not valid JSON.".into());
                            continue;
                        }
                        let Ok(text) = String::from_utf8(body) else {
                            continue;
                        };
                        if !message(text) {
                            break;
                        }
                    }
                    Ok(Some(Frame::Oversize(size))) => {
                        log(format!(
                            "Dropped a {size}-byte message, which is over the size limit."
                        ));
                    }
                    Ok(None) => break,
                    Err(err) => {
                        log(format!("Stopped reading the server's output: {err}."));
                        break;
                    }
                }
            }
            exit(wait_for_exit(&waiter));
        });

        Ok(Arc::new(Self {
            outgoing: Mutex::new(Some(sender)),
            child,
            tree,
        }))
    }

    pub fn send(&self, body: Vec<u8>) -> AppResult<()> {
        let guard = self.outgoing.lock().map_err(|_| AppError::Internal)?;
        let sender = guard.as_ref().ok_or(AppError::LanguageServerClosed)?;
        sender.try_send(body).map_err(|err| match err {
            TrySendError::Full(_) => AppError::LanguageServerBusy,
            TrySendError::Disconnected(_) => AppError::LanguageServerClosed,
        })
    }

    pub fn kill(&self) {
        if let Ok(mut outgoing) = self.outgoing.lock() {
            outgoing.take();
        }
        self.tree.terminate();
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
        }
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        self.kill();
    }
}

/// The output closed; give the process a moment to exit on its own, then end it.
fn wait_for_exit(child: &Mutex<Child>) -> Option<i32> {
    let started = Instant::now();
    loop {
        {
            let mut child = child.lock().ok()?;
            match child.try_wait() {
                Ok(Some(status)) => return status.code(),
                Ok(None) if started.elapsed() < EXIT_GRACE => {}
                _ => {
                    let _ = child.kill();
                    return child.wait().ok().and_then(|s| s.code());
                }
            }
        }
        thread::sleep(Duration::from_millis(50));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{channel, Receiver};

    const FAKE_SERVER: &str = r#"
let buf = Buffer.alloc(0);
const send = (s) => process.stdout.write(`Content-Length: ${Buffer.byteLength(s)}\r\n\r\n${s}`);
process.stdin.on('data', (d) => {
  buf = Buffer.concat([buf, d]);
  for (;;) {
    const i = buf.indexOf('\r\n\r\n');
    if (i < 0) return;
    const len = Number(/Content-Length: (\d+)/i.exec(buf.subarray(0, i).toString())[1]);
    if (buf.length < i + 4 + len) return;
    const msg = JSON.parse(buf.subarray(i + 4, i + 4 + len).toString());
    buf = buf.subarray(i + 4 + len);
    if (msg.method === 'initialize') {
      send('alert(1)');
      send(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { capabilities: {} } }));
      process.stderr.write('ready\n');
    }
    if (msg.method === 'exit') process.exit(0);
  }
});
"#;

    struct Events {
        messages: Receiver<String>,
        logs: Receiver<String>,
        exit: Receiver<Option<i32>>,
    }

    fn start(program: &Path, args: &[&str], cwd: &Path) -> (Arc<Server>, Events) {
        let (message_tx, messages) = channel();
        let (log_tx, logs) = channel();
        let (exit_tx, exit) = channel();
        let log_tx = Mutex::new(log_tx);
        let server = Server::spawn(
            program,
            args,
            cwd,
            Callbacks {
                message: Box::new(move |text| message_tx.send(text).is_ok()),
                log: Box::new(move |text| {
                    if let Ok(tx) = log_tx.lock() {
                        let _ = tx.send(text);
                    }
                }),
                exit: Box::new(move |code| {
                    let _ = exit_tx.send(code);
                }),
            },
        )
        .expect("server starts");
        (
            server,
            Events {
                messages,
                logs,
                exit,
            },
        )
    }

    fn initialize(server: &Server) {
        let body = br#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"processId":null,"rootUri":null,"capabilities":{}}}"#;
        server.send(body.to_vec()).unwrap();
    }

    const WAIT: Duration = Duration::from_secs(30);

    #[test]
    fn exchanges_messages_and_drops_invalid_json() {
        if Command::new("node").arg("--version").output().is_err() {
            eprintln!("node is not installed; skipping");
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let script = dir.path().join("server.js");
        std::fs::write(&script, FAKE_SERVER).unwrap();
        let script = script.to_string_lossy().into_owned();
        let (server, events) = start(Path::new("node"), &[&script], dir.path());
        initialize(&server);
        let reply = events.messages.recv_timeout(WAIT).unwrap();
        assert!(reply.contains(r#""id":1"#), "{reply}");
        let logs: Vec<String> = (0..2)
            .filter_map(|_| events.logs.recv_timeout(WAIT).ok())
            .collect();
        assert!(
            logs.iter().any(|l| l.contains("not valid JSON")),
            "{logs:?}"
        );
        assert!(logs.iter().any(|l| l == "ready"), "{logs:?}");
        server
            .send(br#"{"jsonrpc":"2.0","method":"exit"}"#.to_vec())
            .unwrap();
        assert_eq!(events.exit.recv_timeout(WAIT).unwrap(), Some(0));
        assert!(events.messages.try_recv().is_err());
    }

    #[test]
    fn kill_ends_a_running_server() {
        if Command::new("node").arg("--version").output().is_err() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let script = dir.path().join("idle.js");
        std::fs::write(&script, "setInterval(() => {}, 1000);").unwrap();
        let script = script.to_string_lossy().into_owned();
        let (server, events) = start(Path::new("node"), &[&script], dir.path());
        server.kill();
        assert!(events.exit.recv_timeout(WAIT).is_ok());
        assert!(matches!(
            server.send(b"{}".to_vec()),
            Err(AppError::LanguageServerClosed)
        ));
    }

    /// Runs a real server: `WISP_TEST_LSP=<path to typescript-language-server> cargo test -- --ignored`.
    #[test]
    #[ignore = "needs an installed language server"]
    fn initializes_a_real_typescript_server() {
        let Some(program) = std::env::var_os("WISP_TEST_LSP") else {
            return;
        };
        let dir = tempfile::tempdir().unwrap();
        let (server, events) = start(Path::new(&program), &["--stdio"], dir.path());
        initialize(&server);
        let deadline = Instant::now() + WAIT;
        loop {
            let message = events
                .messages
                .recv_timeout(deadline - Instant::now())
                .unwrap();
            if message.contains(r#""id":1"#) {
                assert!(message.contains("completionProvider"), "{message}");
                break;
            }
        }
        server.kill();
        assert!(events.exit.recv_timeout(WAIT).is_ok());
    }
}
