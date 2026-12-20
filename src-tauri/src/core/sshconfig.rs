//! ssh_config(5) read here, for where there is no ssh binary to ask
//! (`ssh -G`, which `ssh::config` asks elsewhere): a phone. The answer
//! has `ssh -G`'s shape, lower-cased keys and their values in order,
//! for the keys `catalog::ResolvedHost` reads, so that both are read
//! the same way.
//!
//! As ssh reads it: the user's file, then the system's unless a file was
//! given; the first value given an option is the one it keeps, an
//! IdentityFile adds to the list; `Host` lines match the name as given,
//! lower-cased, `!` patterns refusing the line; `Match` matches `all`,
//! `host` (the HostName as it stands), `originalhost`, `user`,
//! `localuser` and `final` (a final pass is how `ssh -G` ends too), and
//! nothing that needs a command run or the network looked at (`exec`,
//! `localnetwork`, `canonical`); `Include` reads its files where it
//! stands, relative to `~/.ssh` (`/etc/ssh` for the system's), and no
//! `Host` in a file included from a block that does not apply ever
//! does.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use super::catalog;
use super::config;

/// The keys whose every value is kept, in order.
const ADDED: &[&str] = &["identityfile", "certificatefile"];

/// The keys an `ssh -G` answer always has, with ssh's defaults.
const DEFAULTS: &[(&str, &str)] = &[
    ("port", "22"),
    ("controlmaster", "false"),
    ("controlpersist", "no"),
    ("stricthostkeychecking", "ask"),
    ("serveraliveinterval", "0"),
    (
        "userknownhostsfile",
        "~/.ssh/known_hosts ~/.ssh/known_hosts2",
    ),
];

/// The key files ssh tries when the config names none.
const DEFAULT_KEYS: &[&str] = &[
    "~/.ssh/id_rsa",
    "~/.ssh/id_ecdsa",
    "~/.ssh/id_ecdsa_sk",
    "~/.ssh/id_ed25519",
    "~/.ssh/id_ed25519_sk",
];

/// This account's name, as ssh takes it for `User` and `%u`.
pub fn local_user() -> String {
    unsafe {
        let pw = libc::getpwuid(libc::getuid());
        if !pw.is_null() && !(*pw).pw_name.is_null() {
            return std::ffi::CStr::from_ptr((*pw).pw_name)
                .to_string_lossy()
                .into_owned();
        }
    }
    std::env::var("USER").unwrap_or_default()
}

/// This machine's name, as ssh takes it for `%l`.
fn local_host() -> String {
    let mut buf = [0u8; 256];
    let rc = unsafe { libc::gethostname(buf.as_mut_ptr().cast(), buf.len()) };
    if rc != 0 {
        return String::new();
    }
    let end = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
    String::from_utf8_lossy(&buf[..end]).into_owned()
}

/// What ssh would resolve `host` to with the app's config: the user's
/// file (`config::ssh_config_file`), then the system's unless that file
/// was given.
pub fn resolve(host: &str) -> HashMap<String, Vec<String>> {
    let c = config::get();
    let mut files = vec![(c.ssh_config_file.clone(), c.ssh_dir.clone())];
    if !c.config_overridden {
        files.push((
            PathBuf::from("/etc/ssh/ssh_config"),
            PathBuf::from("/etc/ssh"),
        ));
    }
    resolve_in(host, &files, &local_user(), config::home())
}

/// `resolve` with the files (each with the directory its relative
/// Includes are under), the local user and the home directory given.
pub fn resolve_in(
    host: &str,
    files: &[(PathBuf, PathBuf)],
    user: &str,
    home: &str,
) -> HashMap<String, Vec<String>> {
    let mut r = Reading {
        original: host.to_lowercase(),
        local_user: user.to_string(),
        home: home.to_string(),
        options: HashMap::new(),
    };
    for (file, dir) in files {
        r.file(file, dir, 0, true, false);
    }
    r.answer()
}

struct Reading {
    /// The host as given, lower-cased as ssh has it.
    original: String,
    local_user: String,
    home: String,
    options: HashMap<String, Vec<String>>,
}

impl Reading {
    fn file(&mut self, file: &Path, dir: &Path, depth: usize, active: bool, never: bool) {
        if depth > 16 {
            return;
        }
        let Ok(bytes) = std::fs::read(file) else {
            return;
        };
        let text = String::from_utf8_lossy(&bytes);
        let mut active = active;
        for raw in text.lines() {
            let line = raw.trim();
            if line.is_empty() || line.starts_with('#') {
                continue;
            }
            let (key, value) = catalog::split_key_value(line);
            let key = key.to_lowercase();
            let args = catalog::tokens(value);
            match key.as_str() {
                "host" => active = !never && self.host_matches(&args),
                "match" => active = !never && self.match_matches(&args),
                "include" => {
                    for pattern in &args {
                        let mut p = config::expand_tilde(pattern);
                        if !p.starts_with('/') {
                            p = format!("{}/{p}", dir.display());
                        }
                        for f in catalog::glob(&p) {
                            self.file(&f, dir, depth + 1, active, never || !active);
                        }
                    }
                }
                _ if active && !args.is_empty() => self.set(&key, args),
                _ => {}
            }
        }
    }

    fn set(&mut self, key: &str, args: Vec<String>) {
        if ADDED.contains(&key) {
            self.options
                .entry(key.to_string())
                .or_default()
                .push(args[0].clone());
            return;
        }
        // ProxyJump and ProxyCommand: the first of the two given wins.
        let other = match key {
            "proxyjump" => Some("proxycommand"),
            "proxycommand" => Some("proxyjump"),
            _ => None,
        };
        if other.is_some_and(|o| self.options.contains_key(o)) || self.options.contains_key(key) {
            return;
        }
        let value = if key == "proxycommand" {
            // The command is the rest of the line, as it was written.
            args.join(" ")
        } else if key == "userknownhostsfile" || key == "globalknownhostsfile" {
            args.join(" ")
        } else {
            args[0].clone()
        };
        self.options.insert(key.to_string(), vec![value]);
    }

    fn first(&self, key: &str) -> Option<&str> {
        self.options.get(key)?.first().map(String::as_str)
    }

    /// The HostName as it stands, `%h` in it the host as given.
    fn hostname(&self) -> String {
        match self.first("hostname") {
            Some(h) => percent(h, &[('h', self.original.as_str())]),
            None => self.original.clone(),
        }
    }

    fn user(&self) -> String {
        self.first("user")
            .map(String::from)
            .unwrap_or_else(|| self.local_user.clone())
    }

    fn host_matches(&self, patterns: &[String]) -> bool {
        let mut hit = false;
        for p in patterns {
            match p.strip_prefix('!') {
                // As written: a pattern with a capital matches no name,
                // the name being lower-cased.
                Some(neg) if glob_match(neg, &self.original) => return false,
                Some(_) => {}
                None => hit |= glob_match(p, &self.original),
            }
        }
        hit
    }

    fn match_matches(&self, args: &[String]) -> bool {
        let mut i = 0;
        let mut all = true;
        while i < args.len() {
            let word = args[i].to_lowercase();
            let (negated, criterion) = match word.strip_prefix('!') {
                Some(w) => (true, w.to_string()),
                None => (false, word),
            };
            i += 1;
            let value = |i: &mut usize| -> Option<String> {
                let v = args.get(*i).cloned();
                *i += 1;
                v
            };
            let hit = match criterion.as_str() {
                "all" | "final" => true,
                "canonical" | "localnetwork" => false,
                "host" => value(&mut i).is_some_and(|v| list_match(&v, &self.hostname(), true)),
                "originalhost" => {
                    value(&mut i).is_some_and(|v| list_match(&v, &self.original, true))
                }
                "user" => value(&mut i).is_some_and(|v| list_match(&v, &self.user(), false)),
                "localuser" => {
                    value(&mut i).is_some_and(|v| list_match(&v, &self.local_user, false))
                }
                "tagged" => {
                    let tag = self.first("tag").unwrap_or("").to_string();
                    value(&mut i).is_some_and(|v| list_match(&v, &tag, false))
                }
                // `exec` runs a command, which is not ours to run here.
                _ => {
                    value(&mut i);
                    false
                }
            };
            all &= hit != negated;
        }
        all
    }

    fn answer(mut self) -> HashMap<String, Vec<String>> {
        let hostname = self.hostname();
        let user = self.user();
        let mut out = std::mem::take(&mut self.options);
        out.insert("hostname".into(), vec![hostname]);
        out.insert("user".into(), vec![user]);
        for (k, v) in DEFAULTS {
            out.entry(k.to_string())
                .or_insert_with(|| vec![v.to_string()]);
        }
        out.entry("identityfile".into())
            .or_insert_with(|| DEFAULT_KEYS.iter().map(|s| s.to_string()).collect());
        // As `ssh -G` says them: yes and no as true and false, the
        // known_hosts files with their tokens and tildes expanded.
        for key in ["stricthostkeychecking", "controlmaster"] {
            if let Some(v) = out.get_mut(key).and_then(|v| v.first_mut()) {
                *v = match v.to_lowercase().as_str() {
                    "yes" => "true".into(),
                    "no" | "off" => "false".into(),
                    other => other.to_string(),
                };
            }
        }
        // Times in seconds.
        for key in ["controlpersist", "serveraliveinterval", "connecttimeout"] {
            if let Some(v) = out.get_mut(key).and_then(|v| v.first_mut()) {
                if let Some(secs) = seconds(v) {
                    *v = secs.to_string();
                }
            }
        }
        let tokens = self.tokens(&out);
        if let Some(v) = out
            .get_mut("userknownhostsfile")
            .and_then(|v| v.first_mut())
        {
            *v = v
                .split_whitespace()
                .map(|f| config::expand_tilde(&percent(f, &tokens)))
                .collect::<Vec<_>>()
                .join(" ");
        }
        for key in ["proxyjump", "proxycommand"] {
            if out
                .get(key)
                .and_then(|v| v.first())
                .is_some_and(|v| v.eq_ignore_ascii_case("none"))
            {
                out.remove(key);
            }
        }
        out
    }

    /// What `%` tokens stand for, for the host resolved in `out`.
    fn tokens(&self, out: &HashMap<String, Vec<String>>) -> Vec<(char, String)> {
        let get = |k: &str| {
            out.get(k)
                .and_then(|v| v.first())
                .cloned()
                .unwrap_or_default()
        };
        let l = local_host();
        vec![
            ('h', get("hostname")),
            ('p', get("port")),
            ('r', get("user")),
            ('n', self.original.clone()),
            ('u', self.local_user.clone()),
            ('d', self.home.clone()),
            ('L', l.split('.').next().unwrap_or("").to_string()),
            ('l', l),
            ('i', unsafe { libc::getuid() }.to_string()),
        ]
    }
}

/// `text` with its `%x` tokens replaced as `tokens` says, `%%` a `%`; an
/// unknown one is left as it is.
pub fn percent<S: AsRef<str>>(text: &str, tokens: &[(char, S)]) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        if c != '%' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('%') => out.push('%'),
            Some(t) => match tokens.iter().find(|(k, _)| *k == t) {
                Some((_, v)) => out.push_str(v.as_ref()),
                None => {
                    out.push('%');
                    out.push(t);
                }
            },
            None => out.push('%'),
        }
    }
    out
}

/// A time as ssh_config writes one, `90`, `10m`, `1h30m`, in seconds;
/// None for anything else (`yes`, `no`).
fn seconds(text: &str) -> Option<u64> {
    let mut total = 0u64;
    let mut n = String::new();
    for c in text.chars() {
        if c.is_ascii_digit() {
            n.push(c);
            continue;
        }
        let unit = match c.to_ascii_lowercase() {
            's' => 1,
            'm' => 60,
            'h' => 3600,
            'd' => 86400,
            'w' => 604800,
            _ => return None,
        };
        total += n.parse::<u64>().ok()? * unit;
        n.clear();
    }
    if !n.is_empty() {
        total += n.parse::<u64>().ok()?;
    } else if text.is_empty() || text.ends_with(|c: char| c.is_ascii_digit()) {
        return None;
    }
    Some(total)
}

/// A comma-separated list of patterns, `!` ones refusing, against `s`;
/// with `lower`, the patterns lower-cased first (a host name's, which is
/// lower-cased itself).
fn list_match(list: &str, s: &str, lower: bool) -> bool {
    let s = if lower {
        s.to_lowercase()
    } else {
        s.to_string()
    };
    let mut hit = false;
    for p in list.split(',') {
        let p = if lower {
            p.trim().to_lowercase()
        } else {
            p.trim().to_string()
        };
        match p.strip_prefix('!') {
            Some(neg) if glob_match(neg, &s) => return false,
            Some(_) => {}
            None => hit |= glob_match(&p, &s),
        }
    }
    hit
}

/// ssh's patterns: `*` any run of characters, `?` one.
fn glob_match(pattern: &str, s: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let s: Vec<char> = s.chars().collect();
    let (mut pi, mut si) = (0, 0);
    let mut star: Option<(usize, usize)> = None;
    while si < s.len() {
        if pi < p.len() && (p[pi] == '?' || p[pi] == s[si]) {
            pi += 1;
            si += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star = Some((pi, si));
            pi += 1;
        } else if let Some((sp, ss)) = star {
            pi = sp + 1;
            si = ss + 1;
            star = Some((sp, ss + 1));
        } else {
            return false;
        }
    }
    p[pi..].iter().all(|&c| c == '*')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn patterns_as_ssh_has_them() {
        assert!(glob_match("*.example", "a.example"));
        assert!(glob_match("a?c", "abc"));
        assert!(!glob_match("a?c", "ac"));
        assert!(glob_match("*", ""));
        assert!(glob_match("a*b*c", "aXXbYYc"));
        assert!(!glob_match("a*b", "aXXc"));
        assert!(list_match("web*,!web3", "web1", true));
        assert!(!list_match("web*,!web3", "web3", true));
        assert!(
            !list_match("!web3", "web1", true),
            "a negation alone matches nothing"
        );
        assert!(list_match("WEB*", "web1", true));
        assert!(!list_match("Root", "root", false));
    }

    /// What `ssh -G` says, for the keys the app reads, against this
    /// reading of the same files, for hosts that go through every rule
    /// above. Skipped without an ssh here.
    #[test]
    fn the_answers_are_ssh_gs() {
        if std::process::Command::new("ssh")
            .arg("-V")
            .output()
            .is_err()
        {
            eprintln!("no ssh here, skipping");
            return;
        }
        let dir = std::env::temp_dir().join(format!("shellder-sshconfig-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("conf.d")).unwrap();
        let d = dir.display().to_string();
        std::fs::write(
            dir.join("conf.d/one.conf"),
            "Host inc-*\n    User from-include\n    Port 2201\nHost *\n    ServerAliveInterval 11\n",
        )
        .unwrap();
        std::fs::write(
            dir.join("conf.d/never.conf"),
            "Port 9999\nHost never-*\n    User never\n",
        )
        .unwrap();
        let config = format!(
            r#"# a comment
Host web1 web2 Web3
    HostName %h.internal.example
    User=deploy
    Port = 2222
    IdentityFile ~/.ssh/deploy
    IdentityFile %d/.ssh/second
    StrictHostKeyChecking yes

Host *.lab !bad.lab
    ProxyJump web1
    ProxyCommand nc %h %p
    UserKnownHostsFile %d/kh-%u "/tmp/with space"

Host cmd
    ProxyCommand ssh -W %h:%p web2
    ProxyJump web1
    StrictHostKeyChecking no
    ControlMaster auto
    ControlPersist 10m

Match originalhost renamed
    HostName real.example
Match host real.example
    User matched-by-hostname
Match host real.example user matched-by-hostname
    Port 2022
Match user nobody-at-all
    Port 1

Host noproxy
    ProxyJump none

Host excluded
    Include {d}/conf.d/never.conf

Include {d}/conf.d/one.conf

Host *
    User fallback
    StrictHostKeyChecking accept-new
    IdentityFile ~/.ssh/last
"#
        );
        let file = dir.join("config");
        std::fs::write(&file, config).unwrap();
        let keys = [
            "hostname",
            "user",
            "port",
            "proxyjump",
            "proxycommand",
            "stricthostkeychecking",
            "controlmaster",
            "controlpersist",
            "serveraliveinterval",
            "userknownhostsfile",
            "identityfile",
        ];
        for host in [
            "web1", "WEB3", "a.lab", "bad.lab", "cmd", "renamed", "noproxy", "inc-x", "excluded",
            "never-x", "plain",
        ] {
            let out = std::process::Command::new("ssh")
                .args(["-F", file.to_str().unwrap(), "-G", host])
                .output()
                .unwrap();
            assert!(
                out.status.success(),
                "{}",
                String::from_utf8_lossy(&out.stderr)
            );
            let mut theirs: HashMap<String, Vec<String>> = HashMap::new();
            for line in String::from_utf8_lossy(&out.stdout).lines() {
                let (k, v) = line.split_once(' ').unwrap_or((line, ""));
                theirs.entry(k.into()).or_default().push(v.into());
            }
            let ours = resolve_in(
                host,
                &[(file.clone(), dir.clone())],
                &local_user(),
                config::home(),
            );
            for k in keys {
                let (mut a, mut b) = (ours.get(k).cloned(), theirs.get(k).cloned());
                if k == "identityfile" {
                    // ssh's own list where none is given changes with
                    // its version: those are left out.
                    let given = |v: &mut Option<Vec<String>>| {
                        if let Some(v) = v {
                            v.retain(|f| !f.starts_with("~/.ssh/id_"));
                        }
                    };
                    given(&mut a);
                    given(&mut b);
                }
                assert_eq!(a, b, "{host}: {k}");
            }
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn times_in_seconds() {
        assert_eq!(seconds("90"), Some(90));
        assert_eq!(seconds("10m"), Some(600));
        assert_eq!(seconds("1h30m"), Some(5400));
        assert_eq!(seconds("yes"), None);
        assert_eq!(seconds(""), None);
    }

    #[test]
    fn tokens_are_replaced_and_unknown_ones_kept() {
        assert_eq!(
            percent("%d/.ssh/%h-%%-%z", &[('d', "/home/u"), ('h', "box")]),
            "/home/u/.ssh/box-%-%z"
        );
    }
}
