//! The app's own ways to a host where ssh is in this process
//! (`SHELLDER_EMBEDDED_SSH=1`, as on a phone), against the throwaway sshd
//! of `tests/common`: commands, listings, a file's bytes and the
//! Console's reading through one login shared by whoever asks during it;
//! a terminal that opens at once, logs in, takes keys and a size and ends;
//! copies both ways, a folder, going on from a copy cut short and
//! cancelled; then the daemon's master: up, carrying all of that with no
//! login of their own, a host behind it through it, and down again.

mod common;

use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use shellder::core::embedded;
use shellder::core::forward::{self, Direction};
use shellder::core::monitor;
use shellder::core::prompt::{Kind, Origin, PromptHandler, PromptRequest};
use shellder::core::remotefs::{fs, remote};
use shellder::core::session;
use shellder::core::ssh::{self, FileSource, IdleMode};
use shellder::core::term::{Launch, Terminal};
use shellder::core::transfer::{TransferJob, TransferRun};

const HOST: &str = "shjt-emb";
const BEHIND: &str = "shjt-emb-behind";

struct Answers {
    seen: Mutex<Vec<(Origin, Kind)>>,
}

impl PromptHandler for Answers {
    fn ask(&self, req: &PromptRequest) -> Option<String> {
        self.seen.lock().unwrap().push((req.origin, req.kind));
        match req.kind {
            Kind::Confirm => Some("yes".into()),
            Kind::Passphrase => Some(common::PASSPHRASE.into()),
            _ => None,
        }
    }
}

fn copy(job: TransferJob) -> (i32, String) {
    let run = TransferRun::new();
    let total = TransferRun::total(&job);
    let out = run.run(&job, total, |_| {});
    (out.status, out.text())
}

fn job(from: FileSource, source: &str, to: FileSource, destination: &str) -> TransferJob {
    TransferJob {
        from,
        to,
        source: source.into(),
        destination: destination.into(),
        resume: false,
    }
}

enum Said {
    Output(Vec<u8>),
    Exit(i32),
}

/// A terminal's output so far, once it holds `text`.
fn shows(said: &mpsc::Receiver<Said>, shown: &mut Vec<u8>, text: &str) {
    let end = Instant::now() + Duration::from_secs(20);
    while !shown.windows(text.len()).any(|w| w == text.as_bytes()) {
        match said.recv_timeout(end.saturating_duration_since(Instant::now())) {
            Ok(Said::Output(b)) => shown.extend_from_slice(&b),
            Ok(Said::Exit(c)) => panic!("ended with {c} before {text:?}"),
            Err(_) => panic!("{text:?} not shown: {:?}", String::from_utf8_lossy(shown)),
        }
    }
}

fn ends(said: &mpsc::Receiver<Said>) -> i32 {
    let end = Instant::now() + Duration::from_secs(20);
    loop {
        match said.recv_timeout(end.saturating_duration_since(Instant::now())) {
            Ok(Said::Exit(c)) => return c,
            Ok(Said::Output(_)) => {}
            Err(_) => panic!("the terminal did not end"),
        }
    }
}

#[test]
fn the_app_reaches_a_host_through_ssh_in_process() {
    let Some(sshd) = common::Sshd::start("embapp") else {
        return;
    };
    std::env::set_var("SHELLDER_EMBEDDED_SSH", "1");
    let d = sshd.dir.clone();
    // A ControlPath, which ssh in this process has no use for; and a host
    // behind the first one.
    sshd.configure(
        HOST,
        &format!(
            "    ControlPath {d}/cm-%C\n\
             Host {BEHIND}\n    HostName 127.0.0.1\n    Port {}\n    User {}\n    IdentityFile {d}/id\n\
             UserKnownHostsFile {d}/known_hosts\n    ProxyJump {HOST}\n",
            sshd.port, sshd.user
        ),
    );
    let handler = Arc::new(Answers {
        seen: Mutex::new(vec![]),
    });
    let h: Arc<dyn PromptHandler> = handler.clone();
    session::set_prompt_handler(h.clone());
    let asked = || handler.seen.lock().unwrap().clone();
    let there = || FileSource::Host(HOST.into());
    assert!(!remote::through_master(HOST));

    // Whoever asks during the login shares it: one host key question,
    // one passphrase.
    let callers: Vec<_> = (0..4)
        .map(|_| std::thread::spawn(|| embedded::for_host(HOST).expect("a login")))
        .collect();
    let all: Vec<_> = callers.into_iter().map(|t| t.join().unwrap()).collect();
    assert!(all.iter().all(|c| Arc::ptr_eq(c, &all[0])));
    drop(all);
    assert_eq!(
        asked(),
        vec![
            (Origin::Session, Kind::Confirm),
            (Origin::Session, Kind::Passphrase)
        ]
    );

    // Commands as the listings and the Console give them, in sh whatever
    // the login shell is; the listings, a file's bytes, the reading.
    let out = remote::shell(HOST, "echo hi; echo oops >&2; exit 4");
    assert_eq!(out.status, 4, "{}", out.text());
    assert_eq!(
        (out.stdout.as_str(), out.stderr.as_str()),
        ("hi\n", "oops\n")
    );
    let out = remote::shell_within(HOST, "sleep 5", Duration::from_millis(300));
    assert_eq!(out.status, -1);
    assert!(fs::home(&there()).unwrap().starts_with('/'));
    let items = fs::list(&there(), &d).unwrap();
    assert!(items.iter().any(|i| i.name == "config"), "{items:?}");
    let noise = common::noise(5_000, 7);
    std::fs::write(format!("{d}/n.bin"), &noise).unwrap();
    assert_eq!(
        fs::read(&there(), &format!("{d}/n.bin"), 10_000).unwrap(),
        (noise.clone(), false)
    );
    let parts = vec!["cpu".to_string()];
    let snap = monitor::fetch(HOST, &parts).expect("a reading");
    assert!(snap.load.is_some() && !snap.hostname.is_empty(), "{snap:?}");
    assert_eq!(asked().len(), 2, "no other login");

    // A terminal: there at once, its keys waiting for the channel, the
    // size the one last given, and its end.
    let (tx, said) = mpsc::channel();
    let end = tx.clone();
    let term = Terminal::open(
        HOST,
        Launch::Shell {
            dir: None,
            integration: false,
        },
        80,
        24,
        h.clone(),
        move |b| {
            let _ = tx.send(Said::Output(b.to_vec()));
        },
        move |c| {
            let _ = end.send(Said::Exit(c));
        },
    )
    .expect("a terminal");
    term.resize(100, 30);
    term.write(b"echo $((6*7))-\"x\"; stty size\n").unwrap();
    let mut shown = Vec::new();
    shows(&said, &mut shown, "42-x");
    shows(&said, &mut shown, "30 100");
    term.write(b"exit 5\n").unwrap();
    assert_eq!(ends(&said), 5);
    assert!(!term.is_running());
    // One hung up on ends too.
    let (tx, said) = mpsc::channel();
    let end = tx.clone();
    let term = Terminal::open(
        HOST,
        Launch::Command("sleep 30"),
        80,
        24,
        h.clone(),
        move |b| {
            let _ = tx.send(Said::Output(b.to_vec()));
        },
        move |c| {
            let _ = end.send(Said::Exit(c));
        },
    )
    .unwrap();
    std::thread::sleep(Duration::from_millis(300));
    term.close();
    ends(&said);

    // Copies: a file up and down, a folder, one cut short and completed,
    // one cancelled.
    let local = format!("{d}/local");
    let remote_dir = format!("{d}/remote");
    std::fs::create_dir_all(format!("{local}/tree/sub")).unwrap();
    std::fs::create_dir_all(&remote_dir).unwrap();
    let big = common::noise(300_000, 9);
    std::fs::write(format!("{local}/big.bin"), &big).unwrap();
    std::fs::write(format!("{local}/tree/a.txt"), "a\n").unwrap();
    std::fs::write(format!("{local}/tree/sub/b.txt"), "b\n").unwrap();
    let up = job(
        FileSource::Local,
        &format!("{local}/big.bin"),
        there(),
        &remote_dir,
    );
    assert!(up.logs_in(), "no master up");
    assert_eq!(copy(up.clone()), (0, String::new()));
    assert_eq!(std::fs::read(format!("{remote_dir}/big.bin")).unwrap(), big);
    assert_eq!(
        copy(job(
            FileSource::Local,
            &format!("{local}/tree"),
            there(),
            &remote_dir
        )),
        (0, String::new())
    );
    assert_eq!(
        std::fs::read_to_string(format!("{remote_dir}/tree/sub/b.txt")).unwrap(),
        "b\n"
    );
    let down_dir = format!("{d}/down");
    std::fs::create_dir_all(&down_dir).unwrap();
    assert_eq!(
        copy(job(
            there(),
            &format!("{remote_dir}/tree"),
            FileSource::Local,
            &down_dir
        )),
        (0, String::new())
    );
    assert_eq!(
        std::fs::read_to_string(format!("{down_dir}/tree/a.txt")).unwrap(),
        "a\n"
    );
    // Cut short, then gone on with: both ways.
    let cut = |path: &str| {
        let mut b = std::fs::read(path).unwrap();
        b.truncate(100_000);
        std::fs::write(path, b).unwrap();
    };
    cut(&format!("{remote_dir}/big.bin"));
    let mut again = up.clone();
    again.resume = true;
    assert_eq!(copy(again).0, 0);
    assert_eq!(std::fs::read(format!("{remote_dir}/big.bin")).unwrap(), big);
    assert_eq!(
        copy(job(
            there(),
            &format!("{remote_dir}/big.bin"),
            FileSource::Local,
            &down_dir
        ))
        .0,
        0
    );
    cut(&format!("{down_dir}/big.bin"));
    let mut down = job(
        there(),
        &format!("{remote_dir}/big.bin"),
        FileSource::Local,
        &down_dir,
    );
    down.resume = true;
    assert_eq!(copy(down).0, 0);
    assert_eq!(std::fs::read(format!("{down_dir}/big.bin")).unwrap(), big);
    // Into a folder that is not there: refused.
    let (code, why) = copy(job(
        FileSource::Local,
        &format!("{local}/big.bin"),
        there(),
        &format!("{d}/none"),
    ));
    assert!(code != 0 && why.contains("none"), "{why}");
    // Cancelled.
    let run = TransferRun::new();
    run.cancel();
    let out = run.run(&up, None, |_| {});
    assert!(
        out.status != 0 && out.text().contains("cancelled"),
        "{}",
        out.text()
    );
    assert_eq!(asked().len(), 2, "the copies took the login there was");

    // The daemon's master: up, then everything goes through it, a host
    // behind it through it (its own passphrase only, the hop being the
    // master), and once it is down nothing goes through it.
    embedded::close_all();
    let resolved = ssh::resolve(HOST).unwrap();
    let mut master = ssh::spawn_master(HOST, &resolved, IdleMode::None, h.clone()).unwrap();
    let up_by = Instant::now() + Duration::from_secs(20);
    while !master.authenticated() {
        assert!(master.is_running(), "{:?}", master.last_line());
        assert!(Instant::now() < up_by, "the master did not come up");
        std::thread::sleep(Duration::from_millis(50));
    }
    assert_eq!(asked()[2..], [(Origin::Master, Kind::Passphrase)]);
    assert!(remote::through_master(HOST));
    assert!(!up.logs_in());
    assert_eq!(remote::shell(HOST, "echo via").stdout, "via\n");
    assert_eq!(copy(up.clone()).0, 0);
    assert_eq!(asked().len(), 3, "nothing logs in beside the master");

    // Forwards on the master. A port here to the host's sshd, which
    // greets whoever connects; a port the host's sshd picks, to a
    // listener here (the host being this machine, it is reached here
    // too); both taken back.
    use std::io::{Read, Write};
    let l = forward::establish(HOST, Direction::Local, None, Some(sshd.port)).unwrap();
    let mut s = std::net::TcpStream::connect(("127.0.0.1", l.local)).unwrap();
    s.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let mut greeting = [0u8; 8];
    s.read_exact(&mut greeting).unwrap();
    assert_eq!(&greeting, b"SSH-2.0-");
    drop(s);
    let here = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let here_port = here.local_addr().unwrap().port();
    let r = forward::establish(HOST, Direction::Remote, Some(here_port), None).unwrap();
    assert!(r.remote > 0);
    let mut s = std::net::TcpStream::connect(("127.0.0.1", r.remote)).unwrap();
    s.write_all(b"through").unwrap();
    let (mut came, _) = here.accept().unwrap();
    came.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let mut got = [0u8; 7];
    came.read_exact(&mut got).unwrap();
    assert_eq!(&got, b"through");
    drop((s, came));
    assert_eq!(forward::active(HOST), [l, r]);
    forward::cancel(HOST, l).unwrap();
    forward::cancel(HOST, r).unwrap();
    assert!(forward::active(HOST).is_empty());
    std::thread::sleep(Duration::from_millis(200));
    assert!(std::net::TcpStream::connect(("127.0.0.1", l.local)).is_err());
    assert!(std::net::TcpStream::connect(("127.0.0.1", r.remote)).is_err());
    assert_eq!(remote::shell(BEHIND, "echo behind").stdout, "behind\n");
    let behind = embedded::for_host(BEHIND).unwrap();
    assert_eq!(
        asked()[3..],
        [(Origin::Session, Kind::Passphrase)],
        "the hop is the master"
    );
    master.terminate();
    assert!(!master.is_running());
    assert!(!remote::through_master(HOST));
    // The host behind went with its hop.
    let by = Instant::now() + Duration::from_secs(5);
    while !behind.is_closed() {
        assert!(Instant::now() < by, "the host behind stayed up");
        std::thread::sleep(Duration::from_millis(50));
    }
    embedded::close_all();
}
