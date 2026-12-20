//! The embedded transport (`core::embedded`, ssh in process) against the
//! throwaway sshd of `common`: the host key never seen is asked about and
//! learnt, the key's passphrase is asked for, commands run with their
//! input, output, errors and status, a pty follows a resize, a pipe
//! carries bytes both ways, a ProxyJump goes over a channel of the hop,
//! and a host key that changed is refused. Needs /usr/sbin/sshd and
//! ssh-keygen (and ssh, for `ssh -G`); one test, since the config is
//! given through the environment.

mod common;

use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use shellder::core::embedded::{Connection, Stream};
use shellder::core::prompt::{Kind, Origin, PromptHandler, PromptRequest};
use shellder::core::ssh;

#[derive(Default)]
struct Answers {
    seen: Mutex<Vec<(Kind, String)>>,
}

impl Answers {
    fn kinds(&self) -> Vec<Kind> {
        self.seen
            .lock()
            .unwrap()
            .drain(..)
            .map(|(k, _)| k)
            .collect()
    }
}

impl PromptHandler for Answers {
    fn ask(&self, req: &PromptRequest) -> Option<String> {
        self.seen
            .lock()
            .unwrap()
            .push((req.kind, req.prompt.clone()));
        match req.kind {
            Kind::Confirm => Some("yes".into()),
            Kind::Passphrase => Some(common::PASSPHRASE.into()),
            _ => None,
        }
    }
}

fn connect(alias: &str, answers: &Arc<Answers>) -> Result<Connection, String> {
    let resolved = ssh::resolve(alias)?;
    Connection::connect(
        alias,
        &resolved,
        answers.clone(),
        Origin::Master,
        &ssh::resolve,
    )
}

/// Read from the stream until `want` has come, or fail after ten seconds.
fn read_until(s: &mut std::os::unix::net::UnixStream, want: &str) -> String {
    s.set_read_timeout(Some(Duration::from_millis(200)))
        .unwrap();
    let start = Instant::now();
    let mut got = Vec::new();
    let mut buf = [0u8; 4096];
    while !String::from_utf8_lossy(&got).contains(want) {
        assert!(
            start.elapsed() < Duration::from_secs(10),
            "never saw {want:?} in {:?}",
            String::from_utf8_lossy(&got)
        );
        match s.read(&mut buf) {
            Ok(0) => panic!(
                "closed before {want:?}: {:?}",
                String::from_utf8_lossy(&got)
            ),
            Ok(n) => got.extend_from_slice(&buf[..n]),
            Err(_) => {}
        }
    }
    String::from_utf8_lossy(&got).into_owned()
}

#[test]
fn ssh_in_process_logs_in_and_carries_commands_terminals_and_pipes() {
    let Some(sshd) = common::Sshd::start("embedded") else {
        return;
    };
    sshd.configure(
        "emb",
        "Host emb-via\n    HostName 127.0.0.1\n    ProxyJump emb\n",
    );
    // The hop's own entry gives it no port or key: write them out.
    let d = &sshd.dir;
    let config = std::fs::read_to_string(format!("{d}/config")).unwrap();
    std::fs::write(
        format!("{d}/config"),
        config.replace(
            "    ProxyJump emb\n",
            &format!(
                "    ProxyJump emb\n    Port {}\n    User {}\n    IdentityFile {d}/id\n    IdentitiesOnly yes\n    UserKnownHostsFile {d}/known_hosts\n",
                sshd.port, sshd.user
            ),
        ),
    )
    .unwrap();

    // A host key never seen, then the key's passphrase.
    let answers = Arc::new(Answers::default());
    let c = connect("emb", &answers).expect("login");
    let seen = answers.seen.lock().unwrap().clone();
    assert_eq!(
        seen.iter().map(|s| s.0).collect::<Vec<_>>(),
        [Kind::Confirm, Kind::Passphrase]
    );
    assert!(
        seen[0].1.contains("key fingerprint is SHA256:"),
        "{}",
        seen[0].1
    );
    assert!(
        seen[1].1.starts_with("Enter passphrase for key '"),
        "{}",
        seen[1].1
    );
    answers.kinds();

    // Commands: output, errors, status, input, a deadline.
    let out = c.exec("echo out; echo err >&2; exit 3", b"", None);
    assert_eq!(
        (out.stdout.as_str(), out.stderr.as_str(), out.status),
        ("out\n", "err\n", 3)
    );
    let out = c.exec("tr a-z A-Z", b"hello", Some(Duration::from_secs(10)));
    assert_eq!((out.stdout.as_str(), out.status), ("HELLO", 0));
    let started = Instant::now();
    let out = c.exec("sleep 5", b"", Some(Duration::from_millis(300)));
    assert_eq!(out.status, -1);
    assert!(out.stderr.contains("timed out"), "{}", out.stderr);
    assert!(started.elapsed() < Duration::from_secs(3));
    // The connection outlives a command given up.
    assert_eq!(c.exec("echo again", b"", None).stdout, "again\n");

    // A terminal: a shell on a pty, which follows a resize.
    let t: Stream = c
        .open(Some("sh"), Some(("xterm-256color", 80, 24)))
        .expect("pty");
    let mut local = t.try_clone_local().unwrap();
    local.write_all(b"echo $((6*7))\n").unwrap();
    read_until(&mut local, "42");
    t.resize(100, 30);
    std::thread::sleep(Duration::from_millis(200));
    local.write_all(b"stty size\n").unwrap();
    read_until(&mut local, "30 100");
    local.write_all(b"exit 5\n").unwrap();
    assert_eq!(t.wait(Some(Duration::from_secs(10))), Some(5));

    // A pipe: bytes both ways, the end of the input passed on.
    let p = c.open(Some("tr a-z A-Z"), None).expect("pipe");
    let mut local = p.try_clone_local().unwrap();
    local.write_all(b"abc").unwrap();
    local.shutdown(std::net::Shutdown::Write).unwrap();
    let mut all = String::new();
    local.read_to_string(&mut all).unwrap();
    assert_eq!(all, "ABC");
    assert_eq!(p.wait(Some(Duration::from_secs(10))), Some(0));

    // A second login: the host key is known now.
    let again = connect("emb", &answers).expect("second login");
    assert_eq!(answers.kinds(), [Kind::Passphrase]);
    drop(again);

    // Through a jump host: the hop and the host each log in.
    let via = connect("emb-via", &answers).expect("login through the hop");
    assert_eq!(via.exec("echo via", b"", None).stdout, "via\n");
    assert_eq!(answers.kinds(), [Kind::Passphrase, Kind::Passphrase]);
    drop(via);

    // Nobody answers: no login.
    struct Nobody;
    impl PromptHandler for Nobody {
        fn ask(&self, _: &PromptRequest) -> Option<String> {
            None
        }
    }
    let resolved = ssh::resolve("emb").unwrap();
    let err = Connection::connect(
        "emb",
        &resolved,
        Arc::new(Nobody),
        Origin::Master,
        &ssh::resolve,
    )
    .err()
    .expect("no login without the passphrase");
    assert!(err.contains("Permission denied"), "{err}");

    // A host key that changed is refused, and nothing is asked.
    drop(c);
    let known = format!("{d}/known_hosts");
    let line = std::fs::read_to_string(&known).unwrap();
    let host = line.split_whitespace().next().unwrap().to_string();
    std::fs::write(
        &known,
        format!("{host} ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOb5DYl6ixtbTx0n2SRFQP7GVzYyH/Yk8aiJ5UuTL0Xj\n"),
    )
    .unwrap();
    let err = connect("emb", &answers)
        .err()
        .expect("a changed host key is refused");
    assert!(err.contains("CHANGED"), "{err}");
    assert!(answers.kinds().is_empty());
}
