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
//! What becomes of the session when its tab goes is decided then
//! ([`Leave`]): the shell integration has the shell say whether it is at
//! its prompt or runs something, on the directory it reports, which tmux
//! keeps with the pane (`tmuxcc::shell_state`), so the host knows it with
//! no client there. A shell the page says the user is done with ends when
//! its window closes or the app quits, if tmux finds it idle; a
//! connection that drops ends nothing. Any Shellder that logs in to the
//! host lists what is there ([`list_command`], [`rows`]) and takes one
//! over (`-D`: the client that had it is told, [`TAKEN`]); of the idle
//! ones nobody shows it leaves only so many ([`surplus`]).
//!
//! Needs tmux 3.2 on the host (`send-keys -H`, `pause-after`,
//! `new-session -e`). Without one the command exits with [`NO_TMUX`]
//! before anything else, and the page opens the tab as a plain shell.

use std::collections::VecDeque;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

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

/// What a client says it ended with when another one took the session
/// over (sysexits' EX_TEMPFAIL): the shell goes on there.
pub const TAKEN: i32 = 75;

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
/// `allow-passthrough` is switched on for the server (`-q`: tmux 3.2 has
/// no such option): the tab gets a pane's output as written either way,
/// but a program that finds it off under tmux takes it that nothing it
/// says reaches the terminal and says nothing, Claude Code its
/// notifications.
///
/// The server is started before the session is asked for, and again
/// after a moment that is not the same for two of these: two clients
/// that find no server and each start one at the same time (a window's
/// tabs coming back after the host's reboot) both failed with "server
/// exited unexpectedly" on tmux 3.5a. It is told to stay without a
/// session until ours is there.
///
/// The client's input goes through a `cat`, and two seconds after that
/// ended (the connection dropped, the app went) a client that is still
/// there is killed: tmux keeps a control client until all of its output
/// is taken, so one whose connection dropped under a flood stayed for
/// ever, and its session was one that another client seemed to show.
/// Which process it is the client says itself, in an option of the
/// server's named after this sh, taken back when it ends.
/// This sh is what is hung up on, and waits for the client's own end.
fn client_command(socket: &str, name: &str, shell: Option<&str>, dir: Option<&str>) -> String {
    format!(
        "sh -c '{FIND_TMUX}case \"$(\"$t\" -V 2>/dev/null)\" in \
         \"\"|\"tmux \"[0-2].*|\"tmux 3.\"[01]|\"tmux 3.\"[01][a-z]) exit {NO_TMUX} ;; esac; \
         c=\"$(printf %b \"{1}\")\"; d=\"$(printf %b \"{2}\")\"; unset TMUX; n=0; \
         until {0} start-server \\; set -s exit-empty off >/dev/null 2>&1 && \
         {0} show -s exit-empty >/dev/null 2>&1; do \
         n=$((n+1)); [ $n -lt 10 ] || break; \
         sleep 0.$(($$ % 9 + 1)) 2>/dev/null || sleep 1; done; \
         trap \"\" HUP; exec 3<&0; {{ (cat <&3; exec >/dev/null; sleep 2; \
         p=\"$({0} show -sv @client-$$)\" && [ -n \"$p\" ] && kill -9 \"$p\") 2>/dev/null & }} | \
         {{ exec 3<&-; {0} -C start-server \\; set -g history-limit {HISTORY} \\; \
         set -g default-terminal xterm-256color \\; \
         set -gq allow-passthrough on \\; \
         new-session -A -D -s {name} -e COLORTERM=truecolor ${{d:+-c \"$d\"}} ${{c:+\"$c\"}} \\; \
         set -s exit-empty on \\; set -sF @client-$$ \"#{{client_pid}}\"; s=$?; \
         {0} set -su @client-$$ >/dev/null 2>&1; exit $s; }}'",
        tmux(socket),
        shellint::octal(shell.unwrap_or("")),
        shellint::octal(dir.unwrap_or("")),
    )
}

/// The client's command on the server in use, for a test that runs it
/// without a terminal's reader.
#[doc(hidden)]
pub fn client(name: &str, shell: Option<&str>) -> String {
    client_command(&socket(), name, shell, None)
}

/// The command that ends a session nobody is a client of, for
/// `remotefs`'s `sh`: no error where it is gone already.
pub fn end_command(name: &str) -> String {
    format!(
        "{FIND_TMUX}{} kill-session -t ={name} 2>/dev/null; true",
        tmux(&socket())
    )
}

/// A shell on a host's server, as any Shellder's list has it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Row {
    pub name: String,
    /// `idle`, `jobs` or `run` (`tmuxcc::shell_state`; `idle` too for a
    /// shell that says nothing but is alone on its terminal), or empty:
    /// not known.
    pub state: String,
    /// Where it is, and the command it started last (what runs in it,
    /// for a shell that does not say).
    pub dir: String,
    pub cmd: String,
    /// Seconds since anything happened in it, by the host's own clock.
    pub ago: u64,
    /// A client shows it now.
    pub attached: bool,
    /// The user left it there to come back to (*Detach*).
    pub left: bool,
}

/// The host's kept shells, for `remotefs`'s `sh`: the time there, a line
/// a session, and the processes on their terminals. Nothing where there
/// is no tmux or no server of ours.
pub fn list_command() -> String {
    let t = tmux(&socket());
    let fields = [
        "s",
        "#{session_name}",
        "#{session_attached}",
        "#{session_activity}",
        &format!("#{{{}}}", tmuxcc::LEFT),
        "#{pane_tty}",
        "#{pane_current_command}",
        "#{pane_path}",
        "#{pane_current_path}",
        &format!("#{{{}}}", tmuxcc::CMD),
    ]
    .join("\t");
    format!(
        "{FIND_TMUX}l=\"$({t} -u list-sessions -F '{fields}' 2>/dev/null)\"; \
         if [ -n \"$l\" ]; then printf 't\\t%s\\n%s\\n' \"$(date +%s)\" \"$l\"; \
         ps -o tty= -t \"$({t} list-sessions -F '#{{s|/dev/||:pane_tty}}' 2>/dev/null | tr '\\n' ',' | sed 's/,$//')\" 2>/dev/null; fi; true"
    )
}

/// What [`list_command`] said.
pub fn rows(said: &str) -> Vec<Row> {
    let now: u64 = said
        .lines()
        .find_map(|l| l.strip_prefix("t\t"))
        .and_then(|n| n.trim().parse().ok())
        .unwrap_or(0);
    // How many processes a terminal has, by its name without the /dev/.
    let mut on: std::collections::HashMap<&str, usize> = Default::default();
    for l in said.lines().filter(|l| !l.contains('\t')) {
        *on.entry(l.trim()).or_default() += 1;
    }
    said.lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.splitn(10, '\t').collect();
            let ["s", name, attached, at, left, tty, program, path, current, cmd] = f[..] else {
                return None;
            };
            if !valid_name(name) {
                return None;
            }
            let state = match tmuxcc::shell_state(path) {
                Some(s) => s,
                None if on.get(tty.trim_start_matches("/dev/")) == Some(&1) => "idle",
                None => "",
            };
            let cmd = cmd.split_once(' ').map_or(program, |(_, words)| words);
            Some(Row {
                name: name.into(),
                state: state.into(),
                dir: current.into(),
                cmd: cmd.into(),
                ago: now.saturating_sub(at.parse().unwrap_or(now)),
                attached: attached != "0",
                left: left == "1",
            })
        })
        .collect()
}

/// The idle shells over `limit`, the ones used longest ago first in
/// mind: none that a client shows, that a tab `held` says is its, that
/// was left there on purpose, or that has anything running.
pub fn surplus(rows: &[Row], limit: usize, held: &dyn Fn(&str) -> bool) -> Vec<String> {
    let mut idle: Vec<&Row> = rows
        .iter()
        .filter(|r| r.state == "idle" && !r.attached && !r.left && !held(&r.name))
        .collect();
    idle.sort_by_key(|r| r.ago);
    idle.iter().skip(limit).map(|r| r.name.clone()).collect()
}

/// The command that ends those of [`surplus`], each only if no client
/// came to it and nothing was started in it meanwhile.
pub fn end_surplus_command(names: &[String]) -> String {
    let t = tmux(&socket());
    let mut c = FIND_TMUX.to_string();
    for name in names.iter().filter(|n| valid_name(n)) {
        c.push_str(&format!(
            "{t} if-shell -F -t '={name}:' '#{{&&:#{{==:#{{session_attached}},0}},#{{!=:#{{m:*shellder=run,#{{pane_path}}}},1}}}}' \
             'kill-session -t ={name}' 2>/dev/null; "
        ));
    }
    c + "true"
}

/// What becomes of the session as its tab goes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Leave {
    /// It ends if its shell is at its prompt with nothing running.
    IfIdle,
    /// It stays, the user's to come back to.
    There,
}

/// What an answer of tmux's is to.
enum Want {
    Nothing,
    Word,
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

/// Said to tmux before the client goes; false when it could not be. It
/// has been heard once [`heard`].
pub(super) fn leave(control: &Mutex<Control>, how: Leave) -> bool {
    let mut c = control.lock().unwrap_or_else(|e| e.into_inner());
    let Some(pane) = c.pane.clone() else {
        return false;
    };
    let line = match how {
        Leave::IfIdle => tmuxcc::end_if_idle(&pane),
        Leave::There => tmuxcc::set(&pane, tmuxcc::LEFT, "1"),
    };
    c.send(&line, Want::Nothing).is_ok()
}

/// Every command sent has been answered.
pub(super) fn heard(control: &Mutex<Control>) -> bool {
    control
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .wants
        .is_empty()
}

/// The command the shell started, for whoever lists it.
pub(super) fn note(control: &Mutex<Control>, cmd: &str) {
    let at = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs());
    let words: String = cmd
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(200)
        .collect();
    let mut c = control.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(pane) = c.pane.clone() {
        let _ = c.send(
            &tmuxcc::set(&pane, tmuxcc::CMD, &format!("{at} {words}")),
            Want::Nothing,
        );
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
        let session = name.to_string();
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
                // The shell's word on itself, asked for once.
                let mut told = false;
                // When another client came to the session.
                let mut joined: Option<Instant> = None;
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
                        Some(Event::Joined { session: s }) if s == session => {
                            joined = Some(Instant::now());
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
                                Some(Want::Word) => {
                                    if let Some(l) = lines.first().filter(|_| ok) {
                                        out.extend_from_slice(&tmuxcc::word(l));
                                    }
                                }
                                Some(Want::Under) if ok => under = lines,
                                Some(Want::Shown) => {
                                    if let (true, Some(s)) = (ok, &state) {
                                        out.extend_from_slice(&tmuxcc::restore(s, &under, &lines));
                                    }
                                    under.clear();
                                    phase = Phase::Live;
                                    // Asked after the capture, so that a
                                    // prompt drawn while it was on its
                                    // way is not missed; and the session
                                    // is one that was shown, left there
                                    // no more.
                                    if !std::mem::replace(&mut told, true) {
                                        let mut c = lock();
                                        let pane = c.pane.clone().unwrap_or_default();
                                        for (line, want) in [
                                            (tmuxcc::ask_word(&pane), Want::Word),
                                            (tmuxcc::set(&pane, tmuxcc::SEEN, "1"), Want::Nothing),
                                            (tmuxcc::unset(&pane, tmuxcc::LEFT), Want::Nothing),
                                        ] {
                                            let _ = c.send(&line, want);
                                        }
                                    }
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
                let (mut code, why) = client.reap(&flag);
                // Ended well right after another client came: that one
                // detached this one (`-D`), the shell did not end.
                if code == 0 && joined.is_some_and(|t| t.elapsed() < Duration::from_secs(5)) {
                    code = TAKEN;
                }
                // ssh's last words (why it could not log in, why the
                // connection went) are on no screen here: said in the
                // terminal.
                if code != 0 && code != NO_TMUX && code != TAKEN {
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

    #[test]
    fn a_hosts_shells_are_read_and_the_idle_ones_over_the_limit_told() {
        let said = "t\t1000\n\
            s\tone\t0\t400\t\t/dev/pts/1\tzsh\tfile://h/a#shellder=idle\t/a\t390 make all\n\
            s\ttwo\t0\t900\t\t/dev/pts/2\tpython\tfile://h/b#shellder=run\t/b\t900 python \"x\"\ty\n\
            s\tthree\t1\t100\t\t/dev/pts/3\tzsh\tfile://h/c#shellder=idle\t/c\t\n\
            s\tfour\t0\t100\t1\t/dev/pts/4\tzsh\tfile://h/c#shellder=idle\t/c\t\n\
            s\tfive\t0\t300\t\t/dev/ttys005\tsh\t\t/d\t\n\
            s\tsix\t0\t200\t\t/dev/pts/6\tsh\t\t/d\t\n\
            s\tseven\t0\t100\t\t/dev/pts/7\tzsh\tfile://h/c#shellder=jobs\t/c\t\n\
            s\tbad name\t0\t100\t\t/dev/pts/8\tzsh\t\t/c\t\n\
            ttys005\npts/6 \npts/6\n";
        let got = rows(said);
        let states: Vec<_> = got.iter().map(|r| (&r.name[..], &r.state[..])).collect();
        assert_eq!(
            states,
            [
                ("one", "idle"),
                ("two", "run"),
                ("three", "idle"),
                ("four", "idle"),
                ("five", "idle"),
                ("six", ""),
                ("seven", "jobs")
            ]
        );
        assert_eq!((got[0].ago, &got[0].cmd[..]), (600, "make all"));
        assert_eq!((got[4].ago, &got[4].cmd[..]), (700, "sh"));
        assert!(got[2].attached && !got[2].left && got[3].left);
        // The one used last stays; the ones shown, left, held, at work or
        // not known are not counted.
        assert_eq!(surplus(&got, 1, &|_| false), ["five"]);
        assert_eq!(surplus(&got, 0, &|n| n == "one"), ["five"]);
        assert!(surplus(&got, 2, &|_| false).is_empty());
        assert!(rows("").is_empty());
    }

    /// What the shells of a Linux host say of themselves, listed there
    /// and the surplus ended, with Docker: bash, zsh and fish with the
    /// shell integration and a dash without. Four clients that find no
    /// server at the same time all get their session.
    #[test]
    #[ignore = "needs Docker"]
    fn a_linux_hosts_shells_say_what_they_are_at() {
        let shell = |sh: &str| {
            format!(
                "tmux -L shellder -f /dev/null new-session -d -s {sh} -e SHELL=/usr/bin/{sh} \"$(printf %b \"{}\")\"",
                shellint::octal(&shellint::remote_command(Some("/tmp")))
            )
        };
        let keys =
            |name: &str, line: &str| format!("tmux -L shellder send-keys -t {name} '{line}' Enter");
        let list = list_command();
        let client = |n: &str| {
            format!(
                "(sleep 6 | {} >/dev/null 2>&1) &",
                client_command("race", n, None, None)
            )
        };
        let script = [
            "export DEBIAN_FRONTEND=noninteractive LANG=C.UTF-8".into(),
            "(apt-get -qq update && apt-get -qq install -y tmux zsh fish procps) >/tmp/apt 2>&1 || { echo @noapt; tail -5 /tmp/apt; exit; }"
                .into(),
            // Startup files with a hook that reports the directory
            // too, as oh-my-zsh's and vte's do.
            r#"printf "%s\n" "precmd() { printf '\033]7;file://h/x\007'; }" >/root/.zshrc"#.into(),
            r#"printf "%s\n" "PROMPT_COMMAND='printf \"\033]7;file://h/x\007\"'" >/root/.bash_profile"#.into(),
            ["a", "b", "c", "d"].map(client).join(" "),
            "sleep 4; echo \"@race $(tmux -L race list-sessions | wc -l)\"".into(),
            shell("bash"),
            shell("zsh"),
            shell("fish"),
            "tmux -L shellder new-session -d -s dash /bin/dash".into(),
            "sleep 3; echo @prompt".into(),
            list.clone(),
            keys("bash", "sleep 50"),
            keys("zsh", "sleep 50"),
            keys("fish", "sleep 50"),
            keys("dash", "sleep 50"),
            "sleep 1; echo @runs".into(),
            list.clone(),
            "for s in bash zsh fish dash; do tmux -L shellder send-keys -t $s C-c; done; sleep 1"
                .into(),
            keys("bash", "sleep 60 &"),
            keys("zsh", "sleep 60 &"),
            keys("fish", "sleep 60 &"),
            "sleep 1; echo @jobs".into(),
            list.clone(),
            end_surplus_command(&["dash".into(), "gone".into()]),
            "echo @ended".into(),
            list,
        ]
        .join("\n");
        let o = Command::new("docker")
            .args(["run", "--rm", "-i", "debian:stable-slim", "sh"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .and_then(|mut c| {
                // Read whole before it runs: its commands share the stdin.
                let all = format!("main() {{\n{script}\n}}\nmain </dev/null\n");
                c.stdin.take().unwrap().write_all(all.as_bytes())?;
                c.wait_with_output()
            })
            .unwrap();
        let said = format!(
            "{}{}",
            String::from_utf8_lossy(&o.stdout),
            String::from_utf8_lossy(&o.stderr)
        );
        let part = |name: &str| -> Vec<(String, String)> {
            let text = said
                .split('@')
                .find_map(|p| p.strip_prefix(name))
                .unwrap_or("");
            rows(text).into_iter().map(|r| (r.name, r.state)).collect()
        };
        let all = |bash: &str, dash: &str, fish: &str, zsh: &str| {
            [("bash", bash), ("dash", dash), ("fish", fish), ("zsh", zsh)]
                .map(|(n, s)| (n.to_string(), s.to_string()))
                .to_vec()
        };
        assert!(!said.contains("@noapt"), "no packages to be had: {said}");
        assert!(said.contains("@race 4"), "{said}");
        assert_eq!(
            part("prompt"),
            all("idle", "idle", "idle", "idle"),
            "{said}"
        );
        assert_eq!(part("runs"), all("run", "", "run", "run"), "{said}");
        assert_eq!(part("jobs"), all("jobs", "idle", "jobs", "jobs"), "{said}");
        assert_eq!(part("ended").len(), 3, "{said}");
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
             case \"$*\" in *\" -C \"*) ;; *) exit 0 ;; esac\n\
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
        let said = said.split("<;><set><-sF><@client-").next().unwrap();
        assert_eq!(code, Some(0));
        assert!(
            said.starts_with("<-L><sock><-f></dev/null><-C><start-server><;><set>")
                && said.ends_with(
                    "<new-session><-A><-D><-s><tab1><-e><COLORTERM=truecolor><;><set><-s><exit-empty><on>"
                ),
            "{said}"
        );
        assert!(
            said.contains("<;><set><-gq><allow-passthrough><on><;>"),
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
            said.contains("<-c></srv/my site's><sh -c 'echo \"$HOME\"; exec zsh -l'><;>"),
            "{said}"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
