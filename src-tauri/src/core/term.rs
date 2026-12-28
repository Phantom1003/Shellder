//! A shell on a host, shown in a window of our own: `ssh host` with a
//! pseudo-terminal for its screen and keyboard, and, as everywhere else, a
//! second pty as its controlling terminal where its questions arrive and
//! are answered. The two never mix: a password goes from the keychain (or
//! the prompt window) down the controlling terminal, the remote shell's
//! output comes up the screen pty, and nothing typed in the window ever
//! reaches a password prompt. Through the master when one is up, on its
//! own login otherwise. With a `command` (the Console's `tmux attach`)
//! ssh runs that on the host instead of the login shell, with a pty still.
//! On this machine (`ssh::LOCAL`) there is no ssh: the account's login
//! shell runs on the screen pty, which is its controlling terminal too
//! (job control wants that), and a `command` is what that shell runs. A
//! plain shell (`Launch::Shell`) can start in a directory and with the
//! shell integration (`shellint`), which on a host rides in the ssh
//! command and on this machine is a setup script in the state directory.

use std::io::{Read, Write};
use std::os::fd::{AsRawFd, OwnedFd};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use super::log;
use super::platform;
use super::prompt::{Origin, PromptHandler};
use super::pty::Pty;
use super::{shellint, ssh};

mod channel;
pub mod kept;

use channel::Chan;

/// What a terminal runs: a command (a `tmux attach`, a `docker exec`), or
/// the account's shell, in `dir` when given, with the shell integration
/// when asked for.
#[derive(Debug, Clone, Copy)]
pub enum Launch<'a> {
    Command(&'a str),
    Shell {
        dir: Option<&'a str>,
        integration: bool,
    },
}

pub struct Terminal {
    pub host: String,
    pub pid: u32,
    /// Our side of the screen pty: what is written here is typed, what is
    /// read is drawn. None for a kept shell, which has `control`.
    screen: Option<Arc<OwnedFd>>,
    /// A kept shell's client (`kept`): no screen, tmux's control mode
    /// on pipes.
    control: Option<Arc<Mutex<kept::Control>>>,
    /// Where ssh is in this process: the channel the program runs in,
    /// which `pid` is not (it is 0 then).
    channel: Option<Arc<Chan>>,
    /// The controlling terminal's slave side, held for the process's
    /// lifetime (see `pty`); none for a shell on this machine, whose
    /// controlling terminal is the screen.
    _asking: Option<OwnedFd>,
    /// The process has been reaped. Reaping and hanging up both happen
    /// under this lock, so that no signal goes to its pid once it may be
    /// another process's.
    gone: Arc<Mutex<bool>>,
}

/// The account's login shell: what the passwd entry says, else `SHELL`,
/// else sh.
pub fn login_shell() -> String {
    unsafe {
        let pw = libc::getpwuid(libc::getuid());
        if !pw.is_null() && !(*pw).pw_shell.is_null() {
            let s = std::ffi::CStr::from_ptr((*pw).pw_shell)
                .to_string_lossy()
                .into_owned();
            if !s.is_empty() {
                return s;
            }
        }
    }
    match std::env::var("SHELL") {
        Ok(s) if !s.is_empty() => s,
        _ => "/bin/sh".into(),
    }
}

/// A tmux command (the Console's `tmux attach-session`, `tmux
/// new-session`) with the client saying that it takes links: tmux passes
/// the links a program marks (OSC 8: Claude Code's, `ls --hyperlink`'s)
/// only to a terminal it knows has `hyperlinks`, which no xterm-256color
/// has by its defaults, so a link drawn in a pane reached the tab as bare
/// text with nothing to click. `-T` came with tmux 3.2 (an older one
/// stops at it with its usage), `hyperlinks` with 3.4 (3.2 and 3.3 skip a
/// name they do not know): the host's tmux says its version, and one
/// older than 3.2 gets the command as it was. A `sh -c` with the command
/// in octal, as the shell integration's (`shellint::remote_command`), so
/// that the account's login shell, whatever it is, hands it to sh
/// untouched; the page's quoting is then sh's to read.
///
/// The same tmux lets a program's own notification through
/// ([`PASSTHROUGH`]).
fn tmux_with_links(command: &str) -> Option<String> {
    let rest = command.strip_prefix("tmux ")?;
    Some(format!(
        "sh -c 'c=\"$(printf %b \"{}\")\"; case \"$(tmux -V 2>/dev/null)\" in \
         \"tmux \"[0-2].*|\"tmux 3.\"[01]|\"tmux 3.\"[01][a-z]) ;; \
         *) c=\"-T hyperlinks $c$(printf %b \"{}\")\" ;; esac; \
         eval \"exec tmux $c\"'",
        shellint::octal(rest),
        shellint::octal(PASSTHROUGH)
    ))
}

/// What follows the Console's tmux command, from tmux 3.2 on: tmux keeps
/// every OSC it does not know to itself, a program's notification (OSC
/// 9, 777, 99) among them, and passes on only what a program wraps in
/// its passthrough (`ESC P tmux; …`, which a program run under tmux
/// does for exactly that), and from 3.3 on only with `allow-passthrough`
/// on, which is off by default. Switched on for the server when it is
/// off; an `all` of the user's own is left as it is, and a tmux without
/// the option (3.2, which passes the wrapped text anyway) reads it as
/// empty and is not asked.
const PASSTHROUGH: &str =
    " \\; if -F '#{==:#{allow-passthrough},off}' 'set -gq allow-passthrough on'";

fn winsize(cols: u16, rows: u16) -> libc::winsize {
    libc::winsize {
        ws_row: rows.max(1),
        ws_col: cols.max(1),
        ws_xpixel: 0,
        ws_ypixel: 0,
    }
}

impl Terminal {
    /// Start `ssh host [command]` at `cols` × `rows`. `on_output` is called
    /// from a thread with every piece of screen output, `on_exit` once, with
    /// the exit status, when ssh is gone.
    pub fn open(
        host: &str,
        launch: Launch<'_>,
        cols: u16,
        rows: u16,
        handler: Arc<dyn PromptHandler>,
        mut on_output: impl FnMut(&[u8]) + Send + 'static,
        on_exit: impl FnOnce(i32) + Send + 'static,
    ) -> Result<Terminal, String> {
        let local = ssh::is_local(host);
        // What ssh runs on the host: the command, the shell integration's
        // setup with the shell in it, or the plain shell in its directory
        // (nothing: the login shell).
        let command: Option<String> = match launch {
            Launch::Command(c) => Some(tmux_with_links(c).unwrap_or_else(|| c.to_string())),
            Launch::Shell { .. } if local => None,
            Launch::Shell {
                dir,
                integration: true,
            } => Some(shellint::remote_command(dir)),
            Launch::Shell {
                dir: Some(d),
                integration: false,
            } => Some(shellint::plain_command(d)),
            Launch::Shell { dir: None, .. } => None,
        };
        if !local && platform::embedded_ssh() {
            return Ok(Self::on_channel(
                host, launch, command, cols, rows, handler, on_output, on_exit,
            ));
        }
        let screen = Pty::open()?;
        let size = winsize(cols, rows);
        unsafe { libc::ioctl(screen.master.as_raw_fd(), libc::TIOCSWINSZ, &size) };
        let command = command.as_deref();
        let mut cmd = if local {
            // The login shell, as a terminal application starts it: `-l`
            // for its profile, `-c` for a command; its own directory is
            // home (or the one asked for), and a locale when the app was
            // started without one (an app launched from the Finder has
            // none set). With the integration, the setup script starts
            // the shell instead, with its files kept in the state
            // directory.
            let shell = login_shell();
            let setup = match launch {
                Launch::Shell {
                    integration: true, ..
                } => match shellint::local_setup() {
                    Ok(s) => Some(s),
                    Err(e) => {
                        log::warn(format!("shell integration not set up: {e}"));
                        None
                    }
                },
                _ => None,
            };
            let mut c = match &setup {
                Some((dir, script)) => {
                    let mut c = Command::new("/bin/sh");
                    c.arg(script)
                        .env("SHELLDER_SI_DIR", dir)
                        .env("SHELLDER_SI_KEEP", "1");
                    c
                }
                None => {
                    let mut c = Command::new(&shell);
                    c.arg("-l");
                    if let Some(cmd) = command {
                        c.args(["-c", cmd]);
                    }
                    c
                }
            };
            c.env("SHELL", &shell);
            let home = std::env::var_os("HOME").map(std::path::PathBuf::from);
            let dir = match launch {
                Launch::Shell { dir: Some(d), .. } if std::path::Path::new(d).is_dir() => {
                    Some(std::path::PathBuf::from(d))
                }
                _ => home,
            };
            if let Some(dir) = dir {
                c.current_dir(dir);
            }
            if std::env::var_os("LANG").is_none() && std::env::var_os("LC_ALL").is_none() {
                c.env("LANG", "en_US.UTF-8");
            }
            // The screen is the shell's controlling terminal: setsid and
            // TIOCSCTTY on it, which `attach` does.
            screen.attach(&mut c);
            c
        } else {
            // ssh's own words (a host key warning) are on the screen, so
            // the LogLevel is the user's config's.
            let client = ssh::Client::new(host);
            match command {
                // A command gets no remote pty unless asked for one.
                Some(cmd) => client.options(["-t"]).remote([cmd]),
                None => client,
            }
            .command()
        };
        cmd.env("TERM", "xterm-256color")
            .env("COLORTERM", "truecolor");
        // The screen pty is the child's stdin, stdout and stderr: ssh sees
        // a terminal, puts it in raw mode and asks the server for a pty of
        // the same size. The copies Command keeps go with it, so the only
        // holder of the slave after spawn is the child, and our side reads
        // as hung up when it exits.
        let slave = std::fs::File::from(screen.slave);
        cmd.stdin(Stdio::from(slave.try_clone().map_err(|e| e.to_string())?))
            .stdout(Stdio::from(slave.try_clone().map_err(|e| e.to_string())?))
            .stderr(Stdio::from(slave));
        let (mut child, asking) = if local {
            let child = cmd.spawn().map_err(|e| {
                format!("cannot start {}: {e}", cmd.get_program().to_string_lossy())
            })?;
            (child, None)
        } else {
            let (child, asking) = ssh::spawn_asking(cmd, host, Origin::Terminal, handler)?;
            // The controlling terminal's window size is what SIGWINCH is
            // about: ssh learns of a resize through it and reads the new
            // size from its stdin, the screen. Both are kept the same; a
            // size set through the slave side is the terminal's size like
            // one set through the master.
            unsafe { libc::ioctl(asking.as_raw_fd(), libc::TIOCSWINSZ, &size) };
            (child, Some(asking))
        };
        let pid = child.id();
        let what = if local { "shell" } else { "ssh" };
        match launch {
            Launch::Command(c) => log::info(format!(
                "{host}: terminal opened for `{c}` ({what} pid {pid})"
            )),
            Launch::Shell { dir, integration } => log::info(format!(
                "{host}: terminal opened for the shell{}{} ({what} pid {pid})",
                dir.map(|d| format!(" in {d}")).unwrap_or_default(),
                if integration {
                    " with the shell integration"
                } else {
                    ""
                }
            )),
        }
        let screen = Arc::new(screen.master);
        let gone = Arc::new(Mutex::new(false));
        let reader = screen.clone();
        let flag = gone.clone();
        let h = host.to_string();
        thread::Builder::new()
            .name(format!("term-{host}"))
            .spawn(move || {
                let mut file = std::fs::File::from(reader.try_clone().expect("dup"));
                let mut buf = [0u8; 16384];
                loop {
                    match file.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => on_output(&buf[..n]),
                        Err(e) if e.raw_os_error() == Some(libc::EINTR) => continue,
                        // EIO: the slave side is closed, ssh is gone.
                        Err(_) => break,
                    }
                }
                // The slave side is closed, so the process is all but
                // gone: reaped under the lock `close` signals under.
                let code = loop {
                    {
                        let mut gone = flag.lock().unwrap_or_else(|e| e.into_inner());
                        let reaped = match child.try_wait() {
                            Ok(Some(s)) => Some(s.code().unwrap_or(-1)),
                            Ok(None) => None,
                            Err(_) => Some(-1),
                        };
                        if let Some(code) = reaped {
                            *gone = true;
                            break code;
                        }
                    }
                    thread::sleep(Duration::from_millis(20));
                };
                log::info(format!("{h}: terminal closed ({what} exited rc={code})"));
                on_exit(code);
            })
            .map_err(|e| e.to_string())?;
        Ok(Terminal {
            host: host.to_string(),
            pid,
            screen: Some(screen),
            control: None,
            channel: None,
            _asking: asking,
            gone,
        })
    }

    /// `open` where ssh is in this process: the program in a channel of
    /// the host's connection (see `channel`).
    #[allow(clippy::too_many_arguments)]
    fn on_channel(
        host: &str,
        launch: Launch<'_>,
        command: Option<String>,
        cols: u16,
        rows: u16,
        handler: Arc<dyn PromptHandler>,
        mut on_output: impl FnMut(&[u8]) + Send + 'static,
        on_exit: impl FnOnce(i32) + Send + 'static,
    ) -> Terminal {
        log::info(format!(
            "{host}: terminal opened for {} (in process)",
            match launch {
                Launch::Command(c) => format!("`{c}`"),
                Launch::Shell { .. } => "the shell".into(),
            }
        ));
        let chan = Chan::start(host, command, true, cols, rows, handler);
        let gone = Arc::new(Mutex::new(false));
        let flag = gone.clone();
        let reading = chan.clone();
        let h = host.to_string();
        let spawned = thread::Builder::new()
            .name(format!("term-{host}"))
            .spawn(move || {
                let mut r = reading.reader();
                let mut buf = [0u8; 16384];
                loop {
                    match r.read(&mut buf) {
                        Ok(0) | Err(_) => break,
                        Ok(n) => on_output(&buf[..n]),
                    }
                }
                let (code, why) = reading.finish();
                if let Some(why) = why {
                    on_output(format!("\x1b[31m{why}\x1b[0m\r\n").as_bytes());
                }
                *flag.lock().unwrap_or_else(|e| e.into_inner()) = true;
                log::info(format!("{h}: terminal closed (channel ended rc={code})"));
                on_exit(code);
            });
        if let Err(e) = spawned {
            log::error(format!("{host}: no thread for the terminal: {e}"));
            chan.close();
        }
        Terminal {
            host: host.to_string(),
            pid: 0,
            screen: None,
            control: None,
            channel: Some(chan),
            _asking: None,
            gone,
        }
    }

    /// Keys typed in the window.
    pub fn write(&self, bytes: &[u8]) -> std::io::Result<()> {
        if let Some(control) = &self.control {
            return kept::write(control, bytes);
        }
        if let Some(chan) = &self.channel {
            return chan.write(bytes);
        }
        let Some(screen) = &self.screen else {
            return Ok(());
        };
        let mut f = std::fs::File::from(screen.try_clone()?);
        f.write_all(bytes)
    }

    pub fn resize(&self, cols: u16, rows: u16) {
        if let Some(control) = &self.control {
            kept::resize(control, cols, rows);
            return;
        }
        if let Some(chan) = &self.channel {
            chan.resize(cols, rows);
            return;
        }
        let Some(screen) = &self.screen else {
            return;
        };
        let size = winsize(cols, rows);
        unsafe {
            // The screen first, so that when the SIGWINCH from the
            // controlling terminal arrives ssh already reads the new size.
            // A shell on this machine has the screen for both.
            libc::ioctl(screen.as_raw_fd(), libc::TIOCSWINSZ, &size);
            if let Some(asking) = &self._asking {
                libc::ioctl(asking.as_raw_fd(), libc::TIOCSWINSZ, &size);
            }
        }
    }

    pub fn is_running(&self) -> bool {
        !*self.gone.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// A kept shell: its session on the host, which `close` leaves.
    pub fn is_kept(&self) -> bool {
        self.control.is_some()
    }

    /// The tab is closed for good: a kept shell's session is ended (the
    /// client then exits by itself), any other terminal hung up on.
    pub fn end(&self) {
        match &self.control {
            Some(control) if kept::end(control) => {}
            _ => self.close(),
        }
    }

    /// What is to become of a kept shell's session, said to its tmux
    /// before the terminal is hung up on ([`Terminal::left`] says when
    /// that has been heard). False for any other terminal, or a session
    /// not there yet.
    pub fn leave(&self, how: kept::Leave) -> bool {
        self.control.as_ref().is_some_and(|c| kept::leave(c, how))
    }

    /// Nothing said to the session is on its way any more.
    pub fn left(&self) -> bool {
        !self.is_running() || self.control.as_ref().is_none_or(|c| kept::heard(c))
    }

    /// The command a kept shell started, kept with its session.
    pub fn note(&self, cmd: &str) {
        if let Some(c) = &self.control {
            kept::note(c, cmd);
        }
    }

    /// Hang up: what closing the window means. ssh exits, the reader
    /// thread reaps it and reports. A kept shell's session stays.
    pub fn close(&self) {
        if let Some(control) = &self.control {
            kept::hang_up(control);
        }
        if let Some(chan) = &self.channel {
            chan.close();
            return;
        }
        let gone = self.gone.lock().unwrap_or_else(|e| e.into_inner());
        if !*gone {
            unsafe { libc::kill(self.pid as i32, libc::SIGHUP) };
        }
    }
}

impl Drop for Terminal {
    fn drop(&mut self) {
        self.close();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The command as each login shell found here runs it, with a tmux
    /// that says `version` and prints its arguments.
    #[test]
    fn tmux_gets_links_from_3_2_on_through_any_login_shell() {
        let dir = std::env::temp_dir().join(format!("shellder-fake-tmux-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let fake = dir.join("tmux");
        std::fs::write(
            &fake,
            "#!/bin/sh\nif [ \"$1\" = -V ]; then [ -n \"$V\" ] && echo \"$V\"; exit 0; fi\n\
             for a; do printf '<%s>' \"$a\"; done\n",
        )
        .unwrap();
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&fake, std::fs::Permissions::from_mode(0o755)).unwrap();
        let path = format!(
            "{}:{}",
            dir.display(),
            std::env::var("PATH").unwrap_or_default()
        );
        // A session named `it's !here`, quoted as the page quotes it.
        let page = r"tmux attach-session -t '=it'\''s !here'";
        let c = tmux_with_links(page).unwrap();
        assert!(!c.contains('\n'));
        // One pair of single quotes, the login shell's, and no `!` for
        // csh to expand.
        assert_eq!(c.matches('\'').count(), 2);
        assert!(!c.contains('!'));
        let args = "<attach-session><-t><=it's !here>";
        let shells = [
            "/bin/sh",
            "/bin/bash",
            "/bin/zsh",
            "/bin/tcsh",
            "/usr/bin/fish",
            "/opt/homebrew/bin/fish",
        ];
        let mut ran = 0;
        for sh in shells.iter().filter(|s| std::path::Path::new(s).exists()) {
            ran += 1;
            for (version, links) in [
                ("tmux 1.8", false),
                ("tmux 2.7", false),
                ("tmux 3.0a", false),
                ("tmux 3.1", false),
                ("tmux 3.1c", false),
                ("tmux 3.2", true),
                ("tmux 3.3a", true),
                ("tmux 3.6", true),
                ("tmux 3.10", true),
                ("tmux next-3.7", true),
                ("tmux openbsd-7.6", true),
                ("tmux master", true),
            ] {
                let out = Command::new(sh)
                    .args(["-c", &c])
                    .env("PATH", &path)
                    .env("V", version)
                    .output()
                    .unwrap();
                let want = if links {
                    format!(
                        "<-T><hyperlinks>{args}<;><if><-F><#{{==:#{{allow-passthrough}},off}}>\
                         <set -gq allow-passthrough on>"
                    )
                } else {
                    args.to_string()
                };
                assert_eq!(
                    String::from_utf8_lossy(&out.stdout),
                    want,
                    "{sh}, {version}"
                );
            }
        }
        assert!(ran > 0);
        assert_eq!(tmux_with_links("screen -x 1234.pts-0"), None);
        assert_eq!(tmux_with_links("tmuxinator start"), None);
        std::fs::remove_dir_all(&dir).ok();
    }
}
