//! Hosts reached through another: a host that a machine's own ssh config
//! names, gone to from here through that machine. A task is kept by the
//! machine its directory is on (`tasks`), and its tabs name the hosts as
//! that machine does; this one needs no `Host` entry for them, and none
//! of their keys.
//!
//! Such a host is `VIA~NAME` here (`alias`), `VIA` a host of this
//! machine's and `NAME` an alias of `VIA`'s ssh config. `resolve` asks
//! `VIA` what the name means (`ssh -G` run there, and what its
//! known_hosts say of the host), and `write_config` makes it an entry of
//! an ssh config of the app's own, which includes the user's: `ProxyJump
//! VIA`, or, when the host is behind a proxy of its own there, that
//! proxy run on `VIA`. Every ssh that names such a host gets that file
//! (`ssh::base_args_for`), so a master, a terminal, a copy and a forward
//! are what they are for any other host.
//!
//! Its keys stay on `VIA`. ssh asks an agent for signatures, and the one
//! named in the entry is a socket this app listens on (`serve`): when
//! ssh comes for it, an `ssh-agent` is started on `VIA` with the keys
//! its config names for the host, and joined to the socket through a
//! forward (`Link`). It lives as long as the command that started it and
//! goes a minute after its last use.
//!
//! What `VIA` says is read as addresses and names, checked character by
//! character (`Hop::parse`): no command of its config is ever run here.

use std::collections::{BTreeMap, HashMap};
use std::io::{BufRead, BufReader, Write};
use std::os::fd::OwnedFd;
use std::os::unix::fs::{DirBuilderExt, MetadataExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::atomic::{AtomicU32, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::{Deserialize, Serialize};

use super::catalog::HostEntry;
use super::prompt::{Origin, PromptHandler, PromptRequest};
use super::remotefs::{self, quote};
use super::{config, log, platform, session, ssh};

/// Between the machine and the name. In no ssh alias anyone writes, safe
/// in a file name and a window label, and unlike `/` nothing scp takes
/// for a path.
pub const SEP: char = '~';
const DEADLINE: Duration = Duration::from_secs(20);
/// How long an agent on the machine is kept after its last use.
const IDLE: Duration = Duration::from_secs(60);

/// A host as the machine it is reached through knows it.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Hop {
    /// The machine, a host of this one's (a hop itself, perhaps).
    pub via: String,
    /// The alias in that machine's ssh config.
    pub name: String,
    pub hostname: String,
    pub user: String,
    pub port: String,
    /// How that machine gets there when not straight: its ProxyJump or
    /// ProxyCommand as a command to run on it.
    pub proxy: Option<String>,
    /// The key files its config names, as it names them.
    pub keys: Vec<String>,
    /// An agent it names, an absolute path there.
    pub agent: Option<String>,
    pub host_key_alias: Option<String>,
    pub strict: String,
    pub alive: u32,
}

pub fn alias(via: &str, name: &str) -> String {
    format!("{via}{SEP}{name}")
}

/// The machine and the name in an alias of ours: the last part is the
/// name, what is before it the machine.
pub fn split(alias: &str) -> Option<(&str, &str)> {
    let (via, name) = alias.rsplit_once(SEP)?;
    (!via.is_empty() && valid_name(name)).then_some((via, name))
}

/// A name of another machine's config that may be one here: nothing a
/// shell, ssh or a config file reads as more than a word.
pub fn valid_name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 200
        && !s.starts_with(['-', '.'])
        && s.chars()
            .all(|c| c.is_alphanumeric() || "._-+@".contains(c))
}

fn valid_host(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 255
        && !s.starts_with('-')
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || "._:-%".contains(c))
}

fn valid_user(s: &str) -> bool {
    !s.starts_with('-')
        && s.chars()
            .all(|c| c.is_alphanumeric() || "._-+@\\$".contains(c))
}

fn one_line(s: &str) -> bool {
    !s.chars().any(char::is_control)
}

// MARK: what is known

static HOPS: Mutex<Option<BTreeMap<String, Hop>>> = Mutex::new(None);

fn file() -> PathBuf {
    config::get().state_dir.join("hops.json")
}

fn with<T>(f: impl FnOnce(&mut BTreeMap<String, Hop>) -> T) -> T {
    let mut g = HOPS.lock().unwrap_or_else(|e| e.into_inner());
    f(g.get_or_insert_with(|| {
        std::fs::read(file())
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }))
}

pub fn get(alias: &str) -> Option<Hop> {
    if !alias.contains(SEP) {
        return None;
    }
    with(|m| m.get(alias).cloned())
}

/// Whether one of an ssh's, scp's or sftp's arguments is such a host, or
/// a path on one.
pub fn named(args: &[String]) -> bool {
    args.iter().any(|a| {
        a.contains(SEP)
            && (get(a).is_some() || a.split_once(':').is_some_and(|(h, _)| get(h).is_some()))
    })
}

/// The hosts reached so far, for the catalog, each after the machine it
/// is reached through.
pub fn entries() -> Vec<HostEntry> {
    let source = config::path_str(&config_file());
    with(|m| {
        m.iter()
            .map(|(a, h)| HostEntry {
                alias: a.clone(),
                aliases: Vec::new(),
                source: source.clone(),
                via: Some(h.via.clone()),
            })
            .collect()
    })
}

// MARK: files

pub fn config_file() -> PathBuf {
    config::get().state_dir.join("hops.config")
}

/// A few letters that stand for a host in a file name, sockets' above
/// all, whose paths may be no longer than about a hundred bytes.
fn short(s: &str) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(s.as_bytes())
        .iter()
        .take(5)
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Where the sockets are: in the state directory, or, when its path is
/// too long for one, in a directory of this user's own in /tmp. ssh binds
/// a ControlPath under a longer name first.
fn socket_dir() -> PathBuf {
    let c = config::get();
    let own = c.state_dir.join("hops");
    if own.as_os_str().len() <= 65 {
        return own;
    }
    let me = unsafe { libc::getuid() };
    PathBuf::from(format!(
        "/tmp/shellder-{me}-{}",
        short(&config::path_str(&c.state_dir))
    ))
}

/// `socket_dir`, there and nobody else's.
fn ensure_socket_dir() -> Result<PathBuf, String> {
    let dir = socket_dir();
    let _ = std::fs::DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(&dir);
    let m = std::fs::symlink_metadata(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    if !m.is_dir() || m.uid() != unsafe { libc::getuid() } {
        return Err(format!("{} is not this user's directory", dir.display()));
    }
    let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    Ok(dir)
}

fn known_hosts_file(alias: &str) -> PathBuf {
    config::get()
        .state_dir
        .join("hops")
        .join(format!("{}.known", short(alias)))
}

fn agent_socket(alias: &str) -> PathBuf {
    socket_dir().join(format!("{}.a", short(alias)))
}

/// Written whole or not at all, for this user alone.
fn replace(path: &Path, text: &str) -> Result<(), String> {
    let e = |e: std::io::Error| format!("{}: {e}", path.display());
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d).map_err(e)?;
    }
    let tmp = path.with_extension("new");
    std::fs::write(&tmp, text).map_err(e)?;
    let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    std::fs::rename(&tmp, path).map_err(e)
}

/// A value of an ssh config that is one word, blanks and all, its
/// percent signs the character.
fn word(p: &str) -> String {
    format!("\"{}\"", p.replace('%', "%%"))
}

/// The entries, and the user's own config after them: its `Host *` holds
/// for these hosts too, where an entry says nothing, and the machines
/// they are reached through are its.
fn config_text(hops: &BTreeMap<String, Hop>) -> String {
    let c = config::get();
    let mut s = String::from("# Written by Shellder: hosts reached through another machine.\n");
    for (alias, h) in hops {
        s += &format!(
            "\nHost {alias}\n  HostName {}\n  Port {}\n",
            h.hostname.replace('%', "%%"),
            h.port
        );
        if !h.user.is_empty() {
            s += &format!("  User {}\n", word(&h.user));
        }
        match &h.proxy {
            None => s += &format!("  ProxyJump {}\n", h.via),
            Some(command) => {
                let mut args = vec![ssh::binary("ssh")];
                args.extend(ssh::base_args_for(std::slice::from_ref(&h.via)));
                args.extend(["-T".into(), h.via.clone(), command.clone()]);
                let line: Vec<String> = args.iter().map(|a| quote(a)).collect();
                s += &format!("  ProxyCommand {}\n", line.join(" ").replace('%', "%%"));
            }
        }
        if let Some(k) = &h.host_key_alias {
            s += &format!("  HostKeyAlias {k}\n");
        }
        if matches!(
            h.strict.as_str(),
            "yes" | "true" | "no" | "false" | "off" | "accept-new"
        ) {
            s += &format!("  StrictHostKeyChecking {}\n", h.strict);
        }
        if h.alive > 0 {
            s += &format!("  ServerAliveInterval {}\n", h.alive);
        }
        s += &format!(
            "  UserKnownHostsFile {}\n  IdentityAgent {}\n  IdentityFile none\n  IdentitiesOnly no\n",
            word(&config::path_str(&known_hosts_file(alias))),
            word(&config::path_str(&agent_socket(alias))),
        );
        let socket = socket_dir().join(format!("{}.c", short(alias)));
        s += &format!("  ControlPath {}\n", word(&config::path_str(&socket)));
    }
    s += "\nHost *\n";
    s += &format!(
        "  Include {}\n",
        word(&config::path_str(&c.ssh_config_file))
    );
    if !c.config_overridden {
        s += "Host *\n  Include /etc/ssh/ssh_config\n";
    }
    s
}

fn save(hops: &BTreeMap<String, Hop>) -> Result<(), String> {
    ensure_socket_dir()?;
    replace(&config_file(), &config_text(hops))?;
    let json = serde_json::to_string_pretty(hops).map_err(|e| e.to_string())?;
    replace(&file(), &json)
}

// MARK: asking the machine

/// The names a machine's ssh config has, its `Include`s followed as ssh
/// follows them; the patterns are left out here.
pub fn names_command() -> String {
    r#"r() {
  [ -f "$1" ] && [ "$2" != xxxxxxxx ] || return 0
  sed 's/^[[:space:]]*//; s/[[:space:]]*=[[:space:]]*/ /; s/"//g' "$1" | while read -r k v; do
    case "$k" in
      [Hh][Oo][Ss][Tt]) printf '%s\n' "$v" ;;
      [Ii][Nn][Cc][Ll][Uu][Dd][Ee])
        for p in $v; do
          case "$p" in "~/"*) p="$HOME/${p#??}" ;; /*) ;; *) p="$HOME/.ssh/$p" ;; esac
          for f in $p; do r "$f" "x$2"; done
        done ;;
    esac
  done
}
r "$HOME/.ssh/config" ''; :"#
        .into()
}

pub fn parse_names(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for line in text.lines() {
        let names: Vec<&str> = line.split_whitespace().collect();
        // The first name of a line, as the catalog lists this machine's.
        if let Some(n) = names.iter().find(|n| valid_name(n)) {
            if !out.iter().any(|o| o == n) {
                out.push(n.to_string());
            }
        }
    }
    out
}

/// The hosts `via`'s own ssh config names.
pub fn names(via: &str) -> Result<Vec<String>, String> {
    if ssh::is_local(via) {
        return Err("this machine's hosts are its own".into());
    }
    let out = remotefs::remote::shell_within(via, &names_command(), DEADLINE);
    if out.status != 0 {
        return Err(out.text());
    }
    Ok(parse_names(&out.stdout))
}

fn resolve_command(name: &str) -> String {
    format!(
        r#"g=$(ssh -G {name} </dev/null 2>/dev/null) || exit 3
printf '%s\n' "home $HOME" "$g"
v() {{ printf '%s\n' "$g" | sed -n "s/^$1 //p" | head -n 1; }}
h=$(v hostkeyalias)
if [ -z "$h" ] || [ "$h" = none ]; then h=$(v hostname); p=$(v port); [ "$p" = 22 ] || h="[$h]:$p"; fi
printf '\036\n'
for f in $(v userknownhostsfile) $(v globalknownhostsfile); do
  case "$f" in "~/"*) f="$HOME/${{f#??}}" ;; esac
  [ -f "$f" ] && ssh-keygen -F "$h" -f "$f" </dev/null 2>/dev/null | grep -v '^#'
done
:"#,
        name = quote(name)
    )
}

/// `%h`, `%p`, `%r`, `%n` and `%%` of a ProxyCommand, as its ssh would
/// fill them in, each a word of the shell that is to run it.
fn fill(command: &str, h: &Hop) -> String {
    let mut out = String::new();
    let mut chars = command.chars();
    while let Some(c) = chars.next() {
        if c != '%' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('h') => out += &h.hostname,
            Some('p') => out += &h.port,
            Some('r') => out += &h.user,
            Some('n') => out += &h.name,
            Some('%') => out.push('%'),
            Some(o) => out.extend(['%', o]),
            None => out.push('%'),
        }
    }
    out
}

/// A ProxyJump list as the one ssh that machine runs for it: to the last
/// hop, through the ones before, its stream the host's.
fn jump_command(list: &str, h: &Hop) -> String {
    let hops: Vec<&str> = list
        .split(',')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .collect();
    let (last, before) = hops.split_last().unwrap_or((&"", &[]));
    let before = if before.is_empty() {
        String::new()
    } else {
        format!(" -J {}", quote(&before.join(",")))
    };
    let last = last.strip_prefix("ssh://").unwrap_or(last);
    let target = if h.hostname.contains(':') {
        format!("[{}]:{}", h.hostname, h.port)
    } else {
        format!("{}:{}", h.hostname, h.port)
    };
    format!(
        "exec ssh -o BatchMode=yes{before} -W {} {}",
        quote(&target),
        quote(&format!("ssh://{last}"))
    )
}

impl Hop {
    /// What `via` said of `name` (`resolve_command`): the hop, and the
    /// known_hosts lines, under the name this ssh looks them up by.
    fn parse(via: &str, name: &str, text: &str) -> Result<(Hop, String), String> {
        let (cfg, known) = text.split_once('\u{1e}').unwrap_or((text, ""));
        let mut h = Hop {
            via: via.into(),
            name: name.into(),
            port: "22".into(),
            ..Default::default()
        };
        let mut home = "";
        let (mut jump, mut command) = (None, None);
        for line in cfg.lines().filter(|l| one_line(l)) {
            let (k, v) = line.split_once(' ').unwrap_or((line, ""));
            let v = v.trim();
            let set = !v.is_empty() && !v.eq_ignore_ascii_case("none");
            match k {
                "home" => home = v,
                "hostname" => h.hostname = v.into(),
                "user" => h.user = v.into(),
                "port" => h.port = v.into(),
                "identityfile" if set && h.keys.len() < 20 => h.keys.push(v.into()),
                "identityagent" if set => h.agent = Some(v.into()),
                "hostkeyalias" if set => h.host_key_alias = Some(v.into()),
                "stricthostkeychecking" => h.strict = v.into(),
                "serveraliveinterval" => h.alive = v.parse().unwrap_or(0),
                "proxyjump" if set => jump = Some(v.to_string()),
                "proxycommand" if set => command = Some(v.to_string()),
                _ => {}
            }
        }
        h.agent = h.agent.and_then(|a| {
            let a = match a.strip_prefix("~/") {
                Some(rest) => format!("{home}/{rest}"),
                None => a,
            };
            (a.starts_with('/') && !a.contains([':', '"', '%'])).then_some(a)
        });
        if !valid_host(&h.hostname) {
            return Err(format!("{via} names no address for {name}"));
        }
        if !valid_user(&h.user) || !h.port.parse::<u16>().is_ok_and(|p| p > 0) {
            return Err(format!("{via} has no usable user or port for {name}"));
        }
        if !h.host_key_alias.as_deref().is_none_or(valid_host) {
            return Err(format!("{via} has no usable HostKeyAlias for {name}"));
        }
        h.proxy = match (jump, command) {
            (Some(j), _) => Some(jump_command(&j, &h)),
            (None, Some(c)) => Some(fill(&c, &h)),
            _ => None,
        };
        let shown = match &h.host_key_alias {
            Some(a) => a.clone(),
            None if h.port == "22" => h.hostname.clone(),
            None => format!("[{}]:{}", h.hostname, h.port),
        };
        let mut lines = String::new();
        for l in known.lines().map(str::trim).filter(|l| one_line(l)) {
            let mut w: Vec<&str> = l.split_whitespace().collect();
            // A marker (@revoked, @cert-authority) comes before the names.
            let at = usize::from(w.first().is_some_and(|m| m.starts_with('@')));
            if w.len() < at + 3 {
                continue;
            }
            w[at] = &shown;
            let line = format!("{}\n", w[..at + 3].join(" "));
            if !lines.contains(&line) {
                lines += &line;
            }
        }
        Ok((h, lines))
    }
}

/// What `via` has under `name`, as an entry here: its alias, and whether
/// anything about it is new. Asks `via`, which logs in there when it is
/// not up.
pub fn resolve(via: &str, name: &str) -> Result<(String, bool), String> {
    if ssh::is_local(via) || !valid_name(name) {
        return Err(format!("{name} is no host of {via}'s"));
    }
    let out = remotefs::remote::shell_within(via, &resolve_command(name), DEADLINE);
    match out.status {
        0 => {}
        3 => return Err(format!("ssh on {via} does not know {name}")),
        _ => return Err(out.text()),
    }
    let (hop, known) = Hop::parse(via, name, &out.stdout)?;
    let a = alias(via, name);
    // That machine's word on the host's key goes; with none, what was
    // accepted here stays.
    if !known.is_empty() {
        replace(&known_hosts_file(&a), &known)?;
    }
    let new = with(|m| {
        if m.get(&a) == Some(&hop) && config_file().exists() {
            return Ok(false);
        }
        m.insert(a.clone(), hop);
        save(m).map(|()| true)
    })?;
    serve(&a);
    if new {
        log::info(format!("{a}: reached through {via}"));
    }
    Ok((a, new))
}

/// Take the hosts reached through `via` off the list, and theirs.
pub fn forget(via: &str) {
    with(|m| {
        let before = m.len();
        let prefix = format!("{via}{SEP}");
        m.retain(|a, _| !a.starts_with(&prefix));
        if m.len() != before {
            if let Err(e) = save(m) {
                log::warn(format!("hops: {e}"));
            }
        }
    })
}

// MARK: the keys

/// `p`, a key file as the machine's config names it, as a word of its
/// shell: `~`, and ssh's tokens for the home directory and the users.
fn key_word(p: &str, h: &Hop) -> String {
    let (mut out, rest) = match p.strip_prefix("~/") {
        Some(rest) => ("\"$HOME\"/".to_string(), rest),
        None => (String::new(), p),
    };
    let mut plain = String::new();
    let mut chars = rest.chars();
    let mut flush = |plain: &mut String, more: &str| {
        if !plain.is_empty() {
            out += &quote(plain);
            plain.clear();
        }
        out += more;
    };
    while let Some(c) = chars.next() {
        if c != '%' {
            plain.push(c);
            continue;
        }
        match chars.next() {
            Some('d') => flush(&mut plain, "\"$HOME\""),
            Some('u') => flush(&mut plain, "\"$(id -un)\""),
            Some('h') => plain += &h.hostname,
            Some('r') => plain += &h.user,
            Some(o) => plain.push(o),
            None => {}
        }
    }
    flush(&mut plain, "");
    out
}

const READY: &str = "@@shellder-agent-ready";
const LOCKED: &str = "@@shellder-agent-locked ";

/// An agent on the machine with the host's keys: where its socket is, and
/// the script for an `sh` there that keeps it for as long as its stdin
/// is open (the agent alone would look only every ten seconds whether
/// that is over). It says `LOCKED` and the file for a key with a passphrase,
/// which `unlock_command` asks for, then `READY`.
pub fn agent_script(h: &Hop) -> (String, String) {
    if let Some(a) = &h.agent {
        return (
            a.clone(),
            format!(
                "[ -S {0} ] || exit 3; echo {READY}; exec cat >/dev/null\n",
                quote(a)
            ),
        );
    }
    let dir = format!("/tmp/shellder-agent-{}", random());
    let socket = format!("{dir}/s");
    let files: Vec<String> = h.keys.iter().map(|k| key_word(k, h)).collect();
    let inner = format!(
        "for f in {}; do [ -f \"$f\" ] || continue; \
         ssh-add \"$f\" </dev/null >/dev/null 2>&1 || printf '%s%s\\n' '{LOCKED}' \"$f\"; done; \
         echo {READY}; cat >/dev/null; kill \"$SSH_AGENT_PID\"",
        files.join(" ")
    );
    let script = format!(
        "umask 077; unset SSH_ASKPASS DISPLAY; mkdir {dir} || exit 3; \
         trap 'rm -rf {dir}' EXIT; trap 'exit 1' HUP INT TERM; \
         ssh-agent -a {socket} sh -c {}\n",
        quote(&inner)
    );
    (socket, script)
}

fn unlock_command(socket: &str, key: &str) -> String {
    format!("SSH_AUTH_SOCK={} ssh-add {}", quote(socket), quote(key))
}

fn random() -> String {
    use std::io::Read;
    let mut b = [0u8; 12];
    let _ = std::fs::File::open("/dev/urandom").and_then(|mut f| f.read_exact(&mut b));
    b.iter().map(|b| format!("{b:02x}")).collect()
}

/// The questions about a host's keys asked as the host's, not as the
/// machine's they are on: a passphrase kept is kept for that host.
struct As {
    host: String,
    handler: Arc<dyn PromptHandler>,
}

impl PromptHandler for As {
    fn ask(&self, req: &PromptRequest) -> Option<String> {
        self.handler.ask(&PromptRequest {
            host: self.host.clone(),
            ..req.clone()
        })
    }
}

/// Read what the agent's script says until it is ready, the passphrase
/// of every locked key asked for and given to it.
pub fn await_agent(
    alias: &str,
    h: &Hop,
    socket: &str,
    from: impl std::io::Read,
    handler: Arc<dyn PromptHandler>,
) -> Result<(), String> {
    let mut locked = Vec::new();
    let mut ready = false;
    for line in BufReader::new(from).lines().map_while(Result::ok) {
        if line == READY {
            ready = true;
            break;
        }
        if let Some(f) = line.strip_prefix(LOCKED) {
            locked.push(f.to_string());
        }
    }
    if !ready {
        return Err(format!("no agent on {}", h.via));
    }
    for key in locked {
        let ask = Arc::new(As {
            host: alias.into(),
            handler: handler.clone(),
        });
        let out = ssh::run_on_terminal(&h.via, &unlock_command(socket, &key), Origin::Session, ask);
        if out.status != 0 {
            log::warn(format!("{alias}: {key} on {} stays locked", h.via));
        }
    }
    Ok(())
}

/// An agent on the machine joined to a socket here: one ssh that runs
/// the script and carries the forward.
struct Link {
    via: String,
    socket: PathBuf,
    spec: String,
    child: Mutex<Child>,
    /// Closed, it ends the agent.
    stdin: Mutex<Option<ChildStdin>>,
    _asking: OwnedFd,
    users: AtomicUsize,
    used: AtomicU32,
}

impl Link {
    fn open(alias: &str, h: &Hop) -> Result<Link, String> {
        static NEXT: AtomicU32 = AtomicU32::new(1);
        let handler = session::prompt_handler();
        let (remote, script) = agent_script(h);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let socket = ensure_socket_dir()?.join(format!("{}.{n}", short(alias)));
        let _ = std::fs::remove_file(&socket);
        let spec = format!("{}:{remote}", config::path_str(&socket));
        let mut cmd = ssh::Client::new(&h.via)
            .log_level("ERROR")
            .options(["-T", "-o", "StreamLocalBindUnlink=yes", "-L", &spec])
            .remote(["sh"])
            .command();
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let (mut child, asking) = ssh::spawn_asking(cmd, &h.via, Origin::Session, handler.clone())?;
        if let Some(err) = child.stderr.take() {
            ssh::line_pipe(h.via.clone(), err, None, None);
        }
        let (mut stdin, stdout) = (child.stdin.take(), child.stdout.take());
        let link = Link {
            via: h.via.clone(),
            socket,
            spec,
            child: Mutex::new(child),
            stdin: Mutex::new(None),
            _asking: asking,
            users: AtomicUsize::new(0),
            used: AtomicU32::new(0),
        };
        let sent = stdin.as_mut().is_some_and(|p| {
            p.write_all(script.as_bytes())
                .and_then(|()| p.flush())
                .is_ok()
        });
        *link.stdin.lock().unwrap_or_else(|e| e.into_inner()) = stdin;
        match stdout {
            Some(out) if sent => await_agent(alias, h, &remote, out, handler)?,
            _ => return Err(format!("no agent on {}", h.via)),
        }
        Ok(link)
    }

    fn alive(&self) -> bool {
        let mut c = self.child.lock().unwrap_or_else(|e| e.into_inner());
        matches!(c.try_wait(), Ok(None))
    }
}

impl Drop for Link {
    fn drop(&mut self) {
        // The end of its input ends the script, and with it the agent; an
        // ssh that does not go then is hung up on.
        drop(self.stdin.lock().unwrap_or_else(|e| e.into_inner()).take());
        let mut c = self.child.lock().unwrap_or_else(|e| e.into_inner());
        for _ in 0..40 {
            if !matches!(c.try_wait(), Ok(None)) {
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        let _ = c.kill();
        let _ = c.wait();
        // Asked of a master, a forward outlives the ssh that asked.
        if ssh::master_reusable(&self.via) {
            ssh::run(&["-O", "cancel", "-L", &self.spec, &self.via]);
        }
        let _ = std::fs::remove_file(&self.socket);
    }
}

type Slot = Arc<Mutex<Option<Arc<Link>>>>;
static LINKS: Mutex<Option<HashMap<String, Slot>>> = Mutex::new(None);

fn slot(alias: &str) -> Slot {
    LINKS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get_or_insert_with(HashMap::new)
        .entry(alias.into())
        .or_default()
        .clone()
}

/// The host's agent, started when there is none; whoever comes meanwhile
/// waits for it.
fn link(alias: &str) -> Result<Arc<Link>, String> {
    let slot = slot(alias);
    let mut g = slot.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(l) = g.as_ref().filter(|l| l.alive()) {
        return Ok(l.clone());
    }
    *g = None;
    let h = get(alias).ok_or("no such host")?;
    let l = Arc::new(Link::open(alias, &h)?);
    *g = Some(l.clone());
    Ok(l)
}

/// One ssh's conversation with the agent.
fn join(alias: &str, ssh: UnixStream) {
    let link = match link(alias) {
        Ok(l) => l,
        // Its socket closed on it, ssh goes on without keys: a password
        // may do.
        Err(e) => return log::warn(format!("{alias}: {e}")),
    };
    link.users.fetch_add(1, Ordering::SeqCst);
    if let Ok(agent) = UnixStream::connect(&link.socket) {
        if let (Ok(mut a), Ok(mut b)) = (ssh.try_clone(), agent.try_clone()) {
            let back = std::thread::spawn(move || {
                let _ = std::io::copy(&mut b, &mut a);
                let _ = a.shutdown(std::net::Shutdown::Both);
            });
            let (mut ssh, mut agent) = (ssh, agent);
            let _ = std::io::copy(&mut ssh, &mut agent);
            let _ = agent.shutdown(std::net::Shutdown::Both);
            let _ = back.join();
        }
    }
    link.users.fetch_sub(1, Ordering::SeqCst);
    let mine = link.used.fetch_add(1, Ordering::SeqCst) + 1;
    drop(link);
    std::thread::sleep(IDLE);
    let slot = slot(alias);
    let mut g = slot.lock().unwrap_or_else(|e| e.into_inner());
    if g.as_ref().is_some_and(|l| {
        l.used.load(Ordering::SeqCst) == mine && l.users.load(Ordering::SeqCst) == 0
    }) {
        *g = None;
    }
}

/// Listen where the host's entry says its agent is. Once a run and host.
fn serve(alias: &str) {
    static SERVED: Mutex<Vec<String>> = Mutex::new(Vec::new());
    // In this process ssh asks for the agent itself (`embedded`).
    if platform::embedded_ssh() {
        return;
    }
    let mut served = SERVED.lock().unwrap_or_else(|e| e.into_inner());
    if served.iter().any(|a| a == alias) {
        return;
    }
    let path = agent_socket(alias);
    let _ = std::fs::remove_file(&path);
    let listener = match ensure_socket_dir()
        .and_then(|_| UnixListener::bind(&path).map_err(|e| format!("{}: {e}", path.display())))
    {
        Ok(l) => l,
        Err(e) => return log::warn(format!("{alias}: {e}")),
    };
    served.push(alias.into());
    let alias = alias.to_string();
    std::thread::spawn(move || {
        for conn in listener.incoming().flatten() {
            let alias = alias.clone();
            std::thread::spawn(move || join(&alias, conn));
        }
    });
}

/// The app is up: the hosts reached in an earlier run have their agents
/// to ask, and an entry each in a config written by this version.
pub fn start() {
    let all: Vec<String> = with(|m| {
        if !m.is_empty() {
            if let Err(e) = save(m) {
                log::warn(format!("hops: {e}"));
            }
        }
        m.keys().cloned().collect()
    });
    for a in all {
        serve(&a);
    }
}

/// Quitting: every agent goes.
pub fn close_all() {
    let all = LINKS.lock().unwrap_or_else(|e| e.into_inner()).take();
    let threads: Vec<_> = all
        .into_iter()
        .flat_map(|m| m.into_values())
        .map(|slot| {
            std::thread::spawn(move || {
                if let Ok(mut g) = slot.try_lock() {
                    *g = None;
                }
            })
        })
        .collect();
    for t in threads {
        let _ = t.join();
    }
}

impl Hop {
    /// The answer `ssh -G` would give, where there is no ssh to ask.
    pub fn as_config(&self, alias: &str) -> HashMap<String, Vec<String>> {
        let mut m: HashMap<String, Vec<String>> = HashMap::new();
        let mut put = |k: &str, v: String| {
            m.insert(k.into(), vec![v]);
        };
        put("hostname", self.hostname.clone());
        put("user", self.user.clone());
        put("port", self.port.clone());
        if self.proxy.is_none() {
            put("proxyjump", self.via.clone());
        }
        put("stricthostkeychecking", self.strict.clone());
        put("serveraliveinterval", self.alive.to_string());
        put(
            "userknownhostsfile",
            config::path_str(&known_hosts_file(alias)),
        );
        m
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn said(more: &str, known: &str) -> String {
        format!("home /home/t\nuser bob\nhostname 10.0.0.5\nport 22\nidentityfile ~/.ssh/work\n{more}\u{1e}\n{known}")
    }

    #[test]
    fn a_name_is_the_machines_and_its_own() {
        assert_eq!(split("a~b"), Some(("a", "b")));
        assert_eq!(split("a~b~c"), Some(("a~b", "c")));
        assert_eq!(split("plain"), None);
        assert_eq!(split("~x"), None);
        for bad in [
            "",
            "-oProxyCommand=x",
            "a b",
            "a;b",
            "a\nb",
            "a/b",
            "$(x)",
            "*",
        ] {
            assert!(!valid_name(bad), "{bad:?}");
        }
    }

    #[test]
    fn what_the_machine_says_becomes_an_entry() {
        let known = "|1|abc=|def= ssh-ed25519 AAAAC3 comment\n|1|abc=|def= ssh-ed25519 AAAAC3\n@revoked x ssh-rsa AAAAB3\n";
        let (h, k) = Hop::parse("a", "b", &said("identityagent ~/a.sock\n", known)).unwrap();
        assert_eq!((h.user.as_str(), h.port.as_str()), ("bob", "22"));
        assert_eq!(h.agent.as_deref(), Some("/home/t/a.sock"));
        assert_eq!(h.proxy, None);
        assert_eq!(
            k,
            "10.0.0.5 ssh-ed25519 AAAAC3\n@revoked 10.0.0.5 ssh-rsa AAAAB3\n"
        );
        let (_, k) = Hop::parse("a", "b", &said("port 2200\n", "x ssh-rsa AAAA\n")).unwrap();
        assert_eq!(k, "[10.0.0.5]:2200 ssh-rsa AAAA\n");
        let text = config_text(&BTreeMap::from([("a~b".to_string(), h)]));
        assert!(
            text.contains(
                "\nHost a~b\n  HostName 10.0.0.5\n  Port 22\n  User \"bob\"\n  ProxyJump a\n"
            ),
            "{text}"
        );
    }

    #[test]
    fn nothing_the_machine_says_is_a_command_here() {
        for bad in [
            "hostname x;rm\n",
            "hostname -oProxyCommand=x\n",
            "user a\"b\n",
            "port 0\n",
            "port 22x\n",
            "hostkeyalias a b\n",
        ] {
            assert!(Hop::parse("a", "b", &said(bad, "")).is_err(), "{bad:?}");
        }
        // Its ProxyCommand is an argument of the ssh to it, one word of
        // the shell here, whatever is in it.
        let (h, _) = Hop::parse("a", "b", &said("proxycommand x '$(id)' %h:%p %%\n", "")).unwrap();
        assert_eq!(h.proxy.as_deref(), Some("x '$(id)' 10.0.0.5:22 %"));
        let text = config_text(&BTreeMap::from([("a~b".to_string(), h)]));
        assert!(
            text.contains(&quote("x '$(id)' 10.0.0.5:22 %").replace('%', "%%")),
            "{text}"
        );
        assert!(!text.contains("ProxyJump"));
    }

    #[test]
    fn a_jump_there_is_an_ssh_there() {
        let h = Hop {
            hostname: "::1".into(),
            port: "2200".into(),
            ..Default::default()
        };
        assert_eq!(
            jump_command("bob@x:22,gate", &h),
            format!(
                "exec ssh -o BatchMode=yes -J {} -W {} {}",
                quote("bob@x:22"),
                quote("[::1]:2200"),
                quote("ssh://gate")
            )
        );
    }

    #[test]
    fn a_key_is_named_for_the_machines_shell() {
        let h = Hop {
            hostname: "h".into(),
            user: "r".into(),
            ..Default::default()
        };
        let sh = |p: &str| {
            let out = std::process::Command::new("/bin/sh")
                .env("HOME", "/h o")
                .args(["-c", &format!("printf %s {}", key_word(p, &h))])
                .output()
                .unwrap();
            String::from_utf8(out.stdout).unwrap()
        };
        assert_eq!(sh("~/.ssh/a b"), "/h o/.ssh/a b");
        assert_eq!(sh("%d/.ssh/$(id)-%h-%r"), "/h o/.ssh/$(id)-h-r");
    }

    #[test]
    fn the_names_of_a_config_its_includes_followed() {
        let dir = std::env::temp_dir().join(format!("shjt-hops-{}", std::process::id()));
        std::fs::create_dir_all(dir.join(".ssh/more")).unwrap();
        std::fs::write(
            dir.join(".ssh/config"),
            "Host web www\n  HostName x\nHost *\n  User u\n  Include more/*.conf\nhost = \"db\"\nHost !no -bad ok\n",
        )
        .unwrap();
        std::fs::write(
            dir.join(".ssh/more/a.conf"),
            "\tHost inner\nInclude ~/.ssh/config\n",
        )
        .unwrap();
        let out = std::process::Command::new("/bin/sh")
            .env("HOME", &dir)
            .args(["-c", &names_command()])
            .output()
            .unwrap();
        let names = parse_names(&String::from_utf8(out.stdout).unwrap());
        let _ = std::fs::remove_dir_all(&dir);
        assert_eq!(names, ["web", "inner", "db", "ok"]);
    }
}
