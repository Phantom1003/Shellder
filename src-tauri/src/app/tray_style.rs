//! How the menu bar item says that tabs wait, a setting of its own
//! (`tray_style`): kept apart from `tray`, which a phone, with no menu bar,
//! does not build, since the settings name it everywhere.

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
