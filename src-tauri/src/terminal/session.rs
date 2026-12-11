use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};

use super::shell::Shell;
use super::tree::ProcessTree;
use crate::error::{AppError, AppResult};

pub type Registry = Arc<Mutex<HashMap<u32, Arc<Session>>>>;

const READ_CHUNK: usize = 16 * 1024;
const BATCH_MAX: usize = 64 * 1024;
const BATCH_WINDOW: Duration = Duration::from_millis(5);
/// Unacknowledged output above this pauses reading, so a flood blocks the shell instead of growing memory.
pub const HIGH_WATER: usize = 512 * 1024;
const STALL_CHECK: Duration = Duration::from_millis(250);

#[derive(Default)]
struct Flow {
    state: Mutex<FlowState>,
    changed: Condvar,
}

#[derive(Default)]
struct FlowState {
    unacked: usize,
    closed: bool,
}

impl Flow {
    fn wait_for_room(&self) {
        let Ok(mut state) = self.state.lock() else {
            return;
        };
        while state.unacked > HIGH_WATER && !state.closed {
            match self.changed.wait_timeout(state, STALL_CHECK) {
                Ok((next, _)) => state = next,
                Err(_) => return,
            }
        }
    }

    fn sent(&self, bytes: usize) {
        if let Ok(mut state) = self.state.lock() {
            state.unacked += bytes;
        }
    }

    fn ack(&self, bytes: usize) {
        if let Ok(mut state) = self.state.lock() {
            state.unacked = state.unacked.saturating_sub(bytes);
        }
        self.changed.notify_all();
    }

    fn close(&self) {
        if let Ok(mut state) = self.state.lock() {
            state.closed = true;
        }
        self.changed.notify_all();
    }
}

pub struct Session {
    master: Mutex<Box<dyn MasterPty + Send>>,
    writer: Mutex<Box<dyn Write + Send>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    tree: ProcessTree,
    flow: Arc<Flow>,
}

impl Session {
    pub fn write(&self, data: &[u8]) -> AppResult<()> {
        let mut writer = self.writer.lock().map_err(|_| AppError::Internal)?;
        writer.write_all(data)?;
        writer.flush()?;
        Ok(())
    }

    pub fn resize(&self, size: PtySize) -> AppResult<()> {
        let master = self.master.lock().map_err(|_| AppError::Internal)?;
        master
            .resize(size)
            .map_err(|_| AppError::Io("resize failed".into()))
    }

    pub fn ack(&self, bytes: usize) {
        self.flow.ack(bytes);
    }

    pub fn kill(&self) {
        self.flow.close();
        self.tree.terminate();
        if let Ok(mut killer) = self.killer.lock() {
            let _ = killer.kill();
        }
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.flow.close();
    }
}

pub fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows: rows.clamp(2, 500),
        cols: cols.clamp(2, 1000),
        pixel_width: 0,
        pixel_height: 0,
    }
}

/// `on_output` returns false once nobody is listening; output is then dropped but the shell keeps running.
pub fn spawn(
    id: u32,
    shell: &Shell,
    cwd: &Path,
    pty_size: PtySize,
    registry: Registry,
    on_output: impl Fn(Vec<u8>) -> bool + Send + 'static,
    on_exit: impl FnOnce(Option<u32>) + Send + 'static,
) -> AppResult<Arc<Session>> {
    let pty_failed = |_| AppError::Io("terminal could not start".into());
    let pair = native_pty_system().openpty(pty_size).map_err(pty_failed)?;

    let mut cmd = CommandBuilder::new(&shell.program);
    cmd.args(&shell.args);
    cmd.cwd(cwd);
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "WispCode");
    for (key, value) in &shell.env {
        cmd.env(key, value);
    }

    let mut child = pair.slave.spawn_command(cmd).map_err(pty_failed)?;
    // The parent must not keep the slave open, or the reader never sees end of output on Unix.
    drop(pair.slave);

    let reader = pair.master.try_clone_reader().map_err(pty_failed)?;
    let writer = pair.master.take_writer().map_err(pty_failed)?;
    let flow = Arc::new(Flow::default());
    let session = Arc::new(Session {
        master: Mutex::new(pair.master),
        writer: Mutex::new(writer),
        killer: Mutex::new(child.clone_killer()),
        tree: ProcessTree::adopt(child.process_id()),
        flow: Arc::clone(&flow),
    });
    registry
        .lock()
        .map_err(|_| AppError::Internal)?
        .insert(id, Arc::clone(&session));

    let (tx, rx) = mpsc::sync_channel::<Vec<u8>>(8);
    thread::spawn(move || read_loop(reader, &tx));

    let waiter = thread::spawn(move || {
        let code = child.wait().ok().map(|status| status.exit_code());
        // Dropping the session closes the PTY, which ends the reader on every platform.
        if let Ok(mut sessions) = registry.lock() {
            sessions.remove(&id);
        }
        code
    });

    thread::spawn(move || {
        pump(&rx, &flow, on_output);
        on_exit(waiter.join().ok().flatten());
    });

    Ok(session)
}

fn read_loop(mut reader: Box<dyn Read + Send>, tx: &mpsc::SyncSender<Vec<u8>>) {
    let mut buf = vec![0u8; READ_CHUNK];
    loop {
        match reader.read(&mut buf) {
            Ok(0) | Err(_) => return,
            Ok(n) => {
                if tx.send(buf[..n].to_vec()).is_err() {
                    return;
                }
            }
        }
    }
}

fn pump(rx: &Receiver<Vec<u8>>, flow: &Flow, on_output: impl Fn(Vec<u8>) -> bool) {
    let mut listening = true;
    while let Ok(first) = rx.recv() {
        let mut batch = first;
        let deadline = Instant::now() + BATCH_WINDOW;
        let mut ended = false;
        while batch.len() < BATCH_MAX {
            let left = deadline.saturating_duration_since(Instant::now());
            match rx.recv_timeout(left) {
                Ok(more) => batch.extend_from_slice(&more),
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => {
                    ended = true;
                    break;
                }
            }
        }
        if listening {
            flow.wait_for_room();
            let len = batch.len();
            listening = on_output(batch);
            if listening {
                flow.sent(len);
            }
        }
        if ended {
            return;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::terminal::shell;
    use std::sync::atomic::{AtomicUsize, Ordering};

    type Output = Arc<Mutex<Vec<u8>>>;

    fn collect() -> (Output, impl Fn(Vec<u8>) -> bool + Send + 'static) {
        let out = Arc::new(Mutex::new(Vec::new()));
        let sink = Arc::clone(&out);
        (out, move |bytes: Vec<u8>| {
            sink.lock().unwrap().extend(bytes);
            true
        })
    }

    fn wait_until(mut done: impl FnMut() -> bool) -> bool {
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(20) {
            if done() {
                return true;
            }
            thread::sleep(Duration::from_millis(50));
        }
        false
    }

    #[test]
    fn runs_a_command_and_reports_exit() {
        let registry: Registry = Arc::default();
        let shell = shell::resolve(None, None).unwrap();
        let (out, sink) = collect();
        let (exit_tx, exit_rx) = mpsc::channel();
        let dir = tempfile::tempdir().unwrap();
        let session = spawn(
            1,
            &shell,
            dir.path(),
            size(80, 24),
            Arc::clone(&registry),
            sink,
            move |code| {
                exit_tx.send(code).unwrap();
            },
        )
        .unwrap();

        let marker = "wisp_marker_42";
        // A terminal answers the cursor-position query ConPTY sends at startup; xterm.js does this in the app.
        let text = || String::from_utf8_lossy(&out.lock().unwrap()).into_owned();
        assert!(wait_until(
            || cfg!(not(windows)) || text().contains("\u{1b}[6n")
        ));
        if cfg!(windows) {
            session.write(b"\x1b[1;1R").unwrap();
        }
        session
            .write(format!("echo {marker}\r").as_bytes())
            .unwrap();
        assert!(
            wait_until(|| text().matches(marker).count() >= 2),
            "output: {:?}",
            text()
        );
        session.resize(size(120, 40)).unwrap();
        session.write(b"exit\r").unwrap();
        drop(session);

        let code = exit_rx
            .recv_timeout(Duration::from_secs(20))
            .expect("exit reported");
        assert_eq!(code, Some(0));
        assert!(registry.lock().unwrap().is_empty());
    }

    #[test]
    fn kill_ends_the_session() {
        let registry: Registry = Arc::default();
        let shell = shell::resolve(None, None).unwrap();
        let (_out, sink) = collect();
        let (exit_tx, exit_rx) = mpsc::channel();
        let dir = tempfile::tempdir().unwrap();
        let session = spawn(
            7,
            &shell,
            dir.path(),
            size(80, 24),
            Arc::clone(&registry),
            sink,
            move |code| {
                exit_tx.send(code).unwrap();
            },
        )
        .unwrap();
        session.kill();
        drop(session);
        exit_rx
            .recv_timeout(Duration::from_secs(20))
            .expect("exit reported after kill");
        assert!(registry.lock().unwrap().is_empty());
    }

    #[test]
    fn pump_batches_and_waits_for_acks() {
        let (tx, rx) = mpsc::sync_channel(64);
        let flow = Arc::new(Flow::default());
        let sends = Arc::new(AtomicUsize::new(0));
        let counted = Arc::clone(&sends);
        let pumped = Arc::clone(&flow);
        let handle = thread::spawn(move || {
            pump(&rx, &pumped, move |_| {
                counted.fetch_add(1, Ordering::SeqCst);
                true
            });
        });
        // Several small chunks inside one window arrive as one batch.
        for _ in 0..4 {
            tx.send(vec![b'x'; 10]).unwrap();
        }
        assert!(wait_until(|| sends.load(Ordering::SeqCst) == 1));

        // Past the high-water mark, the next batch waits for an ack.
        flow.sent(HIGH_WATER);
        tx.send(vec![b'y'; 10]).unwrap();
        thread::sleep(STALL_CHECK * 2);
        assert_eq!(sends.load(Ordering::SeqCst), 1);
        flow.ack(HIGH_WATER);
        assert!(wait_until(|| sends.load(Ordering::SeqCst) == 2));

        drop(tx);
        handle.join().unwrap();
    }
}
