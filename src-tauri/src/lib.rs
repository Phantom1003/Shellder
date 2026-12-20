//! Shellder: the daemon that keeps ssh masters alive, the app around it and
//! the CLI, as a library so the integration tests can drive the pieces.
pub mod app;
pub mod cli;
pub mod core;

/// The app on a phone, called by the iOS or Android project Tauri makes
/// (`cargo tauri ios init`): no CLI, no other copy to keep out (iOS runs
/// one), the window always shown.
#[cfg(mobile)]
#[tauri::mobile_entry_point]
pub fn mobile_main() {
    core::log::start_fresh();
    app::run(false, false);
}
