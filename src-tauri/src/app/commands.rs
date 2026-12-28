//! What the windows may ask of the app. Anything that may wait (ssh, the
//! keychain, a listing) is async so it runs off the main thread.

use std::sync::Arc;

use tauri::{AppHandle, State};

use super::files::{self, FileSort, Pane, ReplaceAnswer};
use super::model::{self, Model, PromptResponse, Snapshot};
#[cfg(desktop)]
use super::updater;
use super::{activity, notices, sound, terminals, windows};
use crate::core::config;
use crate::core::keychain::SecretKind;
use crate::core::reconnect;
use crate::core::ssh::{FileSource, IdleMode};
use crate::core::{forward, hostedit, keygen, monitor};

type M<'a> = State<'a, Arc<Model>>;

fn kind(k: &str) -> Result<SecretKind, String> {
    SecretKind::parse(k).ok_or_else(|| format!("unknown secret kind {k}"))
}

fn pane(p: &str) -> Result<Pane, String> {
    Pane::parse(p).ok_or_else(|| format!("unknown pane {p}"))
}

#[tauri::command]
pub async fn get_state(model: M<'_>) -> Result<Snapshot, String> {
    Ok(model.snapshot())
}

#[tauri::command]
pub async fn set_enabled(model: M<'_>, host: String, on: bool) -> Result<(), String> {
    model.set_enabled(&host, on);
    Ok(())
}

#[tauri::command]
pub async fn set_locked(model: M<'_>, host: String, on: bool) -> Result<(), String> {
    model.set_locked(&host, on);
    Ok(())
}

#[tauri::command]
pub async fn host_action(model: M<'_>, host: String, action: String) -> Result<(), String> {
    match action.as_str() {
        "connect" => model.connect(&host),
        "disconnect" => model.disconnect(&host),
        "reconnect" | "retry" | "takeover" => model.reconnect(&host),
        "close" => model.close_socket(&host),
        "connect-all" => model.connect_all(),
        "disconnect-all" => model.disconnect_all(),
        other => return Err(format!("unknown action {other}")),
    }
    Ok(())
}

#[tauri::command]
pub async fn set_idle_mode(model: M<'_>, host: String, mode: String) -> Result<(), String> {
    let m = IdleMode::parse(&mode).ok_or_else(|| format!("unknown mode {mode}"))?;
    model.set_idle_mode(&host, m);
    Ok(())
}

#[tauri::command]
pub async fn set_host_reconnect(
    model: M<'_>,
    host: String,
    rule: Option<reconnect::Partial>,
) -> Result<(), String> {
    model.set_host_reconnect(&host, rule);
    Ok(())
}

#[tauri::command]
pub async fn reload_config(model: M<'_>) -> Result<(), String> {
    model.reload_catalog(true);
    Ok(())
}

// MARK: the phone's hosts and keys

/// The ssh config's own block for a host (`core::hostedit`), for the
/// phone's form; none for a host it cannot change.
#[tauri::command]
pub async fn host_spec(host: String) -> Result<Option<hostedit::HostSpec>, String> {
    let text = hostedit::read(&config::get().ssh_config_file)?;
    Ok(hostedit::get_host(&text, &host))
}

/// The phone's form written into the ssh config: `old` the name the host
/// had, none for a new one. A name another host has is refused.
#[tauri::command]
pub async fn host_save(
    model: M<'_>,
    old: Option<String>,
    spec: hostedit::HostSpec,
) -> Result<(), String> {
    spec.check()?;
    let renamed = old.as_deref() != Some(spec.alias.as_str());
    if renamed && model.snapshot().hosts.iter().any(|h| h.alias == spec.alias) {
        return Err(format!("there is a host named {} already", spec.alias));
    }
    let path = config::get().ssh_config_file.clone();
    let text = hostedit::read(&path)?;
    hostedit::write(&path, &hostedit::set_host(&text, old.as_deref(), &spec))?;
    crate::core::log::info(format!("{}: written into the ssh config", spec.alias));
    model.reload_catalog(true);
    Ok(())
}

/// A host taken out of the ssh config, switched off first.
#[tauri::command]
pub async fn host_remove(model: M<'_>, host: String) -> Result<(), String> {
    model.set_locked(&host, false);
    model.set_enabled(&host, false);
    let path = config::get().ssh_config_file.clone();
    let text = hostedit::read(&path)?;
    hostedit::write(&path, &hostedit::remove_host(&text, &host))?;
    crate::core::log::info(format!("{host}: taken out of the ssh config"));
    model.reload_catalog(true);
    Ok(())
}

/// Lines of an ssh config pasted in or read from a file, merged into
/// the app's own (`hostedit::merge`: a block takes the place of the one
/// with the same `Host` line).
#[tauri::command]
pub async fn config_import(model: M<'_>, text: String) -> Result<(), String> {
    if text.len() > 1024 * 1024 || text.contains('\0') {
        return Err("this is no ssh config".into());
    }
    let path = config::get().ssh_config_file.clone();
    let now = hostedit::merge(&hostedit::read(&path)?, &text)?;
    hostedit::write(&path, &now)?;
    crate::core::log::info("ssh config lines imported");
    model.reload_catalog(true);
    Ok(())
}

/// The kept shells the phone's page knows of, the ones it shows and the
/// ones it does not, as it gave them (`phone.js`): kept in the state
/// directory, since a phone ends an app it put away without warning and
/// a web view's own storage may not have written its last change by
/// then.
fn kept_file() -> std::path::PathBuf {
    config::get().state_dir.join("kept-shells.json")
}

#[tauri::command]
pub async fn kept_list() -> serde_json::Value {
    std::fs::read_to_string(kept_file())
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .filter(serde_json::Value::is_array)
        .unwrap_or_else(|| serde_json::json!([]))
}

#[tauri::command]
pub async fn kept_save(list: serde_json::Value) -> Result<(), String> {
    if !list.is_array() {
        return Err("not a list".into());
    }
    let text = list.to_string();
    if text.len() > 256 * 1024 {
        return Err("too long a list".into());
    }
    config::ensure_dirs();
    let p = kept_file();
    let tmp = p.with_extension("json.new");
    std::fs::write(&tmp, text).map_err(|e| format!("{}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, &p).map_err(|e| format!("{}: {e}", p.display()))
}

#[tauri::command]
pub async fn keys_list() -> Vec<keygen::Key> {
    keygen::list()
}

#[tauri::command]
pub async fn key_generate(name: String) -> Result<keygen::Key, String> {
    keygen::generate(&name, "shellder")
}

#[tauri::command]
pub async fn key_import(name: String, text: String) -> Result<keygen::Key, String> {
    keygen::import(&name, &text)
}

#[tauri::command]
pub async fn key_remove(name: String) -> Result<(), String> {
    keygen::remove(&name)
}

/// Run `f` with the model on a thread that may wait: the keychain may
/// keep a call for as long as its dialog is up, and the async workers are
/// what every window's calls run on.
async fn blocking<R: Send + 'static>(
    model: &M<'_>,
    f: impl FnOnce(&Model) -> R + Send + 'static,
) -> Result<R, String> {
    let m = model.inner().clone();
    tauri::async_runtime::spawn_blocking(move || f(&m))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn set_secret(
    model: M<'_>,
    host: String,
    kind: String,
    value: String,
) -> Result<(), String> {
    let kind = self::kind(&kind)?;
    blocking(&model, move |m| m.set_secret(&host, kind, &value)).await?
}

#[tauri::command]
pub async fn remove_secret(model: M<'_>, host: String, kind: String) -> Result<(), String> {
    let kind = self::kind(&kind)?;
    blocking(&model, move |m| m.remove_secret(&host, kind)).await
}

#[tauri::command]
pub async fn remove_all_secrets(model: M<'_>, host: String) -> Result<(), String> {
    blocking(&model, move |m| {
        for k in SecretKind::ALL {
            if m.has_secret(&host, k) {
                m.remove_secret(&host, k);
            }
        }
    })
    .await
}

#[tauri::command]
pub async fn reveal_secret(
    model: M<'_>,
    host: String,
    kind: String,
) -> Result<Option<String>, String> {
    let kind = self::kind(&kind)?;
    blocking(&model, move |m| m.reveal_secret(&host, kind)).await
}

#[derive(serde::Serialize)]
pub struct TotpCode {
    code: String,
    remaining: u64,
}

#[tauri::command]
pub async fn totp_code(model: M<'_>, host: String) -> Result<Option<TotpCode>, String> {
    blocking(&model, move |m| {
        m.totp_code(&host)
            .map(|(code, remaining)| TotpCode { code, remaining })
    })
    .await
}

#[tauri::command]
pub async fn request_keychain_access(model: M<'_>) -> Result<(), String> {
    blocking(&model, |m| m.request_keychain_access()).await
}

#[tauri::command]
pub async fn answer_prompt(
    model: M<'_>,
    id: u64,
    answer: Option<String>,
    save: bool,
) -> Result<(), String> {
    model.answer_prompt(id, PromptResponse { answer, save });
    Ok(())
}

#[tauri::command]
pub async fn set_setting(
    model: M<'_>,
    key: String,
    value: serde_json::Value,
) -> Result<(), String> {
    model.set_setting(&key, value)
}

/// The log panel's lines: the last ones (`after` null), or those written
/// since the `offset` the last call gave.
#[tauri::command]
pub async fn log_tail(after: Option<u64>) -> Result<model::LogTail, String> {
    Ok(model::log_tail(after))
}

/// The page has drawn itself: the window, built hidden, may come on screen.
#[tauri::command]
pub async fn window_ready(app: AppHandle, window: tauri::Window) -> Result<(), String> {
    let label = window.label().to_string();
    let a = app.clone();
    let _ = app.run_on_main_thread(move || windows::page_ready(&a, &label));
    Ok(())
}

/// The host the Host Settings window was opened for, for its page to select when
/// it starts: once, none for a window opened for no host.
#[tauri::command]
pub fn host_to_show() -> Option<String> {
    windows::take_host_to_show()
}

/// *Open here* in the Files window: a task in a Console, with a shell in
/// this directory of `host`.
#[tauri::command]
pub async fn open_dir(app: AppHandle, host: String, path: String) -> Result<(), String> {
    let a = app.clone();
    let _ = app.run_on_main_thread(move || windows::open_dir(&a, &host, &path));
    Ok(())
}

/// The directories this Console was told to open (`open_dir`), each once:
/// asked by its page when it hears `open-dir` and when it has started.
#[tauri::command]
pub fn dirs_to_open(window: tauri::Window) -> Vec<windows::Dir> {
    windows::take_dirs(window.label())
}

/// The page the Settings window was opened for, asked by its page when
/// it starts: none when it was opened for no page in particular.
#[tauri::command]
pub fn settings_page() -> Option<String> {
    windows::take_settings_page()
}

#[tauri::command]
pub async fn open_window(
    app: AppHandle,
    which: String,
    host: Option<String>,
    fresh: Option<bool>,
    page: Option<String>,
) -> Result<(), String> {
    let a = app.clone();
    let _ = app.run_on_main_thread(move || match which.as_str() {
        // With a host: the Host Settings window on that host's page.
        "main" => match host {
            Some(h) => windows::show_host(&a, &h),
            None => windows::show_main(&a),
        },
        // The Console that is the app's front door.
        "home" => windows::show_home(&a),
        "settings" => windows::show_settings(&a, page.as_deref()),
        "files" => {
            if let Some(h) = host {
                windows::show_files(&a, &h)
            }
        }
        // `fresh`: another Console window on the host (⌘N), beside the
        // one it has.
        "console" => {
            if let Some(h) = host {
                if fresh.unwrap_or(false) {
                    windows::new_console(&a, &h)
                } else {
                    windows::show_console(&a, &h)
                }
            }
        }
        _ => {}
    });
    Ok(())
}

// MARK: console windows

/// What the host is doing right now: the page polls this while it is
/// open, naming the parts of the Status tab it shows (`monitor::PARTS`)
/// and the lists of the tabs it needs (`monitor::TAB_PARTS`); what is not
/// named is not read, which spares the host its commands.
#[tauri::command]
pub async fn console_snapshot(
    host: String,
    parts: Vec<String>,
) -> Result<monitor::Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || monitor::fetch(&host, &parts))
        .await
        .map_err(|e| e.to_string())?
}

/// A port forward on the host's master, from the Console's Ports tab:
/// `direction` is "local" (a port here reaches one on the host) or
/// "remote" (the other way); a port left out is picked, here a free one,
/// on the host one sshd allocates.
#[tauri::command]
pub async fn console_forward(
    host: String,
    direction: forward::Direction,
    local: Option<u16>,
    remote: Option<u16>,
) -> Result<forward::Forward, String> {
    tauri::async_runtime::spawn_blocking(move || {
        forward::establish(&host, direction, local, remote)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn console_cancel_forward(host: String, forward: forward::Forward) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || forward::cancel(&host, forward))
        .await
        .map_err(|e| e.to_string())?
}

/// The forwards still up on the host's master.
#[tauri::command]
pub async fn console_forwards(host: String) -> Result<Vec<forward::Forward>, String> {
    tauri::async_runtime::spawn_blocking(move || forward::active(&host))
        .await
        .map_err(|e| e.to_string())
}

/// What a command that failed on the host said, or its exit status when
/// it said nothing.
fn failure(said: String, status: i32) -> String {
    if said.is_empty() {
        format!("exited with status {status}")
    } else {
        said
    }
}

/// Give a tmux or screen session another name, through the master or the
/// session like the readings.
#[tauri::command]
pub async fn console_rename(
    host: String,
    kind: String,
    id: String,
    name: String,
) -> Result<(), String> {
    use crate::core::remotefs::{quote, remote};
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("A session needs a name.".into());
    }
    let command = match kind.as_str() {
        "tmux" => format!(
            "tmux rename-session -t {} {}",
            quote(&format!("={id}")),
            quote(&name)
        ),
        "screen" => format!("screen -S {} -X sessionname {}", quote(&id), quote(&name)),
        other => return Err(format!("cannot rename a {other} session")),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let out = remote::shell(&host, &command);
        if out.status != 0 {
            return Err(failure(out.text(), out.status));
        }
        crate::core::log::info(format!("{host}: {kind} session {id} renamed"));
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Scroll a tmux session's window by `lines` (up into its history when
/// more than nothing): its copy mode, which leaves by itself once scrolled
/// back to the bottom (`-e`). For a phone's finger on a session tab, where
/// tmux has the mouse off and no key of its own can be guessed.
#[tauri::command]
pub async fn console_scroll(host: String, id: String, lines: i32) -> Result<(), String> {
    use crate::core::remotefs::{quote, remote};
    if lines == 0 {
        return Ok(());
    }
    let target = quote(&format!("={id}:"));
    let n = lines.unsigned_abs().min(10_000);
    let command = if lines > 0 {
        format!("tmux copy-mode -e -t {target} \\; send-keys -t {target} -X -N {n} scroll-up")
    } else {
        // Not in copy mode: nothing below to go to.
        format!("tmux send-keys -t {target} -X -N {n} scroll-down 2>/dev/null; true")
    };
    tauri::async_runtime::spawn_blocking(move || {
        let out = remote::shell(&host, &command);
        if out.status != 0 {
            return Err(failure(out.text(), out.status));
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// End a tmux or screen session, and everything in it.
#[tauri::command]
pub async fn console_kill(host: String, kind: String, id: String) -> Result<(), String> {
    use crate::core::remotefs::{quote, remote};
    let command = match kind.as_str() {
        "tmux" => format!("tmux kill-session -t {}", quote(&format!("={id}"))),
        "screen" => format!("screen -S {} -X quit", quote(&id)),
        other => return Err(format!("cannot end a {other} session")),
    };
    tauri::async_runtime::spawn_blocking(move || {
        let out = remote::shell(&host, &command);
        if out.status != 0 {
            return Err(failure(out.text(), out.status));
        }
        crate::core::log::info(format!("{host}: {kind} session {id} ended"));
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// What something done on the host from the Status tab (a mount, a swap
/// file, a signal) came to.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    /// What the host said (udisks and diskutil say where a mount went).
    pub said: String,
    /// The host wanted a password for it and the user cancelled the
    /// question: nothing was done, and there is nothing to say.
    pub cancelled: bool,
}

/// Run `command` on the host, through the master or the session, where
/// nothing can stop for a password. A refusal a password would lift
/// (`monitor::wants_password`) is not an error: `asking`, the same
/// command for a terminal, runs on an ssh of its own with the app's
/// asking pty as its terminal (`ssh::run_on_terminal`), so that what the
/// host asks on it (sudo, polkit's text agent) is answered from the
/// vault or by the user in the prompt window, never in a tab. `what`
/// names it in the log, `about` in the window.
async fn run_or_ask(
    model: Arc<Model>,
    host: String,
    command: String,
    asking: String,
    what: String,
    about: String,
) -> Result<Outcome, String> {
    use crate::core::prompt::Origin;
    use crate::core::remotefs::remote;
    use crate::core::ssh;
    tauri::async_runtime::spawn_blocking(move || {
        let out = remote::shell(&host, &command);
        if out.status == 0 {
            crate::core::log::info(format!("{host}: {what}"));
            return Ok(Outcome {
                said: out.stdout.trim().to_string(),
                cancelled: false,
            });
        }
        let why = failure(out.text(), out.status);
        if !monitor::wants_password(&why) {
            return Err(why);
        }
        crate::core::log::info(format!(
            "{host}: {what} wants a password, running it on a terminal of its own: {why}"
        ));
        let prompts = model::ActionPrompts::new(model, about);
        let out = ssh::run_on_terminal(&host, &asking, Origin::Action, prompts.clone());
        if prompts.cancelled() {
            crate::core::log::info(format!("{host}: {what} cancelled by the user"));
            return Ok(Outcome {
                said: String::new(),
                cancelled: true,
            });
        }
        // polkit's text agent frames its question in `==== … ====` lines.
        let said: String = out
            .stdout
            .lines()
            .map(str::trim)
            .filter(|l| !l.is_empty() && !l.starts_with("===="))
            .collect::<Vec<_>>()
            .join("\n");
        if out.status != 0 {
            let why = format!("{}\n{said}", out.stderr).trim().to_string();
            return Err(failure(why, out.status));
        }
        crate::core::log::info(format!("{host}: {what}"));
        Ok(Outcome {
            said,
            cancelled: false,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Mount or unmount a removable volume, or eject its drive, from the
/// Console's Disks card; `device` is a `/dev` path the readings named.
#[tauri::command]
pub async fn console_disk(
    model: M<'_>,
    host: String,
    action: String,
    device: String,
) -> Result<Outcome, String> {
    let command = monitor::disk_command(&action, &device, false)?;
    let asking = monitor::disk_command(&action, &device, true)?;
    let about = match action.as_str() {
        "unmount" => format!("umount {device}"),
        _ => format!("{action} {device}"),
    };
    run_or_ask(
        model.inner().clone(),
        host,
        command,
        asking,
        format!("{action} {device}"),
        about,
    )
    .await
}

/// Add a swap file of `size` MB on the host, until its next boot
/// (`action` `add`), or remove one the Console made (`remove`), from the
/// Swap gauge of the Status tab.
#[tauri::command]
pub async fn console_swap(
    model: M<'_>,
    host: String,
    action: String,
    path: String,
    size: u32,
) -> Result<Outcome, String> {
    let command = monitor::swap_command(&action, &path, size, false)?;
    let asking = monitor::swap_command(&action, &path, size, true)?;
    let (what, about) = match action.as_str() {
        "add" => (
            format!("swap file {path} of {size} MB added"),
            format!("swapon {path}"),
        ),
        _ => (
            format!("swap file {path} removed"),
            format!("swapoff {path}"),
        ),
    };
    run_or_ask(model.inner().clone(), host, command, asking, what, about).await
}

/// Send `signal` (TERM, KILL, INT, HUP, STOP, CONT) to the process `pid`
/// on the host, from the process table of the Status tab: as this
/// account, or through sudo for another user's process.
#[tauri::command]
pub async fn console_signal(
    model: M<'_>,
    host: String,
    pid: u32,
    signal: String,
) -> Result<Outcome, String> {
    let command = monitor::signal_command(pid, &signal, false)?;
    let asking = monitor::signal_command(pid, &signal, true)?;
    run_or_ask(
        model.inner().clone(),
        host,
        command,
        asking,
        format!("SIG{signal} sent to {pid}"),
        format!("kill -{signal} {pid}"),
    )
    .await
}

/// The process tree of the window's active tab, for the Status tab's
/// Processes card: `kind` and `name` are the tab's (a tmux or screen
/// session, a container), anything else roots at the ssh logins of this
/// account (`monitor::TreeRoot`).
#[tauri::command]
pub async fn console_tree(
    host: String,
    kind: String,
    name: String,
) -> Result<monitor::Tree, String> {
    let root = monitor::TreeRoot::new(&kind, &name);
    tauri::async_runtime::spawn_blocking(move || monitor::tree(&host, &root))
        .await
        .map_err(|e| e.to_string())?
}

/// The page has measured its terminal: run `command` on the host in it
/// (a `tmux attach`), or the login shell without one.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn term_open(
    app: AppHandle,
    window: tauri::Window,
    model: M<'_>,
    host: String,
    command: Option<String>,
    dir: Option<String>,
    keep: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<u64, String> {
    let label = window.label().to_string();
    let m = model.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        terminals::open(
            &app,
            &m,
            &label,
            &host,
            command.as_deref(),
            dir.as_deref(),
            keep.as_deref(),
            cols,
            rows,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The picture on the clipboard, for a terminal on `host` to be given by
/// its path (`core::paste`): written here for this machine, copied to
/// the host otherwise. None when the clipboard holds no picture.
#[tauri::command]
pub async fn paste_image(app: AppHandle, host: String) -> Result<Option<String>, String> {
    use tauri_plugin_clipboard_manager::ClipboardExt;
    tauri::async_runtime::spawn_blocking(move || {
        let Ok(image) = app.clipboard().read_image() else {
            return Ok(None);
        };
        let file = crate::core::paste::png(image.rgba(), image.width(), image.height())?;
        crate::core::paste::place(&host, &file).map(Some)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// This Shellder's name among the clients that open a machine's tasks
/// (`core::tasks`); a window adds its own.
#[tauri::command]
pub fn tasks_client() -> String {
    crate::core::tasks::client()
}

async fn aside<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

/// The tasks `host` keeps, in this machine's names for their hosts.
#[tauri::command]
pub async fn tasks_list(host: String) -> Result<Vec<crate::core::tasks::Task>, String> {
    aside(move || crate::core::tasks::list(&host)).await
}

/// Write a task the client `by` has open; `new` is one its machine has
/// not seen.
#[tauri::command]
pub async fn task_write(
    host: String,
    by: String,
    new: bool,
    task: serde_json::Value,
) -> Result<crate::core::tasks::Written, String> {
    aside(move || crate::core::tasks::write(&host, &by, new, &task)).await
}

/// Open a task: `by` has it from now on. None for one that was ended.
#[tauri::command]
pub async fn task_take(
    host: String,
    by: String,
    id: String,
) -> Result<Option<crate::core::tasks::Task>, String> {
    aside(move || crate::core::tasks::take(&host, &by, &id)).await
}

#[tauri::command]
pub async fn task_end(host: String, id: String) -> Result<(), String> {
    aside(move || crate::core::tasks::end(&host, &id)).await
}

/// The hosts the ssh config of `via` names (`core::hops`).
#[tauri::command]
pub async fn hop_names(via: String) -> Result<Vec<String>, String> {
    aside(move || crate::core::hops::names(&via)).await
}

/// A host reached through another made ready for what is opened on it
/// next (`Model::reach`); nothing to do for any other.
#[tauri::command]
pub async fn hop_ready(model: M<'_>, host: String) -> Result<(), String> {
    let m = model.inner().clone();
    aside(move || m.reach(&host)).await
}

/// A notification from a Console page: a long command done, a bell, a
/// program's own (OSC 9, OSC 777, OSC 99) in a window that is not in
/// front. `tab` is the page's own number for the tab, which a click on the
/// notification brings up (`notices`); `quiet` is a kind of news the
/// settings have told without the notifications' sound.
#[tauri::command]
pub async fn notify(
    app: AppHandle,
    window: tauri::WebviewWindow,
    title: String,
    body: String,
    tab: Option<u64>,
    quiet: Option<bool>,
) -> Result<(), String> {
    // macOS delivers a notification only for a process inside an .app
    // bundle; a `cargo tauri dev` binary posts one that is never shown,
    // and the plugin reports no error. Said once in the log instead.
    #[cfg(target_os = "macos")]
    {
        use std::sync::Once;
        static SAID: Once = Once::new();
        let bundled = std::env::current_exe()
            .map(|p| p.to_string_lossy().contains(".app/Contents/MacOS/"))
            .unwrap_or(true);
        if !bundled {
            SAID.call_once(|| {
                crate::core::log::warn(format!(
                    "notification not shown ({title}): this process is not in an .app bundle, macOS shows none for it; run the built app"
                ))
            });
            return Err("not in an app bundle".into());
        }
    }
    let r = notices::show(
        &app,
        window.label(),
        tab,
        &title,
        &body,
        quiet.unwrap_or(false),
    );
    if let Err(e) = &r {
        crate::core::log::warn(format!("notification not shown ({title}): {e}"));
    }
    r
}

/// The tab `tab` of the calling window was looked at, or closed: its
/// notifications are taken away.
#[tauri::command]
pub async fn notices_seen(app: AppHandle, window: tauri::WebviewWindow, tab: u64) {
    notices::seen(&app, window.label(), tab);
}

/// What the calling window's tabs are doing, as its page has it now
/// (`activity`): every window is told of the one list when it changed.
#[tauri::command]
pub async fn activity_report(
    app: AppHandle,
    window: tauri::WebviewWindow,
    entries: Vec<activity::Entry>,
) {
    activity::report(&app, window.label(), entries);
}

/// The tabs of every window, for a page that has just opened: it is sent
/// the list (`activity`) only when it changes.
#[tauri::command]
pub async fn activity_list() -> Vec<activity::Item> {
    activity::items()
}

/// The tab `tab` of the window `target` brought up, from a row of the
/// Activity list in another window. False when that window is gone.
#[tauri::command]
pub async fn activity_go(app: AppHandle, target: String, tab: u64) -> bool {
    activity::go(&app, &target, tab)
}

/// Something done to the tab `tab` of the window `target` from a row of
/// the Activity panel in another window (`activity::act`): its ready
/// bell switched, the tab marked unread or seen, the tab closed.
#[tauri::command]
pub async fn activity_act(app: AppHandle, target: String, tab: u64, action: String) -> bool {
    activity::act(&app, &target, tab, &action)
}

/// To the next tab that waits for the user, in any window, from the tab
/// `tab` that is up in the calling one. False when none waits.
#[tauri::command]
pub async fn activity_next(app: AppHandle, window: tauri::WebviewWindow, tab: Option<u64>) -> bool {
    activity::go_next(&app, tab.map(|t| (window.label(), t)))
}

/// A sound played (`sound::play`): the bell's, or one tried in the
/// Console's settings; none is the system's alert sound. Not async:
/// AppKit and GTK want it on the main thread, where such a command runs.
#[tauri::command]
pub fn play_sound(sound: Option<String>) {
    sound::play(sound.as_deref().unwrap_or(""));
}

/// The system's sounds, for the Console settings' lists.
#[tauri::command]
pub async fn system_sounds() -> Vec<sound::Sound> {
    sound::sounds()
}

/// A theme file of the user's: its name (the file's) and its text, in
/// Ghostty's theme format (`background = …`, `palette = N=#…`), parsed by
/// the page (ui/themes.js).
#[derive(Clone, serde::Serialize)]
pub struct ThemeFile {
    pub name: String,
    pub text: String,
}

fn themes_path() -> std::path::PathBuf {
    crate::core::config::get().state_dir.join("themes")
}

/// The theme files in the state directory's `themes`, by name.
#[tauri::command]
pub async fn terminal_themes() -> Result<Vec<ThemeFile>, String> {
    let mut out = Vec::new();
    let Ok(rd) = std::fs::read_dir(themes_path()) else {
        return Ok(out);
    };
    for e in rd.flatten() {
        let p = e.path();
        if !p.is_file() {
            continue;
        }
        let Some(name) = p.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }
        if let Ok(text) = std::fs::read_to_string(&p) {
            if text.len() <= 64 * 1024 {
                out.push(ThemeFile {
                    name: name.to_string(),
                    text,
                });
            }
        }
    }
    out.sort_by_key(|a| a.name.to_lowercase());
    Ok(out)
}

/// The fonts on this machine and the terminals' default among them
/// (`core::fonts`), for the Terminal page's font picker: read off the
/// main thread, since every font file is opened for its name.
#[tauri::command]
pub async fn system_fonts() -> Result<crate::core::fonts::Fonts, String> {
    tauri::async_runtime::spawn_blocking(crate::core::fonts::fonts)
        .await
        .map_err(|e| e.to_string())
}

/// A theme file's name as the page gives it: a file name and nothing
/// else (no path, not hidden, not too long).
fn theme_file(name: &str) -> Result<std::path::PathBuf, String> {
    if name.is_empty()
        || name.len() > 120
        || name.starts_with('.')
        || name.contains(['/', '\\', '\0'])
    {
        return Err(format!("not a theme file name: {name:?}"));
    }
    Ok(themes_path().join(name))
}

/// Tell every window the theme files changed, so the Consoles read
/// them again and the settings window redraws its list.
fn themes_changed(app: &AppHandle) {
    use tauri::Emitter;
    let _ = app.emit("themes-changed", ());
}

/// Write a theme file (a colour changed in the settings window, a copy
/// of a palette made there), making the folder when needed.
#[tauri::command]
pub async fn theme_write(app: AppHandle, name: String, text: String) -> Result<(), String> {
    if text.len() > 64 * 1024 {
        return Err("theme file too long".into());
    }
    let p = theme_file(&name)?;
    crate::core::config::ensure_dirs();
    std::fs::create_dir_all(themes_path())
        .map_err(|e| format!("{}: {e}", themes_path().display()))?;
    std::fs::write(&p, text).map_err(|e| format!("{}: {e}", p.display()))?;
    themes_changed(&app);
    Ok(())
}

/// Rename a theme file; a name taken is refused.
#[tauri::command]
pub async fn theme_rename(app: AppHandle, name: String, to: String) -> Result<(), String> {
    let from = theme_file(&name)?;
    let dest = theme_file(&to)?;
    if dest.exists() {
        return Err(format!("there is a theme file named {to} already"));
    }
    std::fs::rename(&from, &dest).map_err(|e| format!("{}: {e}", from.display()))?;
    themes_changed(&app);
    Ok(())
}

/// Delete a theme file.
#[tauri::command]
pub async fn theme_delete(app: AppHandle, name: String) -> Result<(), String> {
    let p = theme_file(&name)?;
    std::fs::remove_file(&p).map_err(|e| format!("{}: {e}", p.display()))?;
    themes_changed(&app);
    Ok(())
}

/// The themes directory, made if it is not there, for the button that
/// opens it.
#[tauri::command]
pub async fn themes_dir() -> Result<String, String> {
    crate::core::config::ensure_dirs();
    let p = themes_path();
    std::fs::create_dir_all(&p).map_err(|e| format!("{}: {e}", p.display()))?;
    Ok(crate::core::config::path_str(&p))
}

/// Whether `path` is there on `source` (a host, or this machine): a path
/// clicked in a terminal is looked for on the terminal's host first,
/// then here (ssh's own messages name this machine's files).
#[tauri::command]
pub async fn files_exists(source: FileSource, path: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::core::remotefs::fs::exists(&source, &path).unwrap_or(false)
    })
    .await
    .map_err(|e| e.to_string())
}

/// A file's version, for a preview that follows the file: a text that
/// changes when the file does, and its size. None when it is gone or
/// could not be asked about.
#[derive(serde::Serialize)]
pub struct FileStamp {
    stamp: String,
    size: i64,
}

#[tauri::command]
pub async fn files_stamp(source: FileSource, path: String) -> Result<Option<FileStamp>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::core::remotefs::fs::stamp(&source, &path)
            .map(|(stamp, size)| FileStamp { stamp, size })
    })
    .await
    .map_err(|e| e.to_string())
}

/// A Console window's immersive mode (⌘⇧I): the page hides its bars
/// and column; the window loses its title bar and its buttons too (on
/// macOS, where it had them over the page), and gets them back.
#[tauri::command]
pub async fn console_immersive(window: tauri::WebviewWindow, on: bool) -> Result<(), String> {
    let w = window.clone();
    let _ = window.run_on_main_thread(move || windows::set_immersive(&w, on));
    Ok(())
}

/// The window to a half or a quarter of its screen, or the whole of it
/// (the snap-* keys): `h` 'left' or 'right', `v` 'top' or 'bottom',
/// 'full' for the whole axis; an axis not given keeps the half the
/// window is in now, so left then up is the top left quarter.
#[tauri::command]
pub async fn window_snap(
    window: tauri::WebviewWindow,
    h: Option<String>,
    v: Option<String>,
) -> Result<(), String> {
    let w = window.clone();
    let _ = window.run_on_main_thread(move || windows::snap(&w, h.as_deref(), v.as_deref()));
    Ok(())
}

/// The window to the screen before (`step` -1) or after (1) its own,
/// where it was there (the screen-* keys).
#[tauri::command]
pub async fn window_screen(window: tauri::WebviewWindow, step: i32) -> Result<(), String> {
    let w = window.clone();
    let _ = window.run_on_main_thread(move || windows::to_screen(&w, step));
    Ok(())
}

/// The quick terminal's page puts the window away (Esc at the prompt).
#[tauri::command]
pub async fn quick_hide(app: AppHandle) -> Result<(), String> {
    let a = app.clone();
    let _ = app.run_on_main_thread(move || windows::hide_quick(&a));
    Ok(())
}

/// Hang up on the tab's terminal: it was closed (a tmux client detaches,
/// the session lives on).
#[tauri::command]
pub async fn term_close(id: u64, leave: Option<bool>) -> Result<(), String> {
    terminals::close(id, leave.unwrap_or(false));
    Ok(())
}

/// The user is done with what the kept shell in this terminal showed, or
/// not (any more).
#[tauri::command]
pub async fn term_handled(id: u64, on: bool) -> Result<(), String> {
    terminals::handled(id, on);
    Ok(())
}

/// The command the kept shell in this terminal started.
#[tauri::command]
pub async fn kept_note(id: u64, cmd: String) -> Result<(), String> {
    terminals::note(id, &cmd);
    Ok(())
}

/// The kept shells this window's tabs are on, connected or not.
#[tauri::command]
pub async fn kept_holds(
    window: tauri::Window,
    names: std::collections::HashSet<String>,
) -> Result<(), String> {
    terminals::holds(window.label(), names);
    Ok(())
}

/// The kept shells on the host that no tab of this app is on, whichever
/// Shellder began them (`term::kept`); the idle ones over the number
/// Settings keep are ended first.
#[tauri::command]
pub async fn kept_shells(host: String) -> Result<Vec<crate::core::term::kept::Row>, String> {
    use crate::core::remotefs::remote;
    use crate::core::term::kept;
    tauri::async_runtime::spawn_blocking(move || {
        let out = remote::shell_within(&host, &kept::list_command(), config::READING_DEADLINE);
        if out.status != 0 {
            return Err(failure(out.text(), out.status));
        }
        let mut rows = kept::rows(&out.stdout);
        let limit = crate::core::prefs::load().keep_limit() as usize;
        let over = kept::surplus(&rows, limit, &terminals::is_held);
        if !over.is_empty() {
            crate::core::log::info(format!(
                "{host}: idle kept shells over {limit} ended: {}",
                over.join(", ")
            ));
            remote::shell_within(
                &host,
                &kept::end_surplus_command(&over),
                config::READING_DEADLINE,
            );
        }
        rows.retain(|r| !over.contains(&r.name) && !terminals::is_held(&r.name));
        Ok(rows)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// End a kept shell that no tab shows (`term::kept`): one left on its
/// host. Gone already is no error.
#[tauri::command]
pub async fn kept_end(host: String, name: String) -> Result<(), String> {
    use crate::core::remotefs::remote;
    use crate::core::term::kept;
    if !kept::valid_name(&name) {
        return Err("this is no name for a shell".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let out = remote::shell(&host, &kept::end_command(&name));
        if out.status != 0 {
            return Err(failure(out.text(), out.status));
        }
        crate::core::log::info(format!("{host}: the kept shell {name} ended"));
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The Console page starts: whatever an earlier page of this window
/// opened (one reloaded under it) is hung up before this one opens its
/// tabs, so the window never holds two pages' terminals.
#[tauri::command]
pub async fn term_reset(window: tauri::Window) -> Result<(), String> {
    terminals::reset_window(window.label());
    Ok(())
}

/// The page parsed `bytes` of the terminal's output: its reader, which
/// waits while too much is out, may hand on more (`terminals::Flow`).
#[tauri::command]
pub async fn term_ack(id: u64, bytes: usize) -> Result<(), String> {
    terminals::ack(id, bytes);
    Ok(())
}

/// The page came on screen (`held`) or left it: a window put away
/// parses late, and its terminals are not held to that.
#[tauri::command]
pub async fn term_hold(window: tauri::Window, held: bool) -> Result<(), String> {
    terminals::hold(window.label(), held);
    Ok(())
}

/// Keys typed in the tab, as the terminal encodes them: queued for the
/// terminal's own writer, so a program that does not read them holds up
/// nothing else.
#[tauri::command]
pub async fn term_write(id: u64, data: String) -> Result<(), String> {
    terminals::write(id, data.as_bytes())
}

/// The shell in the tab asked for a password and the user took the
/// offer to type the stored one (read from the keychain, which may wait).
#[tauri::command]
pub async fn term_type_password(id: u64) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || terminals::type_password(id))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn term_resize(id: u64, cols: u16, rows: u16) -> Result<(), String> {
    terminals::resize(id, cols, rows);
    Ok(())
}

/// Open the ssh config, the log, or any file in the application the
/// system has for it. A file with no extension (the ssh config) goes to
/// the text editor; one that is missing is created first, empty and private.
#[tauri::command]
pub async fn open_path(app: AppHandle, path: String, editor: bool) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    if editor && !std::path::Path::new(&path).exists() {
        let _ = std::fs::write(&path, "");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600));
        }
    }
    #[cfg(target_os = "macos")]
    if editor {
        // `open -t` picks the application the user chose for plain text,
        // whatever the file's (missing) extension says.
        return std::process::Command::new("/usr/bin/open")
            .arg("-t")
            .arg(&path)
            .status()
            .map(|_| ())
            .map_err(|e| e.to_string());
    }
    app.opener()
        .open_path(path, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn open_url(app: AppHandle, url: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

/// An interactive `ssh <alias>` in the user's terminal, through the
/// `ssh://` URL handler (Terminal unless another application claims it).
#[tauri::command]
pub async fn open_shell(app: AppHandle, host: String) -> Result<(), String> {
    windows::open_in_terminal_app(&app, &host)
}

#[tauri::command]
pub async fn check_update(app: AppHandle, model: M<'_>) -> Result<(), String> {
    #[cfg(desktop)]
    updater::check(&app, &model, true);
    #[cfg(mobile)]
    let _ = (app, model);
    Ok(())
}

#[tauri::command]
pub async fn install_update(app: AppHandle, model: M<'_>) -> Result<(), String> {
    #[cfg(desktop)]
    updater::install(&app, &model);
    #[cfg(mobile)]
    let _ = (app, model);
    Ok(())
}

#[tauri::command]
/// Start a fresh copy once this one has quit. On macOS the bundle is
/// opened through LaunchServices only after this pid is gone, with the
/// SHELLDER_* hooks carried over so a test copy comes back as a test
/// copy; elsewhere Tauri's own restart does.
pub async fn relaunch(app: AppHandle, model: M<'_>) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let exe = &config::get().self_path;
        let bundle = exe
            .parent()
            .and_then(|p| p.parent())
            .and_then(|p| p.parent())
            .filter(|b| b.extension().map(|e| e == "app").unwrap_or(false));
        if let Some(bundle) = bundle {
            let mut script = format!(
                "while kill -0 {} 2>/dev/null; do sleep 0.2; done; exec /usr/bin/open -n",
                std::process::id()
            );
            for (k, v) in std::env::vars().filter(|(k, _)| k.starts_with("SHELLDER_")) {
                script.push_str(&format!(" --env '{k}={}'", v.replace('\'', "'\\''")));
            }
            script.push_str(" \"$0\"");
            std::process::Command::new("/bin/sh")
                .arg("-c")
                .arg(script)
                .arg(bundle)
                .stdin(std::process::Stdio::null())
                .stdout(std::process::Stdio::null())
                .stderr(std::process::Stdio::null())
                .spawn()
                .map_err(|e| e.to_string())?;
            crate::core::log::info("relaunch requested");
            windows::quit(&model, &app);
            return Ok(());
        }
    }
    model.shutdown();
    super::restart(&app)
}

#[tauri::command]
pub async fn quit(app: AppHandle, model: M<'_>) -> Result<(), String> {
    windows::quit(&model, &app);
    Ok(())
}

#[tauri::command]
pub async fn abbreviate_home(path: String) -> Result<String, String> {
    Ok(config::abbreviate_home(&path))
}

// MARK: Files windows

/// A Files window or a Console's Files panel (`tab`) opens, each with
/// panes of its own in the host's model: given the host list now, as the
/// list is handed on only when it changes.
#[tauri::command]
pub async fn files_open(
    app: AppHandle,
    model: M<'_>,
    host: String,
    tab: Option<bool>,
) -> Result<files::FilesSnapshot, String> {
    let m = files::for_host(&host);
    m.set_hosts(model.host_aliases());
    m.start(&app, tab.unwrap_or(false));
    Ok(m.snapshot())
}

#[tauri::command]
pub async fn files_state(host: String) -> Result<files::FilesSnapshot, String> {
    Ok(files::for_host(&host).snapshot())
}

#[tauri::command]
pub async fn files_set_source(
    host: String,
    pane: String,
    source: FileSource,
) -> Result<(), String> {
    files::for_host(&host).set_source(self::pane(&pane)?, source);
    Ok(())
}

#[tauri::command]
pub async fn files_set_root(host: String, pane: String, path: String) -> Result<(), String> {
    files::for_host(&host).set_root(self::pane(&pane)?, &path, true);
    Ok(())
}

/// The folders in `path`, on what `pane` shows, or on `source` when it is
/// given: the session dialog's picker lists the host it is for, which no
/// pane may be showing.
#[tauri::command]
pub async fn files_subdirectories(
    host: String,
    pane: String,
    path: String,
    source: Option<FileSource>,
) -> Result<Vec<files::Shortcut>, String> {
    let p = self::pane(&pane)?;
    tauri::async_runtime::spawn_blocking(move || {
        files::for_host(&host).subdirectories(p, source, &path)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The folders and the files in `path`, as `files_subdirectories` gives
/// the folders: what a Targets card's picker lists.
#[tauri::command]
pub async fn files_entries(
    host: String,
    pane: String,
    path: String,
    source: Option<FileSource>,
) -> Result<Vec<crate::core::remotefs::FileItem>, String> {
    let p = self::pane(&pane)?;
    tauri::async_runtime::spawn_blocking(move || files::for_host(&host).entries(p, source, &path))
        .await
        .map_err(|e| e.to_string())?
}

/// The home directory of a side, where a folder picker for it starts.
#[tauri::command]
pub async fn files_home(source: FileSource) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::core::remotefs::fs::home(&source).map_err(|e| e.0)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn files_nav(
    host: String,
    pane: String,
    action: String,
    path: Option<String>,
) -> Result<(), String> {
    let m = files::for_host(&host);
    let p = self::pane(&pane)?;
    match action.as_str() {
        "back" => m.back(p),
        "up" => m.up(p),
        "reload" => m.reload(p),
        "toggle-hidden" => m.toggle_hidden(p),
        "toggle" => m.toggle(p, path.as_deref().unwrap_or("")),
        "expand" => m.expand(p, path.as_deref().unwrap_or("")),
        "collapse" => m.collapse(p, path.as_deref().unwrap_or("")),
        "collapse-all" => m.collapse_all(p, path.as_deref().unwrap_or("")),
        other => return Err(format!("unknown action {other}")),
    }
    Ok(())
}

#[tauri::command]
pub async fn files_set_sort(host: String, pane: String, sort: FileSort) -> Result<(), String> {
    files::for_host(&host).set_sort(self::pane(&pane)?, sort);
    Ok(())
}

#[tauri::command]
pub async fn files_select(host: String, pane: String, paths: Vec<String>) -> Result<(), String> {
    files::for_host(&host).set_selected(self::pane(&pane)?, paths);
    Ok(())
}

#[tauri::command]
pub async fn files_target(host: String, pane: String) -> Result<String, String> {
    Ok(files::for_host(&host).target(self::pane(&pane)?))
}

#[tauri::command]
pub async fn files_create(
    host: String,
    pane: String,
    name: String,
    directory: bool,
) -> Result<(), String> {
    files::for_host(&host).create(self::pane(&pane)?, &name, directory);
    Ok(())
}

#[tauri::command]
pub async fn files_delete(host: String, pane: String, paths: Vec<String>) -> Result<(), String> {
    files::for_host(&host).delete(self::pane(&pane)?, paths);
    Ok(())
}

#[tauri::command]
pub async fn files_rename(
    host: String,
    pane: String,
    path: String,
    name: String,
) -> Result<(), String> {
    files::for_host(&host).rename(self::pane(&pane)?, &path, &name);
    Ok(())
}

#[derive(serde::Deserialize)]
pub struct Dragged {
    source: FileSource,
    path: String,
}

/// Rows dragged from one pane and dropped on a row (or the empty space)
/// of the other.
#[tauri::command]
pub async fn files_drop(
    host: String,
    pane: String,
    dragged: Vec<Dragged>,
    onto: Option<String>,
) -> Result<bool, String> {
    let m = files::for_host(&host);
    let p = self::pane(&pane)?;
    let directory = match onto {
        Some(path) => m.destination(p, &path),
        None => m.root(p),
    };
    Ok(m.accept(
        dragged.into_iter().map(|d| (d.source, d.path)).collect(),
        &directory,
        p,
    ))
}

/// Files dragged in from the desktop.
#[tauri::command]
pub async fn files_drop_local(
    host: String,
    pane: String,
    paths: Vec<String>,
    onto: Option<String>,
) -> Result<bool, String> {
    let m = files::for_host(&host);
    let p = self::pane(&pane)?;
    let directory = match onto {
        Some(path) => m.destination(p, &path),
        None => m.root(p),
    };
    Ok(m.accept_local_files(paths, &directory, p))
}

/// The Console's *Upload here…*: files picked on this machine go into
/// `folder` on the host, which the page names itself, whatever a pane
/// shows by the time they are picked.
#[tauri::command]
pub async fn files_upload(
    host: String,
    paths: Vec<String>,
    folder: String,
) -> Result<bool, String> {
    let m = files::for_host(&host);
    Ok(m.copy(FileSource::Local, paths, m.host_source(), &folder))
}

/// The Console's *Download…*: `paths` on the host go into `folder` on
/// this machine. No pane is pointed at the folder for it.
#[tauri::command]
pub async fn files_download(
    host: String,
    paths: Vec<String>,
    folder: String,
) -> Result<bool, String> {
    let m = files::for_host(&host);
    Ok(m.copy(m.host_source(), paths, FileSource::Local, &folder))
}

/// The folder a Console's Files tab shows, shown by the host's Files
/// window too, which the page opens next.
#[tauri::command]
pub async fn files_show_in_window(host: String, path: String) -> Result<(), String> {
    files::for_host(&host).show_in_window(&path);
    Ok(())
}

/// The start of a file, for the Console's preview tab: up to `limit + 1`
/// bytes of a file on a host (through its master or its session, like a
/// listing) or on this machine, as they are (the page gets an
/// ArrayBuffer). One more than asked tells the page the file goes on.
#[tauri::command]
pub async fn files_read(
    source: FileSource,
    path: String,
    limit: usize,
) -> Result<tauri::ipc::Response, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let (data, _) = crate::core::remotefs::fs::read(&source, &path, limit + 1)
            .map_err(|e| e.to_string())?;
        Ok(tauri::ipc::Response::new(data))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// A folder's files, for the phone's list, which keeps no model of its
/// own: `path` none is the home folder. The folder's path comes back
/// with them, the home's when that was asked for.
#[derive(serde::Serialize)]
pub struct Listing {
    path: String,
    items: Vec<crate::core::remotefs::FileItem>,
}

#[tauri::command]
pub async fn files_list(source: FileSource, path: Option<String>) -> Result<Listing, String> {
    use crate::core::remotefs::fs;
    tauri::async_runtime::spawn_blocking(move || {
        let path = match path {
            Some(p) => p,
            None => fs::home(&source).map_err(|e| e.to_string())?,
        };
        let mut items = fs::list(&source, &path).map_err(|e| e.to_string())?;
        items.sort_by(|a, b| {
            b.is_dir
                .cmp(&a.is_dir)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(Listing { path, items })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn files_copy_selection(host: String, pane: String) -> Result<(), String> {
    files::for_host(&host).copy_selection(self::pane(&pane)?);
    Ok(())
}

#[tauri::command]
pub async fn files_transfer(
    host: String,
    action: String,
    id: Option<u64>,
    answer: Option<ReplaceAnswer>,
    on: Option<bool>,
) -> Result<(), String> {
    let m = files::for_host(&host);
    match action.as_str() {
        "cancel" => m.cancel(),
        "cancel-waiting" => {
            if let Some(id) = id {
                m.cancel_waiting(id)
            }
        }
        "cancel-all-waiting" => m.cancel_all_waiting(),
        "clear" => m.clear_history(),
        "retry" => {
            if let Some(id) = id {
                m.retry(id)
            }
        }
        "answer" => {
            if let (Some(id), Some(a)) = (id, answer) {
                m.answer_replace(id, a)
            }
        }
        "history" => m.set_show_history(on.unwrap_or(true)),
        other => return Err(format!("unknown action {other}")),
    }
    Ok(())
}

/// The Console's Diff panel: the git tree `dir` is in, on the host.
#[tauri::command]
pub async fn git_status(host: String, dir: String) -> Result<crate::core::git::Status, String> {
    tauri::async_runtime::spawn_blocking(move || crate::core::git::status(&host, &dir))
        .await
        .map_err(|e| e.to_string())?
}

/// A file's diff in the tree whose top is `root`: `which` is "staged",
/// "unstaged" or "untracked".
#[tauri::command]
pub async fn git_diff(
    host: String,
    root: String,
    path: String,
    which: String,
) -> Result<crate::core::git::Diff, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::core::git::diff(&host, &root, &path, &which)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// The commits that lead to the head of the tree whose top is `root`.
#[tauri::command]
pub async fn git_log(host: String, root: String) -> Result<Vec<crate::core::git::Commit>, String> {
    tauri::async_runtime::spawn_blocking(move || crate::core::git::log(&host, &root))
        .await
        .map_err(|e| e.to_string())?
}

/// A commit's message and diff.
#[tauri::command]
pub async fn git_show(
    host: String,
    root: String,
    commit: String,
) -> Result<crate::core::git::Diff, String> {
    tauri::async_runtime::spawn_blocking(move || crate::core::git::show(&host, &root, &commit))
        .await
        .map_err(|e| e.to_string())?
}
