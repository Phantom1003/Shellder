//! The windows: one Host Settings window, Settings, the floating prompt window, and
//! one Files window and one Console window per host (the quick terminal
//! can be switched to another host: `SHOWING` says which). Also what closing
//! the last one means (background or quit, per Settings) and, on macOS,
//! whether the app has a Dock tile.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Condvar, Mutex, Once};
use std::time::{Duration, Instant};

use tauri::{
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

use super::activity;
use super::model::Model;
use super::terminals;
use crate::core::config;
use crate::core::log;
use crate::core::platform;
use crate::core::prefs;
use crate::core::ssh;

#[cfg(mobile)]
use phone::{PhoneBuilder as _, PhoneWindow as _};

/// A phone's window is its screen: what places, sizes or dresses a window
/// on a desktop does nothing there. Tauri has none of these calls on a
/// phone; with these, the code that makes the windows is the same.
#[cfg(mobile)]
mod phone {
    use tauri::{Manager, Runtime, WebviewWindow, WebviewWindowBuilder};

    pub trait PhoneBuilder: Sized {
        fn center(self) -> Self {
            self
        }
        fn decorations(self, _: bool) -> Self {
            self
        }
        fn always_on_top(self, _: bool) -> Self {
            self
        }
        fn skip_taskbar(self, _: bool) -> Self {
            self
        }
        fn visible_on_all_workspaces(self, _: bool) -> Self {
            self
        }
    }

    impl<R: Runtime, M: Manager<R>> PhoneBuilder for WebviewWindowBuilder<'_, R, M> {}

    pub trait PhoneWindow {
        fn unminimize(&self) -> tauri::Result<()> {
            Ok(())
        }
        fn unmaximize(&self) -> tauri::Result<()> {
            Ok(())
        }
    }

    impl<R: Runtime> PhoneWindow for WebviewWindow<R> {}
}

pub const MAIN: &str = "main";
pub const PROMPT: &str = "prompt";
/// The quick terminal: one window, hidden rather than closed.
pub const QUICK: &str = "quick";
/// The Console's settings window: the terminals, the quick terminal, the
/// themes, the keys.
pub const TERMPREFS: &str = "termprefs";
/// The menu bar item's panel: the tabs of every window and the hosts,
/// under the icon; hidden rather than closed.
pub const TRAY: &str = "tray";
/// The phone's one window (`ui/phone.html`): its sessions, its hosts and
/// its settings, where a desktop has its Consoles and the Host Settings
/// window (`platform::phone_ui`).
pub const PHONE: &str = "phone";
/// Its width, and its height until its page has said what it needs.
const TRAY_PANEL: (f64, f64) = (360.0, 300.0);
/// The tallest it gets.
const TRAY_PANEL_TALLEST: f64 = 560.0;
/// How much of the screen the quick terminal takes until it is dragged.
const QUICK_WIDTH: f64 = 1.0;
const QUICK_HEIGHT: f64 = 0.33;

/// A kind of window's size when it is new, and the smallest the user can
/// drag it to. The minimum binds the user only: a size set from code (the
/// saved one tauri-plugin-window-state restores) goes below it unchecked,
/// so `on_window_event` puts a window that came up smaller back to the
/// default.
struct Sizes {
    default: (f64, f64),
    min: (f64, f64),
}

const MAIN_SIZES: Sizes = Sizes {
    default: (900.0, 560.0),
    min: (720.0, 420.0),
};
const FILES_SIZES: Sizes = Sizes {
    default: (880.0, 540.0),
    min: (800.0, 380.0),
};
const CONSOLE_SIZES: Sizes = Sizes {
    default: (1000.0, 640.0),
    min: (760.0, 420.0),
};
const TERMPREFS_SIZES: Sizes = Sizes {
    default: (620.0, 760.0),
    min: (520.0, 400.0),
};

fn sizes_of(label: &str) -> Option<&'static Sizes> {
    if label == MAIN {
        Some(&MAIN_SIZES)
    } else if label == TERMPREFS {
        Some(&TERMPREFS_SIZES)
    } else if label.starts_with("files-") {
        Some(&FILES_SIZES)
    } else if label.starts_with("console-") {
        Some(&CONSOLE_SIZES)
    } else {
        None
    }
}

/// A window that came out smaller than its minimum (a saved size that went
/// wrong: nothing the user can drag gets there) is put back to the
/// default, so it never opens too small to use.
fn keep_above_minimum(window: &tauri::Window, size: tauri::PhysicalSize<u32>) {
    let Some(sizes) = sizes_of(window.label()) else {
        return;
    };
    // A window the snap keys have sized (`snap`) has no minimum any more:
    // a quarter of a small screen is narrower than the Console's, and
    // was put back to the default here as soon as it was placed.
    if unbounded(|u| u.contains(window.label())) {
        return;
    }
    let scale = window.scale_factor().unwrap_or(1.0);
    let logical: tauri::LogicalSize<f64> = size.to_logical(scale);
    if logical.width + 0.5 < sizes.min.0 || logical.height + 0.5 < sizes.min.1 {
        log::warn(format!(
            "{}: window came up {}x{}, below its minimum; using the default size",
            window.label(),
            logical.width.round(),
            logical.height.round()
        ));
        let _ = window.set_size(tauri::LogicalSize::new(sizes.default.0, sizes.default.1));
    }
}

/// The windows whose minimum size `snap` lifted, by label.
static UNBOUNDED: Mutex<Option<HashSet<String>>> = Mutex::new(None);

fn unbounded<T>(f: impl FnOnce(&mut HashSet<String>) -> T) -> T {
    let mut u = UNBOUNDED.lock().unwrap_or_else(|e| e.into_inner());
    f(u.get_or_insert_with(HashSet::new))
}

/// A window label from a host alias: labels allow fewer characters than
/// ssh aliases.
fn host_label(prefix: &str, host: &str) -> String {
    let safe: String = host
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    format!("{prefix}-{safe}")
}

pub fn files_label(host: &str) -> String {
    host_label("files", host)
}

pub fn console_label(host: &str) -> String {
    host_label("console", host)
}

/// A Console window's title until its page sets its own (which it
/// translates): the host, or Local for this machine.
fn console_title(host: &str) -> &str {
    if crate::core::ssh::is_local(host) {
        "Local"
    } else {
        host
    }
}

fn own_windows(app: &AppHandle) -> Vec<WebviewWindow> {
    app.webview_windows().into_values().collect()
}

/// Whether a window other than `except` is still open: on screen, or
/// minimized to the Dock. A minimized Console or Files window is one the
/// user means to come back to, so it keeps the app in the Dock (an
/// accessory app's minimized windows vanish from it) and closing the Host Settings
/// window beside it is not closing the last one.
fn any_open(app: &AppHandle, except: Option<&str>) -> bool {
    own_windows(app).iter().any(|w| {
        w.label() != TRAY
            && Some(w.label()) != except
            && (w.is_visible().unwrap_or(false) || w.is_minimized().unwrap_or(false))
    })
}

/// Dock tile only while one of our windows is open; otherwise the app is
/// an accessory: no Dock tile, menu bar item only. Not a setting.
#[cfg(target_os = "macos")]
fn apply_activation_policy(app: &AppHandle, window_visible: bool) {
    use tauri::ActivationPolicy;
    let _ = app.set_activation_policy(if window_visible {
        ActivationPolicy::Regular
    } else {
        ActivationPolicy::Accessory
    });
}

#[cfg(not(target_os = "macos"))]
fn apply_activation_policy(_app: &AppHandle, _window_visible: bool) {}

/// The windows whose page has drawn itself (`window_ready`), and the ones
/// asked on screen before that. A window is built hidden and stays so
/// until its page says it is ready: shown earlier, the web view's blank
/// first frame would be what the user sees of the launch. A page that
/// never says so (a script error) still gets its window after
/// `READY_FALLBACK`.
static READY: Mutex<Option<HashSet<String>>> = Mutex::new(None);
static WANTED: Mutex<Option<HashSet<String>>> = Mutex::new(None);
const READY_FALLBACK: Duration = Duration::from_secs(3);

type Job = Box<dyn FnOnce() + Send>;

/// What is to be done a while from now, by key: one thread waits for all
/// of it (`after`), where a thread each slept through its own wait.
static DUE: Mutex<Vec<(String, Instant, Job)>> = Mutex::new(Vec::new());
static DUE_CHANGED: Condvar = Condvar::new();
static TIMER: Once = Once::new();

/// Run `job` on the timer thread once `delay` has passed (a job that
/// touches a window hops to the main thread itself). A job already
/// waiting under `key` is replaced: with `restart` the wait starts over,
/// the debounce of a drag; without, the new job keeps the old one's time.
fn after(key: &str, delay: Duration, restart: bool, job: impl FnOnce() + Send + 'static) {
    TIMER.call_once(|| {
        let spawned = std::thread::Builder::new()
            .name("shellder-timer".into())
            .spawn(run_timer);
        if let Err(e) = spawned {
            log::error(format!("no timer thread: {e}"));
        }
    });
    let mut due = DUE.lock().unwrap_or_else(|e| e.into_inner());
    let mut at = Instant::now() + delay;
    if let Some(i) = due.iter().position(|(k, _, _)| k == key) {
        let (_, was, _) = due.remove(i);
        if !restart {
            at = was;
        }
    }
    due.push((key.to_string(), at, Box::new(job)));
    DUE_CHANGED.notify_one();
}

fn run_timer() {
    let mut due = DUE.lock().unwrap_or_else(|e| e.into_inner());
    loop {
        let now = Instant::now();
        let (ready, waiting): (Vec<_>, Vec<_>) = std::mem::take(&mut *due)
            .into_iter()
            .partition(|(_, at, _)| *at <= now);
        *due = waiting;
        if !ready.is_empty() {
            drop(due);
            for (_, _, job) in ready {
                job();
            }
            due = DUE.lock().unwrap_or_else(|e| e.into_inner());
            continue;
        }
        due = match due.iter().map(|(_, at, _)| *at).min() {
            Some(next) => {
                DUE_CHANGED
                    .wait_timeout(due, next.saturating_duration_since(now))
                    .unwrap_or_else(|e| e.into_inner())
                    .0
            }
            None => DUE_CHANGED.wait(due).unwrap_or_else(|e| e.into_inner()),
        };
    }
}

fn set(m: &Mutex<Option<HashSet<String>>>) -> std::sync::MutexGuard<'_, Option<HashSet<String>>> {
    let mut g = m.lock().unwrap_or_else(|e| e.into_inner());
    if g.is_none() {
        *g = Some(HashSet::new());
    }
    g
}

fn is_ready(label: &str) -> bool {
    set(&READY).as_ref().is_some_and(|s| s.contains(label))
}

/// The page of `label` has drawn itself: show the window if it was asked
/// for. Runs on the main thread.
pub fn page_ready(app: &AppHandle, label: &str) {
    set(&READY).as_mut().map(|s| s.insert(label.to_string()));
    let wanted = set(&WANTED).as_mut().is_some_and(|s| s.remove(label));
    if wanted {
        if let Some(w) = app.get_webview_window(label) {
            present(app, &w);
        }
    }
}

fn forget(label: &str) {
    set(&READY).as_mut().map(|s| s.remove(label));
    unwant(label);
    showing(|m| m.remove(label));
    blurred(|m| m.remove(label));
}

/// Which host each Console window opened on, by label (the quick
/// terminal's is the one it was last switched to): `show_console` looks
/// here before building a window for a host that has one. The page's
/// right side bar follows the host of the tab with the keyboard, which
/// this does not.
static SHOWING: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);

fn showing<R>(f: impl FnOnce(&mut HashMap<String, String>) -> R) -> R {
    let mut g = SHOWING.lock().unwrap_or_else(|e| e.into_inner());
    f(g.get_or_insert_with(HashMap::new))
}

/// The Console window showing `host`, if one does (not the quick
/// terminal, which is in the map too but is nobody's Console).
fn console_showing(app: &AppHandle, host: &str) -> Option<WebviewWindow> {
    let label = showing(|m| {
        m.iter()
            .find(|(l, h)| h.as_str() == host && l.starts_with("console-"))
            .map(|(l, _)| l.clone())
    })?;
    app.get_webview_window(&label)
}

/// The window is put away before its page was ready: do not show it when
/// the page gets there.
fn unwant(label: &str) {
    set(&WANTED).as_mut().map(|s| s.remove(label));
}

/// Bring a window on screen: first restore the Dock tile (so the app can
/// become active), then order the window front. A window whose page is
/// not drawn yet is shown when it is (`page_ready`).
fn present(app: &AppHandle, w: &WebviewWindow) {
    let label = w.label().to_string();
    if !is_ready(&label) {
        set(&WANTED).as_mut().map(|s| s.insert(label.clone()));
        let app = app.clone();
        after(
            &format!("ready:{label}"),
            READY_FALLBACK,
            false,
            move || {
                let a = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if set(&WANTED).as_mut().is_some_and(|s| s.remove(&label)) {
                        log::warn(format!(
                            "{label}: page not ready after {}s, showing the window anyway",
                            READY_FALLBACK.as_secs()
                        ));
                        set(&READY).as_mut().map(|s| s.insert(label.clone()));
                        if let Some(w) = a.get_webview_window(&label) {
                            present(&a, &w);
                        }
                    }
                });
            },
        );
        return;
    }
    // The menu bar item's panel is no window of the Dock's: the app
    // stays what it was.
    if label != TRAY {
        apply_activation_policy(app, true);
    }
    let _ = w.show();
    let _ = w.unminimize();
    let _ = w.set_focus();
    if label == QUICK {
        *QUICK_SHOWN.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
        slide_quick(app);
    }
}

/// The page's background (app.css `--bg`) for the system appearance, so
/// what the window shows before and between the page's frames (a resize
/// outrunning the web view) is not white.
fn background(theme: Option<tauri::Theme>) -> tauri::window::Color {
    match theme {
        Some(tauri::Theme::Dark) => tauri::window::Color(0x1e, 0x1e, 0x1e, 0xff),
        _ => tauri::window::Color(0xf5, 0xf5, 0xf7, 0xff),
    }
}

fn paint(w: &WebviewWindow) {
    let _ = w.set_background_color(Some(background(w.theme().ok())));
}

/// A window with terminals (a Console, the quick terminal) is built
/// transparent and not painted: the page paints the bars and the column,
/// and the terminals' background with the opacity Settings give it, so
/// that a change of opacity reaches every window at once. What is
/// behind a see-through terminal area is blurred on macOS when asked
/// (`apply_terminal_effects`, at build and with every change). The click
/// that brings such a window to the front reaches the page, which gives
/// the terminal under it the keyboard (`watchFirstClick` in console.js):
/// AppKit keeps that click to itself otherwise, and WebKit gives the
/// keyboard back to whatever had it, the column or a field, so a click
/// on a terminal took two.
fn glass(
    b: WebviewWindowBuilder<'_, tauri::Wry, AppHandle>,
) -> WebviewWindowBuilder<'_, tauri::Wry, AppHandle> {
    b.transparent(true).accept_first_mouse(true)
}

/// Whether the window is one of those.
fn has_terminals(label: &str) -> bool {
    label.starts_with("console-") || label == QUICK
}

/// The blur behind the terminal windows as Settings have it now: as
/// strong as asked while the terminals are see-through, off otherwise.
/// Five steps, no more than 24 (the blur of old, when it was on or
/// off): past that the backdrop is a smear that looks like no
/// see-through at all. On macOS it is the window server's own blur of
/// what is behind the window (what Ghostty, iTerm2 and Alacritty use),
/// not an AppKit material, which tints and all but hides the backdrop
/// in the light appearance. A window already given that radius is left
/// alone: a drag of the opacity slider within see-through comes here
/// several times a second. Runs on the main thread.
pub fn apply_terminal_effects(app: &AppHandle) {
    let p = prefs::load();
    let radius = if p.terminal_opacity() < 1.0 {
        [0, 4, 8, 12, 18, 24][p.terminal_blur() as usize]
    } else {
        0
    };
    for w in own_windows(app) {
        if !has_terminals(w.label()) {
            continue;
        }
        if blurred(|m| m.insert(w.label().to_string(), radius)) == Some(radius) {
            continue;
        }
        #[cfg(target_os = "macos")]
        {
            set_window_blur(&w, radius);
            match_corners(&w);
        }
        #[cfg(not(target_os = "macos"))]
        let _ = &w;
    }
}

/// The blur radius each terminal window was last given, by label
/// (`apply_terminal_effects`); forgotten with the window.
static BLURRED: Mutex<Option<HashMap<String, i64>>> = Mutex::new(None);

fn blurred<T>(f: impl FnOnce(&mut HashMap<String, i64>) -> T) -> T {
    let mut m = BLURRED.lock().unwrap_or_else(|e| e.into_inner());
    f(m.get_or_insert_with(HashMap::new))
}

/// A window with terminals gets its corner radius set again, the value
/// AppKit gave it: on macOS 26 the window server clips the window's
/// pixels to the system corner (`_cornerRadius`, 16 points on a titled
/// window) but blurs what is behind the window (`set_window_blur`)
/// within the corner of old, a circle of 10, so a see-through terminal
/// had a lighter sliver of blurred backdrop outside its corner at the
/// bottom of the window. The radius set through AppKit's own private
/// setter reaches the window server for both, and the pixels and the
/// blur end on one curve, a circle of that radius rather than the
/// system's continuous one. Nothing in full screen (no corners there)
/// and nothing on a window without a radius (the quick terminal is
/// borderless, square); a system without the setter is left as it is.
/// A Console in its immersive mode, borderless too, gets a small corner
/// of its own (`IMMERSIVE_RADIUS`): its terminal runs to the window's
/// edges, and a cell's square corner sits well beside a small curve
/// where it clashed with the system's.
#[cfg(target_os = "macos")]
fn match_corners(w: &WebviewWindow) {
    if w.is_fullscreen().unwrap_or(false) {
        return;
    }
    let Some(r) = corner_radius(w) else {
        return;
    };
    let r = if immersive(|m| m.contains(w.label())) {
        IMMERSIVE_RADIUS
    } else {
        r
    };
    if r > 0.0 {
        set_corner_radius(w, r);
    }
}

/// The corner radius of an immersive Console window, in points.
#[cfg(target_os = "macos")]
const IMMERSIVE_RADIUS: f64 = 6.0;

/// The Console windows in immersive mode, by label.
#[cfg(target_os = "macos")]
static IMMERSIVE: Mutex<Option<HashSet<String>>> = Mutex::new(None);

#[cfg(target_os = "macos")]
fn immersive<T>(f: impl FnOnce(&mut HashSet<String>) -> T) -> T {
    let mut m = IMMERSIVE.lock().unwrap_or_else(|e| e.into_inner());
    f(m.get_or_insert_with(HashSet::new))
}

/// The window's corner radius as AppKit has it (`_cornerRadius`), or
/// None where the private getter or setter is missing.
#[cfg(target_os = "macos")]
fn corner_radius(w: &WebviewWindow) -> Option<f64> {
    use objc2::runtime::AnyObject;
    let ns = w.ns_window().ok()?;
    unsafe {
        let win: &AnyObject = &*(ns as *mut AnyObject);
        let gets: bool = objc2::msg_send![win, respondsToSelector: objc2::sel!(_cornerRadius)];
        let sets: bool = objc2::msg_send![win, respondsToSelector: objc2::sel!(_setCornerRadius:)];
        if !gets || !sets {
            return None;
        }
        Some(objc2::msg_send![win, _cornerRadius])
    }
}

/// The window's corner radius set through AppKit's private setter, which
/// reaches the window server for the pixels and the blur alike. Only
/// after `corner_radius` has said the setter is there.
#[cfg(target_os = "macos")]
fn set_corner_radius(w: &WebviewWindow, r: f64) {
    use objc2::runtime::AnyObject;
    let Ok(ns) = w.ns_window() else {
        return;
    };
    unsafe {
        let win: &AnyObject = &*(ns as *mut AnyObject);
        let _: () = objc2::msg_send![win, _setCornerRadius: r];
    }
}

/// A window that comes up over whatever is on screen, a full-screen
/// window included: the prompt window and the quick terminal. On macOS
/// a window joins a full-screen window's space only with
/// `NSWindowCollectionBehaviorFullScreenAuxiliary`: without it, shown
/// while a Console (or any application) was full screen, the prompt
/// window came up on the desktop's space and the system switched over
/// to it, the full-screen Console sliding away and not coming back once
/// the question was answered. With it, and `CanJoinAllSpaces`
/// (`visible_on_all_workspaces`), the window is shown on the space the
/// user is in, over the full-screen window, at its floating level.
/// Set on the main thread, where AppKit's windows are touched.
#[cfg(target_os = "macos")]
fn over_full_screen(w: &WebviewWindow) {
    let win = w.clone();
    let _ = w.run_on_main_thread(move || {
        use objc2::runtime::AnyObject;
        const CAN_JOIN_ALL_SPACES: usize = 1 << 0;
        const FULL_SCREEN_AUXILIARY: usize = 1 << 8;
        let Ok(ns) = win.ns_window() else {
            return;
        };
        unsafe {
            let obj: &AnyObject = &*(ns as *mut AnyObject);
            let b: usize = objc2::msg_send![obj, collectionBehavior];
            let _: () = objc2::msg_send![obj, setCollectionBehavior: b | CAN_JOIN_ALL_SPACES | FULL_SCREEN_AUXILIARY];
        }
    });
}

#[cfg(not(target_os = "macos"))]
fn over_full_screen(_w: &WebviewWindow) {}

/// The window server's two private calls the blur is made with, looked
/// up when first wanted rather than linked: they are not API, and a
/// macOS without one would refuse to launch an app linked against it,
/// where looked up it only goes without the blur.
#[cfg(target_os = "macos")]
struct WindowServer {
    main_connection: unsafe extern "C" fn() -> *const std::ffi::c_void,
    set_blur_radius: unsafe extern "C" fn(*const std::ffi::c_void, isize, i64) -> i32,
}

#[cfg(target_os = "macos")]
fn window_server() -> Option<&'static WindowServer> {
    static FOUND: std::sync::OnceLock<Option<WindowServer>> = std::sync::OnceLock::new();
    FOUND
        .get_or_init(|| {
            let find = |name: &std::ffi::CStr| unsafe { libc::dlsym(libc::RTLD_DEFAULT, name.as_ptr()) };
            let main = find(c"CGSMainConnectionID");
            let blur = find(c"CGSSetWindowBackgroundBlurRadius");
            if main.is_null() || blur.is_null() {
                log::warn("this macOS has not got the window server's blur: see-through terminals are not blurred");
                return None;
            }
            // The two symbols, with the signatures every terminal that
            // has the look calls them with.
            unsafe {
                Some(WindowServer {
                    main_connection: std::mem::transmute::<
                        *mut std::ffi::c_void,
                        unsafe extern "C" fn() -> *const std::ffi::c_void,
                    >(main),
                    set_blur_radius: std::mem::transmute::<
                        *mut std::ffi::c_void,
                        unsafe extern "C" fn(*const std::ffi::c_void, isize, i64) -> i32,
                    >(blur),
                })
            }
        })
        .as_ref()
}

/// The window server's blur of what is behind the window, `radius` 0 for
/// none: CoreGraphics' private window-server calls, as the terminals
/// that have the look make them.
#[cfg(target_os = "macos")]
fn set_window_blur(w: &WebviewWindow, radius: i64) {
    let Some(ws) = window_server() else {
        return;
    };
    let Ok(ns) = w.ns_window() else {
        return;
    };
    let wid: isize = unsafe {
        let obj: &objc2::runtime::AnyObject = &*(ns as *mut objc2::runtime::AnyObject);
        objc2::msg_send![obj, windowNumber]
    };
    let r = unsafe { (ws.set_blur_radius)((ws.main_connection)(), wid, radius) };
    if r != 0 {
        log::warn(format!("{}: window blur not set ({r})", w.label()));
    }
}

/// A new window: built hidden, painted in the page's background colour, and
/// told the language so the page can fetch its translation while it asks
/// the app for the state.
fn build(b: WebviewWindowBuilder<'_, tauri::Wry, AppHandle>) -> tauri::Result<WebviewWindow> {
    let w = build_unpainted(b, false)?;
    paint(&w);
    Ok(w)
}

/// `build` without the paint: a transparent window stays so. `shown`
/// builds it on screen and key at once instead of hidden: the quick
/// terminal's, placed above the screen's edge (`toggle_quick_terminal`).
fn build_unpainted(
    b: WebviewWindowBuilder<'_, tauri::Wry, AppHandle>,
    shown: bool,
) -> tauri::Result<WebviewWindow> {
    let lang = serde_json::to_string(&prefs::load().language()).unwrap_or_else(|_| "\"en\"".into());
    let mut b = b
        .visible(shown)
        .initialization_script(format!("window.__SHELLDER_LANG = {lang};"));
    // An isolated copy's pages keep what they store apart from the user's
    // app (`config::page_store`): a data store of WebKit's by name on
    // macOS 14 and later, the one of the binary's name before that, and
    // a directory in the state directory on Linux. Each call is nothing
    // on the other platform.
    let conf = config::get();
    if conf.state_dir_overridden {
        let store = config::page_store(&conf.state_dir);
        b = b
            .data_store_identifier(store)
            .data_directory(conf.state_dir.join("pages"));
        // The name is the store's directory under WebKit's
        // `WebsiteDataStore`, for whoever clears a test's away.
        static SAID: Once = Once::new();
        SAID.call_once(|| {
            log::info(format!(
                "the pages' storage is this state directory's own ({})",
                config::uuid(&store)
            ))
        });
    }
    // A test hook (AGENTS.md, "Isolation hooks"): with SHELLDER_PROBE set
    // to a URL, every page loads `probe.js` from there once it is drawn,
    // so that a script can read the real web view (computed styles, what
    // a wheel does) and report back, where no screen is to be had.
    if let Ok(url) = std::env::var("SHELLDER_PROBE")
        .ok()
        .filter(|_| cfg!(debug_assertions))
        .ok_or(())
    {
        if let Ok(url) = serde_json::to_string(&url) {
            b = b.initialization_script(format!(
                "window.addEventListener('DOMContentLoaded', () => {{ const s = document.createElement('script'); s.src = {url} + '/probe.js?t=' + Date.now(); document.head.append(s); }});"
            ));
        }
    }
    b.build()
}

fn sized<'a>(
    b: WebviewWindowBuilder<'a, tauri::Wry, AppHandle>,
    sizes: &Sizes,
) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    // A phone's window is the screen, whatever size it is given.
    if cfg!(mobile) {
        return b;
    }
    b.inner_size(sizes.default.0, sizes.default.1)
        .min_inner_size(sizes.min.0, sizes.min.1)
}

fn builder<'a>(
    app: &'a AppHandle,
    label: &str,
    page: &str,
    title: &str,
) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    let b = WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into())).title(title);
    // No title bar on macOS: the page runs up under the traffic lights, and
    // app.css keeps its top clear of them under the mac class. Elsewhere
    // the window manager draws the title bar above the page.
    #[cfg(target_os = "macos")]
    let b = b
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .initialization_script("document.documentElement.classList.add('mac')");
    b
}

/// The window `label` on screen, built from `make` first when it is not
/// open; `failed` says in the log what could not be opened.
fn show_window<'a>(
    app: &'a AppHandle,
    label: &str,
    failed: &str,
    make: impl FnOnce() -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle>,
) {
    let w = match app.get_webview_window(label) {
        Some(w) => w,
        None => match build(make()) {
            Ok(w) => w,
            Err(e) => {
                log::error(format!("{failed}: {e}"));
                return;
            }
        },
    };
    present(app, &w);
}

/// The Host Settings window: the hosts of the ssh config, each with its page of
/// connection, credentials and configuration. No longer what the app
/// opens with (`show_home`): a Console's host menu and the menu bar
/// menu's host submenus open it.
pub fn show_main(app: &AppHandle) {
    show_window(app, MAIN, "cannot open the Host Settings window", || {
        sized(
            builder(app, MAIN, "index.html", "Host Settings"),
            &MAIN_SIZES,
        )
        .center()
    });
}

/// The Host Settings window with `host` selected. Its page may not be there yet
/// to hear `select-host` (the window is built when first asked for), so
/// the host is also kept for the page to ask for when it starts
/// (`take_host_to_show`).
pub fn show_host(app: &AppHandle, host: &str) {
    *HOST_TO_SHOW.lock().unwrap_or_else(|e| e.into_inner()) = Some(host.to_string());
    show_main(app);
    let _ = app.emit_to(MAIN, "select-host", host);
}

static HOST_TO_SHOW: Mutex<Option<String>> = Mutex::new(None);

/// The host the Host Settings window was opened for, once.
pub fn take_host_to_show() -> Option<String> {
    HOST_TO_SHOW
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
}

/// The Console that had the keyboard last, by label, and the host it
/// showed then: the window `show_home` brings up, and the host it opens
/// a Console on when none is left.
static HOME: Mutex<Option<(String, String)>> = Mutex::new(None);

/// When the menu bar item's panel was last put away because the
/// keyboard left it: the click on the item that took the keyboard is
/// not also the click that opens it again.
static TRAY_HIDDEN: Mutex<Option<Instant>> = Mutex::new(None);
const TRAY_SAME_CLICK: Duration = Duration::from_millis(300);
/// The application in front (its pid) when the panel came over it, ours
/// not being active then: made active again when the panel is put away
/// with the keyboard, as for the quick terminal (`hide_quick`).
static TRAY_OVER: Mutex<Option<i32>> = Mutex::new(None);

/// The menu bar item's panel, the page `traypanel.html`: shown under
/// the item (`under`, the middle of its lower edge in physical pixels;
/// at the pointer without, which is the menu's item on a panel that
/// reports no click), put away when it is there. No Dock tile comes
/// with it, and it goes with the keyboard.
pub fn toggle_tray_panel(app: &AppHandle, under: Option<(f64, f64)>) {
    let open = app.get_webview_window(TRAY);
    if open
        .as_ref()
        .is_some_and(|w| w.is_visible().unwrap_or(false))
    {
        hide_tray_panel(app, true);
        return;
    }
    let same_click = TRAY_HIDDEN
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_some_and(|t| t.elapsed() < TRAY_SAME_CLICK);
    if same_click {
        return;
    }
    let w = match open {
        Some(w) => w,
        None => {
            let b = WebviewWindowBuilder::new(app, TRAY, WebviewUrl::App("traypanel.html".into()))
                .title("Shellder")
                .decorations(false)
                .resizable(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .visible_on_all_workspaces(true)
                .inner_size(TRAY_PANEL.0, TRAY_PANEL.1);
            match build(b) {
                Ok(w) => w,
                Err(e) => {
                    log::error(format!("cannot open the menu bar item's panel: {e}"));
                    return;
                }
            }
        }
    };
    let at = under.or_else(|| app.cursor_position().ok().map(|p| (p.x, p.y)));
    if let Some((x, y)) = at {
        place_tray_panel(app, &w, x, y);
    }
    *TRAY_OVER.lock().unwrap_or_else(|e| e.into_inner()) =
        if app_active() { None } else { app_in_front() };
    present(app, &w);
}

/// Under the point, centred on it, and inside its screen: a panel at
/// the screen's foot has the window above the point.
fn place_tray_panel(app: &AppHandle, w: &WebviewWindow, x: f64, y: f64) {
    let Some(screen) = app
        .monitor_from_point(x, y)
        .ok()
        .flatten()
        .or_else(|| app.primary_monitor().ok().flatten())
    else {
        return;
    };
    let size = w
        .outer_size()
        .map(|s| (f64::from(s.width), f64::from(s.height)))
        .unwrap_or((
            TRAY_PANEL.0 * screen.scale_factor(),
            TRAY_PANEL.1 * screen.scale_factor(),
        ));
    let (left, top) = tray_panel_at(
        (x, y),
        size,
        (
            f64::from(screen.position().x),
            f64::from(screen.position().y),
            f64::from(screen.size().width),
            f64::from(screen.size().height),
        ),
        4.0 * screen.scale_factor(),
    );
    let _ = w.set_position(tauri::PhysicalPosition::new(left, top));
}

/// Where a panel of `size` goes for the point `at` on the screen
/// `(x, y, width, height)`: centred under it with `gap` between, kept
/// `gap` inside the screen's sides, and above the point when it would
/// run off the screen's foot.
fn tray_panel_at(
    at: (f64, f64),
    size: (f64, f64),
    screen: (f64, f64, f64, f64),
    gap: f64,
) -> (i32, i32) {
    let (sx, sy, sw, sh) = screen;
    let left = (at.0 - size.0 / 2.0)
        .min(sx + sw - size.0 - gap)
        .max(sx + gap);
    let mut top = at.1 + gap;
    if top + size.1 > sy + sh {
        top = (at.1 - gap - size.1).max(sy);
    }
    (left.round() as i32, top.round() as i32)
}

/// The panel as tall as its page needs (`height`, in points), no taller
/// than [`TRAY_PANEL_TALLEST`].
pub fn fit_tray_panel(app: &AppHandle, height: f64) {
    if let Some(w) = app.get_webview_window(TRAY) {
        let h = height.clamp(80.0, TRAY_PANEL_TALLEST);
        let _ = w.set_size(tauri::LogicalSize::new(TRAY_PANEL.0, h));
    }
}

/// The panel away. `by_key` when it goes while it has the keyboard (Esc,
/// the item clicked again, a row chosen): the application it came over
/// is made active first, or AppKit would bring a Console forward over
/// it. Without, the keyboard has left it already.
pub fn hide_tray_panel(app: &AppHandle, by_key: bool) {
    let Some(w) = app.get_webview_window(TRAY) else {
        return;
    };
    unwant(TRAY);
    if !w.is_visible().unwrap_or(false) {
        return;
    }
    let over = TRAY_OVER.lock().unwrap_or_else(|e| e.into_inner()).take();
    if by_key {
        if let Some(pid) = over {
            activate_app(pid);
        }
    } else {
        *TRAY_HIDDEN.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
    }
    let _ = w.hide();
}

/// A Console window got the keyboard, or the one that has it was
/// switched to another host: it is the app's home from now on, and its
/// host is kept in the prefs for the next launch.
fn home_is(label: &str) {
    if !label.starts_with("console-") {
        return;
    }
    let Some(host) = showing(|m| m.get(label).cloned()) else {
        return;
    };
    let mut home = HOME.lock().unwrap_or_else(|e| e.into_inner());
    let known = home.as_ref().is_some_and(|(_, h)| *h == host);
    *home = Some((label.to_string(), host.clone()));
    drop(home);
    if !known {
        // A file written: off the thread the window's events come on.
        std::thread::spawn(move || {
            if prefs::load().home_host.as_deref() != Some(host.as_str()) {
                if let Err(e) = prefs::update(|p| p.home_host = Some(host)) {
                    log::warn(format!("cannot keep the Console's host: {e}"));
                }
            }
        });
    }
}

/// The host a first Console opens on: the one kept from the last run
/// while the ssh config still has it, this machine otherwise.
fn home_host(kept: Option<String>, hosts: &[String]) -> String {
    match kept {
        Some(h) if ssh::is_local(&h) || hosts.contains(&h) => h,
        _ => ssh::LOCAL.to_string(),
    }
}

/// The Console window that is the app's home: the one that had the
/// keyboard last, or any other while that one is gone.
fn home_window(app: &AppHandle) -> Option<WebviewWindow> {
    let last = HOME
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .map(|(l, _)| l.clone());
    last.and_then(|l| app.get_webview_window(&l)).or_else(|| {
        let mut all: Vec<_> = own_windows(app)
            .into_iter()
            .filter(|w| w.label().starts_with("console-"))
            .collect();
        all.sort_by(|a, b| a.label().cmp(b.label()));
        all.into_iter().next()
    })
}

/// What the app opens with (a launch, the Dock tile, the menu bar icon,
/// *Open Shellder*): a Console. The one that had the keyboard last when
/// there is one, else a new one on the host of the last run's, this
/// machine the first time. The hosts' switches are in its host menu; the
/// Host Settings window is opened from there.
pub fn show_home(app: &AppHandle) {
    if platform::phone_ui() {
        show_phone(app);
        return;
    }
    if let Some(w) = home_window(app) {
        present(app, &w);
        return;
    }
    let hosts: Vec<String> = app
        .try_state::<Arc<Model>>()
        .map(|m| m.snapshot().hosts.into_iter().map(|h| h.alias).collect())
        .unwrap_or_default();
    show_console(app, &home_host(prefs::load().home_host, &hosts));
}

/// The phone's window: the screen on a phone, a phone's size on a
/// desktop (`SHELLDER_PHONE`), with the title bar of the system's.
fn show_phone(app: &AppHandle) {
    show_window(app, PHONE, "cannot open the window", || {
        let b = WebviewWindowBuilder::new(app, PHONE, WebviewUrl::App("phone.html".into()))
            .title("Shellder");
        if cfg!(mobile) {
            b
        } else {
            b.inner_size(390.0, 844.0).min_inner_size(320.0, 480.0)
        }
    });
}

/// A click on the Dock tile, or the bundle launched again: a window on
/// screen needs nothing; a window minimized to the Dock (a Console, say)
/// comes back out, no other beside it; only an app with no window open
/// gets its home, a Console.
pub fn reopen(app: &AppHandle) {
    let open = own_windows(app);
    if open.iter().any(|w| w.is_visible().unwrap_or(false)) {
        return;
    }
    if let Some(w) = open.iter().find(|w| w.is_minimized().unwrap_or(false)) {
        present(app, w);
        return;
    }
    show_home(app);
}

/// The menu bar icon: bring the Console up, or put it away when it is
/// already in front. Away means what closing it means (background or
/// quit, per Settings), except that a click never quits and closes no
/// tab: the window is hidden, its terminals going on, and the next
/// click brings it back.
pub fn toggle_home(app: &AppHandle) {
    if let Some(w) = home_window(app) {
        if w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false) {
            let _ = w.hide();
            if !any_open(app, None) {
                apply_activation_policy(app, false);
            }
            return;
        }
    }
    show_home(app);
}

/// The Settings window, one for the app: its own settings (General,
/// Connections) and the Console's (the terminals' look and manners, the
/// quick terminal, the theme files, the keys), a page each. With `page`
/// it comes up on that page, on the one it showed last without. The
/// window's page may not exist yet to hear `settings-page` (the window is
/// built when first asked for), so the page is also kept for it to ask
/// for when it starts (`take_settings_page`).
pub fn show_settings(app: &AppHandle, page: Option<&str>) {
    *SETTINGS_PAGE.lock().unwrap_or_else(|e| e.into_inner()) = page.map(str::to_string);
    if let Some(page) = page {
        let _ = app.emit_to(TERMPREFS, "settings-page", page);
    }
    show_window(app, TERMPREFS, "cannot open the settings window", || {
        sized(
            builder(app, TERMPREFS, "consoleprefs.html", "Shellder Settings"),
            &TERMPREFS_SIZES,
        )
        .center()
    });
}

static SETTINGS_PAGE: Mutex<Option<String>> = Mutex::new(None);

/// The page the Settings window was last opened for, once.
pub fn take_settings_page() -> Option<String> {
    SETTINGS_PAGE
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
}

/// The Files window of one host: its tree next to this machine's.
pub fn show_files(app: &AppHandle, host: &str) {
    let label = files_label(host);
    let failed = format!("{host}: cannot open the Files window");
    show_window(app, &label, &failed, || {
        let page = format!("files.html?host={}", urlencode(host));
        sized(
            builder(app, &label, &page, &format!("Files — {host}")),
            &FILES_SIZES,
        )
        .center()
    });
}

/// The Console window of one host: what it is doing, and its tmux
/// sessions, one of which the window can open (the page measures its
/// terminal and asks for it with `term_open`).
pub fn show_console(app: &AppHandle, host: &str) {
    match console_showing(app, host) {
        Some(w) => present(app, &w),
        None => new_console(app, host),
    }
}

/// A window brought up for a click on one of its notifications
/// (`notices`): shown and given the keyboard, the quick terminal dropped
/// in from the top as its key brings it. False when the window is gone.
pub fn bring_up(app: &AppHandle, label: &str) -> bool {
    let Some(w) = app.get_webview_window(label) else {
        return false;
    };
    if label == QUICK && !w.is_visible().unwrap_or(false) {
        drop_quick(app, &w);
    } else {
        present(app, &w);
    }
    true
}

/// One more Console window on the host, whether or not it has one (⌘N
/// in a Console window). The label is the host's, unless a window still
/// has it (one switched to another host, another host's alias coming
/// to the same label, or the host's own): then the next free one.
pub fn new_console(app: &AppHandle, host: &str) {
    // An earlier run's terminals, left when it ended without hanging them
    // up, would hold their sessions on the user's master and refuse this
    // window's tabs theirs (MaxSessions): hang them up first, off the
    // thread that opens the window (one `ps`).
    std::thread::spawn(ssh::kill_orphans);
    let base = console_label(host);
    let mut label = base.clone();
    let mut n = 1;
    while app.get_webview_window(&label).is_some() {
        n += 1;
        label = format!("{base}-{n}");
    }
    let page = format!("console.html?host={}", urlencode(host));
    match build_unpainted(
        glass(
            sized(
                builder(app, &label, &page, console_title(host)),
                &CONSOLE_SIZES,
            )
            .center(),
        ),
        false,
    ) {
        Ok(w) => {
            showing(|m| m.insert(label, host.to_string()));
            apply_terminal_effects(app);
            present(app, &w);
        }
        Err(e) => log::error(format!("{host}: cannot open the Console window: {e}")),
    }
}

/// A Console's immersive mode (`console_immersive`): the page shows the
/// terminals alone, and the window gives up its title bar, whose buttons
/// lay over the page's top bar on macOS and would lie over a terminal
/// now; back out of it, the title bar returns. Elsewhere the window
/// manager's title bar stays: it is what moves the window.
pub fn set_immersive(w: &WebviewWindow, on: bool) {
    #[cfg(target_os = "macos")]
    {
        if let Err(e) = w.set_decorations(!on) {
            log::warn(format!("{}: cannot change the decorations: {e}", w.label()));
        }
        immersive(|m| {
            if on {
                m.insert(w.label().to_string());
            } else {
                m.remove(w.label());
            }
        });
        // The small corner of an immersive window, once the decorations
        // have gone (tao takes them on the main queue, asynchronously).
        if on {
            let w = w.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(150));
                let w2 = w.clone();
                let _ = w.run_on_main_thread(move || match_corners(&w2));
            });
        }
        // Decorations back are a plain title bar (tao sets a mask of its
        // own, without the full-size content view the window was built
        // with), which would push the page down by its height: the
        // overlay style is put back once that mask has landed (tao sets
        // it on the main queue, asynchronously; the style change reads
        // the mask as it is then).
        // The frame as it was: the title bar's coming and going has moved
        // the content rectangle, and the window with it.
        if !on {
            let frame = w.outer_position().ok().zip(w.outer_size().ok());
            let w = w.clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(150));
                let w2 = w.clone();
                let _ = w.run_on_main_thread(move || {
                    if let Err(e) = w2.set_title_bar_style(tauri::TitleBarStyle::Overlay) {
                        log::warn(format!(
                            "{}: cannot put the title bar back: {e}",
                            w2.label()
                        ));
                    }
                    if let Some((pos, size)) = frame {
                        let _ = w2.set_size(size);
                        let _ = w2.set_position(pos);
                    }
                    // The title bar back is a corner computed afresh.
                    match_corners(&w2);
                });
            });
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (w, on);
}

/// A span on one axis of a screen's work area: the half at its start
/// (left, top), the whole of it, or the half at its end.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Span {
    Start,
    Whole,
    End,
}

/// A rectangle in logical points: a work area or a window's frame. The
/// screens' own points, not pixels, so that screens of different scale
/// factors lie in one plane and a window keeps its size across them.
#[derive(Clone, Copy, PartialEq, Debug)]
struct Rect {
    x: f64,
    y: f64,
    w: f64,
    h: f64,
}

impl Rect {
    fn of(m: &tauri::Monitor) -> Rect {
        let s = m.scale_factor();
        let p: tauri::LogicalPosition<f64> = m.work_area().position.to_logical(s);
        let z: tauri::LogicalSize<f64> = m.work_area().size.to_logical(s);
        Rect {
            x: p.x,
            y: p.y,
            w: z.width,
            h: z.height,
        }
    }

    /// The two halves of an axis of length `len` from `at`: the start's
    /// length, and where the end's begins.
    fn halves(at: f64, len: f64) -> (f64, f64) {
        let first = (len / 2.0).floor();
        (first, at + first)
    }

    /// Which span of the area's axis (`at`, `len`) a window's (`p`, `n`)
    /// fills, within a few points, or None when it is free there.
    fn span(at: f64, len: f64, p: f64, n: f64) -> Option<Span> {
        let near = |a: f64, b: f64| (a - b).abs() <= 6.0;
        let (first, second) = Rect::halves(at, len);
        if near(p, at) && near(n, len) {
            Some(Span::Whole)
        } else if near(p, at) && near(n, first) {
            Some(Span::Start)
        } else if near(p, second) && near(n, len - first) {
            Some(Span::End)
        } else {
            None
        }
    }

    /// The start and length of a span of the axis (`at`, `len`).
    fn place(at: f64, len: f64, span: Span) -> (f64, f64) {
        let (first, second) = Rect::halves(at, len);
        match span {
            Span::Start => (at, first),
            Span::Whole => (at, len),
            Span::End => (second, len - first),
        }
    }
}

/// The screen `step` places after `from` (-1 the one before, 1 the one
/// after) among `all`, the screens taken from left to right and, side
/// by side, from top to bottom, wrapping round at the ends. None with a
/// single screen.
fn next_screen(from: &Rect, all: &[Rect], step: i32) -> Option<Rect> {
    let mut order: Vec<Rect> = all.to_vec();
    order.sort_by(|a, b| a.x.total_cmp(&b.x).then(a.y.total_cmp(&b.y)));
    let n = order.len();
    if n < 2 {
        return None;
    }
    let at = order.iter().position(|r| r == from)?;
    Some(order[(at as i32 + step).rem_euclid(n as i32) as usize])
}

/// The window's screen, its frame and the span it fills on each axis
/// (None where it is free), in logical points; None full screen or
/// with no screen to read.
fn where_now(w: &WebviewWindow) -> Option<(Rect, Rect, Option<Span>, Option<Span>)> {
    if w.is_fullscreen().unwrap_or(false) {
        return None;
    }
    let m = w.current_monitor().ok().flatten()?;
    let area = Rect::of(&m);
    let scale = w.scale_factor().unwrap_or(1.0);
    let pos: tauri::LogicalPosition<f64> = w.outer_position().ok()?.to_logical(scale);
    let size: tauri::LogicalSize<f64> = w.outer_size().ok()?.to_logical(scale);
    let frame = Rect {
        x: pos.x,
        y: pos.y,
        w: size.width,
        h: size.height,
    };
    let now_h = Rect::span(area.x, area.w, frame.x, frame.w);
    let now_v = Rect::span(area.y, area.h, frame.y, frame.h);
    Some((area, frame, now_h, now_v))
}

/// The window on the screen before (`step` -1) or after (1) its own,
/// the screens taken from left to right and round at the ends
/// (`window_screen`): where it was, the same half or quarter, or, free,
/// its size and its distance from the screen's top left corner, held
/// within the screen. Nothing with a single screen, or full screen.
pub fn to_screen(w: &WebviewWindow, step: i32) {
    let Some((area, frame, now_h, now_v)) = where_now(w) else {
        return;
    };
    let screens: Vec<Rect> = w
        .available_monitors()
        .map(|ms| ms.iter().map(Rect::of).collect())
        .unwrap_or_default();
    let Some(target) = next_screen(&area, &screens, step) else {
        return;
    };
    let axis = |span: Option<Span>, at: f64, len: f64, p: f64, n: f64, from: f64| -> (f64, f64) {
        match span {
            Some(s) => Rect::place(at, len, s),
            None => {
                let n = n.min(len);
                ((p - from + at).min(at + len - n).max(at), n)
            }
        }
    };
    let (x, width) = axis(now_h, target.x, target.w, frame.x, frame.w, area.x);
    let (y, height) = axis(now_v, target.y, target.h, frame.y, frame.h, area.y);
    if w.is_maximized().unwrap_or(false) {
        let _ = w.unmaximize();
    }
    lift_minimum(w);
    place(
        w,
        Rect {
            x,
            y,
            w: width,
            h: height,
        },
    );
}

/// The window's minimum size taken off, once, before the snap keys
/// size it: a quarter of a small screen is narrower than the Console's
/// minimum, which would hold the window back, and `keep_above_minimum`
/// would then put it back to the default size.
fn lift_minimum(w: &WebviewWindow) {
    if unbounded(|u| u.insert(w.label().to_string())) {
        let _ = w.set_min_size::<tauri::LogicalSize<f64>>(None);
    }
}

/// The window in a half of its screen's work area, a quarter, or the
/// whole of it (the snap-* keys). `h` "left" or "right": the window
/// takes that half, keeping its height (a top half becomes the top
/// left quarter); in that half already, nothing. `v` "top" or
/// "bottom": one step that way on the vertical axis, bottom half to
/// the full height to the top half (so a quarter goes back to its
/// half, then on to the other quarter), keeping its width; at the top
/// already, nothing. Both "full": the whole work area, and pressed
/// there again, back to the frame it had. Where the window is now is
/// read off its frame, within a few points; a window placed anywhere
/// else counts as whole on both axes. The window's minimum size is
/// lifted first, so a quarter of a small screen fits. Nothing happens
/// full screen; another screen is `to_screen`.
pub fn snap(w: &WebviewWindow, h: Option<&str>, v: Option<&str>) {
    // The frame a window had before it was given the whole screen, by
    // label: what snap-fill goes back to when pressed again there.
    static FREE: std::sync::Mutex<Option<HashMap<String, Rect>>> = std::sync::Mutex::new(None);
    let Some((area, frame, now_h, now_v)) = where_now(w) else {
        return;
    };
    let mut free = FREE.lock().unwrap_or_else(|e| e.into_inner());
    let free = free.get_or_insert_with(HashMap::new);
    let fill = h == Some("full") && v == Some("full");
    if fill && now_h == Some(Span::Whole) && now_v == Some(Span::Whole) {
        if let Some(r) = free.remove(w.label()) {
            place(w, r);
        }
        return;
    }
    let mut span_h = now_h.unwrap_or(Span::Whole);
    let mut span_v = now_v.unwrap_or(Span::Whole);
    if fill {
        free.insert(w.label().to_string(), frame);
        span_h = Span::Whole;
        span_v = Span::Whole;
    } else if let Some(side) = h {
        let want = if side == "left" {
            Span::Start
        } else {
            Span::End
        };
        if now_h == Some(want) {
            return;
        }
        span_h = want;
    } else if let Some(way) = v {
        let up = way == "top";
        span_v = match (now_v, up) {
            (Some(Span::End), true) | (Some(Span::Start), false) => Span::Whole,
            (Some(Span::Start), true) | (Some(Span::End), false) => return,
            (_, true) => Span::Start,
            (_, false) => Span::End,
        };
    } else {
        return;
    }
    let (x, width) = Rect::place(area.x, area.w, span_h);
    let (y, height) = Rect::place(area.y, area.h, span_v);
    if w.is_maximized().unwrap_or(false) {
        let _ = w.unmaximize();
    }
    lift_minimum(w);
    place(
        w,
        Rect {
            x,
            y,
            w: width,
            h: height,
        },
    );
}

/// The window at a frame in logical points: its size first, then its
/// position, so a size the window manager holds back never leaves it
/// over an edge.
fn place(w: &WebviewWindow, r: Rect) {
    let _ = w.set_size(tauri::LogicalSize::new(r.w, r.h));
    let _ = w.set_position(tauri::LogicalPosition::new(r.x, r.y));
}

/// The quick terminal (the key in Settings, from any application): a
/// window with nothing but a shell on `host` (the Console page in its
/// quick mode: no bar, no column, no tab row), without decorations,
/// over every other window, as long as an edge of the screen the pointer
/// is on and a third of the screen deep, slid in from that edge (the
/// top, or the one chosen in Settings: `Edge`); the key again,
/// Esc at the prompt or the keyboard going elsewhere take it away, and
/// the shell lives on, hidden, for the next time. Built once; a change
/// of host in Settings replaces it.
pub fn toggle_quick_terminal(app: &AppHandle, host: &str) {
    if let Some(w) = app.get_webview_window(QUICK) {
        let same = showing(|m| m.get(QUICK).map(|h| h == host).unwrap_or(false));
        if !same {
            // Another host in Settings: the page switches in place (its
            // shells are hung up and one starts on the new host), the way
            // a Console switches; the window stays.
            showing(|m| m.insert(QUICK.to_string(), host.to_string()));
            if let Err(e) = app.emit_to(QUICK, "console-host", serde_json::json!({ "host": host }))
            {
                log::error(format!("quick terminal: cannot switch to {host}: {e}"));
            }
            drop_quick(app, &w);
            return;
        } else if w.is_visible().unwrap_or(false) {
            hide_quick(app);
            return;
        } else {
            drop_quick(app, &w);
            return;
        }
    }
    // Building the window makes the app active (wry does, as the web
    // view goes into the window), and an app made active has AppKit
    // key the window of its that had the keyboard last, a Console, and
    // bring it forward: over the application the quick terminal was
    // called up over. So the window is built shown and key, just past
    // the screen's edge where nothing of it is seen (or where it will
    // lie, when another screen is past that edge: unpainted, it shows
    // nothing there either until its page has drawn), and that
    // activation finds it the key window and moves nothing else. The
    // application in front is noted before that, for `hide_quick` to
    // give the keyboard back to.
    let place = quick_place(app);
    if place.is_some() {
        *QUICK_OVER.lock().unwrap_or_else(|e| e.into_inner()) = app_in_front();
        QUICK_PLACING.store(true, std::sync::atomic::Ordering::SeqCst);
    }
    let page = format!("console.html?host={}&quick=1", urlencode(host));
    let mut b = builder(app, QUICK, &page, "Shellder")
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible_on_all_workspaces(true)
        .resizable(true)
        .inner_size(800.0, 300.0);
    if let Some(p) = &place {
        b = b
            .inner_size(p.width as f64 / p.scale, p.height as f64 / p.scale)
            .position(p.away.0 as f64 / p.scale, p.away.1 as f64 / p.scale);
    }
    match build_unpainted(glass(b), place.is_some()) {
        Ok(w) => {
            showing(|m| m.insert(QUICK.to_string(), host.to_string()));
            over_full_screen(&w);
            apply_terminal_effects(app);
            drop_quick(app, &w);
        }
        Err(e) => log::error(format!("{host}: cannot open the quick terminal: {e}")),
    }
}

/// The screen edge the quick terminal comes in from and lies along
/// (`quick_edge` in the prefs: the top without).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Edge {
    Top,
    Bottom,
    Left,
    Right,
}

impl Edge {
    pub fn of(name: Option<&str>) -> Edge {
        match name {
            Some("bottom") => Edge::Bottom,
            Some("left") => Edge::Left,
            Some("right") => Edge::Right,
            _ => Edge::Top,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Edge::Top => "top",
            Edge::Bottom => "bottom",
            Edge::Left => "left",
            Edge::Right => "right",
        }
    }

    /// Along the screen's width (the top and the bottom) or its height.
    fn level(self) -> bool {
        matches!(self, Edge::Top | Edge::Bottom)
    }
}

/// A rectangle of the desktop, in pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Area {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
}

impl Area {
    fn of(position: &tauri::PhysicalPosition<i32>, size: &tauri::PhysicalSize<u32>) -> Area {
        Area {
            x: position.x,
            y: position.y,
            w: size.width,
            h: size.height,
        }
    }

    fn meets(&self, o: &Area) -> bool {
        self.x < o.x + o.w as i32
            && o.x < self.x + self.w as i32
            && self.y < o.y + o.h as i32
            && o.y < self.y + self.h as i32
    }
}

/// The quick terminal's size from its two shares: `along` its edge and
/// `deep` out of it, of the room `work` (the prefs' `quick_width` and
/// `quick_height`, which are the window's width and height along the
/// top or the bottom, and the other way round along a side: a third of
/// the screen deep and the whole edge long, whichever edge).
fn quick_size(edge: Edge, work: Area, along: f64, deep: f64) -> (u32, u32) {
    let along = along.clamp(0.2, 1.0);
    let deep = deep.clamp(0.1, 1.0);
    if edge.level() {
        (
            (work.w as f64 * along) as u32,
            (work.h as f64 * deep) as u32,
        )
    } else {
        (
            (work.w as f64 * deep) as u32,
            (work.h as f64 * along) as u32,
        )
    }
}

/// Where a quick terminal of that size lies: against its edge of the
/// room `work` (the screen without the menu bar and the Dock), centred
/// along it.
fn quick_rest(edge: Edge, work: Area, (w, h): (u32, u32)) -> (i32, i32) {
    let mid_x = work.x + (work.w.saturating_sub(w) / 2) as i32;
    let mid_y = work.y + (work.h.saturating_sub(h) / 2) as i32;
    match edge {
        Edge::Top => (mid_x, work.y),
        Edge::Bottom => (mid_x, work.y + work.h as i32 - h as i32),
        Edge::Left => (work.x, mid_y),
        Edge::Right => (work.x + work.w as i32 - w as i32, mid_y),
    }
}

/// Where it waits before it slides in, nothing of it seen: above the
/// room's top, under the menu bar, which is drawn over it; past the
/// whole screen's edge on the other sides, the Dock not being as long
/// as its edge. With another screen there it would be seen on that one,
/// and slide across it: then it waits where it lies, and comes without
/// a slide.
fn quick_away(
    edge: Edge,
    work: Area,
    screen: Area,
    (w, h): (u32, u32),
    others: &[Area],
) -> (i32, i32) {
    let (x, y) = quick_rest(edge, work, (w, h));
    let away = match edge {
        Edge::Top => (x, work.y - h as i32),
        Edge::Bottom => (x, screen.y + screen.h as i32),
        Edge::Left => (screen.x - w as i32, y),
        Edge::Right => (screen.x + screen.w as i32, y),
    };
    let there = Area {
        x: away.0,
        y: away.1,
        w,
        h,
    };
    if others.iter().any(|o| there.meets(o)) {
        (x, y)
    } else {
        away
    }
}

/// Where the quick terminal goes: on the screen the pointer is on, along
/// the edge chosen (the top without) and centred, the size it was last
/// dragged to (as shares of the screen, so another screen gets the same
/// look); `away` is where it slides in from. In the screen's pixels,
/// with its scale for a builder's points.
struct QuickPlace {
    x: i32,
    y: i32,
    away: (i32, i32),
    width: u32,
    height: u32,
    scale: f64,
}

fn quick_place(app: &AppHandle) -> Option<QuickPlace> {
    let m = app
        .cursor_position()
        .ok()
        .and_then(|p| app.monitor_from_point(p.x, p.y).ok().flatten())
        .or_else(|| app.primary_monitor().ok().flatten())?;
    let area = m.work_area();
    let work = Area::of(&area.position, &area.size);
    let screen = Area::of(m.position(), m.size());
    let others: Vec<Area> = app
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|o| Area::of(o.position(), o.size()))
        .filter(|o| *o != screen)
        .collect();
    let p = prefs::load();
    let edge = Edge::of(p.quick_edge.as_deref());
    let size = quick_size(
        edge,
        work,
        p.quick_width.unwrap_or(QUICK_WIDTH),
        p.quick_height.unwrap_or(QUICK_HEIGHT),
    );
    let (x, y) = quick_rest(edge, work, size);
    Some(QuickPlace {
        x,
        y,
        away: quick_away(edge, work, screen, size, &others),
        width: size.0,
        height: size.1,
        scale: m.scale_factor(),
    })
}

/// The quick terminal where `quick_place` puts it: placed just past the
/// screen's edge, shown, and slid in over a moment (`slide_quick`, once
/// its page has drawn itself when the window is new).
fn drop_quick(app: &AppHandle, w: &WebviewWindow) {
    // Coming over another application: that one has the keyboard back
    // when the quick terminal goes away with it (`hide_quick`). Not when
    // it is up already (another host in Settings), nor when it was just
    // built shown (`toggle_quick_terminal` noted it before building).
    QUICK_TURN.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    if !w.is_visible().unwrap_or(false) {
        *QUICK_OVER.lock().unwrap_or_else(|e| e.into_inner()) = app_in_front();
    }
    let Some(p) = quick_place(app) else {
        present(app, w);
        return;
    };
    // Placing, until the slide is done: the `Resized` the size change
    // sends arrives later, and is not the user's drag.
    QUICK_PLACING.store(true, std::sync::atomic::Ordering::SeqCst);
    let _ = w.set_size(tauri::PhysicalSize::new(p.width, p.height));
    let _ = w.set_position(tauri::PhysicalPosition::new(p.away.0, p.away.1));
    *QUICK_SLIDE.lock().unwrap_or_else(|e| e.into_inner()) = Some((p.away, (p.x, p.y)));
    present(app, w);
}

/// The slide `drop_quick` left for `present` to run as the window comes
/// on screen: from where it waits to where it lies.
type Slide = ((i32, i32), (i32, i32));
static QUICK_SLIDE: Mutex<Option<Slide>> = Mutex::new(None);

/// The slide: a few steps over about a tenth of a second, from past the
/// screen's edge to along it.
fn slide_quick(app: &AppHandle) {
    let Some((from, to)) = QUICK_SLIDE.lock().unwrap_or_else(|e| e.into_inner()).take() else {
        return;
    };
    let app = app.clone();
    std::thread::spawn(move || {
        const STEPS: i32 = 8;
        for i in 1..=STEPS {
            std::thread::sleep(std::time::Duration::from_millis(14));
            let a = app.clone();
            let x = to.0 - ((to.0 - from.0) * (STEPS - i)) / STEPS;
            let y = to.1 - ((to.1 - from.1) * (STEPS - i)) / STEPS;
            let _ = app.run_on_main_thread(move || {
                if let Some(w) = a.get_webview_window(QUICK) {
                    let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
                }
                if i == STEPS {
                    QUICK_PLACING.store(false, std::sync::atomic::Ordering::SeqCst);
                }
            });
        }
    });
}

/// The quick terminal is being placed by `drop_quick`: its resize is
/// not the user's to remember.
static QUICK_PLACING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// The shares last saved (read from the prefs at first use): a resize
/// that changes nothing writes nothing.
static QUICK_SAVED: Mutex<Option<(f64, f64)>> = Mutex::new(None);

/// The user dragged the quick terminal's edge: it stays against its
/// edge of the screen and centred along it (both sides move at once),
/// and its size is remembered as shares of the screen, once the drag has
/// rested.
fn quick_resized(window: &tauri::Window, size: tauri::PhysicalSize<u32>) {
    if QUICK_PLACING.load(std::sync::atomic::Ordering::SeqCst)
        || !window.is_visible().unwrap_or(false)
    {
        return;
    }
    let Ok(Some(m)) = window.current_monitor() else {
        return;
    };
    let area = m.work_area();
    let work = Area::of(&area.position, &area.size);
    let edge = Edge::of(prefs::load().quick_edge.as_deref());
    let (x, y) = quick_rest(edge, work, (size.width, size.height));
    let _ = window.set_position(tauri::PhysicalPosition::new(x, y));
    let share = |part: u32, whole: u32, least: f64| {
        ((part as f64 / whole.max(1) as f64).clamp(least, 1.0) * 1000.0).round() / 1000.0
    };
    // Along the edge, then out of it (`quick_size`).
    let (wf, hf) = if edge.level() {
        (
            share(size.width, work.w, 0.2),
            share(size.height, work.h, 0.1),
        )
    } else {
        (
            share(size.height, work.h, 0.2),
            share(size.width, work.w, 0.1),
        )
    };
    {
        let mut saved = QUICK_SAVED.lock().unwrap_or_else(|e| e.into_inner());
        if saved.is_none() {
            let p = prefs::load();
            *saved = Some((
                p.quick_width.unwrap_or(QUICK_WIDTH),
                p.quick_height.unwrap_or(QUICK_HEIGHT),
            ));
        }
        if *saved == Some((wf, hf)) {
            return;
        }
        *saved = Some((wf, hf));
    }
    // Every step of the drag puts the write off again: the size written
    // is the one the drag rested at.
    after("quick-size", Duration::from_millis(500), true, move || {
        let _ = prefs::update(|p| {
            p.quick_width = Some(wf);
            p.quick_height = Some(hf);
        });
    });
}

/// The quick terminal lost the keyboard: away, unless the keyboard went
/// to another window of ours (the prompt window asking for its shell's
/// login, a Console), which gives it back. Judged a moment later, since
/// the window taking the keyboard is told after the one losing it.
fn quick_unfocused(app: &AppHandle) {
    let app = app.clone();
    after(
        "quick-unfocused",
        Duration::from_millis(150),
        true,
        move || {
            let a = app.clone();
            let _ = app.run_on_main_thread(move || {
                let ours = own_windows(&a)
                    .iter()
                    .any(|w| w.is_focused().unwrap_or(false));
                if !ours {
                    hide_quick(&a);
                }
            });
        },
    );
}

/// When the quick terminal last came on screen. Dropped over another
/// application, it is made the key window while the app is not yet
/// active, and the app becoming active a moment later can give the
/// keyboard back to the window of ours that had it last, a Console,
/// with the quick terminal on screen over it: a window of ours taking
/// the keyboard that soon hands it back (`quick_keeps_keyboard`).
static QUICK_SHOWN: Mutex<Option<Instant>> = Mutex::new(None);
const QUICK_KEEPS_KEYBOARD: Duration = Duration::from_millis(800);

/// Another window of ours took the keyboard: the quick terminal's again
/// when it came on screen just now and is still there. The prompt
/// window keeps it: it asks for the quick terminal's own login.
fn quick_keeps_keyboard(app: &AppHandle) {
    let just_shown = QUICK_SHOWN
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .is_some_and(|t| t.elapsed() < QUICK_KEEPS_KEYBOARD);
    if !just_shown {
        return;
    }
    if let Some(w) = app.get_webview_window(QUICK) {
        if w.is_visible().unwrap_or(false) {
            log::info("quick terminal: the keyboard went to another window as it came, taken back");
            let _ = w.set_focus();
        }
    }
}

/// The application in front (its pid) when the quick terminal came over
/// it, ours not being active then.
static QUICK_OVER: Mutex<Option<i32>> = Mutex::new(None);
/// Counts the quick terminal's comings and goings: a put-away still
/// waiting for the app to let go (`put_away_quick`) that finds it moved
/// on leaves the window be.
static QUICK_TURN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// How long the put-away waits for the app to let go before it goes on
/// anyway.
const QUICK_LET_GO: Duration = Duration::from_millis(300);

/// The quick terminal away (its shell kept). Going with the keyboard
/// (Esc, the key, ⌘W), the active app is ours: a window of an active
/// app put away has AppKit give the keyboard to another of its windows
/// and bring that one forward, the Host Settings window over the application the
/// quick terminal came over. So that application is made active first,
/// and the window put away once ours has let go.
pub fn hide_quick(app: &AppHandle) {
    let Some(w) = app.get_webview_window(QUICK) else {
        return;
    };
    let turn = QUICK_TURN.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    let over = QUICK_OVER.lock().unwrap_or_else(|e| e.into_inner()).take();
    if w.is_focused().unwrap_or(false) && over.is_some_and(activate_app) {
        put_away_quick(app, turn, Instant::now());
        return;
    }
    let _ = w.hide();
    if !any_open(app, None) {
        apply_activation_policy(app, false);
    }
}

/// The quick terminal put away once the app is no longer active, or
/// after `QUICK_LET_GO` all the same; not if it came again meanwhile.
fn put_away_quick(app: &AppHandle, turn: u64, since: Instant) {
    let app = app.clone();
    after("quick-away", Duration::from_millis(10), true, move || {
        let a = app.clone();
        let _ = app.run_on_main_thread(move || {
            if QUICK_TURN.load(std::sync::atomic::Ordering::SeqCst) != turn {
                return;
            }
            if app_active() && since.elapsed() < QUICK_LET_GO {
                put_away_quick(&a, turn, since);
                return;
            }
            if let Some(w) = a.get_webview_window(QUICK) {
                let _ = w.hide();
            }
            if !any_open(&a, None) {
                apply_activation_policy(&a, false);
            }
        });
    });
}

/// Whether ours is the active application.
#[cfg(target_os = "macos")]
fn app_active() -> bool {
    use objc2::runtime::AnyObject;
    unsafe {
        let ns_app: *mut AnyObject =
            objc2::msg_send![objc2::class!(NSApplication), sharedApplication];
        objc2::msg_send![ns_app, isActive]
    }
}

#[cfg(not(target_os = "macos"))]
fn app_active() -> bool {
    false
}

/// The application in front, when ours is not the active one.
#[cfg(target_os = "macos")]
fn app_in_front() -> Option<i32> {
    use objc2::runtime::AnyObject;
    if app_active() {
        return None;
    }
    unsafe {
        let ws: *mut AnyObject = objc2::msg_send![objc2::class!(NSWorkspace), sharedWorkspace];
        let front: *mut AnyObject = objc2::msg_send![ws, frontmostApplication];
        if front.is_null() {
            return None;
        }
        let pid: libc::pid_t = objc2::msg_send![front, processIdentifier];
        (pid > 0 && pid as u32 != std::process::id()).then_some(pid)
    }
}

#[cfg(not(target_os = "macos"))]
fn app_in_front() -> Option<i32> {
    None
}

/// The application `pid` made active, if it still runs.
#[cfg(target_os = "macos")]
fn activate_app(pid: i32) -> bool {
    use objc2::runtime::AnyObject;
    unsafe {
        let running: *mut AnyObject = objc2::msg_send![
            objc2::class!(NSRunningApplication),
            runningApplicationWithProcessIdentifier: pid as libc::pid_t
        ];
        if running.is_null() {
            return false;
        }
        objc2::msg_send![running, activateWithOptions: 0usize]
    }
}

#[cfg(not(target_os = "macos"))]
fn activate_app(_pid: i32) -> bool {
    false
}

/// An interactive `ssh host` in the user's own terminal, through the
/// `ssh://` URL handler (Terminal unless another application claims it).
/// That ssh is not ours: it asks its questions there, and goes through
/// the master when one is up.
pub fn open_in_terminal_app(app: &AppHandle, host: &str) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let url = format!("ssh://{host}");
    match app.opener().open_url(&url, None::<&str>) {
        Ok(()) => {
            log::info(format!("{host}: shell opened in the ssh:// handler"));
            Ok(())
        }
        Err(e) => {
            log::warn(format!("{host}: could not open a shell: {e}"));
            Err(e.to_string())
        }
    }
}

fn urlencode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// The floating prompt window: shown while a question waits, put away when
/// none does. It works before the Host Settings window exists and while it is closed.
/// The prompt window, for the question at the head of the queue, or
/// hidden when there is none. Its title says who asks: ssh, logging in,
/// or the host, for an action of the Console (`PromptView::about`).
pub fn present_prompt(app: &AppHandle, model: &Arc<Model>, pending: bool) {
    // The phone's page asks the question itself, from the state.
    if platform::phone_ui() {
        return;
    }
    if !pending {
        unwant(PROMPT);
        if let Some(w) = app.get_webview_window(PROMPT) {
            let _ = w.hide();
            if !any_open(app, None) {
                apply_activation_policy(app, false);
            }
        }
        return;
    }
    let w = match app.get_webview_window(PROMPT) {
        Some(w) => w,
        None => {
            let b = WebviewWindowBuilder::new(app, PROMPT, WebviewUrl::App("prompt.html".into()))
                .title("Shellder — ssh is asking")
                .inner_size(500.0, 380.0)
                .resizable(false)
                .always_on_top(true)
                .center();
            match build(b) {
                Ok(w) => {
                    over_full_screen(&w);
                    w
                }
                Err(e) => {
                    log::error(format!("cannot open the prompt window: {e}"));
                    return;
                }
            }
        }
    };
    let title = match model.action_prompt_host() {
        Some(host) => format!("Shellder — {host} is asking"),
        None => "Shellder — ssh is asking".to_string(),
    };
    let _ = w.set_title(&title);
    present(app, &w);
}

/// A Console window back from full screen (seen as a resize while not
/// full screen after one while it was) gets its corner set again
/// (`match_corners`): full screen took it away, and AppKit's own
/// computation of it on the way back is the one the blur does not
/// follow.
#[cfg(target_os = "macos")]
fn left_fullscreen(window: &tauri::Window) {
    static FULL: Mutex<Option<HashSet<String>>> = Mutex::new(None);
    let now = window.is_fullscreen().unwrap_or(false);
    let mut full = FULL.lock().unwrap_or_else(|e| e.into_inner());
    let full = full.get_or_insert_with(HashSet::new);
    let was = if now {
        full.insert(window.label().to_string())
    } else {
        full.remove(window.label())
    };
    if was && !now {
        if let Some(w) = window.get_webview_window(window.label()) {
            match_corners(&w);
        }
    }
}

/// What closing a window means. Closing the last one sends the app to the
/// background (it leaves the Dock and lives in the menu bar) or quits,
/// per Settings. The prompt window never closes on its own: it is hidden
/// when nothing is asked.
pub fn on_window_event(model: &Arc<Model>, window: &tauri::Window, event: &WindowEvent) {
    match event {
        // A window that is gone comes back as a new one, with a new page.
        // A Console window's terminals are hung up here, not when the
        // close was asked for: the page may still ask the user (a
        // command running in a tab) and keep the window.
        WindowEvent::Destroyed => {
            let label = window.label().to_string();
            forget(&label);
            if label.starts_with("console-") || label == QUICK || label == PHONE {
                terminals::close_window(&label);
                activity::forget(window.app_handle(), &label);
            }
            if label != MAIN {
                last_gone(model, window.app_handle(), None);
            }
        }
        WindowEvent::Resized(size) if window.label() == QUICK => quick_resized(window, *size),
        WindowEvent::Resized(size) => {
            keep_above_minimum(window, *size);
            #[cfg(target_os = "macos")]
            if has_terminals(window.label()) {
                left_fullscreen(window);
            }
        }
        // The quick terminal goes away with the keyboard.
        WindowEvent::Focused(false) if window.label() == QUICK => {
            quick_unfocused(window.app_handle())
        }
        // So does the menu bar item's panel.
        WindowEvent::Focused(false) if window.label() == TRAY => {
            hide_tray_panel(window.app_handle(), false)
        }
        WindowEvent::Focused(true)
            if window.label() != QUICK && window.label() != PROMPT && window.label() != TRAY =>
        {
            home_is(window.label());
            quick_keeps_keyboard(window.app_handle())
        }
        // The page follows the appearance by itself; the window behind it
        // has to be told. Not a transparent Console window: it has no
        // colour of its own to keep.
        WindowEvent::ThemeChanged(theme) if !has_terminals(window.label()) => {
            let _ = window.set_background_color(Some(background(Some(*theme))));
        }
        _ => {}
    }
    if let WindowEvent::CloseRequested { api, .. } = event {
        let app = window.app_handle();
        let label = window.label().to_string();
        if label == PROMPT {
            api.prevent_close();
            return;
        }
        if label == TRAY {
            api.prevent_close();
            hide_tray_panel(app, true);
            return;
        }
        if label == MAIN {
            // The Host Settings window is kept (hidden) so its state survives.
            api.prevent_close();
            let _ = window.hide();
            last_gone(model, app, Some(&label));
        }
    }
}

/// A window went: with none left, the app goes to the background
/// (Settings) or quits.
fn last_gone(model: &Arc<Model>, app: &AppHandle, except: Option<&str>) {
    if QUITTING.load(std::sync::atomic::Ordering::SeqCst) || any_open(app, except) {
        return;
    }
    if prefs::load().keep_in_background {
        apply_activation_policy(app, false);
    } else {
        quit(model, app);
    }
}

static QUITTING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Stop the masters, then leave. The windows going down meanwhile do not
/// start it again.
pub fn quit(model: &Arc<Model>, app: &AppHandle) {
    if QUITTING.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return;
    }
    let model = model.clone();
    let app = app.clone();
    std::thread::spawn(move || {
        model.shutdown();
        app.exit(0);
    });
}

#[cfg(test)]
mod tray_panel_tests {
    use super::tray_panel_at;

    const SCREEN: (f64, f64, f64, f64) = (0.0, 0.0, 1440.0, 900.0);

    #[test]
    fn the_panel_hangs_under_the_item_and_stays_on_its_screen() {
        // Centred under the point, a gap below it.
        assert_eq!(
            tray_panel_at((700.0, 24.0), (360.0, 300.0), SCREEN, 4.0),
            (520, 28)
        );
        // An item near the right edge: the panel is kept inside.
        assert_eq!(
            tray_panel_at((1400.0, 24.0), (360.0, 300.0), SCREEN, 4.0),
            (1076, 28)
        );
        assert_eq!(
            tray_panel_at((10.0, 24.0), (360.0, 300.0), SCREEN, 4.0),
            (4, 28)
        );
        // A panel at the screen's foot: the window is above the point.
        assert_eq!(
            tray_panel_at((700.0, 880.0), (360.0, 300.0), SCREEN, 4.0),
            (520, 576)
        );
        // A screen that does not begin at the origin.
        assert_eq!(
            tray_panel_at(
                (1500.0, 24.0),
                (360.0, 300.0),
                (1440.0, 0.0, 1920.0, 1080.0),
                4.0
            ),
            (1444, 28)
        );
    }
}

#[cfg(test)]
mod timer_tests {
    use super::after;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    #[test]
    fn a_job_given_again_runs_once_and_others_run_beside_it() {
        let drag = Arc::new(AtomicUsize::new(0));
        let other = Arc::new(AtomicUsize::new(0));
        for _ in 0..50 {
            let d = drag.clone();
            after("test-drag", Duration::from_millis(400), true, move || {
                d.fetch_add(1, Ordering::SeqCst);
            });
        }
        let o = other.clone();
        after("test-other", Duration::from_millis(10), false, move || {
            o.fetch_add(1, Ordering::SeqCst);
        });
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(other.load(Ordering::SeqCst), 1);
        assert_eq!(drag.load(Ordering::SeqCst), 0);
        std::thread::sleep(Duration::from_millis(800));
        assert_eq!(drag.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_job_given_again_without_restart_keeps_its_time() {
        let ran = Arc::new(AtomicUsize::new(0));
        let r = ran.clone();
        after("test-keep", Duration::from_millis(200), false, move || {
            r.fetch_add(1, Ordering::SeqCst);
        });
        let r = ran.clone();
        after("test-keep", Duration::from_secs(60), false, move || {
            r.fetch_add(10, Ordering::SeqCst);
        });
        std::thread::sleep(Duration::from_millis(800));
        assert_eq!(ran.load(Ordering::SeqCst), 10);
    }
}

#[cfg(test)]
mod quick_tests {
    use super::{quick_away, quick_rest, quick_size, Area, Edge};

    // A screen of 2000 by 1200 at (100, 50), a menu bar of 50 on top and
    // a Dock of 100 at the bottom.
    const SCREEN: Area = Area {
        x: 100,
        y: 50,
        w: 2000,
        h: 1200,
    };
    const WORK: Area = Area {
        x: 100,
        y: 100,
        w: 2000,
        h: 1050,
    };

    #[test]
    fn the_top_is_the_edge_unless_another_is_named() {
        assert_eq!(Edge::of(None), Edge::Top);
        assert_eq!(Edge::of(Some("sideways")), Edge::Top);
        for e in [Edge::Top, Edge::Bottom, Edge::Left, Edge::Right] {
            assert_eq!(Edge::of(Some(e.name())), e);
        }
    }

    #[test]
    fn the_shares_are_along_the_edge_and_out_of_it() {
        // The whole edge and a third of the screen, whichever edge.
        assert_eq!(quick_size(Edge::Top, WORK, 1.0, 0.4), (2000, 420));
        assert_eq!(quick_size(Edge::Bottom, WORK, 0.5, 0.4), (1000, 420));
        assert_eq!(quick_size(Edge::Left, WORK, 1.0, 0.4), (800, 1050));
        assert_eq!(quick_size(Edge::Right, WORK, 0.5, 0.4), (800, 525));
        // Never smaller than a fifth of the edge and a tenth of the
        // screen, never larger than the room.
        assert_eq!(quick_size(Edge::Top, WORK, 0.0, 0.0), (400, 105));
        assert_eq!(quick_size(Edge::Left, WORK, 7.0, 7.0), (2000, 1050));
    }

    #[test]
    fn it_lies_against_its_edge_centred_along_it() {
        let size = (1000, 400);
        assert_eq!(quick_rest(Edge::Top, WORK, size), (600, 100));
        assert_eq!(quick_rest(Edge::Bottom, WORK, size), (600, 750));
        assert_eq!(quick_rest(Edge::Left, WORK, size), (100, 425));
        assert_eq!(quick_rest(Edge::Right, WORK, size), (1100, 425));
    }

    #[test]
    fn it_waits_where_nothing_of_it_is_seen() {
        let size = (1000, 400);
        // Above the room's top, as before there were other edges: under
        // the menu bar.
        assert_eq!(quick_away(Edge::Top, WORK, SCREEN, size, &[]), (600, -300));
        // Past the screen's own edge elsewhere, the Dock's strip too.
        assert_eq!(
            quick_away(Edge::Bottom, WORK, SCREEN, size, &[]),
            (600, 1250)
        );
        assert_eq!(quick_away(Edge::Left, WORK, SCREEN, size, &[]), (-900, 425));
        assert_eq!(
            quick_away(Edge::Right, WORK, SCREEN, size, &[]),
            (2100, 425)
        );
    }

    #[test]
    fn with_another_screen_past_the_edge_it_waits_where_it_lies() {
        let size = (1000, 400);
        let right = Area {
            x: 2100,
            y: 50,
            w: 1920,
            h: 1080,
        };
        assert_eq!(
            quick_away(Edge::Right, WORK, SCREEN, size, &[right]),
            quick_rest(Edge::Right, WORK, size)
        );
        // That screen is nothing to the other edges.
        assert_eq!(
            quick_away(Edge::Left, WORK, SCREEN, size, &[right]),
            (-900, 425)
        );
        assert_eq!(
            quick_away(Edge::Top, WORK, SCREEN, size, &[right]),
            (600, -300)
        );
        // One that only touches the place it waits at is not in the way.
        let below_left = Area {
            x: -1900,
            y: 1250,
            w: 2000,
            h: 1000,
        };
        assert_eq!(
            quick_away(Edge::Left, WORK, SCREEN, size, &[below_left]),
            (-900, 425)
        );
    }
}

#[cfg(test)]
mod snap_tests {
    use super::{next_screen, Rect, Span};

    #[test]
    fn spans_are_read_off_the_frame() {
        // A 1440-wide area: halves of 720; a 1441-wide one: 720 and 721.
        assert_eq!(Rect::span(0.0, 1440.0, 0.0, 720.0), Some(Span::Start));
        assert_eq!(Rect::span(0.0, 1440.0, 720.0, 720.0), Some(Span::End));
        assert_eq!(Rect::span(0.0, 1441.0, 720.0, 721.0), Some(Span::End));
        assert_eq!(Rect::span(0.0, 1440.0, 0.0, 1440.0), Some(Span::Whole));
        assert_eq!(Rect::span(0.0, 1440.0, 3.0, 1437.0), Some(Span::Whole));
        // A frame that held its minimum against a half is free.
        assert_eq!(Rect::span(0.0, 1440.0, 0.0, 760.0), None);
        assert_eq!(Rect::span(100.0, 1440.0, 0.0, 720.0), None);
        assert_eq!(Rect::place(25.0, 1441.0, Span::End), (745.0, 721.0));
    }

    #[test]
    fn the_screens_are_walked_in_order() {
        let main = Rect {
            x: 0.0,
            y: 0.0,
            w: 1440.0,
            h: 875.0,
        };
        let left = Rect {
            x: -1920.0,
            y: -100.0,
            w: 1920.0,
            h: 1080.0,
        };
        let above = Rect {
            x: 200.0,
            y: -1080.0,
            w: 1920.0,
            h: 1080.0,
        };
        let all = [main, left, above];
        // By the left edge, then the top: left, main, above.
        assert_eq!(next_screen(&left, &all, 1), Some(main));
        assert_eq!(next_screen(&main, &all, 1), Some(above));
        assert_eq!(next_screen(&above, &all, 1), Some(left));
        assert_eq!(next_screen(&left, &all, -1), Some(above));
        assert_eq!(next_screen(&main, &[main], 1), None);
        assert_eq!(next_screen(&main, &[main, left], -1), Some(left));
        assert_eq!(next_screen(&main, &[main, left], 1), Some(left));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_first_console_opens_on_the_host_of_the_last_run() {
        let hosts = vec!["web".to_string(), "db".to_string()];
        assert_eq!(home_host(Some("db".into()), &hosts), "db");
        // This machine is no host of the ssh config and needs none.
        assert_eq!(home_host(Some(ssh::LOCAL.into()), &hosts), ssh::LOCAL);
        assert_eq!(home_host(Some(ssh::LOCAL.into()), &[]), ssh::LOCAL);
    }

    #[test]
    fn a_host_gone_from_the_config_is_this_machine() {
        let hosts = vec!["web".to_string()];
        assert_eq!(home_host(Some("db".into()), &hosts), ssh::LOCAL);
        assert_eq!(home_host(None, &hosts), ssh::LOCAL);
        assert_eq!(home_host(None, &[]), ssh::LOCAL);
    }
}
