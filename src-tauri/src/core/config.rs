//! Paths and tunables shared by the app and the CLI. shellder never writes
//! ssh configuration: the only files it owns live in its state directory
//! (lock, prefs, TOTP markers, the log) plus, optionally, a login item.

use std::env;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

pub const APP: &str = "shellder";
pub const LABEL: &str = "local.shellder";
/// GitHub repository whose Releases the updater watches.
pub const RELEASE_REPO: &str = "Phantom1003/Shellder";

// Reconnect back-off (seconds): the built-in defaults of the reconnect
// rule (`reconnect::Rule::DEFAULT`), which the prefs may change.
pub const BACKOFF_MIN: Duration = Duration::from_secs(5);
pub const BACKOFF_MAX: Duration = Duration::from_secs(600);
/// A master that dies this soon after spawning counts as a failed attempt.
pub const SHORT_LIFE: Duration = Duration::from_secs(45);
/// After this many consecutive quick failures jump straight to BACKOFF_MAX
/// (a wrong password hammering the server gets you fail2ban'd).
pub const MAX_QUICK_FAILURES: u32 = 3;
pub const POLL_INTERVAL: Duration = Duration::from_secs(2);
/// Re-verify an established master with `ssh -O check` this often.
pub const HEALTH_INTERVAL: Duration = Duration::from_secs(60);
/// Time a fresh master gets to authenticate (TOTP window waits, PAM delays,
/// the user typing into a prompt).
pub const CONNECT_TIMEOUT: Duration = Duration::from_secs(300);
/// Time an `ssh -O` (check, exit, forward, cancel) gets: a master that was
/// stopped, or whose machine went to sleep under it, still accepts the
/// connection on its socket and never answers.
pub const CONTROL_DEADLINE: Duration = Duration::from_secs(5);
/// Time the Console's readings get on a host: a `df` on a dead NFS mount
/// never ends, and the column would wait for it for good.
pub const READING_DEADLINE: Duration = Duration::from_secs(20);
/// Time a directory listing of the Files window or the Console's Files tab
/// gets, on a host or on this machine.
pub const LISTING_DEADLINE: Duration = Duration::from_secs(60);
/// Time the Console's preview gets to read a file from a host: tens of
/// megabytes as base64 over a slow link, but not a file on a mount whose
/// server is gone, which would hold the session for good.
pub const PREVIEW_DEADLINE: Duration = Duration::from_secs(180);
/// How long `ssh::master_reusable` goes by its last answer: the listings
/// and a copy's progress ask before every command.
pub const MASTER_CHECK_TTL: Duration = Duration::from_secs(2);
/// How long `ssh::resolve_cached` goes by its last `ssh -G` while the ssh
/// config files are as they were: a `Match exec` may answer differently
/// later.
pub const RESOLVE_TTL: Duration = Duration::from_secs(30);

pub struct Config {
    pub home: PathBuf,
    pub ssh_dir: PathBuf,
    pub ssh_config_file: PathBuf,
    pub config_overridden: bool,
    pub state_dir: PathBuf,
    /// `SHELLDER_STATE_DIR` was set: an isolated copy, whose window
    /// positions go in the state dir too.
    pub state_dir_overridden: bool,
    pub log_file: PathBuf,
    pub prefs_file: PathBuf,
    pub lock_file: PathBuf,
    /// Touched by every vault write so a running app notices a save made
    /// by another process (the CLI, a second copy).
    pub vault_stamp: PathBuf,
    pub update_api: String,
    /// Path of this very executable.
    pub self_path: PathBuf,
}

static CONFIG: OnceLock<Config> = OnceLock::new();

/// Set in the environment of a process started by `app::restart` (a
/// language change or an installed update on a platform where Tauri's own
/// restart is used): the new process starts while the old one is still on
/// its way out, so this is the one launch that may wait for the instance
/// lock. Any other launch that finds the lock taken exits at once.
pub const RELAUNCH_ENV: &str = "SHELLDER_RELAUNCH";

/// Test hooks: SHELLDER_SSH_CONFIG points shellder at another ssh config
/// (passed to ssh as -F), SHELLDER_STATE_DIR relocates everything it owns,
/// SHELLDER_UPDATE_API points the updater at a local release JSON.
pub fn get() -> &'static Config {
    CONFIG.get_or_init(|| {
        let user_home = env::var_os("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("/"));
        // An iPhone app's HOME is its container, whose top a device does
        // not let the app write in (the simulator does): `~`, and so
        // `~/.ssh` with its keys, is the container's Library there, which
        // nothing shows (Documents is what the Files app may be given).
        let home = if cfg!(target_os = "ios") {
            user_home.join("Library")
        } else {
            user_home.clone()
        };
        let ssh_dir = home.join(".ssh");
        let (ssh_config_file, config_overridden) = match env::var_os("SHELLDER_SSH_CONFIG") {
            Some(p) => (PathBuf::from(p), true),
            None => (ssh_dir.join("config"), false),
        };
        let state_dir_overridden = env::var_os("SHELLDER_STATE_DIR").is_some();
        let state_dir = env::var_os("SHELLDER_STATE_DIR")
            .map(PathBuf::from)
            .unwrap_or_else(|| default_state_dir(&user_home));
        let self_path = env::current_exe()
            .ok()
            .and_then(|p| p.canonicalize().ok())
            .unwrap_or_else(|| PathBuf::from(env::args().next().unwrap_or_default()));
        Config {
            log_file: state_dir.join(format!("{APP}.log")),
            prefs_file: state_dir.join("prefs.json"),
            lock_file: state_dir.join("app.lock"),
            vault_stamp: state_dir.join("vault.stamp"),
            update_api: env::var("SHELLDER_UPDATE_API").unwrap_or_else(|_| {
                format!("https://github.com/{RELEASE_REPO}/releases/latest/download/latest.json")
            }),
            home,
            ssh_dir,
            ssh_config_file,
            config_overridden,
            state_dir,
            state_dir_overridden,
            self_path,
        }
    })
}

/// The name of the data store an isolated copy's pages keep what they
/// store in (localStorage: a Console's layout per host with the tabs it
/// brings back, the ports, the wheel's pins): WebKit keeps a process's
/// by its bundle id or its binary's name, in `~/Library/WebKit`, so a
/// copy started with a state directory of its own had the layout of the
/// user's app, tabs on their hosts included. A store of WebKit's is
/// named by a UUID; this one is made from the state directory's path,
/// the same store for the same directory at every start.
pub fn page_store(state_dir: &Path) -> [u8; 16] {
    use sha2::{Digest, Sha256};
    let dir = state_dir
        .canonicalize()
        .unwrap_or_else(|_| state_dir.to_path_buf());
    let mut h = Sha256::new();
    h.update(b"shellder page store\0");
    h.update(dir.as_os_str().as_encoded_bytes());
    let mut id = [0u8; 16];
    id.copy_from_slice(&h.finalize()[..16]);
    // A UUID of version 8 (made by the application), as RFC 9562 has it.
    id[6] = (id[6] & 0x0f) | 0x80;
    id[8] = (id[8] & 0x3f) | 0x80;
    id
}

/// A UUID as it is written, which is how WebKit names a store's directory.
pub fn uuid(id: &[u8; 16]) -> String {
    let hex: String = id.iter().map(|b| format!("{b:02x}")).collect();
    format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    )
}

fn default_state_dir(home: &Path) -> PathBuf {
    // An iPhone app's home is its own container, with a Library as a
    // Mac's.
    if cfg!(target_vendor = "apple") {
        home.join("Library/Application Support").join(APP)
    } else {
        env::var_os("XDG_STATE_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".local/state"))
            .join(APP)
    }
}

pub fn ensure_dirs() {
    let dir = &get().state_dir;
    let _ = std::fs::create_dir_all(dir);
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
    }
}

pub fn home() -> &'static str {
    get().home.to_str().unwrap_or("/")
}

pub fn expand_tilde(p: &str) -> String {
    if p == "~" {
        return home().to_string();
    }
    if let Some(rest) = p.strip_prefix("~/") {
        return format!("{}/{}", home(), rest);
    }
    p.to_string()
}

pub fn abbreviate_home(p: &str) -> String {
    let h = home();
    match p.strip_prefix(h) {
        Some(rest) if rest.starts_with('/') => format!("~{rest}"),
        _ => p.to_string(),
    }
}

pub fn path_str(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `~` is the home directory only on its own or before a slash, and a
    /// path is shortened to it only for home itself: not for another
    /// account's `~bob`, nor for a directory whose name merely starts
    /// like home's.
    #[test]
    fn tilde_is_home_and_nothing_else() {
        let h = home();
        assert_eq!(expand_tilde("~"), h);
        assert_eq!(expand_tilde("~/.ssh/id"), format!("{h}/.ssh/id"));
        assert_eq!(expand_tilde("~bob/x"), "~bob/x");
        assert_eq!(expand_tilde("/a/~/b"), "/a/~/b");
        assert_eq!(expand_tilde(""), "");
        assert_eq!(
            abbreviate_home(&format!("{h}/.ssh/config")),
            "~/.ssh/config"
        );
        assert_eq!(abbreviate_home(&format!("{h}-old/x")), format!("{h}-old/x"));
        assert_eq!(abbreviate_home(h), h);
        assert_eq!(
            abbreviate_home("/etc/ssh/ssh_config"),
            "/etc/ssh/ssh_config"
        );
        // There and back.
        assert_eq!(
            expand_tilde(&abbreviate_home(&format!("{h}/a b"))),
            format!("{h}/a b")
        );
    }

    /// Everything the app owns is in the one state directory.
    #[test]
    fn the_files_are_in_the_state_directory() {
        let c = get();
        for f in [&c.log_file, &c.prefs_file, &c.lock_file, &c.vault_stamp] {
            assert_eq!(f.parent(), Some(c.state_dir.as_path()), "{f:?}");
        }
        assert!(c.state_dir.ends_with(APP) || c.state_dir_overridden);
        assert_eq!(default_state_dir(Path::new("/h")).file_name().unwrap(), APP);
    }

    /// A state directory's pages have a store of their own, the same one
    /// at every start, and a well-formed UUID names it.
    #[test]
    fn a_state_directory_has_its_own_page_store() {
        let a = page_store(Path::new("/nowhere/shjt-a/state"));
        assert_eq!(a, page_store(Path::new("/nowhere/shjt-a/state")));
        assert_ne!(a, page_store(Path::new("/nowhere/shjt-b/state")));
        assert_eq!(a[6] >> 4, 8);
        assert_eq!(a[8] >> 6, 2);
        assert_eq!(
            uuid(&[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 255]),
            "00010203-0405-0607-0809-0a0b0c0d0eff"
        );
        // A directory that exists is the same by any of its paths.
        let dir = std::env::temp_dir();
        assert_eq!(page_store(&dir), page_store(&dir.join(".")));
    }
}
