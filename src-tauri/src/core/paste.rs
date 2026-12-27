//! An image pasted into a terminal: a terminal takes text, so the
//! picture on the clipboard becomes a PNG file where the terminal's
//! programs can read it, and its path is what gets pasted (a program
//! that takes pictures by their path, an agent above all, reads it from
//! there). On this machine the file is in the state directory's
//! `paste`; on a host it is copied into the host's temporary files,
//! `${TMPDIR:-/tmp}/shellder-paste-UID`, by an sftp that goes through
//! the master or logs in on its own, as every copy does (`transfer`).
//! Either directory is the user's alone (one of that name that is
//! somebody else's, or a link, is refused: `/tmp` is everybody's), and
//! the pictures older than a week leave it with the next one pasted,
//! when the host has not cleared them before.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use super::remotefs::{self, remote};
use super::ssh::{self, FileSource};
use super::transfer::{TransferJob, TransferRun};
use super::{config, log};

/// How long a pasted picture is kept.
pub const KEPT: Duration = Duration::from_secs(7 * 24 * 3600);

/// The pixels of a picture, four bytes each (red, green, blue, alpha),
/// as a PNG file.
pub fn png(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    if width == 0 || height == 0 || rgba.len() as u64 != width as u64 * height as u64 * 4 {
        return Err("not a picture".into());
    }
    let mut out = Vec::new();
    {
        let mut e = png::Encoder::new(&mut out, width, height);
        e.set_color(png::ColorType::Rgba);
        e.set_depth(png::BitDepth::Eight);
        let mut w = e.write_header().map_err(|e| e.to_string())?;
        w.write_image_data(rgba).map_err(|e| e.to_string())?;
    }
    Ok(out)
}

/// A pasted picture's file name, by the moment it was pasted: no two of
/// one user's pastes are that close.
pub fn name(at: chrono::DateTime<chrono::Local>) -> String {
    format!("paste-{}.png", at.format("%Y%m%d-%H%M%S-%3f"))
}

/// Where this machine keeps the pictures pasted.
pub fn local_dir() -> PathBuf {
    config::get().state_dir.join("paste")
}

/// The pasted pictures in `dir` older than `KEPT` are deleted; nothing
/// else in it is touched.
pub fn prune(dir: &Path, now: SystemTime) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for e in entries.flatten() {
        let name = e.file_name();
        let name = name.to_string_lossy();
        if !name.starts_with("paste-") || !name.ends_with(".png") {
            continue;
        }
        let old = e
            .metadata()
            .and_then(|m| m.modified())
            .ok()
            .and_then(|m| now.duration_since(m).ok())
            .is_some_and(|age| age > KEPT);
        if old {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

/// The command that readies a host's directory for the pictures (made
/// for the user alone, the pictures older than a week deleted) and
/// prints its path. It fails where a directory of that name is not the
/// user's own.
pub fn remote_dir_command() -> String {
    let days = KEPT.as_secs() / 86400;
    format!(
        "t=\"${{TMPDIR:-/tmp}}\"; d=\"${{t%/}}/shellder-paste-$(id -u)\"; mkdir -m 700 \"$d\" 2>/dev/null; [ -d \"$d\" ] && [ ! -L \"$d\" ] && [ -O \"$d\" ] && chmod 700 \"$d\" && {{ find \"$d\" -type f -name 'paste-*.png' -mtime +{days} -exec rm -f {{}} \\; 2>/dev/null; printf '%s\\n' \"$d\"; }}"
    )
}

/// The PNG `file` put where the terminals of `host` can read it: its
/// path there. On this machine that is the file written here.
pub fn place(host: &str, file: &[u8]) -> Result<String, String> {
    let dir = local_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&dir, std::fs::Permissions::from_mode(0o700));
    }
    prune(&dir, SystemTime::now());
    let path = dir.join(name(chrono::Local::now()));
    std::fs::write(&path, file).map_err(|e| e.to_string())?;
    let local = config::path_str(&path);
    if ssh::is_local(host) {
        return Ok(local);
    }
    let placed = on_host(host, &local, &path);
    // The host has it, or it went nowhere: this machine's copy has
    // served either way.
    let _ = std::fs::remove_file(&path);
    placed
}

fn on_host(host: &str, local: &str, path: &Path) -> Result<String, String> {
    let made = remote::shell_within(host, &remote_dir_command(), config::READING_DEADLINE);
    let dir = made.stdout.lines().last().unwrap_or("").trim().to_string();
    if made.status != 0 || !dir.starts_with('/') {
        let why = made.text();
        return Err(if why.trim().is_empty() {
            format!("no directory for the picture on {host}")
        } else {
            why.trim().to_string()
        });
    }
    let job = TransferJob {
        from: FileSource::Local,
        to: FileSource::Host(host.to_string()),
        source: local.to_string(),
        destination: dir.clone(),
        resume: false,
    };
    let out = TransferRun::new().run(&job, None, |_| {});
    if out.status != 0 {
        let why = out.text();
        return Err(if why.trim().is_empty() {
            format!("the picture was not copied to {host}")
        } else {
            why.trim().to_string()
        });
    }
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    log::info(format!("{host}: a pasted picture copied to {dir}"));
    Ok(remotefs::join(&dir, &name))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pixels_become_a_png_of_their_size() {
        let file = png(&[255, 0, 0, 255, 0, 255, 0, 128], 2, 1).unwrap();
        assert_eq!(&file[..8], b"\x89PNG\r\n\x1a\n");
        // The header's width and height, big-endian, after its length and name.
        assert_eq!(&file[16..24], &[0, 0, 0, 2, 0, 0, 0, 1]);
        let mut d = png::Decoder::new(std::io::Cursor::new(&file))
            .read_info()
            .unwrap();
        let mut back = vec![0; d.output_buffer_size()];
        d.next_frame(&mut back).unwrap();
        assert_eq!(&back[..8], &[255, 0, 0, 255, 0, 255, 0, 128]);
        assert!(png(&[0; 7], 2, 1).is_err());
        assert!(png(&[], 0, 0).is_err());
    }

    #[test]
    fn a_name_is_the_moment_of_the_paste() {
        use chrono::TimeZone;
        let at = chrono::Local
            .with_ymd_and_hms(2026, 12, 19, 2, 45, 7)
            .unwrap()
            + chrono::Duration::milliseconds(31);
        assert_eq!(name(at), "paste-20261219-024507-031.png");
    }

    #[test]
    fn only_old_pasted_pictures_are_deleted() {
        let dir = std::env::temp_dir().join(format!("shellder-paste-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let now = SystemTime::now();
        let long_ago = now - KEPT - Duration::from_secs(60);
        for (name, old) in [
            ("paste-old.png", true),
            ("paste-new.png", false),
            ("notes.txt", true),
            ("paste-old.txt", true),
        ] {
            let f = std::fs::File::create(dir.join(name)).unwrap();
            if old {
                f.set_modified(long_ago).unwrap();
            }
        }
        prune(&dir, now);
        let mut left: Vec<String> = std::fs::read_dir(&dir)
            .unwrap()
            .flatten()
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .collect();
        left.sort();
        assert_eq!(left, ["notes.txt", "paste-new.png", "paste-old.txt"]);
        for name in left {
            std::fs::remove_file(dir.join(name)).unwrap();
        }
        std::fs::remove_dir(&dir).unwrap();
    }

    #[test]
    fn the_host_directory_is_the_users_own_among_the_temporary_files() {
        let c = remote_dir_command();
        assert!(c.contains("${TMPDIR:-/tmp}"));
        assert!(c.contains("-mtime +7"));
        // It runs in a sh of this machine as it would on a host.
        let tmp = std::env::temp_dir().join(format!("shellder-paste-tmp-{}", std::process::id()));
        std::fs::create_dir_all(&tmp).unwrap();
        let run = || {
            std::process::Command::new("sh")
                .arg("-c")
                .arg(&c)
                .env("TMPDIR", format!("{}/", tmp.display()))
                .output()
                .unwrap()
        };
        let out = run();
        assert!(out.status.success());
        let said = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let made = std::path::PathBuf::from(&said);
        assert!(made.starts_with(&tmp) && made.is_dir(), "{said}");
        assert!(
            said.contains("/shellder-paste-") && !said.contains("//"),
            "{said}"
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(made.metadata().unwrap().permissions().mode() & 0o777, 0o700);
        }
        // Again: the same directory. A link of that name is not taken.
        assert_eq!(String::from_utf8_lossy(&run().stdout).trim(), said);
        std::fs::remove_dir(&made).unwrap();
        #[cfg(unix)]
        {
            let elsewhere = tmp.join("elsewhere");
            std::fs::create_dir_all(&elsewhere).unwrap();
            std::os::unix::fs::symlink(&elsewhere, &made).unwrap();
            let out = run();
            assert!(!out.status.success());
            assert!(out.stdout.is_empty());
        }
        std::fs::remove_dir_all(&tmp).unwrap();
    }
}
