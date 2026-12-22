//! What the terminals of every window are doing, gathered in one place:
//! the tabs that wait for the user, the ones at work, the ones that ended
//! unseen, and the ones at rest, which only the Console's Tasks panel
//! lists. A Console page knows its own tabs only (it works their state
//! out, `ui/activity.js`, and says it with `activity_report` whenever it
//! changed); here the reports of all windows are one list, sent back to
//! every window as `activity` for the Console's Tasks panel, which so
//! shows the other windows' tabs too, and read by the menu bar item
//! (all but the ones at rest, at the top of its menu) and the Dock's
//! badge (how many wait). A row chosen anywhere comes here as a window and a tab:
//! the window is brought up and its page told which tab to show, the way
//! a click on a notification does it (`notices`).
//!
//! Nothing is kept beyond the run, and a window's report goes with the
//! window.

use std::collections::BTreeMap;
#[cfg(desktop)]
use std::sync::Arc;
use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager};

#[cfg(desktop)]
use super::model::Model;
#[cfg(desktop)]
use super::tray;
use super::windows;

/// What a tab is doing, as the page worked it out.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum State {
    /// It cannot go on until the user acts: a question on its last line,
    /// the bell, a program's own word.
    Waiting,
    /// A command that has run for a while, or a program saying so.
    Working,
    /// Ended badly, and not looked at since.
    Failed,
    /// Ended, and not looked at since.
    Done,
    /// Its terminal is gone: the connection dropped, or the login
    /// failed. The tab is still there, to be connected again.
    Lost,
    /// At rest: a shell at its prompt, a full-screen program. Listed by
    /// the Console's Tasks panel, which is every tab there is, and
    /// by nothing else.
    Idle,
}

/// One tab of a window's report.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Entry {
    /// The page's own number for the tab.
    pub tab: u64,
    pub state: State,
    /// The command, or the tab's name.
    pub title: String,
    /// The host the tab runs on, as the pages name it.
    pub host: String,
    /// Its directory, when the shell says it.
    #[serde(default)]
    pub place: Option<String>,
    /// What it waits for, or how it ended.
    #[serde(default)]
    pub message: Option<String>,
    /// Since when, in milliseconds of the Unix time.
    pub since: u64,
    /// A percent, for a program that says how far it is.
    #[serde(default)]
    pub progress: Option<u8>,
    /// The tab's ready bell is on: the user watches it.
    #[serde(default)]
    pub watched: bool,
    /// Its shell is a kept one (`core::term::kept`), which can be left
    /// on its host.
    #[serde(default)]
    pub kept: bool,
    /// The task it is a tab of, by the page's own number, and that
    /// task's name: the other windows list it under it.
    #[serde(default)]
    pub task: u64,
    #[serde(default)]
    pub within: String,
}

/// A tab of the one list: its report and the window it is in.
#[derive(Clone, Debug, PartialEq, serde::Serialize)]
pub struct Item {
    pub window: String,
    #[serde(flatten)]
    pub entry: Entry,
}

/// The reports, by window label.
static REPORTED: Mutex<BTreeMap<String, Vec<Entry>>> = Mutex::new(BTreeMap::new());

/// The tabs a window may report, and the letters kept of a text: a page
/// is the app's own, but the words in its report are a host's (a
/// program's title, a question's line).
const TABS_KEPT: usize = 64;
const LETTERS_KEPT: usize = 200;

fn reported<T>(f: impl FnOnce(&mut BTreeMap<String, Vec<Entry>>) -> T) -> T {
    f(&mut REPORTED.lock().unwrap_or_else(|e| e.into_inner()))
}

/// A text as it may be shown in a menu: one line, no control characters,
/// not longer than `LETTERS_KEPT`.
fn tidy_text(s: &str) -> String {
    let mut out: String = s
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .take(LETTERS_KEPT + 1)
        .collect();
    if out.chars().count() > LETTERS_KEPT {
        out = out.chars().take(LETTERS_KEPT).collect::<String>() + "…";
    }
    out.trim().to_string()
}

fn tidy(mut entries: Vec<Entry>) -> Vec<Entry> {
    entries.truncate(TABS_KEPT);
    for e in &mut entries {
        e.title = tidy_text(&e.title);
        e.host = tidy_text(&e.host);
        e.within = tidy_text(&e.within);
        e.place = e.place.as_deref().map(tidy_text).filter(|s| !s.is_empty());
        e.message = e
            .message
            .as_deref()
            .map(tidy_text)
            .filter(|s| !s.is_empty());
        e.progress = e.progress.map(|p| p.min(100));
    }
    entries
}

/// The window's tabs as its page has them now; an empty report is a
/// window with nothing to say. Every window is told when the list
/// changed by it.
pub fn report(app: &AppHandle, window: &str, entries: Vec<Entry>) {
    let entries = tidy(entries);
    let changed = reported(|m| {
        if entries.is_empty() {
            return m.remove(window).is_some();
        }
        if m.get(window) == Some(&entries) {
            return false;
        }
        m.insert(window.to_string(), entries);
        true
    });
    if changed {
        publish(app);
    }
}

/// The window is gone: so is what it reported.
pub fn forget(app: &AppHandle, window: &str) {
    report(app, window, Vec::new());
}

/// Every tab reported, window by window.
pub fn items() -> Vec<Item> {
    reported(|m| {
        m.iter()
            .flat_map(|(w, es)| {
                es.iter().map(move |e| Item {
                    window: w.clone(),
                    entry: e.clone(),
                })
            })
            .collect()
    })
}

/// The tabs that wait for the user, the one waiting longest first.
pub fn waiting() -> Vec<Item> {
    waiting_of(items())
}

fn waiting_of(mut items: Vec<Item>) -> Vec<Item> {
    items.retain(|i| i.entry.state == State::Waiting);
    items.sort_by(|a, b| {
        (a.entry.since, &a.window, a.entry.tab).cmp(&(b.entry.since, &b.window, b.entry.tab))
    });
    items
}

/// The waiting tab to go to from `from` (a window and its tab up): the
/// one after it in the order of `waiting`, round to the first; the first
/// from a tab that is not waiting itself.
fn next_waiting(waiting: &[Item], from: Option<(&str, u64)>) -> Option<(String, u64)> {
    let at = from.and_then(|(w, t)| {
        waiting
            .iter()
            .position(|i| i.window == w && i.entry.tab == t)
    });
    let next = match at {
        Some(i) => waiting.get((i + 1) % waiting.len())?,
        None => waiting.first()?,
    };
    // The only one waiting is the tab already up: nowhere to go.
    if at.is_some() && waiting.len() == 1 {
        return None;
    }
    Some((next.window.clone(), next.entry.tab))
}

/// The window brought up with the tab shown. False when the window is
/// gone.
pub fn go(app: &AppHandle, window: &str, tab: u64) -> bool {
    if app.get_webview_window(window).is_none() {
        return false;
    }
    let (h, window) = (app.clone(), window.to_string());
    let _ = app.run_on_main_thread(move || {
        if windows::bring_up(&h, &window) {
            let _ = h.emit_to(&window, "notice-clicked", serde_json::json!({ "tab": tab }));
        }
    });
    true
}

/// What a row of the Tasks panel can have done to its tab from
/// another window: the ready bell switched, the tab marked unread or
/// seen, a tab whose terminal is gone connected again, a kept shell
/// detached, the tab closed.
const ACTIONS: [&str; 6] = ["bell", "unread", "seen", "connect", "detach", "close"];

/// `action` handed to the page of the window the tab is in, which does
/// it as for a row of its own. False for a window that is gone or an
/// action that is none.
pub fn act(app: &AppHandle, window: &str, tab: u64, action: &str) -> bool {
    if !ACTIONS.contains(&action) || app.get_webview_window(window).is_none() {
        return false;
    }
    app.emit_to(
        window,
        "activity-act",
        serde_json::json!({ "tab": tab, "action": action }),
    )
    .is_ok()
}

/// To the next tab that waits, from the tab `from` is on. False when
/// none does but the one already up.
pub fn go_next(app: &AppHandle, from: Option<(&str, u64)>) -> bool {
    match next_waiting(&waiting(), from) {
        Some((window, tab)) => go(app, &window, tab),
        None => false,
    }
}

/// The list as it is now to every window, and the tabs with something to
/// say to the menu bar item's menu and the Dock.
fn publish(app: &AppHandle) {
    let all = items();
    let _ = app.emit("activity", &all);
    // The menu lists the tabs that are not at rest, with how far a
    // program is; a tab at rest changing is none of its business.
    let busy: Vec<Told> = all
        .into_iter()
        .filter(|i| i.entry.state != State::Idle)
        .map(|i| {
            (
                i.window,
                i.entry.tab,
                i.entry.state,
                i.entry.title,
                i.entry.host,
                i.entry.progress,
            )
        })
        .collect();
    {
        let mut told = TOLD.lock().unwrap_or_else(|e| e.into_inner());
        if *told == busy {
            return;
        }
        *told = busy;
    }
    let h = app.clone();
    let _ = app.run_on_main_thread(move || {
        #[cfg(desktop)]
        {
            if let Some(model) = h.try_state::<Arc<Model>>() {
                if h.tray_by_id(tray::ID).is_some() {
                    tray::refresh(&h, &model.snapshot());
                }
            }
            // The Dock's badge is the app's, set through any of its windows.
            let n = self::waiting().len() as i64;
            if let Some(w) = h.webview_windows().into_values().next() {
                let _ = w.set_badge_count((n > 0).then_some(n));
            }
        }
        #[cfg(mobile)]
        let _ = h;
    });
}

/// A tab as the menu shows it: its window, its number, what it is doing,
/// what runs in it, its host and how far it is.
type Told = (String, u64, State, String, String, Option<u8>);

/// The tabs the menu bar and the Dock were last told of.
static TOLD: Mutex<Vec<Told>> = Mutex::new(Vec::new());

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(tab: u64, state: State, since: u64) -> Entry {
        Entry {
            tab,
            state,
            title: format!("tab {tab}"),
            host: "h".into(),
            place: None,
            message: None,
            since,
            progress: None,
            watched: false,
            kept: false,
            task: 1,
            within: String::new(),
        }
    }

    fn item(window: &str, tab: u64, state: State, since: u64) -> Item {
        Item {
            window: window.into(),
            entry: entry(tab, state, since),
        }
    }

    #[test]
    fn the_one_waiting_longest_comes_first() {
        let w = waiting_of(vec![
            item("console-b", 1, State::Waiting, 300),
            item("console-a", 2, State::Working, 100),
            item("console-a", 3, State::Waiting, 200),
            item("console-a", 1, State::Waiting, 300),
        ]);
        let order: Vec<(&str, u64)> = w.iter().map(|i| (i.window.as_str(), i.entry.tab)).collect();
        assert_eq!(
            order,
            [("console-a", 3), ("console-a", 1), ("console-b", 1)]
        );
    }

    #[test]
    fn a_tab_at_rest_waits_for_nobody() {
        let w = waiting_of(vec![
            item("console-a", 1, State::Idle, 0),
            item("console-a", 2, State::Waiting, 200),
            item("console-b", 1, State::Idle, 0),
        ]);
        assert_eq!(w.len(), 1);
        assert_eq!(w[0].entry.tab, 2);
        // As a page says it.
        let e: Entry = serde_json::from_str(
            r#"{"tab":3,"state":"idle","title":"zsh","host":"h","place":null,"message":null,"since":0,"progress":null}"#,
        )
        .unwrap();
        assert_eq!(e.state, State::Idle);
    }

    #[test]
    fn next_goes_round_the_waiting_tabs() {
        let w = waiting_of(vec![
            item("console-a", 1, State::Waiting, 100),
            item("console-b", 4, State::Waiting, 200),
            item("quick", 2, State::Waiting, 300),
        ]);
        // From a tab that is not waiting: the one waiting longest.
        assert_eq!(next_waiting(&w, None), Some(("console-a".into(), 1)));
        assert_eq!(
            next_waiting(&w, Some(("console-z", 9))),
            Some(("console-a".into(), 1))
        );
        assert_eq!(
            next_waiting(&w, Some(("console-a", 1))),
            Some(("console-b".into(), 4))
        );
        assert_eq!(
            next_waiting(&w, Some(("quick", 2))),
            Some(("console-a".into(), 1))
        );
    }

    #[test]
    fn nowhere_to_go_from_the_only_one_waiting() {
        let w = waiting_of(vec![item("console-a", 1, State::Waiting, 100)]);
        assert_eq!(next_waiting(&w, Some(("console-a", 1))), None);
        assert_eq!(
            next_waiting(&w, Some(("console-a", 2))),
            Some(("console-a".into(), 1))
        );
        assert_eq!(next_waiting(&[], None), None);
    }

    #[test]
    fn a_report_is_one_line_of_a_length() {
        let mut e = entry(1, State::Waiting, 1);
        e.title = "make\ntest\u{1b}[0m".into();
        e.message = Some("x".repeat(500));
        e.place = Some("   ".into());
        e.progress = Some(250);
        let t = tidy(vec![e]);
        assert_eq!(t[0].title, "make test [0m");
        assert_eq!(
            t[0].message.as_ref().unwrap().chars().count(),
            LETTERS_KEPT + 1
        );
        assert!(t[0].message.as_ref().unwrap().ends_with('…'));
        assert_eq!(t[0].place, None);
        assert_eq!(t[0].progress, Some(100));
        let many: Vec<Entry> = (0..100).map(|n| entry(n, State::Done, n)).collect();
        assert_eq!(tidy(many).len(), TABS_KEPT);
    }

    #[test]
    fn a_report_reads_as_the_page_writes_it() {
        let e: Entry = serde_json::from_str(
            r#"{"tab":3,"state":"waiting","title":"sudo apt upgrade","host":"web","since":1700000000000,"message":"[sudo] password for t:"}"#,
        )
        .unwrap();
        assert_eq!(e.state, State::Waiting);
        assert_eq!(e.place, None);
        let out = serde_json::to_value(Item {
            window: "console-web".into(),
            entry: e,
        })
        .unwrap();
        assert_eq!(out["window"], "console-web");
        assert_eq!(out["state"], "waiting");
        assert_eq!(out["tab"], 3);
    }
}
