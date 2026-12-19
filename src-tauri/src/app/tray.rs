//! Menu bar item: connection overview and quick actions. A left click
//! toggles the window, the menu is on the right button. The tabs that
//! wait for the user in any Console (`activity`) head the menu, each an
//! item that brings its tab up, and their number stands beside the icon.

use std::sync::{Arc, Mutex};

use tauri::image::Image;
use tauri::menu::{Menu, MenuBuilder, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::AppHandle;

use super::model::{Model, Snapshot};
use super::{activity, windows};
use crate::core::catalog::HostEntry;
use crate::core::daemon::HostState;
use crate::core::prefs;

pub const ID: &str = "shellder-tray";

/// What the menu bar item shows now, part by part: each is set again only
/// when what it would show changed.
struct Shown {
    tooltip: String,
    /// (a master up, inverted, the dot of a tab that waits)
    icon: Option<(bool, bool, bool)>,
    menu: String,
    /// What is written beside the icon, none for nothing.
    title: Option<String>,
}

/// How the menu bar item says that tabs wait for the user (Settings,
/// `tray_style`): a dot on the picture, their number beside it, or the
/// number and the host of the one that waits longest.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Style {
    Dot,
    Count,
    Text,
}

impl Style {
    /// The style of that name; the number for none or one unknown.
    pub fn of(name: Option<&str>) -> Style {
        match name {
            Some("dot") => Style::Dot,
            Some("text") => Style::Text,
            _ => Style::Count,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Style::Dot => "dot",
            Style::Count => "count",
            Style::Text => "text",
        }
    }
}

/// The letters of a host's name beside the icon: the menu bar is short.
const TITLE_HOST_LETTERS: usize = 16;

/// What is written beside the icon while `waiting` tabs wait (the one
/// waiting longest first), and whether the picture has its dot.
fn mark(style: Style, waiting: &[activity::Item]) -> (Option<String>, bool) {
    let n = waiting.len();
    if n == 0 {
        return (None, false);
    }
    match style {
        Style::Dot => (None, true),
        Style::Count => (Some(n.to_string()), false),
        Style::Text => {
            let host = &waiting[0].entry.host;
            let host = if crate::core::ssh::is_local(host) {
                "Local".to_string()
            } else if host.chars().count() > TITLE_HOST_LETTERS {
                host.chars().take(TITLE_HOST_LETTERS).collect::<String>() + "…"
            } else {
                host.clone()
            };
            (Some(format!("{n} · {host}")), false)
        }
    }
}

const NOTHING_SHOWN: Shown = Shown {
    tooltip: String::new(),
    icon: None,
    menu: String::new(),
    title: None,
};

static SHOWN: Mutex<Shown> = Mutex::new(NOTHING_SHOWN);

fn shown() -> std::sync::MutexGuard<'static, Shown> {
    SHOWN.lock().unwrap_or_else(|e| e.into_inner())
}

/// The menu bar picture: the emblem while a master is up, a faded copy of
/// it while none is. On macOS it is a template image, so the system tints
/// it like its own status icons and the fade reads as grey. A Linux panel
/// shows the picture as it is, dark; `inverted` turns it light for a dark
/// panel. Errors and prompts do not show here: the window and the prompt
/// window carry those. With `dot`, a dot in the picture's top right
/// corner, the picture cut away around it: a tab waits (`Style::Dot`).
/// It is not faded with the rest.
fn icon(connected: bool, inverted: bool, dot: bool) -> Image<'static> {
    let full = Image::from_bytes(include_bytes!("../../icons/tray.png")).expect("tray icon");
    if connected && !inverted && !dot {
        return full;
    }
    let (w, h) = (full.width(), full.height());
    let mut rgba = full.rgba().to_vec();
    for px in rgba.chunks_exact_mut(4) {
        if inverted {
            for c in &mut px[..3] {
                *c = 255 - *c;
            }
        }
        if !connected {
            px[3] = (u32::from(px[3]) * 2 / 5) as u8;
        }
    }
    if dot {
        // A sixth of the picture across, a gap half as wide around it.
        let r = f64::from(w) / 6.0;
        let (cx, cy) = (f64::from(w) - r - 0.5, r + 0.5);
        let ink = if inverted { 255 } else { 0 };
        for y in 0..h {
            for x in 0..w {
                let d =
                    ((f64::from(x) + 0.5 - cx).powi(2) + (f64::from(y) + 0.5 - cy).powi(2)).sqrt();
                let px = &mut rgba[((y * w + x) * 4) as usize..][..4];
                if d <= r {
                    px.copy_from_slice(&[ink, ink, ink, 255]);
                } else if d <= r * 1.5 {
                    px[3] = 0;
                }
            }
        }
    }
    Image::new_owned(rgba, w, h)
}

pub fn install(app: &AppHandle, model: &Arc<Model>) -> tauri::Result<()> {
    if app.tray_by_id(ID).is_some() {
        return Ok(());
    }
    let m = model.clone();
    TrayIconBuilder::with_id(ID)
        .icon(icon(false, prefs::load().invert_menu_bar_icon, false))
        .icon_as_template(true)
        .tooltip("Shellder")
        .show_menu_on_left_click(false)
        .on_tray_icon_event(move |tray, event| {
            // A click is the sessions' panel under the icon; the menu is
            // the right button's. (A Linux panel reports no click: the
            // menu has an item for the panel.)
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                rect,
                ..
            } = event
            {
                let scale = tray
                    .app_handle()
                    .primary_monitor()
                    .ok()
                    .flatten()
                    .map_or(1.0, |m| m.scale_factor());
                let at = rect.position.to_physical::<f64>(scale);
                let size = rect.size.to_physical::<f64>(scale);
                windows::toggle_tray_panel(
                    tray.app_handle(),
                    Some((at.x + size.width / 2.0, at.y + size.height)),
                );
            }
        })
        .on_menu_event(move |app, event| handle(app, &m, event.id().as_ref()))
        .build(app)?;
    *shown() = NOTHING_SHOWN;
    refresh(app, &model.snapshot());
    Ok(())
}

pub fn remove(app: &AppHandle) {
    if let Some(t) = app.tray_by_id(ID) {
        let _ = t.set_visible(false);
        drop(t);
    }
    let _ = app.remove_tray_by_id(ID);
}

fn handle(app: &AppHandle, model: &Arc<Model>, id: &str) {
    let model = model.clone();
    let app = app.clone();
    let id = id.to_string();
    // Menu events arrive on the main thread; the actions may wait on the
    // daemon or the keychain, so run them elsewhere.
    std::thread::spawn(move || match id.as_str() {
        "open" => app
            .run_on_main_thread({
                let app = app.clone();
                move || windows::show_home(&app)
            })
            .unwrap_or(()),
        "settings" => app
            .run_on_main_thread({
                let app = app.clone();
                move || windows::show_settings(&app, None)
            })
            .unwrap_or(()),
        // The update is on the General page.
        "update" => app
            .run_on_main_thread({
                let app = app.clone();
                move || windows::show_settings(&app, Some("general"))
            })
            .unwrap_or(()),
        "connect-all" => model.connect_all(),
        "disconnect-all" => model.disconnect_all(),
        "quit" => windows::quit(&model, &app),
        "panel" => {
            let _ = app.run_on_main_thread({
                let app = app.clone();
                move || windows::toggle_tray_panel(&app, None)
            });
        }
        "next-waiting" => {
            activity::go_next(&app, None);
        }
        other => {
            // A waiting tab's item: `go:TAB:WINDOW` (the label last, since
            // a host's name in it may hold a colon).
            if let Some(rest) = other.strip_prefix("go:") {
                if let Some((tab, window)) = rest.split_once(':') {
                    if let Ok(tab) = tab.parse() {
                        activity::go(&app, window, tab);
                    }
                }
                return;
            }
            let Some(rest) = other.strip_prefix("host:") else {
                return;
            };
            let Some((alias, action)) = rest.rsplit_once(':') else {
                return;
            };
            match action {
                "lock" => model.set_locked(alias, true),
                "unlock" => model.set_locked(alias, false),
                "disconnect" => model.disconnect(alias),
                "reconnect" | "takeover" | "retry" => model.reconnect(alias),
                "connect" => model.connect(alias),
                "close" => model.close_socket(alias),
                "shell" => {
                    let _ = windows::open_in_terminal_app(&app, alias);
                }
                "console" => {
                    let alias = alias.to_string();
                    let a = app.clone();
                    let _ = app.run_on_main_thread(move || windows::show_console(&a, &alias));
                }
                "files" => {
                    let alias = alias.to_string();
                    let a = app.clone();
                    let _ = app.run_on_main_thread(move || windows::show_files(&a, &alias));
                }
                "show" => {
                    let alias = alias.to_string();
                    let a = app.clone();
                    let _ = app.run_on_main_thread(move || windows::show_host(&a, &alias));
                }
                _ => {}
            }
        }
    });
}

/// The same controls as the host page's header, for the same state.
fn host_controls(snap: &Snapshot, alias: &str) -> Vec<(String, String)> {
    let status = snap.statuses.get(alias);
    let state = status.map(|s| s.state.clone()).unwrap_or(HostState::Off);
    let locked = snap.locked.iter().any(|h| h == alias);
    let enabled = snap.enabled.iter().any(|h| h == alias);
    let mut out = vec![(
        if locked { "unlock" } else { "lock" }.to_string(),
        if locked { "Unlock" } else { "Lock" }.to_string(),
    )];
    if state.is_running() {
        out.push(("disconnect".into(), "Disconnect".into()));
        out.push(("reconnect".into(), "Reconnect".into()));
    } else if state == HostState::Foreign {
        out.push(("takeover".into(), "Take over".into()));
    } else if enabled {
        out.push(("retry".into(), "Retry now".into()));
    } else {
        out.push(("connect".into(), "Connect".into()));
    }
    if state.is_up() {
        out.push(("close".into(), "Close socket".into()));
    }
    out
}

/// A waiting tab as its menu item says it: the command, what it waits
/// for, and the host, cut to a menu's width.
fn waiting_line(i: &activity::Item) -> String {
    let e = &i.entry;
    let mut what = e.title.clone();
    if let Some(m) = &e.message {
        what = format!("{what}: {m}");
    }
    if what.chars().count() > WAITING_LETTERS {
        what = what.chars().take(WAITING_LETTERS).collect::<String>() + "…";
    }
    format!("{what} — {}", e.host)
}

/// How many waiting tabs the menu lists, and the letters of each.
const WAITING_SHOWN: usize = 8;
const WAITING_LETTERS: usize = 60;

/// What the menu is made of: it is built again when this changed.
fn signature(snap: &Snapshot, waiting: &[activity::Item]) -> String {
    let mut s = String::new();
    for i in waiting {
        s.push_str(&format!(
            "{}|{}|{};",
            i.window,
            i.entry.tab,
            waiting_line(i)
        ));
    }
    for h in &snap.hosts {
        let st = snap
            .statuses
            .get(&h.alias)
            .map(|s| format!("{:?}", s.state))
            .unwrap_or_default();
        s.push_str(&format!(
            "{}|{}|{}|{};",
            h.alias,
            st,
            snap.locked.contains(&h.alias),
            snap.enabled.contains(&h.alias)
        ));
    }
    let update = (snap.update.state == "available").then_some(&snap.update.version);
    s.push_str(&format!("update={update:?}"));
    s
}

fn tooltip(snap: &Snapshot) -> String {
    let kept: Vec<&String> = snap
        .hosts
        .iter()
        .map(|h| &h.alias)
        .filter(|a| {
            snap.enabled.contains(a)
                || snap
                    .statuses
                    .get(*a)
                    .map(|s| !s.needed_by.is_empty())
                    .unwrap_or(false)
        })
        .collect();
    let up = kept
        .iter()
        .filter(|a| {
            snap.statuses
                .get(**a)
                .map(|s| s.state.is_up())
                .unwrap_or(false)
        })
        .count();
    if kept.is_empty() {
        "Shellder — nothing switched on".to_string()
    } else {
        format!("Shellder — {up}/{} masters up", kept.len())
    }
}

/// The tooltip, the icon and the menu for this state, each set only when
/// it changed. Called on the main thread with every state published.
pub fn refresh(app: &AppHandle, snap: &Snapshot) {
    let Some(tray) = app.tray_by_id(ID) else {
        return;
    };
    let mut shown = shown();
    let tip = tooltip(snap);
    if shown.tooltip != tip {
        let _ = tray.set_tooltip(Some(&tip));
        shown.tooltip = tip;
    }
    let waiting = activity::waiting();
    let (title, dot) = mark(Style::of(Some(&snap.settings.tray_style)), &waiting);
    let look = (
        snap.statuses.values().any(|s| s.state.is_up()),
        snap.settings.invert_menu_bar_icon,
        dot,
    );
    if shown.icon != Some(look) {
        let _ = tray.set_icon(Some(icon(look.0, look.1, look.2)));
        let _ = tray.set_icon_as_template(true);
        shown.icon = Some(look);
    }
    if shown.title != title {
        let _ = tray.set_title(title.as_deref());
        shown.title = title;
    }
    let sig = signature(snap, &waiting);
    if shown.menu != sig {
        match build_menu(app, snap, &waiting) {
            Ok(menu) => {
                let _ = tray.set_menu(Some(menu));
                shown.menu = sig;
            }
            Err(e) => crate::core::log::warn(format!("tray menu: {e}")),
        }
    }
}

/// How many hosts the menu lists before folding the rest into a submenu.
const HOSTS_SHOWN: usize = 6;

/// A host is active when a master is up or being kept up: those come
/// first, in config order, then the others. The rest beyond
/// `HOSTS_SHOWN` are folded into an "Other hosts" submenu.
fn split_hosts(snap: &Snapshot) -> (Vec<&HostEntry>, Vec<&HostEntry>) {
    fold_hosts(&snap.hosts, |h| {
        snap.enabled.contains(&h.alias)
            || snap
                .statuses
                .get(&h.alias)
                .map(|s| s.state.is_up() || s.state.is_running())
                .unwrap_or(false)
    })
}

/// Active hosts first, then the others; the second list is what goes
/// into the submenu. Every active host stays on top even beyond
/// `HOSTS_SHOWN`, and a single host is never folded (a submenu of one
/// is longer than the item).
fn fold_hosts(
    hosts: &[HostEntry],
    active: impl Fn(&HostEntry) -> bool,
) -> (Vec<&HostEntry>, Vec<&HostEntry>) {
    let mut ordered: Vec<&HostEntry> = hosts.iter().filter(|h| active(h)).collect();
    let cut = HOSTS_SHOWN.max(ordered.len());
    ordered.extend(hosts.iter().filter(|h| !active(h)));
    if ordered.len() <= cut + 1 {
        return (ordered, Vec::new());
    }
    let folded = ordered.split_off(cut);
    (ordered, folded)
}

fn host_item(
    app: &AppHandle,
    snap: &Snapshot,
    h: &HostEntry,
) -> tauri::Result<Submenu<tauri::Wry>> {
    let state = snap
        .statuses
        .get(&h.alias)
        .map(|s| s.state.clone())
        .unwrap_or(HostState::Off);
    let dot = match state {
        HostState::Up { .. } => "●",
        HostState::Foreign => "◐",
        _ => "○",
    };
    let sub = Submenu::with_id(
        app,
        format!("host:{}", h.alias),
        format!("{dot}  {}", h.alias),
        true,
    )?;
    for (action, title) in host_controls(snap, &h.alias) {
        sub.append(&MenuItem::with_id(
            app,
            format!("host:{}:{action}", h.alias),
            title,
            true,
            None::<&str>,
        )?)?;
    }
    sub.append(&PredefinedMenuItem::separator(app)?)?;
    for (action, title) in [
        ("shell", "Shell"),
        ("files", "Files"),
        ("console", "Console"),
    ] {
        sub.append(&MenuItem::with_id(
            app,
            format!("host:{}:{action}", h.alias),
            title,
            true,
            None::<&str>,
        )?)?;
    }
    sub.append(&MenuItem::with_id(
        app,
        format!("host:{}:show", h.alias),
        "Host Settings",
        true,
        None::<&str>,
    )?)?;
    Ok(sub)
}

fn build_menu(
    app: &AppHandle,
    snap: &Snapshot,
    waiting: &[activity::Item],
) -> tauri::Result<Menu<tauri::Wry>> {
    let mut b = MenuBuilder::new(app);
    if !waiting.is_empty() {
        b = b.item(&MenuItem::with_id(
            app,
            "waiting",
            "Waiting",
            false,
            None::<&str>,
        )?);
        for i in waiting.iter().take(WAITING_SHOWN) {
            b = b.item(&MenuItem::with_id(
                app,
                format!("go:{}:{}", i.entry.tab, i.window),
                waiting_line(i),
                true,
                None::<&str>,
            )?);
        }
        if waiting.len() > WAITING_SHOWN {
            b = b.item(&MenuItem::with_id(
                app,
                "waiting-more",
                format!("and {} more", waiting.len() - WAITING_SHOWN),
                false,
                None::<&str>,
            )?);
        }
        b = b.item(&MenuItem::with_id(
            app,
            "next-waiting",
            "Go to the Next One Waiting",
            true,
            None::<&str>,
        )?);
        b = b.item(&PredefinedMenuItem::separator(app)?);
    }
    b = b.item(&MenuItem::with_id(
        app,
        "open",
        "Open Shellder",
        true,
        None::<&str>,
    )?);
    b = b.item(&MenuItem::with_id(
        app,
        "panel",
        "Activity",
        true,
        None::<&str>,
    )?);
    b = b.item(&PredefinedMenuItem::separator(app)?);
    let (shown, folded) = split_hosts(snap);
    for h in shown {
        b = b.item(&host_item(app, snap, h)?);
    }
    if !folded.is_empty() {
        let more = Submenu::with_id(
            app,
            "more-hosts",
            format!("Other hosts ({})", folded.len()),
            true,
        )?;
        for h in folded {
            more.append(&host_item(app, snap, h)?)?;
        }
        b = b.item(&more);
    }
    if snap.hosts.is_empty() {
        b = b.item(&MenuItem::with_id(
            app,
            "none",
            "No Host entries found in ~/.ssh/config",
            false,
            None::<&str>,
        )?);
    }
    b = b.item(&PredefinedMenuItem::separator(app)?);
    b = b.item(&MenuItem::with_id(
        app,
        "connect-all",
        "Connect All",
        true,
        None::<&str>,
    )?);
    b = b.item(&MenuItem::with_id(
        app,
        "disconnect-all",
        "Disconnect All",
        true,
        None::<&str>,
    )?);
    b = b.item(&PredefinedMenuItem::separator(app)?);
    if snap.update.state == "available" {
        if let Some(v) = &snap.update.version {
            b = b.item(&MenuItem::with_id(
                app,
                "update",
                format!("Update to {v}…"),
                true,
                None::<&str>,
            )?);
        }
    }
    b = b.item(&MenuItem::with_id(
        app,
        "settings",
        "Settings",
        true,
        None::<&str>,
    )?);
    b = b.item(&MenuItem::with_id(
        app,
        "quit",
        "Quit Shellder",
        true,
        Some("CmdOrCtrl+Q"),
    )?);
    b.build()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hosts(names: &[&str]) -> Vec<HostEntry> {
        names
            .iter()
            .map(|n| HostEntry {
                alias: n.to_string(),
                aliases: Vec::new(),
                source: String::new(),
            })
            .collect()
    }

    fn names<'a>(v: &[&'a HostEntry]) -> Vec<&'a str> {
        v.iter().map(|h| h.alias.as_str()).collect()
    }

    #[test]
    fn active_hosts_come_first_and_the_rest_fold() {
        let all = hosts(&["a", "b", "c", "d", "e", "f", "g", "h", "i"]);
        let (shown, folded) = fold_hosts(&all, |h| h.alias == "h" || h.alias == "c");
        assert_eq!(names(&shown), ["c", "h", "a", "b", "d", "e"]);
        assert_eq!(names(&folded), ["f", "g", "i"]);
    }

    #[test]
    fn a_waiting_tab_is_one_line_of_the_menu() {
        let item = |title: &str, message: Option<&str>| activity::Item {
            window: "console-web".into(),
            entry: activity::Entry {
                tab: 1,
                state: activity::State::Waiting,
                title: title.into(),
                host: "web".into(),
                place: None,
                message: message.map(str::to_string),
                since: 1,
                progress: None,
                watched: false,
                kept: false,
            },
        };
        assert_eq!(
            waiting_line(&item("sudo apt upgrade", Some("Password:"))),
            "sudo apt upgrade: Password: — web"
        );
        assert_eq!(waiting_line(&item("claude", None)), "claude — web");
        let long = waiting_line(&item(&"x".repeat(200), None));
        assert_eq!(
            long.chars().count(),
            WAITING_LETTERS + 1 + " — web".chars().count()
        );
    }

    #[test]
    fn the_style_says_how_waiting_tabs_show_beside_the_icon() {
        let item = |host: &str| activity::Item {
            window: "console-web".into(),
            entry: activity::Entry {
                tab: 1,
                state: activity::State::Waiting,
                title: "claude".into(),
                host: host.into(),
                place: None,
                message: None,
                since: 1,
                progress: None,
                watched: false,
                kept: false,
            },
        };
        for style in [Style::Dot, Style::Count, Style::Text] {
            assert_eq!(mark(style, &[]), (None, false), "{style:?}");
            assert_eq!(Style::of(Some(style.name())), style);
        }
        assert_eq!(Style::of(None), Style::Count);
        assert_eq!(Style::of(Some("neon")), Style::Count);
        let two = [item("web-1"), item("db")];
        assert_eq!(mark(Style::Dot, &two), (None, true));
        assert_eq!(mark(Style::Count, &two), (Some("2".into()), false));
        assert_eq!(mark(Style::Text, &two), (Some("2 · web-1".into()), false));
        let long = mark(Style::Text, &[item(&"h".repeat(40))]).0.unwrap();
        assert_eq!(long, format!("1 · {}…", "h".repeat(TITLE_HOST_LETTERS)));
    }

    #[test]
    fn the_dot_is_drawn_into_the_picture_and_not_faded() {
        let plain = icon(false, false, false);
        let dotted = icon(false, false, true);
        let (w, h) = (plain.width(), plain.height());
        assert_eq!((dotted.width(), dotted.height()), (w, h));
        // The dot's middle: opaque whatever was there.
        let r = w / 6;
        let at = ((r * w + (w - r - 1)) * 4) as usize;
        assert_eq!(dotted.rgba()[at + 3], 255);
        // The far corner is as it was.
        let far = (((h - 1) * w) * 4) as usize;
        assert_eq!(dotted.rgba()[far..far + 4], plain.rgba()[far..far + 4]);
    }

    #[test]
    fn a_short_list_is_not_folded() {
        let all = hosts(&["a", "b", "c", "d", "e", "f", "g"]);
        let (shown, folded) = fold_hosts(&all, |_| false);
        assert_eq!(shown.len(), 7);
        assert!(folded.is_empty());
    }

    #[test]
    fn every_active_host_stays_on_top() {
        let all = hosts(&["a", "b", "c", "d", "e", "f", "g", "h", "i", "j"]);
        let (shown, folded) = fold_hosts(&all, |h| h.alias != "a" && h.alias != "b");
        assert_eq!(names(&shown), ["c", "d", "e", "f", "g", "h", "i", "j"]);
        assert_eq!(names(&folded), ["a", "b"]);
    }
}
