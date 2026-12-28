//! What becomes of a kept shell (`core::term::kept`) as its tab goes, on
//! this machine with a tmux server of the test's own: one at its prompt
//! ends when its terminal is told to end it if idle, one at work stays,
//! is listed with the command it runs, and says so to the terminal that
//! comes back; one taken over by another terminal says that to the
//! first; and the idle ones over a number are ended, the ones used
//! longest ago first. Skipped without tmux 3.2 or zsh.

use std::process::{Command, Stdio};
use std::sync::mpsc::{self, Receiver};
use std::sync::Arc;
use std::time::{Duration, Instant};

use shellder::core::prompt::{PromptHandler, PromptRequest};
use shellder::core::remotefs::remote;
use shellder::core::ssh;
use shellder::core::term::kept::{self, Leave, Row};
use shellder::core::term::Terminal;

struct Nobody;

impl PromptHandler for Nobody {
    fn ask(&self, _: &PromptRequest) -> Option<String> {
        None
    }
}

/// The test's tmux server and directory, gone when dropped.
struct Place {
    socket: String,
    dir: std::path::PathBuf,
}

impl Drop for Place {
    fn drop(&mut self) {
        let _ = Command::new("tmux")
            .args(["-L", &self.socket, "-f", "/dev/null", "kill-server"])
            .output();
        let tmp = std::env::var("TMUX_TMPDIR").unwrap_or_else(|_| "/tmp".into());
        let uid = unsafe { libc::getuid() };
        let _ = std::fs::remove_file(format!("{tmp}/tmux-{uid}/{}", self.socket));
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

struct Tab {
    term: Terminal,
    said: Receiver<Result<Vec<u8>, i32>>,
    shown: String,
}

impl Tab {
    fn open(name: &str) -> Tab {
        let (tx, said) = mpsc::channel();
        let end = tx.clone();
        let term = Terminal::open_kept(
            ssh::LOCAL,
            name,
            None,
            true,
            80,
            24,
            Arc::new(Nobody),
            move |b| {
                let _ = tx.send(Ok(b.to_vec()));
            },
            move |code| {
                let _ = end.send(Err(code));
            },
        )
        .expect("the terminal opens");
        Tab {
            term,
            said,
            shown: String::new(),
        }
    }

    fn shows(&mut self, text: &str) {
        let end = Instant::now() + Duration::from_secs(20);
        while !self.shown.contains(text) {
            match self.said.recv_timeout(end - Instant::now()) {
                Ok(Ok(b)) => self.shown.push_str(&String::from_utf8_lossy(&b)),
                Ok(Err(code)) => panic!("ended with {code} before {text:?}: {:?}", self.shown),
                Err(_) => panic!("{text:?} not shown: {:?}", self.shown),
            }
        }
    }

    fn ends(&self) -> i32 {
        let end = Instant::now() + Duration::from_secs(10);
        loop {
            match self.said.recv_timeout(end - Instant::now()) {
                Ok(Err(code)) => return code,
                Ok(Ok(_)) => {}
                Err(_) => panic!("the terminal did not end"),
            }
        }
    }

    /// Gone as with its window.
    fn leave(self, how: Leave) {
        assert!(self.term.leave(how));
        let end = Instant::now() + Duration::from_secs(5);
        while !self.term.left() {
            assert!(Instant::now() < end, "not heard");
            std::thread::sleep(Duration::from_millis(10));
        }
        self.term.close();
        self.ends();
    }
}

fn list() -> Vec<Row> {
    kept::rows(&remote::shell(ssh::LOCAL, &kept::list_command()).stdout)
}

fn names() -> Vec<String> {
    list().into_iter().map(|r| r.name).collect()
}

fn state(name: &str) -> String {
    list()
        .into_iter()
        .find(|r| r.name == name)
        .map_or("gone".into(), |r| r.state)
}

fn becomes(name: &str, want: &str) {
    let end = Instant::now() + Duration::from_secs(10);
    while state(name) != want {
        assert!(
            Instant::now() < end,
            "{name} is {:?}, not {want}",
            state(name)
        );
        std::thread::sleep(Duration::from_millis(50));
    }
}

fn becomes_shown(name: &str, want: bool) {
    let end = Instant::now() + Duration::from_secs(8);
    while !list().iter().any(|r| r.name == name && r.attached == want) {
        assert!(Instant::now() < end, "{name}: attached is not {want}");
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[test]
fn a_shell_goes_or_stays_by_what_it_is_at() {
    let zsh = std::path::Path::new("/bin/zsh");
    if Command::new("tmux").arg("-V").output().is_err() || !zsh.exists() {
        eprintln!("skipped: no tmux or no zsh here");
        return;
    }
    let id = std::process::id();
    let place = Place {
        socket: format!("shellder-test-leave-{id}"),
        dir: std::env::temp_dir().join(format!("shellder-leave-{id}")),
    };
    // A zsh with startup files of its own: none.
    let dot = place.dir.join("zdot");
    std::fs::create_dir_all(&dot).unwrap();
    std::fs::write(dot.join(".zshrc"), "PS1='%% '\n").unwrap();
    std::env::set_var("SHELLDER_STATE_DIR", &place.dir);
    std::env::set_var("SHELLDER_TMUX_SOCKET", &place.socket);
    std::env::set_var("ZDOTDIR", &dot);
    std::env::set_var("SHELL", zsh);

    // A new one, not taken for one come back to; at its prompt it ends.
    let mut idle = Tab::open("idle");
    idle.shows("\x1b]133;A\x07");
    assert!(!idle.shown.contains("back=1"), "{:?}", idle.shown);
    becomes("idle", "idle");
    assert!(list()[0].attached);
    idle.leave(Leave::IfIdle);
    assert_eq!(names(), Vec::<String>::new());

    // One at work stays though told the same, with its command.
    let mut busy = Tab::open("busy");
    busy.shows("\x1b]133;A\x07");
    busy.term.write(b"sleep 4; echo wo\"ken\"\r").unwrap();
    busy.shows("\x1b]133;C");
    busy.term.note("sleep 4; echo wo\"ken\"");
    busy.leave(Leave::IfIdle);
    let row = &list()[0];
    assert_eq!(
        (&row.name[..], &row.state[..], &row.cmd[..], row.attached),
        ("busy", "run", "sleep 4; echo wo\"ken\"", false)
    );
    // Back while it runs: said to run, since when and what.
    let mut again = Tab::open("busy");
    again.shows("\x1b]133;A;back=1\x07\x1b]133;C;start=");
    again.shows("cmdline_url=sleep%204");
    // Taken over: the first terminal hears that, the shell goes on.
    let mut other = Tab::open("busy");
    assert_eq!(again.ends(), kept::TAKEN);
    other.shows("\x1b]133;C;start=");
    other.leave(Leave::IfIdle);
    // Done with nobody there: the host knows.
    becomes("busy", "idle");

    // Left on purpose: said so, and not after someone came back.
    let mut left = Tab::open("left");
    left.shows("\x1b]133;A\x07");
    left.leave(Leave::There);
    becomes("left", "idle");
    let on_purpose = |n: &str| list().iter().any(|r| r.name == n && r.left);
    assert!(on_purpose("left") && !on_purpose("busy"));

    // A client whose terminal is gone while the shell writes on and on
    // does not stay: tmux itself keeps it until its output is taken.
    let mut flood = Command::new("sh")
        .args(["-c", &kept::client("flood", Some("yes"))])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .unwrap();
    becomes_shown("flood", true);
    std::thread::sleep(Duration::from_millis(300));
    drop((flood.stdin.take(), flood.stdout.take()));
    becomes_shown("flood", false);
    flood.wait().unwrap();
    let options = Command::new("tmux")
        .args(["-L", &place.socket, "show", "-s"])
        .output()
        .unwrap();
    assert!(!String::from_utf8_lossy(&options.stdout).contains("@client"));
    remote::shell(ssh::LOCAL, &kept::end_command("flood"));

    // Two more, hung up on as by a connection that dropped: they stay,
    // and over the number the one used longest ago goes.
    for name in ["old", "new"] {
        std::thread::sleep(Duration::from_millis(1100));
        let mut t = Tab::open(name);
        t.shows("\x1b]133;A\x07");
        becomes(name, "idle");
        t.term.close();
        t.ends();
    }
    let over = kept::surplus(&list(), 1, &|n| n == "busy");
    assert_eq!(over, ["old"]);
    remote::shell(ssh::LOCAL, &kept::end_surplus_command(&over));
    assert_eq!(names(), ["busy", "left", "new"]);

    let mut back = Tab::open("left");
    back.shows("back=1");
    becomes("left", "idle");
    assert!(!on_purpose("left"));
}
