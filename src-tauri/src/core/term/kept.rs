//! A shell that stays: the tab's shell runs in a tmux session on its
//! host, on a tmux server of the app's own (`-L shellder`, no config
//! file, so the user's sessions and their tmux are not touched), and
//! the tab is that session's client in control mode (`tmuxcc`). The
//! shell outlives the tab's connection: a tab that connects again (the
//! connection dropped, the app was quit, the window closed) is the same
//! shell with what it showed, the lines scrolled away included.
//!
//! No pty for the screen here: ssh runs with `-T` and the client talks
//! on pipes. What the pane's program wrote comes as `%output` and goes
//! to the page as it is, what is typed goes in as `send-keys -H`, the
//! size as `refresh-client -C`. A client that comes to a session draws
//! what the pane holds first ([`tmuxcc::restore`]): everything tmux
//! says of the pane before its answer to the capture is in the capture,
//! and is dropped. Under flow control (`pause-after`) a pane whose
//! output the page did not take for a while is paused, tmux throwing
//! the output of the meantime away: it is continued and drawn again
//! from what the pane holds, as tmux itself skips ahead on a slow
//! terminal.
//!
//! tmux is the pane's terminal and answers what a program asks of it
//! (the cursor's place, the device attributes); the page's terminal,
//! which sees the same question in the output, must not answer too
//! (console.js, `keptQuiet`).
//!
//! Needs tmux 3.2 on the host (`send-keys -H`, `pause-after`,
//! `new-session -e`). Without one the command exits with [`NO_TMUX`]
//! before anything else, and the page opens the tab as a plain shell.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use super::super::prompt::{Origin, PromptHandler};
use super::super::tmuxcc::{self, Event, Parser};
use super::super::{log, platform, shellint, ssh};
use super::channel::Chan;
use super::{login_shell, Terminal};

/// The tmux server the kept shells are on, by its socket's name.
pub const SOCKET: &str = "shellder";

/// [`SOCKET`], or the one `SHELLDER_TMUX_SOCKET` names: a test copy's
/// kept shells on a server of its own, on this machine and on a host,
/// where the user's are none of its business.
pub fn socket() -> String {
    match std::env::var("SHELLDER_TMUX_SOCKET") {
        Ok(s) if valid_name(&s) => s,
        _ => SOCKET.into(),
    }
}

/// What the command exits with where there is no tmux, or one older
/// than 3.2 (sysexits' EX_UNAVAILABLE).
pub const NO_TMUX: i32 = 69;

/// Seconds of output the page has not taken before tmux pauses the pane.
const PAUSE_AFTER: u32 = 5;

/// The lines a pane keeps of what scrolled away.
const HISTORY: u32 = 50_000;

/// A session's name as the page makes it: letters, digits, `-` and `_`,
/// so that it is a word to every shell and to tmux (no `.` or `:`,
/// which are tmux's own).
pub fn valid_name(name: &str) -> bool {
    (1..=40).contains(&name.len())
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// sh's lines that find the host's tmux, `$t`: the one on the PATH, or
/// one where Homebrew and MacPorts put theirs, which the PATH of a
/// command given to ssh (no login shell's profile is read for it) does
/// not have on a Mac. The PATH is left as it is: it is the kept shell's
/// too.
const FIND_TMUX: &str = "t=tmux; command -v tmux >/dev/null 2>&1 || \
    for p in /opt/homebrew/bin /usr/local/bin /opt/local/bin; do \
    if [ -x \"$p/tmux\" ]; then t=\"$p/tmux\"; break; fi; done; ";

/// The tmux of the kept shells, as a shell's words after [`FIND_TMUX`].
fn tmux(socket: &str) -> String {
    format!("\"$t\" -L {socket} -f /dev/null")
}

/// The command that is the session's client: a `sh -c` on one line,
/// which the account's login shell, whatever it is, hands to sh as it
/// is (`shellint::remote_command`'s way: what could be read by a shell
/// goes in octal). `shell` is what the session's window runs when the
/// session is made (the login shell without), `dir` where.
fn client_command(socket: &str, name: &str, shell: Option<&str>, dir: Option<&str>) -> String {
    format!(
        "sh -c '{FIND_TMUX}case \"$(\"$t\" -V 2>/dev/null)\" in \
         \"\"|\"tmux \"[0-2].*|\"tmux 3.\"[01]|\"tmux 3.\"[01][a-z]) exit {NO_TMUX} ;; esac; \
         c=\"$(printf %b \"{}\")\"; d=\"$(printf %b \"{}\")\"; unset TMUX; \
         exec {} -C start-server \\; set -g history-limit {HISTORY} \\; \
         set -g default-terminal xterm-256color \\; \
         new-session -A -s {name} -e COLORTERM=truecolor ${{d:+-c \"$d\"}} ${{c:+\"$c\"}}'",
        shellint::octal(shell.unwrap_or("")),
        shellint::octal(dir.unwrap_or("")),
        tmux(socket),
    )
}

/// The command that ends a session nobody is a client of, for
/// `remotefs`'s `sh`: no error where it is gone already.
pub fn end_command(name: &str) -> String {
    format!(
        "{FIND_TMUX}{} kill-session -t ={name} 2>/dev/null; true",
        tmux(&socket())
    )
}

/// What an answer of tmux's is to.
enum Want {
    Nothing,
    State,
    Under,
    Shown,
}

/// The client's way in, and what is known of its session.
pub(super) struct Control {
    /// The client's stdin: a pipe to its process, or its channel.
    stdin: Option<Box<dyn Write + Send>>,
    /// The commands sent and not answered yet, in their order: tmux
    /// answers in that order.
    wants: VecDeque<Want>,
    pane: Option<String>,
    size: (u16, u16),
    /// What was typed before the pane was known.
    held: Vec<u8>,
}

impl Control {
    fn send(&mut self, line: &str, want: Want) -> std::io::Result<()> {
        let Some(stdin) = self.stdin.as_mut() else {
            return Err(std::io::ErrorKind::BrokenPipe.into());
        };
        stdin.write_all(line.as_bytes())?;
        stdin.write_all(b"\n")?;
        stdin.flush()?;
        self.wants.push_back(want);
        Ok(())
    }

    fn keys(&mut self, bytes: &[u8]) -> std::io::Result<()> {
        let Some(pane) = self.pane.clone() else {
            self.held.extend_from_slice(bytes);
            return Ok(());
        };
        for line in tmuxcc::keys(&pane, bytes) {
            self.send(&line, Want::Nothing)?;
        }
        Ok(())
    }
}

pub(super) fn write(control: &Mutex<Control>, bytes: &[u8]) -> std::io::Result<()> {
    control
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .keys(bytes)
}

pub(super) fn resize(control: &Mutex<Control>, cols: u16, rows: u16) {
    let mut c = control.lock().unwrap_or_else(|e| e.into_inner());
    c.size = (cols, rows);
    // Before the session is there the size waits for it.
    if c.pane.is_some() {
        let _ = c.send(&tmuxcc::resize(cols, rows), Want::Nothing);
    }
}

/// The client's pipe closed: tmux takes it for a client that left, and
/// the session stays.
pub(super) fn hang_up(control: &Mutex<Control>) {
    control.lock().unwrap_or_else(|e| e.into_inner()).stdin = None;
}

/// The session ended, its shell with it. False when the client could
/// not be told.
pub(super) fn end(control: &Mutex<Control>) -> bool {
    control
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .send("kill-session", Want::Nothing)
        .is_ok()
}

/// What the reader does with the client's lines.
#[derive(PartialEq)]
enum Phase {
    /// The session is not there yet.
    Start,
    /// What the pane holds is being asked for: its output is dropped.
    Drawing,
    Live,
}

impl Terminal {
    /// The shell `name` on `host`, made when it is not there: see the
    /// module. `on_output` and `on_exit` as [`Terminal::open`]'s; the
    /// exit status is [`NO_TMUX`] where the host's tmux cannot do it.
    #[allow(clippy::too_many_arguments)]
    pub fn open_kept(
        host: &str,
        name: &str,
        dir: Option<&str>,
        integration: bool,
        cols: u16,
        rows: u16,
        handler: Arc<dyn PromptHandler>,
        on_output: impl FnMut(&[u8]) + Send + 'static,
        on_exit: impl FnOnce(i32) + Send + 'static,
    ) -> Result<Terminal, String> {
        Self::open_kept_on(
            &socket(),
            host,
            name,
            dir,
            integration,
            cols,
            rows,
            handler,
            on_output,
            on_exit,
        )
    }

    /// [`Terminal::open_kept`] on the tmux server of another socket (a
    /// test's own).
    #[allow(clippy::too_many_arguments)]
    pub fn open_kept_on(
        socket: &str,
        host: &str,
        name: &str,
        dir: Option<&str>,
        integration: bool,
        cols: u16,
        rows: u16,
        handler: Arc<dyn PromptHandler>,
        mut on_output: impl FnMut(&[u8]) + Send + 'static,
        on_exit: impl FnOnce(i32) + Send + 'static,
    ) -> Result<Terminal, String> {
        if !valid_name(name) || !valid_name(socket) {
            return Err("this is no name for a shell".into());
        }
        let local = ssh::is_local(host);
        let tail = Arc::new(Mutex::new(ssh::Tail::default()));
        let (mut client, stdin, stdout, asking, chan) = if !local && platform::embedded_ssh() {
            // A channel of the host's connection, without a pty, as
            // `ssh -T` is.
            let chan = Chan::start(
                host,
                Some(client_command(
                    socket,
                    name,
                    remote_shell(integration, dir).as_deref(),
                    None,
                )),
                false,
                cols,
                rows,
                handler,
            );
            log::info(format!(
                "{host}: terminal opened for the kept shell {name} (in process)"
            ));
            let stdin: Box<dyn Write + Send> = Box::new(chan.writer());
            let stdout: Box<dyn Read + Send> = Box::new(chan.reader());
            (
                Client::Channel(chan.clone()),
                stdin,
                stdout,
                None,
                Some(chan),
            )
        } else {
            let mut cmd = if local {
                // The shell integration's setup script starts the shell, as
                // in a plain terminal; its directory is tmux's to set.
                let shell = if integration {
                    match shellint::local_setup() {
                        Ok((dir, script)) => Some(format!(
                            "env SHELLDER_SI_DIR={} SHELLDER_SI_KEEP=1 /bin/sh {}",
                            quoted(&dir.to_string_lossy()),
                            quoted(&script.to_string_lossy())
                        )),
                        Err(e) => {
                            log::warn(format!("shell integration not set up: {e}"));
                            None
                        }
                    }
                } else {
                    None
                };
                let dir = dir.filter(|d| std::path::Path::new(d).is_dir());
                // Through the login shell, for its PATH: an app started from
                // the Finder has none that finds a tmux of Homebrew's.
                let mut c = Command::new(login_shell());
                c.arg("-l")
                    .args(["-c", &client_command(socket, name, shell.as_deref(), dir)]);
                if let Some(home) = std::env::var_os("HOME") {
                    c.current_dir(home);
                }
                if std::env::var_os("LANG").is_none() && std::env::var_os("LC_ALL").is_none() {
                    c.env("LANG", "en_US.UTF-8");
                }
                c
            } else {
                ssh::Client::new(host)
                    .log_level("ERROR")
                    .options(["-T"])
                    .remote([client_command(
                        socket,
                        name,
                        remote_shell(integration, dir).as_deref(),
                        None,
                    )])
                    .command()
            };
            cmd.env("TERM", "xterm-256color")
                .env("COLORTERM", "truecolor")
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            let (mut child, asking) = if local {
                let child = cmd.spawn().map_err(|e| {
                    format!("cannot start {}: {e}", cmd.get_program().to_string_lossy())
                })?;
                (child, None)
            } else {
                let (child, asking) = ssh::spawn_asking(cmd, host, Origin::Terminal, handler)?;
                (child, Some(asking))
            };
            let what = if local { "shell" } else { "ssh" };
            log::info(format!(
                "{host}: terminal opened for the kept shell {name} ({what} pid {})",
                child.id()
            ));
            if let Some(err) = child.stderr.take() {
                ssh::line_pipe(host.to_string(), err, Some(tail.clone()), None);
            }
            let (Some(stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
                let _ = child.kill();
                let _ = child.wait();
                return Err("no pipes to the shell".into());
            };
            let stdin: Box<dyn Write + Send> = Box::new(stdin);
            let stdout: Box<dyn Read + Send> = Box::new(stdout);
            (Client::Process(child), stdin, stdout, asking, None)
        };
        let pid = client.pid();
        let control = Arc::new(Mutex::new(Control {
            stdin: Some(stdin),
            wants: VecDeque::new(),
            pane: None,
            size: (cols, rows),
            held: Vec::new(),
        }));
        let gone = Arc::new(Mutex::new(false));
        let ctl = control.clone();
        let flag = gone.clone();
        let h = host.to_string();
        thread::Builder::new()
            .name(format!("term-{host}"))
            .spawn(move || {
                let lock = || ctl.lock().unwrap_or_else(|e| e.into_inner());
                // What the pane holds is asked for: its state, then one
                // capture or two.
                let draw = |first: bool| {
                    let mut c = lock();
                    let (cols, rows) = c.size;
                    let _ = c.send(&tmuxcc::resize(cols, rows), Want::Nothing);
                    if first {
                        let _ = c.send(&tmuxcc::pause_after(PAUSE_AFTER), Want::Nothing);
                    }
                    let pane = c.pane.clone().unwrap_or_default();
                    let _ = c.send(&tmuxcc::ask_state(&pane), Want::State);
                };
                let mut parser = Parser::new();
                let mut reader = BufReader::with_capacity(1 << 16, stdout);
                let mut line = Vec::new();
                let mut out: Vec<u8> = Vec::new();
                let mut phase = Phase::Start;
                let mut state = None;
                let mut under: Vec<Vec<u8>> = Vec::new();
                loop {
                    line.clear();
                    match reader.read_until(b'\n', &mut line) {
                        Ok(0) | Err(_) => break,
                        Ok(_) => {}
                    }
                    let l = line.strip_suffix(b"\n").unwrap_or(&line);
                    match parser.line(l) {
                        Some(Event::Output { pane, data }) => {
                            if phase == Phase::Live && lock().pane.as_deref() == Some(&pane) {
                                out.extend_from_slice(&data);
                            }
                        }
                        Some(Event::Other(name))
                            if name == "session-changed" && phase == Phase::Start =>
                        {
                            phase = Phase::Drawing;
                            draw(true);
                        }
                        Some(Event::Reply { ok, lines, .. }) => {
                            let want = lock().wants.pop_front();
                            match want {
                                // The answers to the commands the client
                                // was started with: one that failed is
                                // why no session comes.
                                None if !ok => {
                                    for l in &lines {
                                        out.extend_from_slice(l);
                                        out.extend_from_slice(b"\r\n");
                                    }
                                }
                                Some(Want::State) => {
                                    let read = lines.first().and_then(|l| tmuxcc::state(l));
                                    match read.filter(|_| ok) {
                                        Some(s) => {
                                            let mut c = lock();
                                            c.pane = Some(s.pane.clone());
                                            let held = std::mem::take(&mut c.held);
                                            if !held.is_empty() {
                                                let _ = c.keys(&held);
                                            }
                                            under.clear();
                                            let _ = if s.alternate {
                                                c.send(&tmuxcc::capture_under(&s.pane), Want::Under)
                                                    .and_then(|_| {
                                                        c.send(
                                                            &tmuxcc::capture_shown(&s.pane),
                                                            Want::Shown,
                                                        )
                                                    })
                                            } else {
                                                c.send(&tmuxcc::capture(&s.pane), Want::Shown)
                                            };
                                            state = Some(s);
                                        }
                                        // Nothing to draw from: the
                                        // output as it comes.
                                        None => phase = Phase::Live,
                                    }
                                }
                                Some(Want::Under) if ok => under = lines,
                                Some(Want::Shown) => {
                                    if let (true, Some(s)) = (ok, &state) {
                                        out.extend_from_slice(&tmuxcc::restore(s, &under, &lines));
                                    }
                                    under.clear();
                                    phase = Phase::Live;
                                }
                                _ => {}
                            }
                        }
                        Some(Event::Paused { pane }) => {
                            let mut c = lock();
                            if c.pane.as_deref() == Some(&pane) {
                                let _ = c.send(&tmuxcc::resume(&pane), Want::Nothing);
                                drop(c);
                                out.clear();
                                phase = Phase::Drawing;
                                draw(false);
                            }
                        }
                        Some(Event::Exit { reason: Some(r) }) => {
                            log::info(format!("{h}: the kept shell's client was told: {r}"));
                        }
                        _ => {}
                    }
                    // In one piece what came in one read.
                    if !out.is_empty() && (reader.buffer().is_empty() || out.len() >= 1 << 16) {
                        on_output(&out);
                        out.clear();
                    }
                }
                if !out.is_empty() {
                    on_output(&out);
                }
                hang_up(&ctl);
                let (code, why) = client.reap(&flag);
                // ssh's last words (why it could not log in, why the
                // connection went) are on no screen here: said in the
                // terminal.
                if code != 0 && code != NO_TMUX {
                    // The stderr reader may be a moment behind the exit.
                    thread::sleep(Duration::from_millis(50));
                    let said = why.or_else(|| tail.lock().ok().and_then(|t| t.last_line()));
                    if let Some(said) = said {
                        on_output(format!("\r\n\x1b[31m{said}\x1b[0m\r\n").as_bytes());
                    }
                }
                log::info(format!("{h}: terminal closed (client exited rc={code})"));
                on_exit(code);
            })
            .map_err(|e| e.to_string())?;
        Ok(Terminal {
            host: host.to_string(),
            pid,
            screen: None,
            control: Some(control),
            channel: chan,
            _asking: asking,
            gone,
        })
    }
}

/// What the session's window runs on a host when it is made: the shell
/// integration's setup, the shell in its directory, or the login shell.
fn remote_shell(integration: bool, dir: Option<&str>) -> Option<String> {
    match (integration, dir) {
        (true, dir) => Some(shellint::remote_command(dir)),
        (false, Some(d)) => Some(shellint::plain_command(d)),
        (false, None) => None,
    }
}

/// The session's client: a process (tmux here, or ssh), or a channel of
/// the host's connection.
enum Client {
    Process(Child),
    Channel(Arc<Chan>),
}

impl Client {
    fn pid(&self) -> u32 {
        match self {
            Client::Process(c) => c.id(),
            Client::Channel(_) => 0,
        }
    }

    /// Once its output has ended: its exit status, reaped under `gone`
    /// (see `Terminal::gone`), and for a channel that never opened, why.
    fn reap(&mut self, gone: &Mutex<bool>) -> (i32, Option<String>) {
        let child = match self {
            Client::Process(c) => c,
            Client::Channel(chan) => {
                let r = chan.finish();
                *gone.lock().unwrap_or_else(|e| e.into_inner()) = true;
                return r;
            }
        };
        loop {
            {
                let mut gone = gone.lock().unwrap_or_else(|e| e.into_inner());
                let reaped = match child.try_wait() {
                    Ok(Some(s)) => Some(s.code().unwrap_or(-1)),
                    Ok(None) => None,
                    Err(_) => Some(-1),
                };
                if let Some(code) = reaped {
                    *gone = true;
                    return (code, None);
                }
            }
            thread::sleep(Duration::from_millis(20));
        }
    }
}

/// A path as one word of a shell's.
fn quoted(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_is_a_word() {
        assert!(valid_name("s-k3x9a_B"));
        for bad in ["", "a b", "a.b", "a:b", "a;b", "$x", &"x".repeat(41)] {
            assert!(!valid_name(bad), "{bad:?}");
        }
    }

    /// The command as sh runs it, with a tmux that says `V` for its
    /// version and prints its arguments.
    #[test]
    fn the_client_starts_from_tmux_3_2_on_and_says_so_otherwise() {
        let dir = std::env::temp_dir().join(format!("shellder-kept-tmux-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let fake = dir.join("tmux");
        std::fs::write(
            &fake,
            "#!/bin/sh\nif [ \"$1\" = -V ]; then [ -n \"$V\" ] && echo \"$V\"; exit 0; fi\n\
             for a; do printf '<%s>' \"$a\"; done\n",
        )
        .unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        let path = format!(
            "{}:{}",
            dir.display(),
            std::env::var("PATH").unwrap_or_default()
        );
        let run = |version: &str, shell: Option<&str>, at: Option<&str>| {
            let o = Command::new("/bin/sh")
                .args(["-c", &client_command("sock", "tab1", shell, at)])
                .env("PATH", &path)
                .env("V", version)
                .env("TMUX", "/tmp/another,1,0")
                .output()
                .unwrap();
            (
                o.status.code(),
                String::from_utf8_lossy(&o.stdout).into_owned(),
            )
        };
        for old in ["", "tmux 2.9a", "tmux 3.1c", "tmux 3.0"] {
            assert_eq!(
                run(old, None, None),
                (Some(NO_TMUX), String::new()),
                "{old:?}"
            );
        }
        let (code, said) = run("tmux 3.2a", None, None);
        assert_eq!(code, Some(0));
        assert!(
            said.starts_with("<-L><sock><-f></dev/null><-C><start-server><;><set>")
                && said.ends_with("<new-session><-A><-s><tab1><-e><COLORTERM=truecolor>"),
            "{said}"
        );
        // The shell's command and the directory, each one word, whatever
        // is in them.
        let (_, said) = run(
            "tmux 3.7c",
            Some("sh -c 'echo \"$HOME\"; exec zsh -l'"),
            Some("/srv/my site's"),
        );
        assert!(
            said.ends_with("<-c></srv/my site's><sh -c 'echo \"$HOME\"; exec zsh -l'>"),
            "{said}"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
