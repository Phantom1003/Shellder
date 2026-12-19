//! tmux's control mode against a real tmux, a server of the test's own
//! (a socket named after the test's pid, no config file, killed at the
//! end): what `core::tmuxcc` reads and writes is what tmux says and
//! takes. A client on pipes, with no terminal: a shell's output comes as
//! it was written, an OSC of the shell integration included; what is
//! typed goes in as hex; the size is the client's; the session outlives
//! its client, and one that comes back gets what the pane holds, the
//! lines scrolled away too, and the same shell. Skipped where no tmux is
//! installed; CI does not run it.
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::time::{Duration, Instant};

use shellder::core::tmuxcc::{self, Event, Parser};

/// The test's tmux server, by its socket's name: killed when dropped.
struct Server(String);

impl Server {
    fn tmux(&self) -> Command {
        let mut c = Command::new("tmux");
        c.args(["-L", &self.0, "-f", "/dev/null"]);
        c
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        // The socket's path first: a server that is gone cannot say it,
        // and leaves the file behind.
        let socket = self
            .tmux()
            .args(["display-message", "-p", "#{socket_path}"])
            .output()
            .ok()
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .filter(|p| p.ends_with(&self.0));
        let _ = self.tmux().arg("kill-server").output();
        // A server that ended by itself (its last session did) says no
        // path: the file is where tmux puts its sockets.
        let dir = std::env::var("TMUX_TMPDIR").unwrap_or_else(|_| "/tmp".into());
        let usual = format!("{dir}/tmux-{}/{}", unsafe { libc::getuid() }, self.0);
        for path in socket.into_iter().chain([usual]) {
            let _ = std::fs::remove_file(path);
        }
    }
}

/// A client in control mode: its commands in, its events out.
struct Client {
    child: Child,
    stdin: Option<ChildStdin>,
    events: Receiver<Event>,
}

impl Client {
    fn start(server: &Server, args: &[&str]) -> Client {
        let mut child = server
            .tmux()
            .arg("-C")
            .args(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("tmux starts");
        let stdin = child.stdin.take();
        let out = child.stdout.take().unwrap();
        let (tx, events) = mpsc::channel();
        std::thread::spawn(move || {
            let mut parser = Parser::new();
            let mut reader = BufReader::new(out);
            let mut line = Vec::new();
            loop {
                line.clear();
                match reader.read_until(b'\n', &mut line) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {}
                }
                let l = line.strip_suffix(b"\n").unwrap_or(&line);
                if let Some(e) = parser.line(l) {
                    if tx.send(e).is_err() {
                        break;
                    }
                }
            }
        });
        Client {
            child,
            stdin,
            events,
        }
    }

    fn send(&mut self, line: &str) {
        let stdin = self.stdin.as_mut().expect("the client takes commands");
        writeln!(stdin, "{line}").unwrap();
        stdin.flush().unwrap();
    }

    fn type_in(&mut self, pane: &str, text: &str) {
        for line in tmuxcc::keys(pane, text.as_bytes()) {
            self.send(&line);
        }
    }

    /// The events until `done` says so of one, that one included.
    fn until(&mut self, what: &str, mut done: impl FnMut(&Event) -> bool) -> Vec<Event> {
        let end = Instant::now() + Duration::from_secs(10);
        let mut got = Vec::new();
        loop {
            let left = end.saturating_duration_since(Instant::now());
            match self.events.recv_timeout(left) {
                Ok(e) => {
                    let last = done(&e);
                    got.push(e);
                    if last {
                        return got;
                    }
                }
                Err(_) => panic!("{what}: not seen; got {got:?}"),
            }
        }
    }

    /// A pane's output until it holds `text`.
    fn output_with(&mut self, pane: &str, text: &str) -> Vec<u8> {
        let mut all = Vec::new();
        self.until(text, |e| {
            if let Event::Output { pane: p, data } = e {
                if p == pane {
                    all.extend_from_slice(data);
                }
            }
            find(&all, text.as_bytes())
        });
        all
    }

    /// The answer to a command sent just now.
    fn reply(&mut self, command: &str) -> (bool, Vec<Vec<u8>>) {
        self.send(command);
        let got = self.until(command, |e| matches!(e, Event::Reply { .. }));
        match got.into_iter().last() {
            Some(Event::Reply { ok, lines, .. }) => (ok, lines),
            _ => unreachable!(),
        }
    }
}

fn find(hay: &[u8], needle: &[u8]) -> bool {
    hay.windows(needle.len().max(1)).any(|w| w == needle)
}

#[test]
fn a_shell_through_control_mode_keeps_what_it_showed() {
    if Command::new("tmux").arg("-V").output().is_err() {
        eprintln!("skipped: no tmux here");
        return;
    }
    let server = Server(format!("shellder-test-{}", std::process::id()));
    let new = [
        "new-session",
        "-A",
        "-s",
        "tab",
        "-x",
        "80",
        "-y",
        "24",
        "env",
        "PS1=ready> ",
        "sh",
    ];
    let mut c = Client::start(&server, &new);
    // The answer to the command the client was started with, then the
    // shell's prompt, from the session's one pane.
    let mut shown = Vec::new();
    let first = c.until("the prompt", |e| {
        if let Event::Output { data, .. } = e {
            shown.extend_from_slice(data);
        }
        find(&shown, b"ready> ")
    });
    assert!(
        matches!(first[0], Event::Reply { ok: true, .. }),
        "{first:?}"
    );
    let pane = match first.last() {
        Some(Event::Output { pane, .. }) => pane.clone(),
        _ => unreachable!(),
    };

    // What the shell writes arrives as written: the mark a shell
    // integration sends, a tab, a backslash.
    c.type_in(&pane, "printf 'a\\033]133;A\\007b\\tc\\\\d\\n'\r");
    let out = c.output_with(&pane, "c\\d\r\n");
    assert!(
        find(&out, b"a\x1b]133;A\x07b\tc\\d\r\n"),
        "{:?}",
        String::from_utf8_lossy(&out)
    );

    // The client's size is the shell's.
    let (ok, _) = c.reply(&tmuxcc::resize(100, 30));
    assert!(ok);
    c.type_in(&pane, "stty size\r");
    c.output_with(&pane, "30 100\r\n");

    // Enough lines for some to scroll away. (What is waited for is
    // spelled so that the command's echo does not hold it.)
    c.type_in(&pane, "mark=kept; seq 1 200; echo all-\"printed\"\r");
    c.output_with(&pane, "all-printed\r\n");
    let (ok, lines) = c.reply(&tmuxcc::ask_state(&pane));
    assert!(ok);
    let state = tmuxcc::state(&lines[0]).expect("the state reads");
    assert_eq!(state.pane, pane);
    assert_eq!(state.size, (100, 30));
    assert!(!state.alternate);
    assert_eq!(state.cursor.1, 29, "the cursor is on the last line");

    // A command tmux does not know is an answer that failed, and the
    // next one is answered as ever.
    let (ok, lines) = c.reply("no-such-command");
    assert!(!ok && !lines.is_empty());

    // The client goes as an app that quits does: its pipe closes. tmux
    // says so and the session stays.
    c.stdin = None;
    c.until("the client's end", |e| matches!(e, Event::Exit { .. }));
    assert!(c.child.wait().unwrap().success());
    let list = server.tmux().arg("list-sessions").output().unwrap();
    assert!(
        String::from_utf8_lossy(&list.stdout).starts_with("tab:"),
        "{list:?}"
    );

    // Back: the same session, told nothing of what was on the screen
    // until asked, and then all of it.
    let mut c = Client::start(&server, &["new-session", "-A", "-s", "tab"]);
    // (A client's first answer is to the command it was started with.)
    c.until("attached", |e| matches!(e, Event::Reply { .. }));
    let (ok, lines) = c.reply(&tmuxcc::capture(&pane));
    assert!(ok);
    let has = |s: &str| lines.iter().any(|l| l == s.as_bytes());
    assert!(
        has("1") && has("200") && has("all-printed") && has("30 100"),
        "{} lines",
        lines.len()
    );
    assert!(lines.len() > 200);
    // The same shell: a variable set before is not there in a new one.
    c.type_in(&pane, "echo \"$mark\"-shell\r");
    c.output_with(&pane, "kept-shell\r\n");

    // Under flow control the output comes as extended output, read the
    // same.
    let (ok, _) = c.reply(&tmuxcc::pause_after(5));
    assert!(ok, "tmux 3.2 or later");
    c.type_in(&pane, "echo flow-\"on\"\r");
    c.output_with(&pane, "flow-on\r\n");

    // The shell exits: the session ends and the client is told.
    c.type_in(&pane, "exit\r");
    c.until("the session's end", |e| matches!(e, Event::Exit { .. }));
    assert!(c.child.wait().unwrap().success());
}
