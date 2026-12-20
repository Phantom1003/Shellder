//! A terminal's program as a channel of `core::embedded`, where ssh is in
//! this process (`platform::embedded_ssh`): what the ssh process is to a
//! terminal elsewhere. The channel is opened on a thread of its own, the
//! host logged in to first when its master is not up, as ssh logs in
//! after it has been started: the tab is there at once, its keys wait for
//! the channel, its size is the one last asked for when the channel
//! opens, and a login that fails is said in the tab, as ssh says it.

use std::io::{self, Read, Write};
use std::os::unix::net::UnixStream;
use std::sync::{Arc, Condvar, Mutex};
use std::thread;

use super::super::embedded::{self, Stream};
use super::super::log;
use super::super::prompt::{Origin, PromptHandler};

/// The terminal type a channel's pty is asked for with, as ssh passes
/// the `TERM` the terminal is started under.
const TERM: &str = "xterm-256color";

pub(crate) struct Chan {
    host: String,
    state: Mutex<State>,
    changed: Condvar,
}

enum State {
    Opening {
        size: (u16, u16),
        /// Hung up before it opened: it is closed as soon as it does.
        closed: bool,
    },
    Open(Arc<Stream>),
    /// It never opened: why, for the tab.
    Failed(String),
}

impl Chan {
    /// Open a channel on `host` running `command` (the login shell for
    /// none), on a pty of `cols` × `rows` when `pty` is set, its stdout
    /// and stderr one stream either way. A login it needs asks `handler`.
    pub(crate) fn start(
        host: &str,
        command: Option<String>,
        pty: bool,
        cols: u16,
        rows: u16,
        handler: Arc<dyn PromptHandler>,
    ) -> Arc<Chan> {
        let chan = Arc::new(Chan {
            host: host.to_string(),
            state: Mutex::new(State::Opening {
                size: (cols, rows),
                closed: false,
            }),
            changed: Condvar::new(),
        });
        let me = chan.clone();
        let spawned = thread::Builder::new()
            .name(format!("term-open-{host}"))
            .spawn(move || {
                let opened = embedded::for_host_asking(&me.host, handler, Origin::Terminal)
                    .and_then(|c| {
                        let size = me.size();
                        c.open(command.as_deref(), pty.then_some((TERM, size.0, size.1)))
                    });
                me.opened(opened);
            });
        if let Err(e) = spawned {
            chan.opened(Err(e.to_string()));
        }
        chan
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn size(&self) -> (u16, u16) {
        match &*self.lock() {
            State::Opening { size, .. } => *size,
            _ => (80, 24),
        }
    }

    fn opened(&self, outcome: Result<Stream, String>) {
        let mut state = self.lock();
        let (size, closed) = match &*state {
            State::Opening { size, closed } => (*size, *closed),
            _ => return,
        };
        *state = match outcome {
            Ok(s) => {
                // Resized while it opened.
                s.resize(size.0, size.1);
                if closed {
                    s.close();
                }
                State::Open(Arc::new(s))
            }
            Err(e) => {
                log::warn(format!("{}: no channel: {e}", self.host));
                State::Failed(e)
            }
        };
        self.changed.notify_all();
    }

    /// The channel once it has opened, waited for; why not when it never
    /// does.
    fn stream(&self) -> Result<Arc<Stream>, String> {
        let mut state = self.lock();
        loop {
            match &*state {
                State::Opening { .. } => {
                    state = self.changed.wait(state).unwrap_or_else(|e| e.into_inner())
                }
                State::Open(s) => return Ok(s.clone()),
                State::Failed(why) => return Err(why.clone()),
            }
        }
    }

    pub(crate) fn write(&self, bytes: &[u8]) -> io::Result<()> {
        let s = self.stream().map_err(|_| io::ErrorKind::BrokenPipe)?;
        (&s.local).write_all(bytes)
    }

    pub(crate) fn resize(&self, cols: u16, rows: u16) {
        let mut state = self.lock();
        match &mut *state {
            State::Opening { size, .. } => *size = (cols, rows),
            State::Open(s) => s.resize(cols, rows),
            State::Failed(_) => {}
        }
    }

    /// Hang up: the channel closes, which hangs up what runs in it.
    pub(crate) fn close(&self) {
        let mut state = self.lock();
        match &mut *state {
            State::Opening { closed, .. } => *closed = true,
            State::Open(s) => s.close(),
            State::Failed(_) => {}
        }
    }

    /// What the host writes, until the channel closes (or never opens).
    pub(crate) fn reader(self: &Arc<Self>) -> Reader {
        Reader {
            chan: self.clone(),
            local: None,
        }
    }

    /// What is typed, written to the channel; dropped, it hangs up.
    pub(crate) fn writer(self: &Arc<Self>) -> Writer {
        Writer(self.clone())
    }

    /// Once the reader has read the end: the exit status (255 where ssh
    /// would have exited with it, -1 for a channel closed without one),
    /// and why, when it never opened.
    pub(crate) fn finish(&self) -> (i32, Option<String>) {
        match self.stream() {
            Ok(s) => (s.wait(None).unwrap_or(-1), None),
            Err(why) => (255, Some(why)),
        }
    }
}

pub(crate) struct Reader {
    chan: Arc<Chan>,
    local: Option<UnixStream>,
}

impl Read for Reader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.local.is_none() {
            match self.chan.stream() {
                Ok(s) => self.local = Some(s.try_clone_local()?),
                Err(_) => return Ok(0),
            }
        }
        self.local.as_mut().map_or(Ok(0), |l| l.read(buf))
    }
}

pub(crate) struct Writer(Arc<Chan>);

impl Write for Writer {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.0.write(buf).map(|_| buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl Drop for Writer {
    fn drop(&mut self) {
        self.0.close();
    }
}
