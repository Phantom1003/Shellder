//! Directories on a host, read with `ls` through the master when one is
//! up and through the host's session otherwise, and the same questions
//! about this machine's own filesystem.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use super::config;
use super::platform;
use super::session;
use super::ssh::{self, FileSource};

/// Why a directory could not be read, in the words the window shows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FsError(pub String);

impl std::fmt::Display for FsError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

/// One entry of a directory listing, on a host or on this machine.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileItem {
    pub name: String,
    /// Absolute path in its own filesystem.
    pub path: String,
    pub is_dir: bool,
    /// Bytes for a file, meaningless for a directory.
    pub size: i64,
    /// Unix time, with fraction, when its content last changed. None when
    /// the side could not say: a link to nowhere, or a host whose ls only
    /// gives the day.
    pub modified: Option<f64>,
}

/// One filesystem, whichever side it is on: the calls a pane makes.
pub mod fs {
    use super::*;

    pub fn home(source: &FileSource) -> Result<String, FsError> {
        match source.host() {
            None => Ok(config::home().to_string()),
            Some(h) => remote::home(h),
        }
    }

    pub fn list(source: &FileSource, path: &str) -> Result<Vec<FileItem>, FsError> {
        match source.host() {
            None => local::list(path),
            Some(h) => remote::list(h, path),
        }
    }

    pub fn is_directory(source: &FileSource, path: &str) -> bool {
        match source.host() {
            None => std::fs::metadata(path).map(|m| m.is_dir()).unwrap_or(false),
            Some(h) => remote::is_directory(h, path),
        }
    }

    /// Bytes a copy of this path has to move, or — pointed at the copy —
    /// how much of it has arrived.
    pub fn bytes(source: &FileSource, path: &str) -> Option<i64> {
        measure(source, path).map(|s| s.bytes)
    }

    /// `bytes`, and whether the path is a directory.
    pub fn measure(source: &FileSource, path: &str) -> Option<Size> {
        match source.host() {
            None => Some(local::measure(path)),
            Some(h) => remote::measure(h, path),
        }
    }

    /// Is something there already? What a copy would write over. A link
    /// to nowhere counts; a side that could not be asked is an error.
    pub fn exists(source: &FileSource, path: &str) -> Result<bool, FsError> {
        match source.host() {
            None => Ok(std::fs::symlink_metadata(path).is_ok()),
            Some(h) => remote::exists(h, path),
        }
    }

    /// Whether `path` on `a` and on `b` is one file: the same inode and
    /// size, as two sides that are one machine under two names (a host
    /// alias for this one) see it.
    pub fn same_file(a: &FileSource, b: &FileSource, path: &str) -> bool {
        match (identity(a, path), identity(b, path)) {
            (Some(x), Some(y)) => x == y,
            _ => false,
        }
    }

    /// What tells one version of a file from the next, links followed:
    /// its inode, size and time of change, as a text only compared with
    /// another (a file written anew in place or replaced by a rename both
    /// change it), and its size. None when it is not there or the side
    /// could not be asked.
    pub fn stamp(source: &FileSource, path: &str) -> Option<(String, i64)> {
        match source.host() {
            None => {
                use std::os::unix::fs::MetadataExt;
                let m = std::fs::metadata(path).ok()?;
                let stamp = format!("{} {} {}.{}", m.ino(), m.size(), m.mtime(), m.mtime_nsec());
                Some((stamp, m.size() as i64))
            }
            Some(h) => remote::stamp(h, path),
        }
    }

    fn identity(source: &FileSource, path: &str) -> Option<(u64, i64)> {
        match source.host() {
            None => {
                use std::os::unix::fs::MetadataExt;
                let m = std::fs::metadata(path).ok()?;
                Some((m.ino(), m.size() as i64))
            }
            Some(h) => remote::identity(h, path),
        }
    }

    pub fn make_directory(source: &FileSource, path: &str) -> Result<(), FsError> {
        match source.host() {
            None => local::make_directory(path),
            Some(h) => remote::make_directory(h, path),
        }
    }

    pub fn make_file(source: &FileSource, path: &str) -> Result<(), FsError> {
        match source.host() {
            None => local::make_file(path),
            Some(h) => remote::make_file(h, path),
        }
    }

    /// On this machine into the Trash, on a host gone for good — which is
    /// why the window words its question differently for each.
    pub fn remove(source: &FileSource, path: &str) -> Result<(), FsError> {
        match source.host() {
            None => local::trash(path),
            Some(h) => remote::remove(h, path),
        }
    }

    /// What is at `from` gets the path `to`, another name in the same
    /// directory. Nothing is written over: a name that is taken is
    /// refused in words, where a plain `mv` replaces a file and moves
    /// into a directory without one.
    pub fn rename(source: &FileSource, from: &str, to: &str) -> Result<(), FsError> {
        match source.host() {
            None => local::rename(from, to),
            Some(h) => remote::rename(h, from, to),
        }
    }

    /// The first `limit` bytes of a file, and whether it goes on past
    /// them: what the Console's preview tab shows.
    pub fn read(source: &FileSource, path: &str, limit: usize) -> Result<(Vec<u8>, bool), FsError> {
        match source.host() {
            None => local::read(path, limit),
            Some(h) => remote::read(h, path, limit),
        }
    }
}

/// Whether two paths differ in the case of their letters alone: on a
/// disk that does not tell the cases apart (a Mac's) the one may be the
/// other's entry, and a rename from one to the other finds its own name
/// taken.
fn same_but_for_case(a: &str, b: &str) -> bool {
    a != b && a.to_lowercase() == b.to_lowercase()
}

/// What is at a path, as a copy's progress reads it: the bytes in the
/// regular files under it (its own when it is a file), and whether it is a
/// directory, a link to one counting as one. Nothing there is no bytes and
/// no directory.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Size {
    pub bytes: i64,
    pub directory: bool,
}

/// The remote shell gets the command as one word list: single-quote the
/// path, splicing in the single quote itself.
pub fn quote(path: &str) -> String {
    format!("'{}'", path.replace('\'', "'\\''"))
}

pub fn join(dir: &str, name: &str) -> String {
    if dir == "/" {
        format!("/{name}")
    } else {
        format!("{dir}/{name}")
    }
}

/// The directory above `path`, or None at the root.
pub fn parent(path: &str) -> Option<String> {
    if path == "/" {
        return None;
    }
    let trimmed = path.trim_end_matches('/');
    match trimmed.rfind('/') {
        Some(0) | None => Some("/".into()),
        Some(i) => Some(trimmed[..i].to_string()),
    }
}

pub fn last_component(path: &str) -> String {
    path.trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or(path)
        .to_string()
}

pub mod remote {
    use super::*;

    /// Whether the host's commands go through its master, one ssh per
    /// command and no login, or through its session, one login kept open:
    /// the master whenever it is up, the session otherwise, and on a
    /// platform without ControlMaster always.
    pub fn through_master(host: &str) -> bool {
        if platform::embedded_ssh() {
            return crate::core::embedded::master(host).is_some();
        }
        ssh::master_reusable(host)
    }

    /// Run one command on the host, through its master or its session:
    /// what the listings use, and what the Console window reads through.
    /// On this machine (`ssh::LOCAL`) it is `sh -c command` here, as
    /// the remote login shell would run it there.
    pub fn shell(host: &str, command: &str) -> ssh::Output {
        run(host, command, None)
    }

    /// `shell`, given up when the command has not finished within
    /// `limit`: status -1 and a stderr that says it timed out. Through the
    /// master its ssh is killed; the session it ran on is lost (and the
    /// next command logs in again); here its process group is killed.
    pub fn shell_within(host: &str, command: &str, limit: Duration) -> ssh::Output {
        run(host, command, Some(limit))
    }

    fn run(host: &str, command: &str, limit: Option<Duration>) -> ssh::Output {
        if ssh::is_local(host) {
            return match limit {
                Some(limit) => local::shell_within(command, limit),
                None => local::shell(command),
            };
        }
        if platform::embedded_ssh() {
            return crate::core::embedded::shell(host, command, limit);
        }
        if through_master(host) {
            // A command given to ssh is run by the login shell, which is
            // not always a sh: tcsh takes `set -C` for an error and goes on
            // to write over the file, fish's quotes make one backslash of
            // two. A sh reading the command from its stdin runs it as the
            // session's does.
            let args = ["-o", "BatchMode=yes", "-T", host, "sh"];
            let out = ssh::run_fed(&args, format!("{command}\n"), limit);
            // ssh's own failure, a master gone among its causes: the next
            // command asks again.
            if out.status == 255 {
                ssh::forget_master(host);
            }
            return out;
        }
        session::run(host, command, limit)
    }

    fn failure(r: &ssh::Output) -> FsError {
        let text = r.text();
        FsError(if text.is_empty() {
            format!("ssh exited with status {}", r.status)
        } else {
            text
        })
    }

    /// The home directory, where a tree starts.
    pub fn home(host: &str) -> Result<String, FsError> {
        let r = shell_within(host, "cd && pwd", config::LISTING_DEADLINE);
        let path = r.stdout.trim().to_string();
        if r.status != 0 || !path.starts_with('/') {
            return Err(failure(&r));
        }
        Ok(path)
    }

    pub fn is_directory(host: &str, path: &str) -> bool {
        shell_within(
            host,
            &format!("test -d {}", quote(path)),
            config::LISTING_DEADLINE,
        )
        .status
            == 0
    }

    /// The inode and the size of what is at `path`, links followed, from
    /// `ls -i`: the inode, then the fields of `ls -n`.
    pub fn identity(host: &str, path: &str) -> Option<(u64, i64)> {
        let r = shell_within(
            host,
            &format!("LC_ALL=C ls -dLin -- {}", quote(path)),
            config::LISTING_DEADLINE,
        );
        if r.status != 0 {
            return None;
        }
        let mut fields = r.stdout.split_whitespace();
        let inode = fields.next()?.parse().ok()?;
        let size = fields.nth(4)?.parse().ok()?;
        Some((inode, size))
    }

    /// `fs::stamp` on a host: its `ls` line with the inode and the time
    /// to the second or finer, the way `list_command` asks for it; the
    /// size is the line's sixth field.
    pub fn stamp(host: &str, path: &str) -> Option<(String, i64)> {
        let script = format!(
            "if ls --full-time -d / >/dev/null 2>&1; then t=--full-time; \
             elif ls -T -d / >/dev/null 2>&1; then t=-T; else t=; fi; \
             LC_ALL=C TZ=UTC0 ls -dLin $t -- {}",
            quote(path)
        );
        let r = shell_within(
            host,
            &format!("sh -c {}", quote(&script)),
            config::LISTING_DEADLINE,
        );
        if r.status != 0 {
            return None;
        }
        let line = r.stdout.trim().to_string();
        let size = line.split_whitespace().nth(5)?.parse().ok()?;
        Some((line, size))
    }

    /// Whether something is there, a link to nowhere included. A host
    /// that could not be asked is an error, not a "no": a copy would take
    /// it for a free name and write over what is there without a word.
    pub fn exists(host: &str, path: &str) -> Result<bool, FsError> {
        let p = quote(path);
        let r = shell_within(
            host,
            &format!("if test -e {p} || test -L {p}; then exit 0; else exit 1; fi"),
            config::LISTING_DEADLINE,
        );
        match r.status {
            0 => Ok(true),
            1 => Ok(false),
            _ => Err(failure(&r)),
        }
    }

    /// What `path` contains, in the order `ls` gives it: the pane sorts.
    /// `ls -L` follows symlinks, so a link to a directory opens like one. A
    /// link to nowhere keeps a line of its own (GNU) or is left out
    /// (BusyBox, the BSDs), and `ls` exits non-zero, which is only an error
    /// when nothing was read.
    pub fn list(host: &str, path: &str) -> Result<Vec<FileItem>, FsError> {
        let r = shell_within(host, &list_command(path), config::LISTING_DEADLINE);
        let items = parse(&r.stdout, path, now());
        if items.is_empty() && r.status != 0 {
            return Err(failure(&r));
        }
        Ok(items)
    }

    /// The listing, with times to the second in whichever way this host's
    /// ls knows: --full-time (GNU, BusyBox), -T (macOS, the BSDs), or
    /// failing both the plain form. In UTC, so a time that carries no zone
    /// reads the same here. Owners as numbers (-n): a group name with a
    /// blank in it would shift every field after it. Run by sh, whatever
    /// the login shell is.
    pub fn list_command(path: &str) -> String {
        let script = format!(
            "if ls --full-time -d / >/dev/null 2>&1; then t=--full-time; \
             elif ls -T -d / >/dev/null 2>&1; then t=-T; else t=; fi; \
             LC_ALL=C TZ=UTC0 ls -nAL $t -- {}",
            quote(&as_directory(path))
        );
        format!("sh -c {}", quote(&script))
    }

    /// `path` with a slash at its end, which makes `ls` refuse a file
    /// ("Not a directory") instead of listing it as one entry named by
    /// its whole path: a root that is a file shows as an error, not as a
    /// row that is the folder itself.
    fn as_directory(path: &str) -> String {
        if path.ends_with('/') {
            path.to_string()
        } else {
            format!("{path}/")
        }
    }

    /// Make a directory. Fails when something is there already, which is
    /// mkdir's own behaviour, and the message says so.
    pub fn make_directory(host: &str, path: &str) -> Result<(), FsError> {
        let r = shell_within(
            host,
            &format!("mkdir -- {}", quote(path)),
            config::LISTING_DEADLINE,
        );
        if r.status == 0 {
            Ok(())
        } else {
            Err(failure(&r))
        }
    }

    /// Make an empty file. `set -C` is the shell's own refusal to write over
    /// something that is there already.
    pub fn make_file(host: &str, path: &str) -> Result<(), FsError> {
        let r = shell_within(
            host,
            &format!("set -C; : > {}", quote(path)),
            config::LISTING_DEADLINE,
        );
        if r.status == 0 {
            Ok(())
        } else {
            Err(failure(&r))
        }
    }

    /// Delete a path and, when it is a directory, what is under it. There
    /// is no undoing this on a host, so the window asks first. A path that
    /// is not there is an error, where `rm -f` says nothing: a name `ls`
    /// gave in bytes that are not UTF-8 comes back as another one, and
    /// the window would say it was deleted while it is still there.
    pub fn remove(host: &str, path: &str) -> Result<(), FsError> {
        let p = quote(path);
        let r = shell(
            host,
            &format!(
                "if test -e {p} || test -L {p}; then rm -rf -- {p}; \
                 else echo {}: no such file or directory >&2; exit 1; fi",
                quote(&last_component(path))
            ),
        );
        if r.status == 0 {
            Ok(())
        } else {
            Err(failure(&r))
        }
    }

    /// Rename `from` to `to`, a name in the same directory. The name is
    /// asked about before the `mv`, which would write over a file there
    /// and move into a directory there. A name that differs in case
    /// alone may be `from` itself (`-ef`, which every sh a host has
    /// knows; one that did not would refuse the name as taken).
    pub fn rename(host: &str, from: &str, to: &str) -> Result<(), FsError> {
        let (f, t) = (quote(from), quote(to));
        let itself = if same_but_for_case(from, to) {
            format!(" && ! test {f} -ef {t}")
        } else {
            String::new()
        };
        let r = shell_within(
            host,
            &format!(
                "if {{ test -e {t} || test -L {t}; }}{itself}; then \
                 printf '%s is already there\\n' {} >&2; exit 1; fi; mv -- {f} {t}",
                quote(&last_component(to))
            ),
            config::LISTING_DEADLINE,
        );
        if r.status == 0 {
            Ok(())
        } else {
            Err(failure(&r))
        }
    }

    /// Bytes in the regular files under `path` (the path itself when it is
    /// a file). A path that is not there yet counts as zero, not as an
    /// error.
    pub fn bytes(host: &str, path: &str) -> Option<i64> {
        measure(host, path).map(|s| s.bytes)
    }

    /// `bytes`, and whether the path is a directory (`measure_command`).
    pub fn measure(host: &str, path: &str) -> Option<Size> {
        let r = shell(host, &measure_command(path));
        if r.status != 0 {
            return None;
        }
        parse_measure(&r.stdout)
    }

    /// The script `measure` runs: for a directory, or a link to one (which
    /// `find -H` follows, BusyBox's find as well), the sizes of the files
    /// under it added up; for anything else its own size from one `ls -L`,
    /// without a walk. find/ls/awk are on every server; the sum is printed
    /// with `%.0f`, as some awks print a large number in exponent form.
    /// Run by sh, whatever the login shell is.
    pub fn measure_command(path: &str) -> String {
        let sum = "awk '{s+=$5} END {printf \"%.0f\\n\", s}'";
        let script = format!(
            "f={}; \
             if test -d \"$f\"; then printf 'd '; \
             find -H \"$f\" -type f -exec ls -ln -- {{}} + 2>/dev/null | {sum}; \
             elif test -e \"$f\"; then printf 'f '; ls -lnL -- \"$f\" 2>/dev/null | {sum}; \
             else echo '- 0'; fi",
            quote(path)
        );
        format!("sh -c {}", quote(&script))
    }

    /// What `measure_command` said: "d BYTES", "f BYTES" or "- 0".
    pub fn parse_measure(text: &str) -> Option<Size> {
        let (kind, bytes) = text.trim().split_once(' ')?;
        Some(Size {
            bytes: bytes.trim().parse().ok()?,
            directory: kind == "d",
        })
    }

    /// The first `limit` bytes of a file, through base64: the master's
    /// ssh and the session both bring output back as text. One byte more
    /// is asked for, which says whether the file goes on.
    pub fn read(host: &str, path: &str, limit: usize) -> Result<(Vec<u8>, bool), FsError> {
        let r = shell_within(
            host,
            &read_command(path, limit + 1),
            config::PREVIEW_DEADLINE,
        );
        if r.status != 0 {
            return Err(failure(&r));
        }
        let ssh::Output { stdout, stderr, .. } = r;
        let mut data = decode_base64_owned(stdout.into_bytes()).map_err(|text| {
            let said = match stderr.lines().map(str::trim).find(|l| !l.is_empty()) {
                Some(line) => line.to_string(),
                None => String::from_utf8_lossy(&text[..text.len().min(80)]).into_owned(),
            };
            FsError(format!(
                "{} did not come back as base64: {said}",
                last_component(path)
            ))
        })?;
        let more = data.len() > limit;
        data.truncate(limit);
        Ok((data, more))
    }

    /// The script that reads `bytes` of a file: a missing file, a
    /// directory, what is not a file (a FIFO's `head` would wait for a
    /// writer, holding the session for ever) and one this account may not
    /// read are refused in words first (a pipeline would keep only
    /// base64's status), then `head -c` into `base64`, or `openssl base64`
    /// on a host without it. Run by sh, whatever the login shell is.
    pub fn read_command(path: &str, bytes: usize) -> String {
        let script = format!(
            "f={}; \
             if ! test -e \"$f\"; then echo \"$f: no such file\" >&2; exit 1; fi; \
             if test -d \"$f\"; then echo \"$f is a directory\" >&2; exit 1; fi; \
             if ! test -f \"$f\"; then echo \"$f is not a regular file\" >&2; exit 1; fi; \
             if ! test -r \"$f\"; then echo \"$f: permission denied\" >&2; exit 1; fi; \
             if command -v base64 >/dev/null 2>&1; then head -c {bytes} -- \"$f\" | base64; \
             else head -c {bytes} -- \"$f\" | openssl base64; fi",
            quote(path)
        );
        format!("sh -c {}", quote(&script))
    }
}

/// The bytes of a base64 text as a host's `base64` writes it, in lines of
/// 64 or 76 characters, or in one.
pub fn decode_base64(text: &str) -> Option<Vec<u8>> {
    decode_base64_owned(text.as_bytes().to_vec()).ok()
}

/// `decode_base64` of a text the caller is done with, which for a preview
/// can be tens of megabytes: the line breaks are taken out where the text
/// is, and the bytes decoded into one buffer, made once. The text, so
/// stripped, comes back when it is not base64.
pub fn decode_base64_owned(mut text: Vec<u8>) -> Result<Vec<u8>, Vec<u8>> {
    use base64::Engine;
    text.retain(|b| !b.is_ascii_whitespace());
    let mut data = vec![0; base64::decoded_len_estimate(text.len())];
    match base64::engine::general_purpose::STANDARD.decode_slice(&text, &mut data) {
        Ok(n) => {
            data.truncate(n);
            Ok(data)
        }
        Err(_) => Err(text),
    }
}

fn now() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

/// The blank-separated fields of one `ls -l` line, read from the left.
/// What is left after the last one read is the name, blanks and all.
struct LsFields<'a> {
    line: &'a str,
    at: usize,
}

impl<'a> LsFields<'a> {
    fn new(line: &'a str) -> Self {
        LsFields { line, at: 0 }
    }

    fn next(&mut self) -> Option<&'a str> {
        let bytes = self.line.as_bytes();
        while self.at < bytes.len() && bytes[self.at] == b' ' {
            self.at += 1;
        }
        if self.at >= bytes.len() {
            return None;
        }
        let start = self.at;
        while self.at < bytes.len() && bytes[self.at] != b' ' {
            self.at += 1;
        }
        Some(&self.line[start..self.at])
    }

    /// The rest of the line after the one blank that ends the last field.
    fn rest(&self) -> &'a str {
        if self.at < self.line.len() {
            &self.line[self.at + 1..]
        } else {
            ""
        }
    }
}

/// `ls -nL` output into entries. A line is the mode, the link count, the
/// owner, the group, the size (a device's "major, minor"), the time in one
/// of the forms `ls_time` reads, then one blank and the name, which may
/// itself start with a blank.
pub fn parse(text: &str, dir: &str, now: f64) -> Vec<FileItem> {
    let mut out = Vec::new();
    for line in text.split('\n').filter(|l| !l.is_empty()) {
        let mut fields = LsFields::new(line);
        let Some(mode) = fields.next() else { continue };
        let Some(kind) = mode.chars().next() else {
            continue;
        };
        if !"-dlbcsp".contains(kind) {
            continue;
        }
        if fields.next().is_none() || fields.next().is_none() || fields.next().is_none() {
            continue;
        }
        let Some(mut size) = fields.next() else {
            continue;
        };
        if size.ends_with(',') {
            if fields.next().is_none() {
                continue;
            }
            size = "0";
        }
        let Some(time) = ls_time(&mut fields, now) else {
            continue;
        };
        let mut name = fields.rest().to_string();
        if kind == 'l' {
            if let Some(arrow) = name.find(" -> ") {
                name.truncate(arrow);
            }
        }
        if name.is_empty() || name == "." || name == ".." {
            continue;
        }
        out.push(FileItem {
            path: join(dir, &name),
            name,
            is_dir: kind == 'd',
            size: size.parse().unwrap_or(0),
            modified: time,
        });
    }
    out
}

const MONTHS: [&str; 12] = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
];

/// The time on an `ls -l` line, in each of the forms ls writes it:
///
/// ```text
/// 2024-01-02 03:04:05.000000000 +0000   --full-time (GNU, BusyBox)
/// Jan  2 03:04:05 2024                  -T (macOS, the BSDs)
/// Jan  2 03:04    Jan  2  2024          plain: to the minute within
///                                       six months, the day before
/// ?                                     GNU, for a link to nowhere
/// ```
///
/// Returns Some(None) for a time that is there but not one to sort by (the
/// "?", or a day alone), None when the fields are not a time at all: the
/// name cannot be found on a line whose time is not understood.
fn ls_time(fields: &mut LsFields, now: f64) -> Option<Option<f64>> {
    let first = fields.next()?;
    if first == "?" {
        return Some(None);
    }
    let day: Vec<&str> = first.split('-').collect();
    if day.len() == 3 {
        let clock = fields.next()?;
        let zone = fields.next()?;
        let offset = zone_offset(zone)?;
        let t = utc_date(
            day[0].parse().ok()?,
            day[1].parse().ok()?,
            day[2].parse().ok()?,
            clock,
        )?;
        return Some(Some(t - offset));
    }
    let month = MONTHS.iter().position(|m| *m == first)? as u32 + 1;
    let day_of_month: u32 = fields.next()?.parse().ok()?;
    let third = fields.next()?;
    match third.split(':').count() {
        3 => {
            let year: i32 = fields.next()?.parse().ok()?;
            Some(Some(utc_date(year, month, day_of_month, third)?))
        }
        2 => {
            // No year: ls leaves it out within six months of its own clock,
            // so a date ahead of this one is last year's.
            let year = chrono::DateTime::from_timestamp(now as i64, 0)?
                .format("%Y")
                .to_string()
                .parse::<i32>()
                .ok()?;
            let date = utc_date(year, month, day_of_month, third)?;
            if date > now + 86400.0 {
                return Some(utc_date(year - 1, month, day_of_month, third));
            }
            Some(Some(date))
        }
        _ => {
            if third.parse::<i32>().is_ok() {
                Some(None)
            } else {
                None
            }
        }
    }
}

/// A UTC time from its day and a "03:04" or "03:04:05.5" clock.
fn utc_date(year: i32, month: u32, day: u32, clock: &str) -> Option<f64> {
    let parts: Vec<&str> = clock.split(':').collect();
    if parts.len() < 2 {
        return None;
    }
    let hour: u32 = parts[0].parse().ok()?;
    let minute: u32 = parts[1].parse().ok()?;
    let seconds: f64 = if parts.len() > 2 {
        parts[2].parse().ok()?
    } else {
        0.0
    };
    let whole = chrono::NaiveDate::from_ymd_opt(year, month, day)?.and_hms_opt(
        hour,
        minute,
        seconds.floor() as u32,
    )?;
    Some(whole.and_utc().timestamp() as f64 + (seconds - seconds.floor()))
}

/// "+0800" in seconds.
fn zone_offset(zone: &str) -> Option<f64> {
    if zone.len() != 5 {
        return None;
    }
    let sign = zone.chars().next()?;
    if sign != '+' && sign != '-' {
        return None;
    }
    let hhmm: i64 = zone[1..].parse().ok()?;
    let seconds = (hhmm / 100 * 3600 + hhmm % 100 * 60) as f64;
    Some(if sign == '-' { -seconds } else { seconds })
}

/// The same questions about this machine's own filesystem.
pub mod local {
    use super::*;

    /// `sh -c command` on this machine, its output as ssh's would come
    /// back from a host: what the Console reads this machine through.
    pub fn shell(command: &str) -> ssh::Output {
        match std::process::Command::new("/bin/sh")
            .args(["-c", command])
            .stdin(std::process::Stdio::null())
            .output()
        {
            Ok(out) => ssh::Output {
                status: out.status.code().unwrap_or(-1),
                stdout: ssh::as_text(out.stdout),
                stderr: ssh::as_text(out.stderr),
            },
            Err(e) => ssh::Output::failed(format!("cannot start sh: {e}")),
        }
    }

    /// `shell`, given up when it has not finished within `limit`. sh runs
    /// in a process group of its own, which is killed then: what it
    /// started goes with it, unless it is stuck in the kernel (on a mount
    /// whose server is gone), where nothing reaches it.
    pub fn shell_within(command: &str, limit: Duration) -> ssh::Output {
        use std::os::unix::process::CommandExt;
        use std::process::Stdio;
        let child = std::process::Command::new("/bin/sh")
            .args(["-c", command])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .process_group(0)
            .spawn();
        match child {
            Ok(child) => ssh::collect(child, Some(limit), |c| {
                // Not reaped yet, so the group is still sh's.
                unsafe { libc::kill(-(c.id() as i32), libc::SIGKILL) };
            }),
            Err(e) => ssh::Output::failed(format!("cannot start sh: {e}")),
        }
    }

    /// What `path` contains. On a thread of its own, given up after
    /// `config::LISTING_DEADLINE`: a directory on a mount whose server is
    /// gone does not answer, and the thread is left to wait for it alone.
    pub fn list(path: &str) -> Result<Vec<FileItem>, FsError> {
        let (tx, rx) = std::sync::mpsc::channel();
        let dir = path.to_string();
        std::thread::spawn(move || {
            let _ = tx.send(list_now(&dir));
        });
        rx.recv_timeout(config::LISTING_DEADLINE)
            .unwrap_or_else(|_| Err(FsError(ssh::timed_out(config::LISTING_DEADLINE))))
    }

    fn list_now(path: &str) -> Result<Vec<FileItem>, FsError> {
        let entries = std::fs::read_dir(path).map_err(|e| FsError(e.to_string()))?;
        let mut out = Vec::new();
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            // Under the directory as it was asked for, not as the OS spells
            // it: /tmp and /private/tmp are the same place.
            out.push(item(join(path, &name)));
        }
        Ok(out)
    }

    fn mtime(m: &std::fs::Metadata) -> Option<f64> {
        m.modified()
            .ok()?
            .duration_since(UNIX_EPOCH)
            .ok()
            .map(|d| d.as_secs_f64())
    }

    /// Symlinks are followed, the way `ls -L` follows them on a host: a
    /// link to a directory opens like one. A link to nowhere stays a leaf,
    /// dated by the link itself.
    fn item(path: String) -> FileItem {
        let name = last_component(&path);
        match std::fs::metadata(&path) {
            Ok(m) => FileItem {
                name,
                is_dir: m.is_dir(),
                size: if m.is_dir() { 0 } else { m.len() as i64 },
                modified: mtime(&m),
                path,
            },
            Err(_) => {
                let own = std::fs::symlink_metadata(&path)
                    .ok()
                    .and_then(|m| mtime(&m));
                FileItem {
                    name,
                    path,
                    is_dir: false,
                    size: 0,
                    modified: own,
                }
            }
        }
    }

    pub fn make_directory(path: &str) -> Result<(), FsError> {
        std::fs::create_dir(path).map_err(|e| FsError(e.to_string()))
    }

    /// An empty file. Refuses a name that is taken.
    pub fn make_file(path: &str) -> Result<(), FsError> {
        let name = last_component(path);
        if std::path::Path::new(path).exists() {
            return Err(FsError(format!("{name} is already there")));
        }
        std::fs::File::create(path)
            .map(|_| ())
            .map_err(|_| FsError(format!("could not create {name}")))
    }

    /// Into the Trash, not gone: deleting on this machine is undoable the
    /// way it is everywhere else on it.
    #[cfg(not(any(target_os = "ios", target_os = "android")))]
    pub fn trash(path: &str) -> Result<(), FsError> {
        trash::delete(path).map_err(|e| FsError(e.to_string()))
    }

    /// A phone has no Trash: what is deleted in the app's own files is
    /// gone, as it is on a host.
    #[cfg(any(target_os = "ios", target_os = "android"))]
    pub fn trash(path: &str) -> Result<(), FsError> {
        let p = std::path::Path::new(path);
        let r = if p.is_dir() && !p.is_symlink() {
            std::fs::remove_dir_all(p)
        } else {
            std::fs::remove_file(p)
        };
        r.map_err(|e| FsError(e.to_string()))
    }

    /// The counterpart of `remote::rename`: a name that is taken is
    /// refused, unless it is this entry's own in other letters' case.
    pub fn rename(from: &str, to: &str) -> Result<(), FsError> {
        use std::os::unix::fs::MetadataExt;
        if let Ok(there) = std::fs::symlink_metadata(to) {
            let itself = same_but_for_case(from, to)
                && std::fs::symlink_metadata(from)
                    .is_ok_and(|m| (m.dev(), m.ino()) == (there.dev(), there.ino()));
            if !itself {
                return Err(FsError(format!("{} is already there", last_component(to))));
            }
        }
        std::fs::rename(from, to).map_err(|e| FsError(e.to_string()))
    }

    /// Bytes in the files under `path`, the counterpart of `remote::bytes`.
    pub fn bytes(path: &str) -> i64 {
        measure(path).bytes
    }

    /// `bytes`, and whether the path is a directory: the counterpart of
    /// `remote::measure`. A link given as the path is followed, one under
    /// it is not.
    pub fn measure(path: &str) -> Size {
        let Ok(m) = std::fs::metadata(path) else {
            return Size::default();
        };
        if !m.is_dir() {
            return Size {
                bytes: m.len() as i64,
                directory: false,
            };
        }
        fn walk(dir: &std::path::Path, total: &mut i64) {
            let Ok(rd) = std::fs::read_dir(dir) else {
                return;
            };
            for e in rd.flatten() {
                let Ok(m) = e.metadata() else { continue };
                if m.is_dir() {
                    walk(&e.path(), total);
                } else if m.is_file() {
                    *total += m.len() as i64;
                }
            }
        }
        let mut total = 0;
        walk(std::path::Path::new(path), &mut total);
        Size {
            bytes: total,
            directory: true,
        }
    }

    /// The first `limit` bytes of a file and whether it goes on, the
    /// counterpart of `remote::read`.
    pub fn read(path: &str, limit: usize) -> Result<(Vec<u8>, bool), FsError> {
        use std::io::Read;
        // Asked before the open: opening a FIFO waits for a writer.
        let m = std::fs::metadata(path).map_err(|e| FsError(e.to_string()))?;
        if m.is_dir() {
            return Err(FsError(format!("{} is a directory", last_component(path))));
        }
        if !m.is_file() {
            return Err(FsError(format!(
                "{} is not a regular file",
                last_component(path)
            )));
        }
        let f = std::fs::File::open(path).map_err(|e| FsError(e.to_string()))?;
        let mut data = Vec::new();
        f.take(limit as u64 + 1)
            .read_to_end(&mut data)
            .map_err(|e| FsError(e.to_string()))?;
        let more = data.len() > limit;
        data.truncate(limit);
        Ok((data, more))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A file's stamp changes when it is written again, even to the same
    /// size, and when it is replaced by a rename; a missing file has none.
    /// The same file seen through `ssh::LOCAL` (the `ls` a host runs)
    /// gives the same size.
    #[test]
    fn stamp_follows_changes() {
        let dir = std::env::temp_dir().join(format!("shjt-stamp-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("doc.txt");
        let path = file.to_str().unwrap();
        assert!(fs::stamp(&FileSource::Local, path).is_none());
        std::fs::write(&file, "one").unwrap();
        let (first, size) = fs::stamp(&FileSource::Local, path).unwrap();
        assert_eq!(size, 3);
        std::thread::sleep(std::time::Duration::from_millis(20));
        std::fs::write(&file, "two").unwrap();
        let (second, _) = fs::stamp(&FileSource::Local, path).unwrap();
        assert_ne!(first, second);
        let other = dir.join("new.txt");
        std::fs::write(&other, "two").unwrap();
        std::fs::rename(&other, &file).unwrap();
        let (third, _) = fs::stamp(&FileSource::Local, path).unwrap();
        assert_ne!(second, third);
        let (_, size) = remote::stamp(ssh::LOCAL, path).unwrap();
        assert_eq!(size, 3);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    fn utc(s: &str) -> f64 {
        chrono::DateTime::parse_from_rfc3339(s).unwrap().timestamp() as f64
    }

    /// This machine's commands run here, as a host's would run there:
    /// the output, the status, and a listing of its own files through
    /// the same `ls` the hosts get.
    #[test]
    fn this_machine_runs_its_commands_here() {
        let out = remote::shell(ssh::LOCAL, "echo ma''rco; exit 3");
        assert_eq!(out.stdout, "marco\n");
        assert_eq!(out.status, 3);
        assert!(remote::is_directory(ssh::LOCAL, "/"));
        assert!(!remote::exists(ssh::LOCAL, "/no/such/thing").unwrap());
        let items = remote::list(ssh::LOCAL, "/").unwrap();
        assert!(items.iter().any(|i| i.path == "/etc"), "{items:?}");
    }

    /// A rename, here and as a host's sh does it (this machine's): the
    /// entry gets its name, quotes and all; a name that is taken, by a
    /// file, a folder or a link to nowhere, is refused and both stay as
    /// they were; a name in other letters' case is the entry's own on a
    /// disk that does not tell them apart, and free on one that does.
    #[test]
    fn a_rename_writes_over_nothing() {
        let dir = std::env::temp_dir().join(format!("shjt-rename-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("folder")).unwrap();
        std::os::unix::fs::symlink("nowhere", dir.join("link")).unwrap();
        let d = dir.to_str().unwrap();
        let at = |name: &str| join(d, name);
        type Rename = fn(&str, &str) -> Result<(), FsError>;
        let ways: [(&str, Rename); 2] = [
            ("here", |from, to| fs::rename(&FileSource::Local, from, to)),
            ("sh", |from, to| remote::rename(ssh::LOCAL, from, to)),
        ];
        for (way, rename) in ways {
            std::fs::write(at("one.txt"), "one").unwrap();
            std::fs::write(at("two.txt"), "two").unwrap();
            let odd = "a\\\\b 'c' \"d\".txt";
            assert_eq!(rename(&at("one.txt"), &at(odd)), Ok(()), "{way}");
            assert_eq!(std::fs::read_to_string(at(odd)).unwrap(), "one", "{way}");
            assert!(!std::path::Path::new(&at("one.txt")).exists(), "{way}");
            for taken in ["two.txt", "folder", "link"] {
                let refused = rename(&at(odd), &at(taken));
                assert_eq!(
                    refused,
                    Err(FsError(format!("{taken} is already there"))),
                    "{way}"
                );
            }
            assert_eq!(std::fs::read_to_string(at(odd)).unwrap(), "one", "{way}");
            assert_eq!(std::fs::read_to_string(at("two.txt")).unwrap(), "two");
            assert_eq!(std::fs::read_dir(at("folder")).unwrap().count(), 0, "{way}");
            assert!(rename(&at("gone.txt"), &at("new.txt")).is_err(), "{way}");
            // A folder, with what is in it, and its name in capitals.
            std::fs::write(at("folder/in.txt"), "in").unwrap();
            assert_eq!(rename(&at("folder"), &at("Folder")), Ok(()), "{way}");
            let names: Vec<String> = std::fs::read_dir(&dir)
                .unwrap()
                .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
                .collect();
            assert!(names.contains(&"Folder".to_string()), "{way}: {names:?}");
            assert!(!names.contains(&"folder".to_string()), "{way}: {names:?}");
            assert_eq!(
                std::fs::read_to_string(at("Folder/in.txt")).unwrap(),
                "in",
                "{way}"
            );
            std::fs::remove_file(at("Folder/in.txt")).unwrap();
            assert_eq!(rename(&at("Folder"), &at("folder")), Ok(()), "{way}");
            std::fs::remove_file(at(odd)).unwrap();
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// What a host's base64 writes, wrapped or not, comes back as the
    /// bytes; the script reads one path, quoted, whatever is in its name.
    #[test]
    fn reading_through_base64() {
        assert_eq!(decode_base64("aGVs\nbG8=\n").unwrap(), b"hello");
        assert_eq!(decode_base64("aGVsbG8=").unwrap(), b"hello");
        assert_eq!(decode_base64("").unwrap(), b"");
        assert!(decode_base64("not base64!").is_none());
        assert_eq!(
            decode_base64_owned(b"aGVs\r\nbG8=\n".to_vec()),
            Ok(b"hello".to_vec())
        );
        assert_eq!(
            decode_base64_owned(b"no t!\n".to_vec()),
            Err(b"not!".to_vec()),
            "the text, stripped, for the error"
        );
        let cmd = remote::read_command("/tmp/it's here", 7);
        assert!(cmd.starts_with("sh -c '"), "{cmd}");
        assert!(
            cmd.contains("f='\\''/tmp/it'\\''\\'\\'''\\''s here'\\''"),
            "{cmd}"
        );
        assert!(cmd.contains("head -c 7 -- \"$f\" | base64"), "{cmd}");
        let dir = std::env::temp_dir().join(format!("shjt-read-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("f");
        std::fs::write(&file, b"0123456789").unwrap();
        let path = file.to_str().unwrap();
        assert_eq!(local::read(path, 4).unwrap(), (b"0123".to_vec(), true));
        assert_eq!(
            local::read(path, 10).unwrap(),
            (b"0123456789".to_vec(), false)
        );
        assert!(local::read(dir.to_str().unwrap(), 4)
            .unwrap_err()
            .0
            .ends_with("is a directory"));
        assert!(local::read(&format!("{path}.missing"), 4).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// What a copy's progress measures, through the script a host runs
    /// (this machine's find, ls and awk) and directly, alike: a folder's
    /// files added up, a link given as the path followed (to a folder, a
    /// folder), a file's own size, nothing for what is not there.
    #[test]
    fn measuring_what_has_landed() {
        let dir = std::env::temp_dir().join(format!("shjt-measure-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("tree/sub")).unwrap();
        std::fs::write(dir.join("tree/a"), vec![0u8; 1000]).unwrap();
        std::fs::write(dir.join("tree/sub/b's"), vec![0u8; 24]).unwrap();
        std::os::unix::fs::symlink(dir.join("tree"), dir.join("link")).unwrap();
        std::os::unix::fs::symlink(dir.join("tree/a"), dir.join("file link")).unwrap();
        let both = |name: &str| {
            let path = dir.join(name).to_str().unwrap().to_string();
            let here = local::measure(&path);
            assert_eq!(remote::measure(ssh::LOCAL, &path), Some(here), "{path}");
            here
        };
        let size = |bytes, directory| Size { bytes, directory };
        assert_eq!(both("tree"), size(1024, true));
        assert_eq!(both("link"), size(1024, true));
        assert_eq!(both("tree/a"), size(1000, false));
        assert_eq!(both("file link"), size(1000, false));
        assert_eq!(both("nothing"), Size::default());
        assert_eq!(
            remote::parse_measure("d 3298534883328\n"),
            Some(size(3298534883328, true))
        );
        assert_eq!(remote::parse_measure("ssh: no route"), None);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A command here past its deadline is stopped with what it started
    /// (sh has a process group of its own, which is killed), and what is
    /// not UTF-8 in an output costs a character, not the output.
    #[test]
    fn a_deadline_here_stops_the_group() {
        let mark = std::env::temp_dir().join(format!("shjt-late-{}", std::process::id()));
        let _ = std::fs::remove_file(&mark);
        let t = std::time::Instant::now();
        let out = remote::shell_within(
            ssh::LOCAL,
            &format!(
                "(sleep 1; touch {}) & sleep 30",
                quote(mark.to_str().unwrap())
            ),
            Duration::from_millis(300),
        );
        assert!(t.elapsed() < Duration::from_secs(5), "{:?}", t.elapsed());
        assert_eq!(out.status, -1);
        assert!(out.stderr.contains("timed out"), "{}", out.stderr);
        std::thread::sleep(Duration::from_millis(1500));
        assert!(!mark.exists(), "what sh started was killed with it");
        let out = remote::shell_within(ssh::LOCAL, "printf 'caf\\351'", Duration::from_secs(10));
        assert_eq!((out.status, out.stdout.as_str()), (0, "caf\u{fffd}"));
        let out = remote::shell(ssh::LOCAL, "printf 'caf\\351'");
        assert_eq!(out.stdout, "caf\u{fffd}");
    }

    #[test]
    fn quoting_and_paths() {
        assert_eq!(quote("a'b"), "'a'\\''b'");
        assert_eq!(join("/", "x"), "/x");
        assert_eq!(join("/a", "x"), "/a/x");
        assert_eq!(parent("/a/b").as_deref(), Some("/a"));
        assert_eq!(parent("/a").as_deref(), Some("/"));
        assert_eq!(parent("/"), None);
        assert_eq!(last_component("/a/b c"), "b c");
    }

    /// Every form of line the parser knows, on a fixed clock.
    #[test]
    fn every_form_of_line() {
        let text = "total 8\n\
l????????? ? ? ?    ?                                   ? broken\n\
crw-rw-rw- 1 0 0 1, 3 2026-09-24 08:48:49.25 +0000 null\n\
-rw-r--r-- 1 0 0    4 2026-09-24 16:48:49.5 +0800  lead\n\
-rw-r--r--@ 1 501 20 4 Jan  2 03:04:05 2024 bsd file\n\
-rw-r--r-- 1 0 0    4 Sep 20 10:31 recent\n\
-rw-r--r-- 1 0 0    4 Dec 31 23:59 last year\n\
-rw-r--r-- 1 0 0    4 Jan  2  2024 old\n\
drwxr-xr-x 2 0 0 4096 2026-01-01 00:00:00 -0130 dir\n\
lrwxrwxrwx 1 0 0 7 2026-01-01 00:00:00 +0000 link -> target\n";
        let parsed = parse(text, "/x", utc("2026-09-24T12:00:00Z"));
        let names: Vec<&str> = parsed.iter().map(|i| i.name.as_str()).collect();
        assert_eq!(
            names,
            [
                "broken",
                "null",
                " lead",
                "bsd file",
                "recent",
                "last year",
                "old",
                "dir",
                "link"
            ]
        );
        let by = |n: &str| parsed.iter().find(|i| i.name == n).unwrap();
        assert_eq!(by("broken").modified, None);
        assert_eq!(by("null").size, 0);
        assert_eq!(
            by("null").modified,
            Some(utc("2026-09-24T08:48:49Z") + 0.25)
        );
        assert_eq!(
            by(" lead").modified,
            Some(utc("2026-09-24T08:48:49Z") + 0.5)
        );
        assert_eq!(by(" lead").path, "/x/ lead");
        assert_eq!(by("bsd file").modified, Some(utc("2024-01-02T03:04:05Z")));
        assert_eq!(by("recent").modified, Some(utc("2026-09-20T10:31:00Z")));
        assert_eq!(by("last year").modified, Some(utc("2025-12-31T23:59:00Z")));
        assert_eq!(by("old").modified, None);
        assert!(by("dir").is_dir);
        assert_eq!(by("dir").modified, Some(utc("2026-01-01T01:30:00Z")));
        assert!(!by("link").is_dir);
    }

    #[test]
    fn list_command_is_one_word_for_the_remote_shell() {
        let c = list_command_for_test("/a b");
        assert!(c.starts_with("sh -c '"));
        assert!(c.contains("ls -nAL $t -- '\\''/a b/'\\'''"));
    }

    /// What a pane asks of a side that is not quite what it should be: a
    /// file as the folder to list, a name that is not there to delete, a
    /// link to nowhere where a copy would land, a FIFO to preview.
    #[test]
    fn odd_paths_are_refused_in_words() {
        let dir = std::env::temp_dir().join(format!("shjt-odd-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let d = dir.to_str().unwrap().to_string();
        let file = format!("{d}/a file");
        std::fs::write(&file, "x").unwrap();
        let err = remote::list(ssh::LOCAL, &file).unwrap_err();
        assert!(err.0.contains("Not a directory"), "{err}");
        assert!(local::list(&file).is_err());

        let gone = format!("{d}/gone");
        let err = remote::remove(ssh::LOCAL, &gone).unwrap_err();
        assert!(err.0.contains("gone: no such file"), "{err}");
        remote::remove(ssh::LOCAL, &file).unwrap();
        assert!(!std::path::Path::new(&file).exists());

        let link = format!("{d}/link");
        std::os::unix::fs::symlink(&gone, &link).unwrap();
        assert_eq!(remote::exists(ssh::LOCAL, &link), Ok(true));
        assert_eq!(fs::exists(&FileSource::Local, &link), Ok(true));
        assert_eq!(remote::exists(ssh::LOCAL, &gone), Ok(false));
        remote::remove(ssh::LOCAL, &link).unwrap();

        let fifo = format!("{d}/fifo");
        let c = std::ffi::CString::new(fifo.clone()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(c.as_ptr(), 0o600) }, 0);
        let err = local::read(&fifo, 10).unwrap_err();
        assert!(err.0.ends_with("is not a regular file"), "{err}");
        let err = remote::read(ssh::LOCAL, &fifo, 10).unwrap_err();
        assert!(err.0.ends_with("is not a regular file"), "{err}");

        // This machine under the name of a host is the same file.
        let one = format!("{d}/one");
        std::fs::write(&one, "1").unwrap();
        std::fs::write(format!("{d}/two"), "2").unwrap();
        let here = FileSource::Host(ssh::LOCAL.into());
        assert!(fs::same_file(&FileSource::Local, &here, &one));
        assert!(fs::same_file(&FileSource::Local, &here, &d));
        assert!(!fs::same_file(&FileSource::Local, &here, &gone));
        let _ = std::fs::remove_dir_all(&dir);
    }

    fn list_command_for_test(p: &str) -> String {
        remote::list_command(p)
    }
}
