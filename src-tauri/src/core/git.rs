//! The Console's Diff panel: a git working tree on a host, or on this
//! machine, read through the host's master or session like the readings
//! (`remotefs::remote::shell`). What changed, staged and not, with the
//! lines added and taken out of each file; a file's diff; the commits;
//! a commit's diff. Nothing here writes to the repository: no index
//! lock is taken either (`--no-optional-locks`), so a reading never gets
//! in the way of a git command run in a terminal meanwhile.

use crate::core::remotefs::{quote, remote};
use serde::Serialize;
use std::collections::HashMap;
use std::time::Duration;

/// How long a reading may take before it is given up: a status in a
/// large tree on a slow disk takes a while, a hung one must not keep the
/// panel waiting for ever.
const DEADLINE: Duration = Duration::from_secs(20);
/// The most of a diff that is shown: beyond it the tab says it is cut.
const DIFF_LIMIT: usize = 4 << 20;
/// The most files a status lists.
const FILES_LIMIT: usize = 3000;
/// The commits the history lists.
const LOG_LIMIT: usize = 300;
/// git's output with its NULs (`-z`) carried as this byte: a session's
/// shell is read as text, and a file name holds no control character
/// in practice.
const SEP: char = '\u{1}';
/// Between the parts of one reading.
const PART: char = '\u{1e}';

/// Every git run here: no pager, no colour, no external diff, file names
/// as they are, no lock.
const GIT: &str = "git --no-pager --no-optional-locks -c core.quotepath=off -c color.ui=false -c diff.noprefix=false";

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    /// The path from the repository's top.
    pub path: String,
    /// A renamed or copied file's path before.
    pub orig: Option<String>,
    /// M, A, D, R, C, T, U (unmerged) or ? (untracked).
    pub code: char,
    /// Lines added and taken out; none for a binary file and for one
    /// that is not tracked.
    pub added: Option<u64>,
    pub deleted: Option<u64>,
}

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// The repository's top directory.
    pub root: String,
    /// The branch, none when the head is detached.
    pub branch: Option<String>,
    /// The commit checked out, short; none before the first commit.
    pub head: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u64,
    pub behind: u64,
    /// In the index: what the next commit takes.
    pub staged: Vec<Change>,
    /// In the working tree and not in the index, the files git does not
    /// track and the ones in a merge's conflict among them.
    pub changes: Vec<Change>,
    /// More files changed than are listed.
    pub cut: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub hash: String,
    pub short: String,
    pub author: String,
    /// Seconds since the epoch.
    pub time: i64,
    pub subject: String,
    /// The branches and tags at it, as `git log --format=%D` says them.
    pub refs: String,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Diff {
    pub text: String,
    /// Longer than `DIFF_LIMIT`: what is there is its beginning.
    pub cut: bool,
}

/// Why there is nothing to show, worded for the panel.
fn failure(out: &crate::core::ssh::Output) -> String {
    match out.status {
        127 => "git is not installed.".into(),
        3 => "No such directory.".into(),
        4 => "Not a git repository.".into(),
        _ => {
            let said = out.text();
            if said.is_empty() {
                format!("git exited with status {}", out.status)
            } else {
                said
            }
        }
    }
}

/// The start of every script: git there, `dir` entered.
fn preamble(dir: &str) -> String {
    format!(
        "command -v git >/dev/null 2>&1 || exit 127; cd {} 2>/dev/null || exit 3; ",
        quote(dir)
    )
}

/// The tree `dir` is in: what is staged and what is not.
pub fn status(host: &str, dir: &str) -> Result<Status, String> {
    let z = r"| tr '\000' '\001'";
    let script = format!(
        "{pre}root=$({GIT} rev-parse --show-toplevel 2>/dev/null) || exit 4; cd \"$root\" || exit 4; \
         printf '%s\\036' \"$root\"; \
         {GIT} status --porcelain=v2 --branch -z --untracked-files=normal {z}; printf '\\036'; \
         {GIT} diff --numstat -z -M {z}; printf '\\036'; \
         {GIT} diff --cached --numstat -z -M {z}",
        pre = preamble(dir)
    );
    let out = remote::shell_within(host, &script, DEADLINE);
    if out.status != 0 {
        return Err(failure(&out));
    }
    Ok(parse_status(&out.stdout))
}

/// What `status`'s script printed, read.
pub fn parse_status(text: &str) -> Status {
    let mut parts = text.splitn(4, PART);
    let root = parts.next().unwrap_or("").trim().to_string();
    let porcelain = parts.next().unwrap_or("");
    let unstaged_counts = numstat(parts.next().unwrap_or(""));
    let staged_counts = numstat(parts.next().unwrap_or(""));
    let mut st = Status {
        root,
        ..Default::default()
    };
    let mut fields = porcelain.split(SEP);
    while let Some(entry) = fields.next() {
        if entry.is_empty() {
            continue;
        }
        if let Some(h) = entry.strip_prefix("# ") {
            let (k, v) = h.split_once(' ').unwrap_or((h, ""));
            match k {
                "branch.oid" if v != "(initial)" => st.head = Some(v.chars().take(9).collect()),
                "branch.head" if v != "(detached)" => st.branch = Some(v.to_string()),
                "branch.upstream" => st.upstream = Some(v.to_string()),
                "branch.ab" => {
                    for n in v.split(' ') {
                        if let Some(a) = n.strip_prefix('+') {
                            st.ahead = a.parse().unwrap_or(0);
                        } else if let Some(b) = n.strip_prefix('-') {
                            st.behind = b.parse().unwrap_or(0);
                        }
                    }
                }
                _ => {}
            }
            continue;
        }
        let kind = entry.as_bytes()[0];
        let (xy, path, orig) = match kind {
            b'1' => {
                let f: Vec<&str> = entry.splitn(9, ' ').collect();
                if f.len() < 9 {
                    continue;
                }
                (f[1], f[8].to_string(), None)
            }
            b'2' => {
                let f: Vec<&str> = entry.splitn(10, ' ').collect();
                if f.len() < 10 {
                    continue;
                }
                // The path before comes as the next field.
                let before = fields.next().map(str::to_string);
                (f[1], f[9].to_string(), before)
            }
            b'u' => {
                let f: Vec<&str> = entry.splitn(11, ' ').collect();
                if f.len() < 11 {
                    continue;
                }
                st.changes.push(Change {
                    path: f[10].to_string(),
                    orig: None,
                    code: 'U',
                    added: None,
                    deleted: None,
                });
                continue;
            }
            b'?' => {
                st.changes.push(Change {
                    path: entry[2..].to_string(),
                    orig: None,
                    code: '?',
                    added: None,
                    deleted: None,
                });
                continue;
            }
            _ => continue,
        };
        let mut xy = xy.chars();
        let (x, y) = (xy.next().unwrap_or('.'), xy.next().unwrap_or('.'));
        if x != '.' {
            let n = staged_counts.get(&path).copied();
            st.staged.push(Change {
                path: path.clone(),
                orig: orig.clone(),
                code: x,
                added: n.and_then(|c| c.0),
                deleted: n.and_then(|c| c.1),
            });
        }
        if y != '.' {
            let n = unstaged_counts.get(&path).copied();
            // Not staged, a rename is not one yet: the file is where it is.
            st.changes.push(Change {
                path,
                orig: None,
                code: y,
                added: n.and_then(|c| c.0),
                deleted: n.and_then(|c| c.1),
            });
        }
    }
    let total = st.staged.len() + st.changes.len();
    if total > FILES_LIMIT {
        st.cut = true;
        st.staged.truncate(FILES_LIMIT.min(st.staged.len()));
        st.changes
            .truncate(FILES_LIMIT.saturating_sub(st.staged.len()));
    }
    st
}

/// `git diff --numstat -z`, by the path after: lines added and taken out,
/// none for a binary file.
type Counts = (Option<u64>, Option<u64>);
fn numstat(text: &str) -> HashMap<String, Counts> {
    let mut out = HashMap::new();
    let mut fields = text.split(SEP);
    while let Some(entry) = fields.next() {
        let mut f = entry.splitn(3, '\t');
        let (Some(a), Some(d), Some(path)) = (f.next(), f.next(), f.next()) else {
            continue;
        };
        let counts = (a.parse().ok(), d.parse().ok());
        if path.is_empty() {
            // A rename: the path before, then the path after.
            let _before = fields.next();
            if let Some(after) = fields.next() {
                out.insert(after.to_string(), counts);
            }
        } else {
            out.insert(path.to_string(), counts);
        }
    }
    out
}

/// One file's diff, from the repository's top `root`: what is staged of
/// it (`staged`), what is not, or all of it for a file git does not
/// track.
pub fn diff(host: &str, root: &str, path: &str, which: &str) -> Result<Diff, String> {
    let p = quote(path);
    let command = match which {
        "staged" => format!("{GIT} diff --cached -M -- {p}"),
        "unstaged" => format!("{GIT} diff -- {p}"),
        // git says 1 for a difference found: that is the answer.
        "untracked" => format!("{{ {GIT} diff --no-index -- /dev/null {p}; [ $? -le 1 ]; }}"),
        other => return Err(format!("no such diff: {other}")),
    };
    limited(host, root, &command)
}

/// A commit's diff, its message first.
pub fn show(host: &str, root: &str, commit: &str) -> Result<Diff, String> {
    if commit.is_empty() || commit.len() > 64 || !commit.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("no such commit".into());
    }
    let command = format!(
        "{GIT} show -M --format='commit %H%nAuthor: %an <%ae>%nDate:   %ad%n%n%w(0,4,4)%B' {commit}"
    );
    limited(host, root, &command)
}

/// The output of `command` in `root`, cut at `DIFF_LIMIT`.
fn limited(host: &str, root: &str, command: &str) -> Result<Diff, String> {
    // One byte more than the limit says whether there was more. A sh
    // has no PIPESTATUS: the pipe's status is head's, and git's failure
    // is told by what it said on stderr with nothing on stdout.
    let script = format!(
        "{pre}{command} | head -c {n}",
        pre = preamble(root),
        n = DIFF_LIMIT + 1
    );
    let out = remote::shell_within(host, &script, DEADLINE);
    if out.status != 0 || (out.stdout.is_empty() && !out.stderr.trim().is_empty()) {
        return Err(failure(&out));
    }
    let mut text = out.stdout;
    let cut = text.len() > DIFF_LIMIT;
    if cut {
        let mut end = DIFF_LIMIT;
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        text.truncate(end);
    }
    Ok(Diff { text, cut })
}

/// The commits that lead to the head, newest first.
pub fn log(host: &str, root: &str) -> Result<Vec<Commit>, String> {
    let script = format!(
        "{pre}{GIT} log -n {LOG_LIMIT} --format='%H%x1f%h%x1f%an%x1f%at%x1f%D%x1f%s%x1e'",
        pre = preamble(root)
    );
    let out = remote::shell_within(host, &script, DEADLINE);
    if out.status != 0 {
        // A repository before its first commit has no log.
        if out.stderr.contains("does not have any commits") {
            return Ok(Vec::new());
        }
        return Err(failure(&out));
    }
    Ok(parse_log(&out.stdout))
}

pub fn parse_log(text: &str) -> Vec<Commit> {
    text.split(PART)
        .filter_map(|entry| {
            let f: Vec<&str> = entry.trim_start_matches('\n').splitn(6, '\u{1f}').collect();
            if f.len() < 6 {
                return None;
            }
            Some(Commit {
                hash: f[0].to_string(),
                short: f[1].to_string(),
                author: f[2].to_string(),
                time: f[3].parse().unwrap_or(0),
                refs: f[4].to_string(),
                subject: f[5].trim_end().to_string(),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_reads_porcelain_v2() {
        let s = |v: &[&str]| v.join("\u{1}");
        let porcelain = s(&[
            "# branch.oid 0123456789abcdef0123456789abcdef01234567",
            "# branch.head main",
            "# branch.upstream origin/main",
            "# branch.ab +2 -1",
            "1 .M N... 100644 100644 100644 aaa bbb src/main.rs",
            "1 A. N... 000000 100644 100644 000 ccc src/auth.rs",
            "1 MM N... 100644 100644 100644 ddd eee a file with spaces.txt",
            "2 R. N... 100644 100644 100644 fff fff R100 new name.rs",
            "old name.rs",
            "u UU N... 100644 100644 100644 100644 g1 g2 g3 conflict.rs",
            "? notes.md",
            "",
        ]);
        let unstaged = s(&["12\t3\tsrc/main.rs", "1\t1\ta file with spaces.txt", ""]);
        let staged = s(&[
            "42\t0\tsrc/auth.rs",
            "2\t2\ta file with spaces.txt",
            "0\t0\t",
            "old name.rs",
            "new name.rs",
            "",
        ]);
        let text = format!("/home/t/api\u{1e}{porcelain}\u{1e}{unstaged}\u{1e}{staged}");
        let st = parse_status(&text);
        assert_eq!(st.root, "/home/t/api");
        assert_eq!(st.branch.as_deref(), Some("main"));
        assert_eq!(st.head.as_deref(), Some("012345678"));
        assert_eq!(st.upstream.as_deref(), Some("origin/main"));
        assert_eq!((st.ahead, st.behind), (2, 1));
        let staged: Vec<_> = st
            .staged
            .iter()
            .map(|c| {
                (
                    c.code,
                    c.path.as_str(),
                    c.orig.as_deref(),
                    c.added,
                    c.deleted,
                )
            })
            .collect();
        assert_eq!(
            staged,
            vec![
                ('A', "src/auth.rs", None, Some(42), Some(0)),
                ('M', "a file with spaces.txt", None, Some(2), Some(2)),
                ('R', "new name.rs", Some("old name.rs"), Some(0), Some(0)),
            ]
        );
        let changes: Vec<_> = st
            .changes
            .iter()
            .map(|c| (c.code, c.path.as_str(), c.added, c.deleted))
            .collect();
        assert_eq!(
            changes,
            vec![
                ('M', "src/main.rs", Some(12), Some(3)),
                ('M', "a file with spaces.txt", Some(1), Some(1)),
                ('U', "conflict.rs", None, None),
                ('?', "notes.md", None, None),
            ]
        );
        assert!(!st.cut);
    }

    #[test]
    fn status_before_the_first_commit() {
        let text = "/r\u{1e}# branch.oid (initial)\u{1}# branch.head main\u{1}? a\u{1}\u{1e}\u{1e}";
        let st = parse_status(text);
        assert_eq!(st.head, None);
        assert_eq!(st.branch.as_deref(), Some("main"));
        assert_eq!(st.upstream, None);
        assert_eq!(st.changes.len(), 1);
    }

    #[test]
    fn binary_counts_are_none() {
        let text = "/r\u{1e}1 .M N... 1 1 1 a b pic.png\u{1}\u{1e}-\t-\tpic.png\u{1}\u{1e}";
        let st = parse_status(text);
        assert_eq!((st.changes[0].added, st.changes[0].deleted), (None, None));
    }

    #[test]
    fn log_reads_commits() {
        let text = "\n0123\u{1f}01\u{1f}T\u{1f}1700000000\u{1f}HEAD -> main\u{1f}Fix it\u{1e}\n4567\u{1f}45\u{1f}U V\u{1f}1690000000\u{1f}\u{1f}A subject: with \u{1f} in it\u{1e}\n";
        let l = parse_log(text);
        assert_eq!(l.len(), 2);
        assert_eq!(l[0].refs, "HEAD -> main");
        assert_eq!(l[0].time, 1700000000);
        assert_eq!(l[1].subject, "A subject: with \u{1f} in it");
    }

    /// Against a repository made here, through this machine's shell.
    #[test]
    fn a_real_repository() {
        use std::process::Command;
        if Command::new("git").arg("--version").output().is_err() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("shellder-git-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("sub")).unwrap();
        let git = |args: &[&str]| {
            let ok = Command::new("git")
                .args([
                    "-c",
                    "user.name=T",
                    "-c",
                    "user.email=t@example.invalid",
                    "-c",
                    "init.defaultBranch=main",
                ])
                .args(args)
                .current_dir(&dir)
                .output()
                .unwrap()
                .status
                .success();
            assert!(ok, "git {args:?}");
        };
        git(&["init", "-q"]);
        std::fs::write(dir.join("a.txt"), "one\ntwo\n").unwrap();
        git(&["add", "a.txt"]);
        git(&["commit", "-qm", "first"]);
        std::fs::write(dir.join("a.txt"), "one\nTWO\nthree\n").unwrap();
        std::fs::write(dir.join("b c.txt"), "new\n").unwrap();
        git(&["add", "b c.txt"]);
        std::fs::write(dir.join("sub/u.txt"), "u\n").unwrap();
        let local = crate::core::ssh::LOCAL;
        let st = status(local, dir.join("sub").to_str().unwrap()).unwrap();
        assert!(
            st.root
                .ends_with(&format!("shellder-git-{}", std::process::id())),
            "{}",
            st.root
        );
        assert_eq!(st.branch.as_deref(), Some("main"));
        assert_eq!(st.staged.len(), 1);
        assert_eq!(
            (
                st.staged[0].code,
                st.staged[0].path.as_str(),
                st.staged[0].added
            ),
            ('A', "b c.txt", Some(1))
        );
        let a = st.changes.iter().find(|c| c.path == "a.txt").unwrap();
        assert_eq!((a.code, a.added, a.deleted), ('M', Some(2), Some(1)));
        assert!(st
            .changes
            .iter()
            .any(|c| c.code == '?' && c.path.starts_with("sub/")));
        let d = diff(local, &st.root, "a.txt", "unstaged").unwrap();
        assert!(
            d.text.contains("+TWO") && d.text.contains("-two"),
            "{}",
            d.text
        );
        let d = diff(local, &st.root, "b c.txt", "staged").unwrap();
        assert!(d.text.contains("+new"));
        let d = diff(local, &st.root, "sub/u.txt", "untracked").unwrap();
        assert!(d.text.contains("+u"), "{}", d.text);
        let l = log(local, &st.root).unwrap();
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].subject, "first");
        let s = show(local, &st.root, &l[0].hash).unwrap();
        assert!(
            s.text.contains("    first") && s.text.contains("+one"),
            "{}",
            s.text
        );
        assert!(show(local, &st.root, "not a hash; rm").is_err());
        assert_eq!(status(local, "/").unwrap_err(), "Not a git repository.");
        assert_eq!(
            status(local, "/no/such/dir/here").unwrap_err(),
            "No such directory."
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}
