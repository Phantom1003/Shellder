//! A kept shell (`core::term::kept`) on this machine, on a tmux server
//! of the test's own (its socket named after the test's pid, killed and
//! its socket file removed at the end): what the shell writes comes to
//! the terminal, what is typed reaches it, the size is the terminal's;
//! a terminal hung up on leaves the shell, and the one that comes back
//! is drawn what the pane holds, the lines scrolled away too, and is
//! the same shell; a terminal ended takes the session with it. The
//! shell is the account's own, through its login shell as the app
//! starts it. Then the same on a host, the throwaway sshd of
//! `tests/common` (skipped without one): the client's command through
//! ssh and the account's login shell, the login's questions answered on
//! the asking pty. Skipped without a tmux of 3.2 or later; CI does not
//! run it.
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::sync::Arc;
use std::time::{Duration, Instant};

use shellder::core::prompt::{Kind, PromptHandler, PromptRequest};
use shellder::core::ssh;
use shellder::core::term::kept::{Leave, TAKEN};
use shellder::core::term::Terminal;

mod common;

const HOST: &str = "shjt-kept";

/// The throwaway sshd's login asks for the host key and the key's
/// passphrase.
struct Answers;

impl PromptHandler for Answers {
    fn ask(&self, req: &PromptRequest) -> Option<String> {
        match req.kind {
            Kind::Confirm => Some("yes".into()),
            Kind::Passphrase => Some(common::PASSPHRASE.into()),
            _ => None,
        }
    }
}

/// The test's tmux server, by its socket's name: killed when dropped.
struct Server(String);

impl Server {
    fn tmux(&self) -> Command {
        let mut c = Command::new("tmux");
        c.args(["-L", &self.0, "-f", "/dev/null"]);
        c
    }

    fn sessions(&self) -> String {
        let o = self.tmux().arg("list-sessions").output().unwrap();
        String::from_utf8_lossy(&o.stdout).into_owned()
    }
}

impl Drop for Server {
    fn drop(&mut self) {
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

enum Said {
    Output(Vec<u8>),
    Exit(i32),
}

struct Tab {
    term: Terminal,
    said: Receiver<Said>,
    shown: Vec<u8>,
    /// How much of `shown` has been looked through.
    looked: usize,
    /// Set: the terminal's next piece of output is not taken for
    /// `STALL`, as by a page that has stopped parsing.
    stall: Arc<AtomicBool>,
}

/// Longer than the kept shell's `pause-after`.
const STALL: Duration = Duration::from_secs(8);

impl Tab {
    fn open(server: &Server, host: &str, cols: u16, rows: u16) -> Tab {
        let (tx, said) = mpsc::channel();
        let end = tx.clone();
        let stall = Arc::new(AtomicBool::new(false));
        let stalls = stall.clone();
        let term = Terminal::open_kept_on(
            &server.0,
            host,
            "tab",
            None,
            false,
            cols,
            rows,
            Arc::new(Answers),
            move |bytes| {
                if stalls.swap(false, Ordering::SeqCst) {
                    std::thread::sleep(STALL);
                }
                let _ = tx.send(Said::Output(bytes.to_vec()));
            },
            move |code| {
                let _ = end.send(Said::Exit(code));
            },
        )
        .expect("the terminal opens");
        Tab {
            term,
            said,
            shown: Vec::new(),
            looked: 0,
            stall,
        }
    }

    /// Everything shown so far, once it holds `text`. (A flood is
    /// looked through once: each piece with the end of the one before.)
    fn shows(&mut self, text: &str) -> String {
        let end = Instant::now() + Duration::from_secs(40);
        loop {
            let from = self.looked.saturating_sub(text.len());
            if find(&self.shown[from..], text.as_bytes()) {
                break;
            }
            self.looked = self.shown.len();
            match self
                .said
                .recv_timeout(end.saturating_duration_since(Instant::now()))
            {
                Ok(Said::Output(b)) => self.shown.extend_from_slice(&b),
                Ok(Said::Exit(code)) => panic!("ended with {code} before {text:?}"),
                Err(_) => panic!(
                    "{text:?} not shown; the last of it {:?}",
                    String::from_utf8_lossy(&self.shown[self.shown.len().saturating_sub(600)..])
                ),
            }
        }
        String::from_utf8_lossy(&self.shown).into_owned()
    }

    fn ends(&mut self) -> i32 {
        let end = Instant::now() + Duration::from_secs(15);
        loop {
            match self
                .said
                .recv_timeout(end.saturating_duration_since(Instant::now()))
            {
                Ok(Said::Exit(code)) => return code,
                Ok(Said::Output(_)) => {}
                Err(_) => panic!("the terminal did not end"),
            }
        }
    }
}

fn find(hay: &[u8], needle: &[u8]) -> bool {
    hay.windows(needle.len().max(1)).any(|w| w == needle)
}

/// tmux 3.2 or later is here.
fn tmux_can() -> bool {
    let Ok(o) = Command::new("tmux").arg("-V").output() else {
        return false;
    };
    let v = String::from_utf8_lossy(&o.stdout);
    let mut n = v
        .trim()
        .trim_start_matches("tmux ")
        .trim_start_matches("next-")
        .split('.')
        .map(|p| {
            p.chars()
                .take_while(char::is_ascii_digit)
                .collect::<String>()
        });
    let major: u32 = n.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let minor: u32 = n.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    (major, minor) >= (3, 2)
}

#[test]
fn a_kept_shell_stays_when_its_terminal_goes_and_comes_back_whole() {
    if !tmux_can() {
        eprintln!("skipped: no tmux of 3.2 or later here");
        return;
    }
    let server = Server(format!("shellder-test-kept-{}", std::process::id()));
    // Before anything is logged: the test's own state directory, the
    // throwaway sshd's when there is one.
    let sshd = common::Sshd::start("kept");
    let scratch = std::env::temp_dir().join(format!("shellder-kept-{}", std::process::id()));
    match &sshd {
        Some(sshd) => sshd.configure(HOST, ""),
        None => {
            std::fs::create_dir_all(&scratch).unwrap();
            std::env::set_var("SHELLDER_STATE_DIR", &scratch);
        }
    }
    whole(&server, ssh::LOCAL, true);
    if sshd.is_some() {
        whole(&server, HOST, false);
        // And where ssh is in this process, as on a phone: the client in
        // a channel of the host's connection.
        std::env::set_var("SHELLDER_EMBEDDED_SSH", "1");
        whole(&server, HOST, false);
        std::env::remove_var("SHELLDER_EMBEDDED_SSH");
    } else {
        eprintln!("no sshd here: not done on a host");
        let _ = std::fs::remove_dir_all(&scratch);
    }
}

/// A kept shell on `host` from its start to its end; with `flood`, the
/// pause under flow control too.
fn whole(server: &Server, host: &str, flood: bool) {
    // What is typed reaches the shell and what it writes comes back.
    // (What is waited for is spelled so that the command's echo does not
    // hold it.)
    let mut t = Tab::open(server, host, 80, 24);
    assert!(t.term.is_kept());
    t.term.write(b"echo sta\"rted\"-1\r").unwrap();
    t.shows("started-1\r\n");

    // The terminal's size is the shell's.
    t.term.resize(100, 30);
    t.term.write(b"stty size\r").unwrap();
    t.shows("30 100\r\n");

    // Enough lines for some to scroll away, and a variable of this shell.
    t.term
        .write(b"mark=kept; seq 1 300; echo all-\"printed\"\r")
        .unwrap();
    t.shows("all-printed\r\n");

    // Hung up on, as a window closed or an app quit does: the shell stays.
    // (An ssh hung up on says so in its exit status; the client on this
    // machine, whose pipe closed, ends well.)
    t.term.close();
    let code = t.ends();
    assert!(code == 0 || !ssh::is_local(host), "ended with {code}");
    assert!(
        server.sessions().starts_with("tab:"),
        "{}",
        server.sessions()
    );

    // Back: drawn what the pane holds before anything is typed, the
    // lines scrolled away included, each once.
    let mut t = Tab::open(server, host, 100, 30);
    let shown = t.shows("all-printed");
    assert!(shown.contains("\x1b[2J\x1b[3J"), "cleared first: {shown:?}");
    for line in ["\n1\x1b[0m\r\n", "\n150\x1b[0m\r\n", "\n300\x1b[0m\r\n"] {
        assert_eq!(shown.matches(line).count(), 1, "{line:?}");
    }
    // The same shell.
    t.term.write(b"echo \"$mark\"-shell\r").unwrap();
    t.shows("kept-shell\r\n");

    if flood {
        // Output that goes on (tmux looks at how far behind a client is when
        // more comes) and that the terminal does not take for a while: tmux pauses the
        // pane and throws the meantime's output away; the terminal goes on
        // from what the pane holds, drawn again, and with the shell.
        t.shown.clear();
        t.looked = 0;
        t.stall.store(true, Ordering::SeqCst);
        t.term
            .write(
                    b"i=0; while [ $i -lt 110 ]; do seq 1 20000; sleep 0.1; i=$((i+1)); done; echo flood-\"over\"\r",
                )
            .unwrap();
        let shown = t.shows("flood-over");
        assert!(
            shown.contains("\x1b[2J\x1b[3J"),
            "drawn again after the pause"
        );
        t.term.write(b"echo \"$mark\"-still\r").unwrap();
        t.shows("kept-still\r\n");
    }

    // Another client takes it over: the first hears that, and the shell
    // is the same.
    let mut other = Tab::open(server, host, 100, 30);
    // (A flood has pushed the first lines out of what the pane holds.)
    other.shows(if flood { "flood-over" } else { "all-printed" });
    assert_eq!(t.ends(), TAKEN);
    let mut t = other;

    // Left with the word that it may end if it is at rest: it says it is
    // not, and stays, though the client goes at once.
    let says = |state: &str| {
        format!(
            "printf '\\033]7;file://h/x#shellder={state}\\007'; echo sa\"id\"-{state}; sleep 30\r"
        )
    };
    t.term.write(says("run").as_bytes()).unwrap();
    t.shows("said-run\r\n");
    leave(t);
    assert!(
        server.sessions().starts_with("tab:"),
        "{}",
        server.sessions()
    );

    // Ended: the session goes with the terminal.
    let mut t = Tab::open(server, host, 100, 30);
    t.shows("said-run");
    t.term.end();
    assert_eq!(t.ends(), 0);
    assert_eq!(server.sessions(), "");

    // And one at rest is ended by that word.
    let mut t = Tab::open(server, host, 80, 24);
    t.term.write(says("idle").as_bytes()).unwrap();
    t.shows("said-idle\r\n");
    leave(t);
    assert_eq!(server.sessions(), "");
}

/// Gone as with its window, once the client was heard.
fn leave(mut t: Tab) {
    assert!(t.term.leave(Leave::IfIdle));
    let end = Instant::now() + Duration::from_secs(5);
    while !t.term.left() {
        assert!(Instant::now() < end, "not heard");
        std::thread::sleep(Duration::from_millis(10));
    }
    t.term.close();
    t.ends();
}
