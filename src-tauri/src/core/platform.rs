//! What this platform's OpenSSH can do. Windows' OpenSSH has no
//! ControlMaster (there are no Unix sockets for the multiplexer to listen
//! on), so there is nothing for the daemon to keep alive there: the switch
//! and the lock disappear, and every shell or Files window logs in on its
//! own, with shellder answering the prompts.

use std::env;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Capabilities {
    /// `ssh -M` works here: the daemon can keep masters alive, the switch
    /// and the lock make sense.
    pub control_master: bool,
}

/// `SHELLDER_NO_CONTROLMASTER=1` is the test hook that shows the app the
/// way a platform without ControlMaster sees it, on one that has it.
pub fn capabilities() -> Capabilities {
    let forced_off = set("SHELLDER_NO_CONTROLMASTER");
    Capabilities {
        control_master: !cfg!(windows) && !forced_off && !embedded_ssh(),
    }
}

pub fn control_master() -> bool {
    capabilities().control_master
}

fn set(name: &str) -> bool {
    env::var_os(name)
        .map(|v| !v.is_empty() && v != "0")
        .unwrap_or(false)
}

/// Whether ssh is `core::embedded`, in this process, rather than the ssh
/// binary: on a phone, which has none, and on the desktop under
/// `SHELLDER_EMBEDDED_SSH=1`, the test hook that runs the app's hosts the
/// way a phone does. There is no ControlMaster then: a host's master is
/// its connection, and every terminal, command and copy a channel of it.
pub fn embedded_ssh() -> bool {
    cfg!(any(target_os = "ios", target_os = "android")) || set("SHELLDER_EMBEDDED_SSH")
}

/// Whether the app shows the phone's interface (`ui/phone.html`, one
/// window) rather than the desktop's: on a phone, and on a desktop with
/// `SHELLDER_PHONE=1`, the hook a test or a developer sees it through.
pub fn phone_ui() -> bool {
    cfg!(any(target_os = "ios", target_os = "android"))
        || std::env::var_os("SHELLDER_PHONE").is_some_and(|v| v == "1")
}

/// Whether there is an ssh binary to run at all: not on a phone, where
/// the config is read here (`sshconfig`) and ssh is `core::embedded`.
pub fn ssh_binary() -> bool {
    !cfg!(any(target_os = "ios", target_os = "android"))
}
