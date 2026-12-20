//! A host's block of the ssh config written from a form, where the user
//! has no editor for the file (a phone): the block `Host alias` with the
//! keys the form has, the block's other lines kept as they were, the rest
//! of the file left alone. A block is the one whose `Host` line names the
//! alias and nothing else; a host named by a line with patterns or other
//! names is not the form's to change, and gets a block of its own after
//! it.

use std::path::Path;

/// What the form says of a host. An empty field is a key left out.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", default)]
pub struct HostSpec {
    pub alias: String,
    pub hostname: String,
    pub user: String,
    pub port: String,
    pub identity_file: String,
    pub proxy_jump: String,
}

/// The keys the form writes, as ssh spells them, with the field of each.
const KEYS: [&str; 5] = ["HostName", "User", "Port", "IdentityFile", "ProxyJump"];

impl HostSpec {
    fn value(&self, key: &str) -> &str {
        match key {
            "HostName" => &self.hostname,
            "User" => &self.user,
            "Port" => &self.port,
            "IdentityFile" => &self.identity_file,
            _ => &self.proxy_jump,
        }
    }

    /// What is wrong with it, for the form to say: an alias ssh would
    /// take for a pattern or split, a port that is no port, a value with
    /// a line break or a quote in it.
    pub fn check(&self) -> Result<(), String> {
        let a = &self.alias;
        if a.is_empty() {
            return Err("a host needs a name".into());
        }
        if a.chars()
            .any(|c| c.is_whitespace() || "*?!,#\"'\\".contains(c))
        {
            return Err(format!("{a:?} is no name for a host"));
        }
        if self.hostname.trim().is_empty() {
            return Err("a host needs an address".into());
        }
        if !self.port.is_empty() && self.port.parse::<u16>().map_or(true, |p| p == 0) {
            return Err(format!("{:?} is no port", self.port));
        }
        for k in KEYS {
            if self.value(k).contains(['\n', '\r', '"', '#']) {
                return Err(format!("{k} holds a character a config cannot"));
            }
        }
        Ok(())
    }
}

/// A line's keyword, lower-cased, and where its value starts.
fn keyword(line: &str) -> Option<String> {
    let t = line.trim_start();
    if t.is_empty() || t.starts_with('#') {
        return None;
    }
    let end = t
        .find(|c: char| c.is_whitespace() || c == '=')
        .unwrap_or(t.len());
    Some(t[..end].to_ascii_lowercase())
}

fn names(line: &str) -> Vec<&str> {
    let t = line.trim_start();
    let rest = t[t
        .find(|c: char| c.is_whitespace() || c == '=')
        .unwrap_or(t.len())..]
        .trim_start_matches(|c: char| c.is_whitespace() || c == '=');
    rest.split_whitespace().collect()
}

/// The lines of the block whose `Host` line is `Host alias` alone: from
/// that line to the next `Host` or `Match`, or none.
fn block(lines: &[&str], alias: &str) -> Option<(usize, usize)> {
    let start = lines
        .iter()
        .position(|l| keyword(l).as_deref() == Some("host") && names(l) == [alias])?;
    let end = lines[start + 1..]
        .iter()
        .position(|l| matches!(keyword(l).as_deref(), Some("host" | "match")))
        .map_or(lines.len(), |i| start + 1 + i);
    Some((start, end))
}

/// The config `text` with the host `spec` in it: the block of `old` (the
/// name the host had, the same when it was not renamed) changed, or a
/// block added at the end.
pub fn set_host(text: &str, old: Option<&str>, spec: &HostSpec) -> String {
    let lines: Vec<&str> = text.lines().collect();
    let mut body: Vec<String> = Vec::new();
    let found = old.and_then(|o| block(&lines, o));
    if let Some((s, e)) = found {
        let managed: Vec<String> = KEYS.iter().map(|k| k.to_ascii_lowercase()).collect();
        for l in &lines[s + 1..e] {
            if keyword(l).is_some_and(|k| managed.contains(&k)) {
                continue;
            }
            body.push((*l).to_string());
        }
        // Blank lines and comments that end the block stay after it.
        while body.last().is_some_and(|l| l.trim().is_empty()) {
            body.pop();
        }
    }
    let mut block_lines = vec![format!("Host {}", spec.alias)];
    for k in KEYS {
        let v = spec.value(k).trim();
        if !v.is_empty() {
            block_lines.push(format!("    {k} {v}"));
        }
    }
    block_lines.extend(body);
    let mut out: Vec<String> = Vec::new();
    match found {
        Some((s, e)) => {
            out.extend(lines[..s].iter().map(|l| l.to_string()));
            out.extend(block_lines);
            let tail = &lines[e..];
            let blank_before = tail.first().is_some_and(|l| !l.trim().is_empty());
            let kept_blank = lines[s + 1..e]
                .iter()
                .rev()
                .take_while(|l| l.trim().is_empty())
                .count();
            for _ in 0..kept_blank.max(usize::from(blank_before)) {
                out.push(String::new());
            }
            out.extend(tail.iter().map(|l| l.to_string()));
        }
        None => {
            out.extend(lines.iter().map(|l| l.to_string()));
            while out.last().is_some_and(|l| l.trim().is_empty()) {
                out.pop();
            }
            if !out.is_empty() {
                out.push(String::new());
            }
            out.extend(block_lines);
        }
    }
    let mut s = out.join("\n");
    s.push('\n');
    s
}

/// What the block of `alias` says, for the form to start from: its own
/// lines, not what other blocks add (`Host *`). None for a host that has
/// no block of its own (named on a line with others).
pub fn get_host(text: &str, alias: &str) -> Option<HostSpec> {
    let lines: Vec<&str> = text.lines().collect();
    let (s, e) = block(&lines, alias)?;
    let mut spec = HostSpec {
        alias: alias.to_string(),
        ..Default::default()
    };
    for l in &lines[s + 1..e] {
        let Some(k) = keyword(l) else { continue };
        let v = names(l).join(" ");
        let field = match k.as_str() {
            "hostname" => &mut spec.hostname,
            "user" => &mut spec.user,
            "port" => &mut spec.port,
            "identityfile" => &mut spec.identity_file,
            "proxyjump" => &mut spec.proxy_jump,
            _ => continue,
        };
        // ssh takes the first of a key, as the form does.
        if field.is_empty() {
            *field = v;
        }
    }
    Some(spec)
}

/// The config `text` without the block of `alias`; a host named on a
/// line with others stays.
pub fn remove_host(text: &str, alias: &str) -> String {
    let lines: Vec<&str> = text.lines().collect();
    let Some((s, mut e)) = block(&lines, alias) else {
        return text.to_string();
    };
    while e < lines.len() && lines[e].trim().is_empty() {
        e += 1;
    }
    let mut out: Vec<&str> = lines[..s].to_vec();
    out.extend(&lines[e..]);
    while out.last().is_some_and(|l| l.trim().is_empty()) {
        out.pop();
    }
    if out.is_empty() {
        return String::new();
    }
    let mut s = out.join("\n");
    s.push('\n');
    s
}

/// An ssh config cut into what it says before its first `Host` or `Match`
/// line and a block for each such line, up to the next: the blank lines
/// that end a part left off.
struct Parts {
    head: Vec<String>,
    /// The block's first line, as compared (`Host web`, `Match host x`:
    /// the keyword lower-cased, the names as written), and its lines.
    blocks: Vec<(String, Vec<String>)>,
}

fn parts(text: &str) -> Parts {
    let mut head = Vec::new();
    let mut blocks: Vec<(String, Vec<String>)> = Vec::new();
    for l in text.lines() {
        match keyword(l) {
            Some(k) if k == "host" || k == "match" => {
                blocks.push((format!("{k} {}", names(l).join(" ")), vec![l.to_string()]));
            }
            _ => match blocks.last_mut() {
                Some((_, lines)) => lines.push(l.to_string()),
                None => head.push(l.to_string()),
            },
        }
    }
    let trim = |v: &mut Vec<String>| {
        while v.last().is_some_and(|l| l.trim().is_empty()) {
            v.pop();
        }
    };
    trim(&mut head);
    for (_, lines) in &mut blocks {
        trim(lines);
    }
    Parts { head, blocks }
}

/// The config `text` with the lines of `pasted` in it, which is how the
/// phone imports a config copied from another machine: a block of
/// `pasted` takes the place of the block with the same first line
/// (`Host web` that of `Host web`, `Host *` that of `Host *`; any further
/// block with that line goes), a block the file has not is added at the
/// end, and what `pasted` says before its first block, when that is more
/// than comments, takes the place of what the file says before its own.
/// The same lines pasted again change nothing. Blocks are left one blank
/// line apart.
pub fn merge(text: &str, pasted: &str) -> Result<String, String> {
    let new = parts(pasted);
    let says = |lines: &[String]| lines.iter().any(|l| keyword(l).is_some());
    if new.blocks.is_empty() && !says(&new.head) {
        return Err("this is no ssh config".into());
    }
    let mut file = parts(text);
    if says(&new.head) {
        file.head = new.head;
    }
    for (key, lines) in new.blocks {
        match file.blocks.iter().position(|(k, _)| *k == key) {
            Some(i) => {
                file.blocks[i].1 = lines;
                let mut j = i + 1;
                while j < file.blocks.len() {
                    if file.blocks[j].0 == key {
                        file.blocks.remove(j);
                    } else {
                        j += 1;
                    }
                }
            }
            None => file.blocks.push((key, lines)),
        }
    }
    let mut out: Vec<String> = file.head;
    for (_, lines) in file.blocks {
        if !out.is_empty() {
            out.push(String::new());
        }
        out.extend(lines);
    }
    let mut s = out.join("\n");
    s.push('\n');
    Ok(s)
}

/// The ssh config's text, an empty one for a file not there.
pub fn read(path: &Path) -> Result<String, String> {
    match std::fs::read_to_string(path) {
        Ok(t) => Ok(t),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}

/// Write the ssh config whole: to a file beside it, then over it, so a
/// write cut short leaves the old one. Its folder is made private, as
/// `~/.ssh` is.
pub fn write(path: &Path, text: &str) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    if let Some(dir) = path.parent() {
        if !dir.exists() {
            std::fs::create_dir_all(dir).map_err(|e| format!("{}: {e}", dir.display()))?;
            let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
        }
    }
    let tmp = path.with_extension("shellder-new");
    std::fs::write(&tmp, text).map_err(|e| format!("{}: {e}", tmp.display()))?;
    let _ = std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600));
    std::fs::rename(&tmp, path).map_err(|e| format!("{}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec(alias: &str, host: &str) -> HostSpec {
        HostSpec {
            alias: alias.into(),
            hostname: host.into(),
            ..Default::default()
        }
    }

    #[test]
    fn a_host_added_to_nothing_and_to_a_file() {
        let s = HostSpec {
            user: "deploy".into(),
            port: "2222".into(),
            ..spec("web", "10.0.0.3")
        };
        assert_eq!(
            set_host("", None, &s),
            "Host web\n    HostName 10.0.0.3\n    User deploy\n    Port 2222\n"
        );
        assert_eq!(
            set_host(
                "Host a\n  HostName a.example\n\n\n",
                None,
                &spec("b", "b.example")
            ),
            "Host a\n  HostName a.example\n\nHost b\n    HostName b.example\n"
        );
    }

    #[test]
    fn a_host_changed_keeps_its_other_lines_and_the_rest() {
        let text = "# mine\nHost *\n  ServerAliveInterval 30\n\nHost web\n  HostName old\n  User root\n  # a note\n  ForwardAgent yes\n\nHost db\n  HostName db.example\n";
        let s = HostSpec {
            user: "deploy".into(),
            ..spec("web", "new")
        };
        assert_eq!(
            set_host(text, Some("web"), &s),
            "# mine\nHost *\n  ServerAliveInterval 30\n\nHost web\n    HostName new\n    User deploy\n  # a note\n  ForwardAgent yes\n\nHost db\n  HostName db.example\n"
        );
        // Renamed: the same block under its new name.
        let r = set_host(text, Some("web"), &spec("web2", "new"));
        assert!(
            r.contains("Host web2\n    HostName new\n  # a note\n  ForwardAgent yes\n\nHost db")
        );
        assert!(!r.contains("Host web\n"));
    }

    #[test]
    fn a_line_of_several_names_is_not_the_forms() {
        let text = "Host web www\n  HostName w\n";
        let r = set_host(text, Some("web"), &spec("web", "x"));
        assert_eq!(
            r,
            "Host web www\n  HostName w\n\nHost web\n    HostName x\n"
        );
        assert_eq!(remove_host(text, "web"), text);
    }

    #[test]
    fn a_hosts_block_read_back() {
        let text = "Host *\n  User all\nHost web\n  HostName w.example\n  Port=2222\n  IdentityFile ~/.ssh/a\n  IdentityFile ~/.ssh/b\nHost db\n  HostName d\n";
        let s = get_host(text, "web").unwrap();
        assert_eq!(s.hostname, "w.example");
        assert_eq!(s.port, "2222");
        assert_eq!(s.user, "");
        assert_eq!(s.identity_file, "~/.ssh/a");
        assert!(get_host(text, "zz").is_none());
        assert_eq!(get_host(&set_host(text, Some("web"), &s), "web"), Some(s));
    }

    #[test]
    fn a_host_removed() {
        let text = "Host a\n  HostName a\n\nHost b\n  HostName b\n\nHost c\n  HostName c\n";
        assert_eq!(
            remove_host(text, "b"),
            "Host a\n  HostName a\n\nHost c\n  HostName c\n"
        );
        assert_eq!(
            remove_host(text, "c"),
            "Host a\n  HostName a\n\nHost b\n  HostName b\n"
        );
        assert_eq!(remove_host("Host a\n  HostName a\n", "a"), "");
        assert_eq!(remove_host(text, "zz"), text);
    }

    #[test]
    fn an_import_takes_the_place_of_the_same_blocks() {
        let text = "Include ~/.ssh/more\n\nHost *\n  Compression yes\n\nHost web\n  HostName old\n  User root\n\n\nHost db\n  HostName db.example\n";
        let pasted = "Host *\n    ForwardAgent yes\n\nHost web\n    HostName new\n\nHost cache\n    HostName c.example\n";
        let once = merge(text, pasted).unwrap();
        assert_eq!(
            once,
            "Include ~/.ssh/more\n\nHost *\n    ForwardAgent yes\n\nHost web\n    HostName new\n\nHost db\n  HostName db.example\n\nHost cache\n    HostName c.example\n"
        );
        // Pasted again, the same file.
        assert_eq!(merge(&once, pasted).unwrap(), once);
        // Into nothing, the lines as pasted.
        assert_eq!(merge("", pasted).unwrap(), pasted);
    }

    #[test]
    fn an_import_with_options_before_its_blocks_and_duplicates() {
        // Two blocks of one name, as appending imports left them: the
        // first takes the new lines, the other goes.
        let text = "ServerAliveInterval 30\nHost web\n  HostName a\nHost web\n  HostName b\nHost db\n  HostName d\n";
        assert_eq!(
            merge(text, "# mine\nHost web\n  HostName c\n").unwrap(),
            "ServerAliveInterval 30\n\nHost web\n  HostName c\n\nHost db\n  HostName d\n"
        );
        // Options before the blocks take the place of the file's; the
        // blocks not pasted stay as they are.
        assert_eq!(
            merge(text, "Compression yes\n").unwrap(),
            "Compression yes\n\nHost web\n  HostName a\n\nHost web\n  HostName b\n\nHost db\n  HostName d\n"
        );
        // `Host=web` is the block of `Host web`; a line naming more is not.
        assert_eq!(
            merge(
                "Host web\n  HostName a\n",
                "Host=web\n  HostName b\nHost web www\n  HostName c\n"
            )
            .unwrap(),
            "Host=web\n  HostName b\n\nHost web www\n  HostName c\n"
        );
        assert!(merge(text, "\n# nothing\n").is_err());
    }

    #[test]
    fn what_the_form_may_not_say() {
        assert!(spec("web", "h").check().is_ok());
        assert!(spec("", "h").check().is_err());
        assert!(spec("we b", "h").check().is_err());
        assert!(spec("w*", "h").check().is_err());
        assert!(spec("web", " ").check().is_err());
        let mut s = spec("web", "h");
        s.port = "99999".into();
        assert!(s.check().is_err());
        s.port = "22".into();
        s.user = "a\nb".into();
        assert!(s.check().is_err());
    }

    #[test]
    fn ssh_reads_what_was_written() {
        let s = HostSpec {
            user: "deploy".into(),
            port: "2222".into(),
            identity_file: "~/.ssh/id_ed25519".into(),
            proxy_jump: "hop".into(),
            ..spec("web", "10.0.0.3")
        };
        let text = set_host("Host hop\n  HostName hop.example\n", None, &s);
        let dir = std::env::temp_dir().join(format!("shellder-hostedit-{}", std::process::id()));
        let file = dir.join("config");
        write(&file, &text).unwrap();
        let r = crate::core::sshconfig::resolve_in("web", &[(file, dir.clone())], "me", "/home/me");
        let _ = std::fs::remove_dir_all(&dir);
        let first = |k: &str| {
            r.get(k)
                .and_then(|v| v.first())
                .cloned()
                .unwrap_or_default()
        };
        assert_eq!(first("hostname"), "10.0.0.3");
        assert_eq!(first("user"), "deploy");
        assert_eq!(first("port"), "2222");
        assert_eq!(first("proxyjump"), "hop");
        assert_eq!(first("identityfile"), "~/.ssh/id_ed25519");
    }
}
