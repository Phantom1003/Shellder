//! The embedded transport: ssh in this process (russh), for the platforms
//! with no ssh binary to run (a phone; one day Windows).
//!
//! One `Connection` per host is what a ControlMaster is on the desktop:
//! every terminal, command and copy is a channel of it. Its questions are
//! the same ones the pty reader picks out of ssh's terminal (`pty`), asked
//! here from russh's callbacks instead, through the same `PromptHandler`,
//! worded as OpenSSH words them so that what `prompt::classify` and the
//! vault know of a question holds for both: a host key never seen
//! (`Confirm`), a key file's passphrase, a password, the questions of a
//! keyboard-interactive login (a one-time code among them).
//!
//! russh is async; the rest of `core` is threads. One runtime of a couple
//! of threads carries every connection, and what this module hands out
//! blocks: a command's `Output`, and for a terminal or a pipe a local
//! socket (`Stream`), whose other end a task of the runtime joins to the
//! channel, so that the code that reads a pty or a pipe reads it as it
//! reads them.

use std::collections::HashMap;
use std::io;
use std::os::unix::net::UnixStream;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::thread;
use std::time::Duration;

use russh::client::{self, Handle, Handler};
use russh::keys::{self, HashAlg, PrivateKeyWithHashAlg, PublicKey, PublicKeyOrCertificate};
use russh::ChannelMsg;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::mpsc;

use super::catalog::ResolvedHost;
use super::config;
use super::log;
use super::prompt::{self, Kind, Origin, PromptHandler, PromptRequest};
use super::session;
use super::ssh::{self, as_text, timed_out, Output};

mod sftp;
pub use sftp::copy;

/// The runtime every connection runs on.
fn runtime() -> &'static tokio::runtime::Runtime {
    static RT: OnceLock<tokio::runtime::Runtime> = OnceLock::new();
    RT.get_or_init(|| {
        tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .thread_name("embedded-ssh")
            .enable_all()
            .build()
            .expect("tokio runtime")
    })
}

/// What a question carries as `run_id`: no process asks here, so a
/// number of this module's, one per login, from where no pid goes.
fn next_run_id() -> u32 {
    static NEXT: AtomicU32 = AtomicU32::new(1 << 30);
    NEXT.fetch_add(1, Ordering::Relaxed)
}

/// Who answers a login's questions, and under which name.
#[derive(Clone)]
struct Asker {
    handler: Arc<dyn PromptHandler>,
    /// The host as the app knows it (a hop asks under it too, as a
    /// ProxyJump hop does through ssh; the text says who asks).
    host: String,
    origin: Origin,
    run_id: u32,
}

impl Asker {
    /// The handler blocks (the keychain, the user typing): off the
    /// runtime's threads.
    async fn ask(&self, kind: Kind, prompt: String) -> Option<String> {
        let req = PromptRequest {
            host: self.host.clone(),
            prompt,
            kind,
            run_id: self.run_id,
            origin: self.origin,
        };
        let handler = self.handler.clone();
        tokio::task::spawn_blocking(move || handler.ask(&req))
            .await
            .ok()
            .flatten()
    }
}

/// Where one hop of a login goes and as whom.
#[derive(Clone, Debug)]
struct Target {
    hostname: String,
    port: u16,
    user: String,
    identity_files: Vec<PathBuf>,
    known_hosts: Vec<PathBuf>,
    strict: String,
    keepalive: u32,
    /// Reached by this command's stream on the hop, not by a port.
    command: Option<String>,
    /// The socket of an agent on the hop that signs for this login.
    agent: Option<String>,
}

impl Target {
    fn of(r: &ResolvedHost) -> Result<Target, String> {
        let port = r
            .port
            .parse()
            .map_err(|_| format!("Bad port '{}'", r.port))?;
        let known_hosts: Vec<PathBuf> = r
            .known_hosts
            .iter()
            .map(|p| PathBuf::from(config::expand_tilde(p)))
            .collect();
        // An IdentityFile's tokens are ssh's to expand when it reads the
        // key, which `ssh -G` leaves to it.
        let user = super::sshconfig::local_user();
        let tokens = [
            ('d', config::home()),
            ('u', user.as_str()),
            ('h', r.hostname.as_str()),
            ('r', r.user.as_str()),
        ];
        Ok(Target {
            hostname: r.hostname.clone(),
            port,
            user: r.user.clone(),
            identity_files: r
                .identity_files
                .iter()
                .map(|p| {
                    PathBuf::from(config::expand_tilde(&super::sshconfig::percent(p, &tokens)))
                })
                .collect(),
            known_hosts: if known_hosts.is_empty() {
                vec![PathBuf::from(config::expand_tilde("~/.ssh/known_hosts"))]
            } else {
                known_hosts
            },
            strict: strictness(&r.strict_host_key_checking),
            keepalive: r.server_alive_interval,
            command: None,
            agent: None,
        })
    }

    /// The host as a known_hosts line and OpenSSH's questions name it.
    fn shown(&self) -> String {
        if self.port == 22 {
            self.hostname.clone()
        } else {
            format!("[{}]:{}", self.hostname, self.port)
        }
    }
}

/// StrictHostKeyChecking as `check` reads it: `yes`, `no`, `accept-new`
/// or `ask`, from what the config or `ssh -G` says (which says `true`
/// and `false` for yes and no).
fn strictness(value: &str) -> String {
    match value.to_lowercase().as_str() {
        "yes" | "true" => "yes",
        "no" | "false" | "off" => "no",
        "accept-new" => "accept-new",
        _ => "ask",
    }
    .into()
}

/// OpenSSH's name for a key's type, as its question says it.
fn key_kind(key: &PublicKey) -> &'static str {
    if key.algorithm().is_rsa() {
        "RSA"
    } else if key.algorithm().is_ecdsa() {
        "ECDSA"
    } else if key.algorithm().is_ed25519() {
        "ED25519"
    } else {
        "host"
    }
}

/// The remote forwards of a connection: the port on the host, and the
/// one here a connection to it is joined to.
type Forwards = Arc<Mutex<HashMap<u32, u16>>>;

/// russh's side of one hop: the host key's check, and why it refused;
/// the channels of its remote forwards.
struct Client {
    target: Target,
    asker: Asker,
    refused: Arc<Mutex<Option<String>>>,
    forwards: Forwards,
}

impl Client {
    fn refuse(&self, why: String) -> bool {
        *self.refused.lock().unwrap_or_else(|e| e.into_inner()) = Some(why);
        false
    }

    async fn check(&mut self, key: &PublicKey) -> bool {
        let t = &self.target;
        for file in &t.known_hosts {
            match keys::check_known_hosts_path(&t.hostname, t.port, key, file) {
                Ok(true) => return true,
                Ok(false) => {}
                Err(keys::Error::KeyChanged { line }) => {
                    if t.strict == "no" {
                        return true;
                    }
                    return self.refuse(format!(
                        "REMOTE HOST IDENTIFICATION HAS CHANGED: the {} key of {} is not the one in {}:{line}",
                        key_kind(key),
                        t.shown(),
                        file.display()
                    ));
                }
                Err(_) => {}
            }
        }
        // Never seen.
        let take = match t.strict.as_str() {
            "yes" => {
                return self.refuse(format!(
                    "No {} host key is known for {} and you have requested strict checking.\nHost key verification failed.",
                    key_kind(key),
                    t.shown()
                ))
            }
            "no" | "accept-new" => true,
            _ => {
                let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
                let question = format!(
                    "The authenticity of host '{shown} ({shown})' can't be established.\n\
                     {kind} key fingerprint is {fingerprint}.\n\
                     This key is not known by any other names.\n\
                     Are you sure you want to continue connecting (yes/no/[fingerprint])? ",
                    shown = t.shown(),
                    kind = key_kind(key),
                );
                let answer = self.asker.ask(Kind::Confirm, question).await;
                let answer = answer.as_deref().map(str::trim);
                matches!(answer, Some(a) if a.eq_ignore_ascii_case("yes") || a == fingerprint)
            }
        };
        if !take {
            return self.refuse("Host key verification failed.".into());
        }
        if let Some(file) = t.known_hosts.first() {
            if let Some(dir) = file.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            if let Err(e) =
                keys::known_hosts::learn_known_hosts_path(&t.hostname, t.port, key, file)
            {
                super::log::warn(format!(
                    "embedded {}: the host key could not be written to {}: {e}",
                    self.asker.host,
                    file.display()
                ));
            }
        }
        true
    }
}

impl Handler for Client {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let key = key.public_key();
        Ok(self.check(&key).await)
    }

    /// A connection to a port of a remote forward, joined to the port
    /// here it forwards to; one to a port that is not forwarded (any
    /// more) is refused.
    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: russh::Channel<client::Msg>,
        _connected_address: &str,
        connected_port: u32,
        _originator_address: &str,
        _originator_port: u32,
        reply: client::ChannelOpenHandle,
        _session: &mut client::Session,
    ) -> Result<(), Self::Error> {
        let local = self
            .forwards
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&connected_port)
            .copied();
        let Some(local) = local else {
            return Ok(());
        };
        reply.accept().await;
        tokio::spawn(async move {
            if let Ok(mut sock) = tokio::net::TcpStream::connect(("127.0.0.1", local)).await {
                let mut ch = channel.into_stream();
                let _ = tokio::io::copy_bidirectional(&mut sock, &mut ch).await;
            }
        });
        Ok(())
    }
}

/// One logged-in connection to a host: what a master is on the desktop.
pub struct Connection {
    handle: Arc<Handle<Client>>,
    /// The hops it goes through (ProxyJump), held for as long as it is:
    /// its own, or the jump host's master when that is up.
    _hops: Vec<Arc<Connection>>,
    pub host: String,
    /// A number of its own, which no other connection of this run has.
    pub id: u32,
    forwards: Forwards,
    /// The listeners of its local forwards, by port here.
    listening: Mutex<HashMap<u16, tokio::task::AbortHandle>>,
}

impl Drop for Connection {
    fn drop(&mut self) {
        for (_, l) in self
            .listening
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .drain()
        {
            l.abort();
        }
    }
}

/// How a host the config names is resolved: `ssh::resolve` on the
/// desktop, the app's own parser where there is no ssh to ask.
pub type Resolver<'a> = &'a (dyn Fn(&str) -> Result<ResolvedHost, String> + Sync);

/// One hop of a ProxyJump list, `[user@]host[:port]`, resolved as the
/// config has that host and then given the user and port it names.
fn hop(spec: &str, resolve: Resolver) -> Result<ResolvedHost, String> {
    let (user, rest) = match spec.rfind('@') {
        Some(at) => (Some(&spec[..at]), &spec[at + 1..]),
        None => (None, spec),
    };
    let (host, port) = if let Some(r) = rest.strip_prefix('[') {
        let (h, tail) = r.split_once(']').unwrap_or((r, ""));
        (h, tail.strip_prefix(':'))
    } else {
        match rest.rsplit_once(':') {
            Some((h, p)) => (h, Some(p)),
            None => (rest, None),
        }
    };
    let mut r = resolve(host)?;
    if let Some(u) = user {
        r.user = u.to_string();
    }
    if let Some(p) = port {
        r.port = p.to_string();
    }
    Ok(r)
}

impl Connection {
    /// Log in to `host` as `resolved` has it, through its ProxyJump hops,
    /// each a connection of its own whose channel the next one goes over.
    /// The questions go to `handler`.
    pub fn connect(
        host: &str,
        resolved: &ResolvedHost,
        handler: Arc<dyn PromptHandler>,
        origin: Origin,
        resolve: Resolver,
    ) -> Result<Connection, String> {
        let asker = Asker {
            handler: handler.clone(),
            host: host.to_string(),
            origin,
            run_id: next_run_id(),
        };
        if let Some(h) = super::hops::get(host) {
            return Connection::through(host, &h, resolved, &asker);
        }
        if resolved.proxy_command.is_some() {
            return Err("ProxyCommand is not supported without an ssh binary".into());
        }
        let mut hops: Vec<Arc<Connection>> = Vec::new();
        if let Some(list) = &resolved.proxy_jump {
            for spec in list.split(',').map(str::trim).filter(|s| !s.is_empty()) {
                // The first hop through the jump host's master, as ssh's
                // ProxyJump goes through its ControlMaster, when it is up.
                if hops.is_empty() {
                    if let Some(m) = master(spec) {
                        hops.push(m);
                        continue;
                    }
                }
                let r = hop(spec, resolve)?;
                if r.proxy_command.is_some() {
                    return Err(format!(
                        "{spec}: ProxyCommand is not supported without an ssh binary"
                    ));
                }
                let target = Target::of(&r)?;
                let via = hops.last().map(|c| &*c.handle);
                let forwards = Forwards::default();
                let handle = runtime().block_on(login(&target, &asker, via, forwards.clone()))?;
                hops.push(Arc::new(Connection::new(
                    handle,
                    Vec::new(),
                    spec,
                    forwards,
                )));
            }
        }
        let target = Target::of(resolved)?;
        let via = hops.last().map(|c| &*c.handle);
        let forwards = Forwards::default();
        let handle = runtime().block_on(login(&target, &asker, via, forwards.clone()))?;
        Ok(Connection::new(handle, hops, host, forwards))
    }

    /// A host reached through another machine (`hops`): over that
    /// machine's connection, with the keys an agent there signs with.
    fn through(
        host: &str,
        hop: &super::hops::Hop,
        resolved: &ResolvedHost,
        asker: &Asker,
    ) -> Result<Connection, String> {
        let via = for_host_asking(&hop.via, asker.handler.clone(), asker.origin)?;
        // The agent is there for as long as this channel is.
        let (socket, script) = super::hops::agent_script(hop);
        let agent = via.open(Some("sh"), None).and_then(|s| {
            let mut from = s.try_clone_local().map_err(|e| e.to_string())?;
            io::Write::write_all(&mut from, script.as_bytes()).map_err(|e| e.to_string())?;
            super::hops::await_agent(host, hop, &socket, from, asker.handler.clone())?;
            Ok(s)
        });
        if let Err(e) = &agent {
            log::warn(format!("{host}: {e}"));
        }
        let mut target = Target::of(resolved)?;
        target.identity_files.clear();
        target.command = hop.proxy.clone();
        target.agent = agent.is_ok().then_some(socket);
        let forwards = Forwards::default();
        let handle =
            runtime().block_on(login(&target, asker, Some(&via.handle), forwards.clone()))?;
        Ok(Connection::new(handle, vec![via], host, forwards))
    }

    fn new(
        handle: Handle<Client>,
        hops: Vec<Arc<Connection>>,
        host: &str,
        forwards: Forwards,
    ) -> Connection {
        Connection {
            handle: Arc::new(handle),
            _hops: hops,
            host: host.to_string(),
            id: next_run_id(),
            forwards,
            listening: Mutex::new(HashMap::new()),
        }
    }

    /// `-L 127.0.0.1:local:127.0.0.1:remote`: a port here whose
    /// connections are channels to the port on the host's loopback.
    pub fn forward_local(&self, local: u16, remote: u16) -> Result<(), String> {
        let listener = std::net::TcpListener::bind(("127.0.0.1", local))
            .map_err(|e| format!("bind [127.0.0.1]:{local}: {e}"))?;
        listener.set_nonblocking(true).map_err(|e| e.to_string())?;
        let handle = self.handle.clone();
        let rt = runtime();
        let task = rt.spawn(async move {
            let Ok(listener) = tokio::net::TcpListener::from_std(listener) else {
                return;
            };
            while let Ok((mut sock, peer)) = listener.accept().await {
                let handle = handle.clone();
                tokio::spawn(async move {
                    let opened = handle
                        .channel_open_direct_tcpip(
                            "127.0.0.1",
                            remote as u32,
                            peer.ip().to_string(),
                            peer.port() as u32,
                        )
                        .await;
                    if let Ok(ch) = opened {
                        let mut ch = ch.into_stream();
                        let _ = tokio::io::copy_bidirectional(&mut sock, &mut ch).await;
                    }
                });
            }
        });
        if let Some(old) = self
            .listening
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(local, task.abort_handle())
        {
            old.abort();
        }
        Ok(())
    }

    /// Take a local forward back: the port here is let go (what was
    /// connected through it stays until it ends).
    pub fn cancel_local(&self, local: u16) {
        if let Some(l) = self
            .listening
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&local)
        {
            l.abort();
        }
    }

    /// `-R 127.0.0.1:remote:127.0.0.1:local`: a port on the host's
    /// loopback whose connections come here, to the port given. A remote
    /// port of 0 is one sshd picks: the port it picked.
    pub fn forward_remote(&self, remote: u16, local: u16) -> Result<u16, String> {
        let got = runtime()
            .block_on(self.handle.tcpip_forward("127.0.0.1", remote as u32))
            .map_err(|e| format!("remote port forwarding failed for listen port {remote}: {e}"))?;
        let port = if remote == 0 { got } else { remote as u32 };
        let port = u16::try_from(port).map_err(|_| format!("sshd allocated port {port}"))?;
        self.forwards
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(port as u32, local);
        Ok(port)
    }

    pub fn cancel_remote(&self, remote: u16) -> Result<(), String> {
        self.forwards
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&(remote as u32));
        runtime()
            .block_on(self.handle.cancel_tcpip_forward("127.0.0.1", remote as u32))
            .map_err(|e| e.to_string())
    }

    /// Whether the connection is gone (the server closed it, the network
    /// dropped it and the keepalives found out).
    pub fn is_closed(&self) -> bool {
        self.handle.is_closed()
    }

    /// Log out, which closes every channel of it.
    pub fn disconnect(&self) {
        let _ = runtime().block_on(self.handle.disconnect(
            russh::Disconnect::ByApplication,
            "",
            "",
        ));
    }

    /// Run `command` on the host with `input` on its stdin, as `ssh host
    /// command` runs it (in the login shell, `sh -c` where that shell is
    /// sh), and gather its output. Given up after `deadline`.
    pub fn exec(&self, command: &str, input: &[u8], deadline: Option<Duration>) -> Output {
        let work = async {
            let mut ch = self
                .handle
                .channel_open_session()
                .await
                .map_err(|e| e.to_string())?;
            ch.exec(true, command).await.map_err(|e| e.to_string())?;
            if !input.is_empty() {
                ch.data(input).await.map_err(|e| e.to_string())?;
            }
            ch.eof().await.map_err(|e| e.to_string())?;
            let (mut out, mut err, mut status) = (Vec::new(), Vec::new(), -1);
            while let Some(msg) = ch.wait().await {
                match msg {
                    ChannelMsg::Data { data } => out.extend_from_slice(&data),
                    ChannelMsg::ExtendedData { data, ext: 1 } => err.extend_from_slice(&data),
                    ChannelMsg::ExitStatus { exit_status } => status = exit_status as i32,
                    ChannelMsg::Close => break,
                    _ => {}
                }
            }
            Ok::<_, String>(Output {
                status,
                stdout: as_text(out),
                stderr: as_text(err),
            })
        };
        let r = match deadline {
            Some(d) => runtime().block_on(async {
                tokio::time::timeout(d, work)
                    .await
                    .unwrap_or_else(|_| Err(timed_out(d)))
            }),
            None => runtime().block_on(work),
        };
        r.unwrap_or_else(Output::failed)
    }

    /// A channel running `command` (the login shell for none), on a pty
    /// of `term` and the size given when `pty` is set, its standard
    /// streams one local socket: stdout and stderr come out of it as the
    /// host writes them, what is written to it is the stdin.
    pub fn open(
        &self,
        command: Option<&str>,
        pty: Option<(&str, u16, u16)>,
    ) -> Result<Stream, String> {
        let (local, theirs) = UnixStream::pair().map_err(|e| e.to_string())?;
        theirs.set_nonblocking(true).map_err(|e| e.to_string())?;
        let rt = runtime();
        let ch = rt.block_on(async {
            let ch = self
                .handle
                .channel_open_session()
                .await
                .map_err(|e| e.to_string())?;
            if let Some((term, cols, rows)) = pty {
                ch.request_pty(true, term, cols as u32, rows as u32, 0, 0, &[])
                    .await
                    .map_err(|e| e.to_string())?;
            }
            match command {
                Some(c) => ch.exec(true, c).await,
                None => ch.request_shell(true).await,
            }
            .map_err(|e| e.to_string())?;
            Ok::<_, String>(ch)
        })?;
        let (tx, rx) = mpsc::unbounded_channel();
        let exit = Arc::new((Mutex::new(None::<Option<i32>>), Condvar::new()));
        let done = exit.clone();
        rt.spawn(async move {
            let code = match tokio::net::UnixStream::from_std(theirs) {
                Ok(sock) => pump(ch, sock, rx).await,
                Err(_) => None,
            };
            let (lock, cv) = &*done;
            *lock.lock().unwrap_or_else(|e| e.into_inner()) = Some(code);
            cv.notify_all();
        });
        Ok(Stream {
            local,
            control: tx,
            exit,
        })
    }
}

// The hosts' connections.

type Connections = Mutex<Option<HashMap<String, Arc<Connection>>>>;

/// The daemon's connections, a host's master, by host.
static MASTERS: Connections = Mutex::new(None);
/// The connections logged in for a command, a terminal or a copy while
/// the host's master is not up: what a session is to the ssh binary.
static OWN: Connections = Mutex::new(None);

/// A login of `for_host` under way, which whoever wants the same host
/// meanwhile waits for (as `session::for_host` does: one password window,
/// one one-time code).
#[derive(Default)]
struct Login {
    outcome: Mutex<Option<Result<Arc<Connection>, String>>>,
    done: Condvar,
}

static LOGINS: Mutex<Option<HashMap<String, Arc<Login>>>> = Mutex::new(None);

fn live(map: &Connections, host: &str) -> Option<Arc<Connection>> {
    let mut g = map.lock().unwrap_or_else(|e| e.into_inner());
    let m = g.as_mut()?;
    let c = m.get(host)?.clone();
    if c.is_closed() {
        m.remove(host);
        return None;
    }
    Some(c)
}

fn put(map: &Connections, host: &str, c: Arc<Connection>) {
    map.lock()
        .unwrap_or_else(|e| e.into_inner())
        .get_or_insert_with(HashMap::new)
        .insert(host.to_string(), c);
}

/// Take `c` out of `map`, if it is still the host's there.
fn take(map: &Connections, host: &str, c: &Arc<Connection>) {
    if let Some(m) = map.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        if m.get(host).is_some_and(|x| Arc::ptr_eq(x, c)) {
            m.remove(host);
        }
    }
}

/// The host's master, when it is up.
pub fn master(host: &str) -> Option<Arc<Connection>> {
    live(&MASTERS, host)
}

/// How a host is resolved here: as for the ssh binary.
fn resolve(host: &str) -> Result<ResolvedHost, String> {
    ssh::resolve_cached(host)
}

/// A connection to the host for a command, a terminal or a copy: its
/// master when that is up, else one logged in for them (now, when there
/// is none: blocks for the login, its questions answered by the app's
/// handler, `session::prompt_handler`). A caller that comes during
/// another's login for the host waits for it and shares its outcome.
pub fn for_host(host: &str) -> Result<Arc<Connection>, String> {
    for_host_asking(host, session::prompt_handler(), Origin::Session)
}

/// `for_host`, a login's questions asked of `handler` as from `origin`
/// (a terminal's own, say). One that waits for another's login shares
/// it, questions and all.
pub fn for_host_asking(
    host: &str,
    handler: Arc<dyn PromptHandler>,
    origin: Origin,
) -> Result<Arc<Connection>, String> {
    if ssh::is_local(host) {
        return Err("this machine has no connection: its commands run here".into());
    }
    if let Some(c) = master(host).or_else(|| live(&OWN, host)) {
        return Ok(c);
    }
    let waiting = {
        let mut logins = LOGINS.lock().unwrap_or_else(|e| e.into_inner());
        let logins = logins.get_or_insert_with(HashMap::new);
        match logins.get(host) {
            Some(l) => Some(l.clone()),
            None => {
                if let Some(c) = live(&OWN, host) {
                    return Ok(c);
                }
                logins.insert(host.to_string(), Arc::new(Login::default()));
                None
            }
        }
    };
    if let Some(login) = waiting {
        let mut outcome = login.outcome.lock().unwrap_or_else(|e| e.into_inner());
        loop {
            if let Some(o) = outcome.as_ref() {
                return o.clone();
            }
            outcome = login.done.wait(outcome).unwrap_or_else(|e| e.into_inner());
        }
    }
    let outcome =
        resolve(host).and_then(|r| Connection::connect(host, &r, handler, origin, &resolve));
    let outcome = outcome.map(Arc::new);
    match &outcome {
        Ok(c) => {
            log::info(format!("{host}: logged in in process"));
            put(&OWN, host, c.clone());
        }
        Err(e) => log::warn(format!("{host}: could not log in: {e}")),
    }
    let login = LOGINS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_mut()
        .and_then(|m| m.remove(host));
    if let Some(login) = login {
        *login.outcome.lock().unwrap_or_else(|e| e.into_inner()) = Some(outcome.clone());
        login.done.notify_all();
    }
    outcome
}

/// Run `command` on the host as `remotefs::remote::shell` does through a
/// master: `sh` reading it from its stdin, whatever the login shell is.
/// A connection found gone is logged in to again, once.
pub fn shell(host: &str, command: &str, limit: Option<Duration>) -> Output {
    let input = format!("{command}\n");
    for _ in 0..2 {
        let c = match for_host(host) {
            Ok(c) => c,
            Err(e) => return Output::failed(e),
        };
        let out = c.exec("sh", input.as_bytes(), limit);
        if !(out.status == -1 && c.is_closed()) {
            return out;
        }
    }
    Output::failed(format!("the connection to {host} closed"))
}

/// `ssh::run_on_terminal` where ssh is in this process: the command in a
/// channel with a pty, whose output the pty reader reads as it reads
/// ssh's terminal, answering the host's own questions on it (sudo's)
/// through `handler`.
pub fn run_on_terminal(
    host: &str,
    command: &str,
    origin: Origin,
    handler: Arc<dyn PromptHandler>,
) -> Output {
    let opened = for_host_asking(host, handler.clone(), origin)
        .and_then(|c| c.open(Some(command), Some(("dumb", 80, 24))));
    let stream = match opened {
        Ok(s) => s,
        Err(e) => return Output::failed(e),
    };
    let fd = match stream.try_clone_local() {
        Ok(l) => std::os::fd::OwnedFd::from(l),
        Err(e) => return Output::failed(e.to_string()),
    };
    let said = Arc::new(Mutex::new(String::new()));
    super::pty::serve(
        host.to_string(),
        next_run_id(),
        origin,
        fd,
        handler,
        Some(said.clone()),
    );
    let status = stream.wait(Some(Duration::from_secs(5))).unwrap_or(-1);
    let stdout = said.lock().unwrap_or_else(|e| e.into_inner()).clone();
    Output {
        status,
        stdout,
        stderr: String::new(),
    }
}

/// Log out of the connections logged in for commands: what quitting
/// does (the masters are the daemon's to stop).
pub fn close_all() {
    let all: Vec<Arc<Connection>> = OWN
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
        .map(|m| m.into_values().collect())
        .unwrap_or_default();
    for c in all {
        c.disconnect();
    }
}

/// A host's master as the daemon holds it (`ssh::MasterProc`): logging
/// in on a thread of its own, then up for as long as the connection is,
/// in `MASTERS` meanwhile for every terminal, command and copy to go
/// through.
pub struct Master {
    host: String,
    state: Mutex<State>,
    stopped: AtomicBool,
}

enum State {
    Connecting,
    Up(Arc<Connection>),
    /// What the daemon reads as ssh's exit: 255 for a failure, as ssh
    /// has it, and the line that says why.
    Ended(i32, String),
}

impl Master {
    pub fn start(
        host: &str,
        resolved: &ResolvedHost,
        handler: Arc<dyn PromptHandler>,
    ) -> Arc<Master> {
        let m = Arc::new(Master {
            host: host.to_string(),
            state: Mutex::new(State::Connecting),
            stopped: AtomicBool::new(false),
        });
        let me = m.clone();
        let resolved = resolved.clone();
        let spawned = thread::Builder::new()
            .name(format!("embedded-master-{host}"))
            .spawn(move || {
                let outcome =
                    Connection::connect(&me.host, &resolved, handler, Origin::Master, &resolve);
                let mut state = me.state.lock().unwrap_or_else(|e| e.into_inner());
                *state = match outcome {
                    Ok(c) if me.stopped.load(Ordering::SeqCst) => {
                        c.disconnect();
                        State::Ended(0, String::new())
                    }
                    Ok(c) => {
                        let c = Arc::new(c);
                        put(&MASTERS, &me.host, c.clone());
                        State::Up(c)
                    }
                    Err(e) => {
                        log::ssh(&me.host, &e);
                        State::Ended(255, e)
                    }
                };
            });
        if let Err(e) = spawned {
            *m.state.lock().unwrap_or_else(|e| e.into_inner()) = State::Ended(255, e.to_string());
        }
        m
    }

    /// Logged in: what a master without a socket's "Authenticated to" is.
    pub fn authenticated(&self) -> bool {
        self.is_running()
            && matches!(
                *self.state.lock().unwrap_or_else(|e| e.into_inner()),
                State::Up(_)
            )
    }

    /// Logging in, or up: a connection the server closed or the
    /// keepalives found dead is over.
    pub fn is_running(&self) -> bool {
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        match &*state {
            // A login given up is over for the daemon, whose next try
            // is another login: this one logs out when it ends.
            State::Connecting => !self.stopped.load(Ordering::SeqCst),
            State::Up(c) if !c.is_closed() => true,
            State::Up(c) => {
                take(&MASTERS, &self.host, c);
                let why = format!("Connection to {} closed.", self.host);
                log::ssh(&self.host, &why);
                *state = State::Ended(255, why);
                false
            }
            State::Ended(..) => false,
        }
    }

    pub fn exit_code(&self) -> i32 {
        match &*self.state.lock().unwrap_or_else(|e| e.into_inner()) {
            State::Ended(code, _) => *code,
            _ => -1,
        }
    }

    pub fn last_line(&self) -> Option<String> {
        match &*self.state.lock().unwrap_or_else(|e| e.into_inner()) {
            State::Ended(_, why) if !why.is_empty() => Some(why.clone()),
            _ => None,
        }
    }

    /// Log out, or give the login under way up: it ends when it does
    /// (its question answered or cancelled), and logs out then.
    pub fn stop(&self) {
        self.stopped.store(true, Ordering::SeqCst);
        let mut state = self.state.lock().unwrap_or_else(|e| e.into_inner());
        if let State::Up(c) = &*state {
            take(&MASTERS, &self.host, c);
            c.disconnect();
            *state = State::Ended(0, String::new());
        }
    }
}

/// Join a channel to the local socket until either ends: the exit status,
/// None for a channel that closed without one (a signal, a dropped link).
async fn pump(
    ch: russh::Channel<client::Msg>,
    sock: tokio::net::UnixStream,
    mut control: mpsc::UnboundedReceiver<Control>,
) -> Option<i32> {
    let (mut rd, wr) = ch.split();
    let (mut sock_r, mut sock_w) = sock.into_split();
    let mut buf = vec![0u8; 32 * 1024];
    let mut reading = true;
    let mut status = None;
    loop {
        tokio::select! {
            msg = rd.wait() => match msg {
                Some(ChannelMsg::Data { data }) | Some(ChannelMsg::ExtendedData { data, .. }) => {
                    if sock_w.write_all(&data).await.is_err() {
                        let _ = wr.close().await;
                        break;
                    }
                }
                Some(ChannelMsg::ExitStatus { exit_status }) => status = Some(exit_status as i32),
                Some(ChannelMsg::Close) | None => break,
                _ => {}
            },
            n = sock_r.read(&mut buf), if reading => match n {
                Ok(0) | Err(_) => {
                    reading = false;
                    let _ = wr.eof().await;
                }
                Ok(n) => {
                    if wr.data_bytes(buf[..n].to_vec()).await.is_err() {
                        break;
                    }
                }
            },
            c = control.recv() => match c {
                Some(Control::Resize(cols, rows)) => {
                    let _ = wr.window_change(cols as u32, rows as u32, 0, 0).await;
                }
                Some(Control::Close) | None => {
                    let _ = wr.close().await;
                    break;
                }
            },
        }
    }
    let _ = sock_w.shutdown().await;
    status
}

enum Control {
    Resize(u16, u16),
    Close,
}

/// A channel opened by `Connection::open`: its standard streams as a
/// local socket, and what else can be done with it.
pub struct Stream {
    /// Read the host's output from it, write the input to it; closed by
    /// the host's end when the channel closes.
    pub local: UnixStream,
    control: mpsc::UnboundedSender<Control>,
    exit: Arc<(Mutex<Option<Option<i32>>>, Condvar)>,
}

impl Stream {
    /// Tell the host the terminal's new size (a pty's channel only).
    pub fn resize(&self, cols: u16, rows: u16) {
        let _ = self.control.send(Control::Resize(cols, rows));
    }

    /// Close the channel, which hangs up what runs in it.
    pub fn close(&self) {
        let _ = self.control.send(Control::Close);
    }

    /// Whether the channel has closed.
    pub fn finished(&self) -> bool {
        self.exit
            .0
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .is_some()
    }

    /// Wait for the channel to close, at most `limit`: its exit status,
    /// -1 for none; None when it is still open.
    pub fn wait(&self, limit: Option<Duration>) -> Option<i32> {
        let (lock, cv) = &*self.exit;
        let mut g = lock.lock().unwrap_or_else(|e| e.into_inner());
        let deadline = limit.map(|l| std::time::Instant::now() + l);
        while g.is_none() {
            match deadline {
                None => g = cv.wait(g).unwrap_or_else(|e| e.into_inner()),
                Some(d) => {
                    let now = std::time::Instant::now();
                    if now >= d {
                        return None;
                    }
                    g = cv
                        .wait_timeout(g, d - now)
                        .unwrap_or_else(|e| e.into_inner())
                        .0;
                }
            }
        }
        Some(g.unwrap().unwrap_or(-1))
    }

    /// A second handle on the local socket, for a reader beside a writer.
    pub fn try_clone_local(&self) -> io::Result<UnixStream> {
        self.local.try_clone()
    }
}

impl Drop for Stream {
    fn drop(&mut self) {
        self.close();
    }
}

/// Connect to `target`, straight or over a channel of `via`, and log in.
async fn login(
    target: &Target,
    asker: &Asker,
    via: Option<&Handle<Client>>,
    forwards: Forwards,
) -> Result<Handle<Client>, String> {
    let refused = Arc::new(Mutex::new(None));
    let client = Client {
        target: target.clone(),
        asker: asker.clone(),
        refused: refused.clone(),
        forwards,
    };
    let config = Arc::new(client::Config {
        keepalive_interval: Some(Duration::from_secs(if target.keepalive > 0 {
            target.keepalive as u64
        } else {
            30
        })),
        keepalive_max: 3,
        inactivity_timeout: None,
        nodelay: true,
        ..Default::default()
    });
    let why = |e: russh::Error| -> String {
        refused
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .take()
            .unwrap_or_else(|| e.to_string())
    };
    let connected = match via {
        Some(hop) if target.command.is_some() => {
            let e = |e: russh::Error| format!("{}: {e}", target.shown());
            let ch = hop.channel_open_session().await.map_err(e)?;
            ch.exec(true, target.command.as_deref().unwrap_or_default())
                .await
                .map_err(e)?;
            client::connect_stream(config, ch.into_stream(), client).await
        }
        Some(hop) => {
            let ch = hop
                .channel_open_direct_tcpip(
                    target.hostname.clone(),
                    target.port as u32,
                    "127.0.0.1",
                    0,
                )
                .await
                .map_err(|e| {
                    format!(
                        "{}: the jump host would not open a channel: {e}",
                        target.shown()
                    )
                })?;
            client::connect_stream(config, ch.into_stream(), client).await
        }
        None => {
            let addr = (target.hostname.as_str(), target.port);
            match tokio::time::timeout(
                Duration::from_secs(30),
                tokio::net::TcpStream::connect(addr),
            )
            .await
            {
                Err(_) => {
                    return Err(format!(
                        "ssh: connect to host {} port {}: Operation timed out",
                        target.hostname, target.port
                    ))
                }
                Ok(Err(e)) => {
                    return Err(format!(
                        "ssh: connect to host {} port {}: {e}",
                        target.hostname, target.port
                    ))
                }
                Ok(Ok(sock)) => {
                    let _ = sock.set_nodelay(true);
                    client::connect_stream(config, sock, client).await
                }
            }
        }
    };
    let mut handle = connected.map_err(why)?;
    let lent = match (via, &target.agent) {
        (Some(hop), Some(socket)) => with_agent(&mut handle, target, hop, socket).await,
        _ => false,
    };
    if lent || authenticate(&mut handle, target, asker).await? {
        Ok(handle)
    } else {
        let _ = handle
            .disconnect(russh::Disconnect::ByApplication, "", "")
            .await;
        Err(format!(
            "{}@{}: Permission denied",
            target.user,
            target.shown()
        ))
    }
}

/// The login with the keys of an agent on the hop, which signs over a
/// channel to its socket. False when there is none of use: what else
/// there is to log in with is tried then.
async fn with_agent(
    handle: &mut Handle<Client>,
    t: &Target,
    hop: &Handle<Client>,
    socket: &str,
) -> bool {
    use russh::keys::agent::{client::AgentClient, AgentIdentity};
    let ch = match hop.channel_open_direct_streamlocal(socket).await {
        Ok(ch) => ch,
        Err(e) => {
            log::warn(format!("{}: no agent on the way: {e}", t.shown()));
            return false;
        }
    };
    let mut agent = AgentClient::connect(ch.into_stream());
    for id in agent.request_identities().await.unwrap_or_default() {
        let AgentIdentity::PublicKey { key, .. } = id else {
            continue;
        };
        let hash = if key.algorithm().is_rsa() {
            handle
                .best_supported_rsa_hash()
                .await
                .ok()
                .flatten()
                .flatten()
        } else {
            None
        };
        match handle
            .authenticate_publickey_with(&t.user, key, hash, &mut agent)
            .await
        {
            Ok(r) if r.success() => return true,
            Ok(_) => {}
            Err(e) => {
                log::warn(format!("{}: the agent did not sign: {e}", t.shown()));
                return false;
            }
        }
    }
    false
}

/// The login itself, in OpenSSH's order: the key files, then the
/// keyboard-interactive questions, then a password. A question nobody
/// answers ends it.
async fn authenticate(
    handle: &mut Handle<Client>,
    t: &Target,
    asker: &Asker,
) -> Result<bool, String> {
    let e = |e: russh::Error| e.to_string();
    for path in &t.identity_files {
        if !path.is_file() {
            continue;
        }
        let key = match keys::load_secret_key(path, None) {
            Ok(k) => k,
            Err(keys::Error::KeyIsEncrypted) => {
                let mut key = None;
                for _ in 0..3 {
                    let q = format!("Enter passphrase for key '{}': ", path.display());
                    let Some(pass) = asker.ask(Kind::Passphrase, q).await else {
                        return Ok(false);
                    };
                    if let Ok(k) = keys::load_secret_key(path, Some(&pass)) {
                        key = Some(k);
                        break;
                    }
                }
                match key {
                    Some(k) => k,
                    None => continue,
                }
            }
            Err(_) => continue,
        };
        let hash = if key.algorithm().is_rsa() {
            handle.best_supported_rsa_hash().await.map_err(e)?.flatten()
        } else {
            None
        };
        let r = handle
            .authenticate_publickey(&t.user, PrivateKeyWithHashAlg::new(Arc::new(key), hash))
            .await
            .map_err(e)?;
        if r.success() {
            return Ok(true);
        }
    }

    use russh::client::KeyboardInteractiveAuthResponse as Kbd;
    let mut reply = handle
        .authenticate_keyboard_interactive_start(&t.user, None)
        .await
        .map_err(e)?;
    loop {
        match reply {
            Kbd::Success => return Ok(true),
            Kbd::Failure { .. } => break,
            Kbd::InfoRequest {
                instructions,
                prompts,
                ..
            } => {
                let mut answers = Vec::new();
                for p in &prompts {
                    let mut q = format!("({}@{}) {}", t.user, t.hostname, p.prompt);
                    if !instructions.trim().is_empty() && answers.is_empty() {
                        q = format!("{}\n{q}", instructions.trim_end());
                    }
                    let kind = match prompt::classify(&q) {
                        Kind::Unknown => Kind::Password,
                        k => k,
                    };
                    let Some(a) = asker.ask(kind, q).await else {
                        return Ok(false);
                    };
                    answers.push(a);
                }
                reply = handle
                    .authenticate_keyboard_interactive_respond(answers)
                    .await
                    .map_err(e)?;
            }
        }
    }

    let q = format!("{}@{}'s password: ", t.user, t.hostname);
    let Some(password) = asker.ask(Kind::Password, q).await else {
        return Ok(false);
    };
    Ok(handle
        .authenticate_password(&t.user, password)
        .await
        .map_err(e)?
        .success())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_hop_takes_its_user_and_port_over_the_config() {
        let resolve = |h: &str| {
            Ok(ResolvedHost {
                hostname: format!("{h}.example"),
                user: "cfg".into(),
                port: "22".into(),
                ..Default::default()
            })
        };
        let r = hop("alice@jump:2222", &resolve).unwrap();
        assert_eq!(
            (r.hostname.as_str(), r.user.as_str(), r.port.as_str()),
            ("jump.example", "alice", "2222")
        );
        let r = hop("[::1]:2200", &resolve).unwrap();
        assert_eq!(
            (r.hostname.as_str(), r.user.as_str(), r.port.as_str()),
            ("::1.example", "cfg", "2200")
        );
        let r = hop("gw", &resolve).unwrap();
        assert_eq!((r.user.as_str(), r.port.as_str()), ("cfg", "22"));
    }

    #[test]
    fn a_host_on_another_port_is_named_as_known_hosts_names_it() {
        let mut t = Target::of(&ResolvedHost {
            hostname: "h".into(),
            port: "22".into(),
            ..Default::default()
        })
        .unwrap();
        assert_eq!(t.shown(), "h");
        t.port = 2222;
        assert_eq!(t.shown(), "[h]:2222");
        assert!(t.known_hosts[0].ends_with(".ssh/known_hosts"));
    }

    #[test]
    fn strictness_as_ssh_g_says_it() {
        assert_eq!(strictness("true"), "yes");
        assert_eq!(strictness("Yes"), "yes");
        assert_eq!(strictness("false"), "no");
        assert_eq!(strictness("accept-new"), "accept-new");
        assert_eq!(strictness(""), "ask");
        let t = Target::of(&ResolvedHost {
            hostname: "h".into(),
            user: "r".into(),
            port: "22".into(),
            identity_files: vec!["%d/.ssh/id-%h-%r".into()],
            ..Default::default()
        })
        .unwrap();
        assert_eq!(
            t.identity_files[0],
            PathBuf::from(format!("{}/.ssh/id-h-r", config::home()))
        );
    }
}
