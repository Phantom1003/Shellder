//! Hosts reached through another machine (`core::hops`), against two
//! containers `Tests/hops.sh` brings up: `box`, which this machine's ssh
//! config names and whose own config names the rest, and a host behind
//! it that nothing here can reach or has a key for. Its names are read,
//! and through each of them a login, a command and a copy both ways go:
//! straight, with a key that has a passphrase, through a ProxyCommand
//! and through a ProxyJump of the box's. Run by the script twice, with
//! the ssh binary and with ssh in this process.

use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use shellder::core::prompt::{Kind, Origin, PromptHandler, PromptRequest};
use shellder::core::remotefs::remote;
use shellder::core::ssh::{self, FileSource, IdleMode};
use shellder::core::transfer::{TransferJob, TransferRun};
use shellder::core::{embedded, hops, platform, session, tasks};

struct Answers(Mutex<Vec<(String, Kind)>>);

impl PromptHandler for Answers {
    fn ask(&self, req: &PromptRequest) -> Option<String> {
        self.0.lock().unwrap().push((req.host.clone(), req.kind));
        (req.kind == Kind::Passphrase).then(|| "open sesame".into())
    }
}

fn copy(from: FileSource, source: &str, to: FileSource, destination: &str) {
    let job = TransferJob {
        from,
        to,
        source: source.into(),
        destination: destination.into(),
        resume: false,
    };
    let run = TransferRun::new();
    let out = run.run(&job, TransferRun::total(&job), |_| {});
    assert_eq!(out.status, 0, "{}", out.text());
}

#[test]
#[ignore = "needs the containers of Tests/hops.sh"]
fn hosts_of_another_machine() {
    let asked = Arc::new(Answers(Mutex::new(Vec::new())));
    session::set_prompt_handler(asked.clone());
    let sh = |host: &str, c: &str| remote::shell_within(host, c, Duration::from_secs(30));
    let at = Instant::now();

    let names = hops::names("box").unwrap();
    assert_eq!(names, ["inner", "locked", "proxied", "jumped"]);
    assert!(hops::resolve("box", "$(touch x)").is_err());

    let outside = sh("box", "hostname").stdout;
    for name in &names {
        let (host, new) = hops::resolve("box", name).unwrap();
        assert_eq!((host.as_str(), new), (format!("box~{name}").as_str(), true));
        // The host key is the box's to know: nobody is asked about it.
        let out = sh(&host, "cat /etc/inside; hostname");
        assert_eq!(out.status, 0, "{host}: {}", out.text());
        assert!(out.stdout.starts_with("inside\n"), "{host}: {out:?}");
        assert!(!out.stdout.contains(outside.trim()));
        println!("{host}: {:?}", at.elapsed());
    }
    assert_eq!(
        *asked.0.lock().unwrap(),
        [("box~locked".to_string(), Kind::Passphrase)]
    );
    assert!(!hops::resolve("box", "inner").unwrap().1);

    // A copy, on the login the command made or on one of its own.
    let dir = std::env::var("SHELLDER_STATE_DIR").unwrap();
    std::fs::write(format!("{dir}/up"), b"over two machines").unwrap();
    let inner = || FileSource::Host("box~inner".into());
    copy(FileSource::Local, &format!("{dir}/up"), inner(), "/tmp/");
    std::fs::create_dir_all(format!("{dir}/down")).unwrap();
    copy(
        inner(),
        "/tmp/up",
        FileSource::Local,
        &format!("{dir}/down/"),
    );
    assert_eq!(
        std::fs::read(format!("{dir}/down/up")).unwrap(),
        b"over two machines"
    );
    println!("copies: {:?}", at.elapsed());

    // The master, for the ssh binary: its socket is up, and a command
    // goes through it.
    if !platform::embedded_ssh() {
        session::close_all();
        let host = "box~inner";
        let r = ssh::resolve(host).unwrap();
        assert!(ssh::multiplexed(&r), "{r:?}");
        let mut m = ssh::spawn_master(host, &r, IdleMode::None, asked.clone()).unwrap();
        while !ssh::master_alive(host) {
            assert!(m.is_running(), "{:?}", m.last_line());
            assert!(at.elapsed() < Duration::from_secs(60));
            std::thread::sleep(Duration::from_millis(50));
        }
        ssh::forget_master(host);
        assert!(sh(host, "cat /etc/inside").stdout.starts_with("inside"));
        println!("master: {:?}", at.elapsed());
        m.terminate();
    }

    // The box keeps a task whose tabs name the hosts as it does.
    let task = serde_json::json!({ "id": "t1", "tag": "teal otter", "dir": "/tmp", "layout": { "tabs": [
        { "host": "box", "kind": "shell" }, { "host": "box~inner", "kind": "shell" }], "active": 1 } });
    assert_eq!(
        tasks::write("box", "me/w", true, &task).unwrap(),
        tasks::Written::Ok
    );
    let raw = sh("box", "cat ~/.local/state/shellder/tasks/t1.task").stdout;
    assert!(
        raw.contains(r#""host":"inner""#) && !raw.contains("box"),
        "{raw}"
    );
    let got = tasks::take("box", "you/w", "t1").unwrap().unwrap();
    assert_eq!(got.by, "me/w");
    assert_eq!(got.task["layout"]["tabs"][1]["host"], "box~inner");
    assert_eq!(
        tasks::write("box", "me/w", false, &task).unwrap(),
        tasks::Written::Taken
    );
    tasks::end("box", "t1").unwrap();
    assert!(tasks::list("box").unwrap().is_empty());
    assert_eq!(
        tasks::write("box", "you/w", false, &task).unwrap(),
        tasks::Written::Gone
    );

    println!("tasks: {:?}", at.elapsed());

    // No agent is left on the box once this app goes.
    hops::close_all();
    println!("closed: {:?}", at.elapsed());
    let _ = Origin::Session;
    let end = Instant::now() + Duration::from_secs(10);
    loop {
        let left = sh(
            "box",
            "ls -d /tmp/shellder-agent-* 2>/dev/null; ps -o args | grep '^ssh-agent'",
        )
        .stdout;
        if left.is_empty() {
            break;
        }
        assert!(Instant::now() < end, "left on the box: {left}");
        std::thread::sleep(Duration::from_millis(200));
    }
    session::close_all();
    embedded::close_all();
    println!("all: {:?}", at.elapsed());
}
