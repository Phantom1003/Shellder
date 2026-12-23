# The host wheel, immersive mode and the quick terminal

Three features of the Console window are about the window as a whole and not about one tab. The host wheel opens a shell on another host from the keyboard, or with the mouse's two buttons, while the window stays on the host it shows. Immersive mode leaves the terminals alone in the window, which is then moved with keys of its own. The quick terminal is a shell that a key drops from the top of the screen in any application. This page also covers full screen and a second Console window. The keys named here are the macOS defaults; all of them can be changed, see [Keys](keys.md).

{{#include figures/host-wheel.html}}

## The host wheel

The host wheel is a ring of hosts drawn over the tab area: this machine (*Local*) at the top, then the hosts of the host list round a centre, each with its colour from the list, the way a game offers its weapons. It opens a shell on the chosen host in the task shown, where the + of a host in the [Targets panel](console.md#the-targets-panel) begins a new task. In the centre is a ✕. When the wheel opens, no host is chosen and the ✕ is red: letting go then opens nothing. A chosen host has its state under its name.

### Opening it

- Hold ⌘⇧ for a moment. The modifiers alone draw the wheel; a quick ⌘⇧T does not flash it.
- ⌘⇧↑ or ⌘⇧↓ draws it at once, with the host at the top (this machine) or at the bottom chosen.
- The left and the right mouse button pressed together, anywhere in the window, draw it at once round the pointer, as far as the window has the room. Together means one within 0.4 seconds of the other, the first still held; either may be first. A context menu waits a moment for that: it opens when the right button is let go, or after it has been held a fifth of a second, so that the left button pressed meanwhile draws the wheel instead. Where the Console has no context menu of its own, a right click offers *Copy* for a selection and nothing else. A text field keeps the system's menu, and a right button pressed on one draws no wheel.

The wheel does not open while a dialog is up in the window.

### Choosing a host

- The first arrow chooses the host that lies its way from the centre. After that, an arrow moves the choice to the next host along the circle, the way the arrow points on screen. At the top → is clockwise and ← goes back; on the right side ↓ is clockwise. At the far side that way the choice stays where it is, so the circle is traced with →, ↓, ←, ↑ in turn.
- The pointer over a host chooses it too. Over the centre, it chooses none.
- While a mouse button that opened the wheel is held, the pointer chooses by the direction it lies in from the centre, at any distance, past the ring too. Back at the centre, no host is chosen.

### Letting go

Letting ⌘ go opens a shell on the chosen host, in the group with the keyboard focus. The tab carries a [host label](console-tabs.md) when the chosen host is not the one the window opened on. The shell is one for the moment:

- The window does not bring it back when it is opened again.
- Choosing the same host again goes to the shell the wheel opened there, as long as that shell runs. So going back and forth opens no more than one shell per host.

↩, or a click on a host, opens the shell the same way. With no host chosen, letting ⌘ go puts the wheel away and opens nothing.

A wheel opened with the mouse opens the shell the same way when a button is let go, once the pointer has chosen: press both, move towards a host, let go. Let go where they were pressed, the buttons leave the wheel open, for a click on a host or the keys above.

The quick terminal has no tabs: there, the chosen host is the one its shell starts again on.

### More hosts than slices

The wheel has eight slices at most. With more than seven hosts in the host list, this machine is at the top, six hosts have a slice each, and the bottom slice stands for the rest and says how many they are (*13 more*). While that slice is chosen, the **wheel list** is under it: a search field, the hosts without a slice in the host list's order, then under a line the pinned hosts.

- An arrow that brings the choice to the bottom slice chooses the first host of the wheel list with it.
- Nothing has to be held over the wheel list. Letting ⌘ go there keeps the wheel open, and from then on the keys need no modifier.
- ↓ and ↑ walk the list. ↩ opens the shell on the chosen row's host. ← or → leaves the list for the slice next to the bottom one.
- With ⌘ let go, typing filters: the list shows every host whose name contains what was typed, the hosts that have a slice included, with the first of them chosen. ⌫ takes a letter back. Esc clears what was typed, and a second Esc puts the wheel away.
- With the mouse, a click on a row opens the shell on its host, and so does letting the buttons go on a row. Letting them go on the bottom slice or on the search field keeps the wheel open.

Six hosts have a slice: the **pinned hosts** first, in the order they were pinned, then the hosts of the host list from its top. The pin at the right of the chosen row pins that row's host, and so does Space; six hosts can be pinned. A pinned host is listed at the end of the wheel list, under a line, where the same pin, or Space, takes it off the wheel again. The pins are kept on this machine and are the same in every Console window.

### Putting it away

- Esc, a click outside the wheel or a click on the ✕ in its centre puts it away with nothing opened.
- Any other key pressed with the modifiers still held (⌘⇧T, say) closes the wheel and does what it always does.

| Key | Does |
| --- | --- |
| ⌘⇧ held | draws the host wheel after a moment, no host chosen |
| ⌘⇧↑, ⌘⇧↓ | draws it at once, the host at the top or at the bottom chosen |
| the left and right mouse buttons together | draws it at once round the pointer; letting go after moving towards a host opens a shell on it |
| ← → ↑ ↓ | from the centre, the host that way; then the choice to the next host along the circle that way |
| ↓, ↑ on the bottom slice | along the wheel list |
| letting ⌘ go | opens a shell on the chosen host; on the bottom slice, keeps the wheel open with the wheel list |
| ↩ | opens a shell on the chosen host or the chosen row's host |
| letters, ⌫ in the wheel list, ⌘ let go | filter the hosts by name |
| Space | pins the chosen row's host to the wheel, or takes it off |
| Esc | puts the wheel away |

## Immersive mode

⌘⇧I takes the window into immersive mode: the terminals alone, without the side bars, the tab bars or, on macOS, the traffic lights. ⌘⇧I again brings them back.

- The terminals run to the window's edges, without the padding set in the [Settings window](console-settings.md).
- On macOS the window's corners are drawn small, so the cells sit well beside them.
- Immersive mode is not kept: a Console opens with its bars, whatever it was closed in.

### The side bar visit

The side bars are still there for a side bar visit. ⌘⇧L, ⌘⇧S or ⌘⌥→ from the rightmost group bring the right one out, ⌘., ⌘B or ⌘⌥← from the leftmost group the left one, with the keyboard focus in it. It goes back when the keyboard focus leaves: ⌘⌥ towards the tabs, Esc, its key again, or a tab opened from it.

### Moving the window with the keys

An immersive window has nothing left to drag it by, so keys move it. They work in any Console window.

| Key | Does |
| --- | --- |
| ⌃⌥←, ⌃⌥→ | the window in the left or right half of the screen, keeping its height (a top half becomes the top left or top right quarter) |
| ⌃⌥↑, ⌃⌥↓ | the window a step up or down: from the bottom half to the full height, then to the top half, keeping its width (so a quarter goes back to its half, then to the other quarter) |
| ⌃⌥↩ | the window over the whole screen and, pressed there again, back where it was |
| ⌃⌥⇧←, ⌃⌥⇧→ | the window to the screen before or after this one, where it is now: the same half or quarter, or its size and its distance from the corner, held within the screen |

The screens are taken in order from left to right, those side by side from top to bottom, and round at the ends. These keys lift the window's minimum size, so a quarter fits a small screen.

## Full screen

⌘↩ or ⌃⌘F takes the window full screen, and back. With a [password offer](console-terminals.md) on show in the tab, ⌘↩ types the password instead.

## Another Console window

⌘N opens another Console window on the host.

## The quick terminal

The quick terminal is a shell that a key of its own brings in from an edge of the screen (the top, unless you choose another), in every application, as Ghostty has it. It has no side bars and no tab bar.

### The key, the host and the edge

All three are on the *Quick terminal* page of the [Settings window](console-settings.md).

- **The key.** Click the field and press the keys, a modifier among them. ⌫ takes the key off. A key the system or another application holds cannot be had; the page says so.
- **The host.** The quick terminal's shell is on the host chosen there, or on this machine.
- **The edge.** *Comes from* chooses the edge of the screen the quick terminal slides in from and lies along: the top, the bottom, the left side or the right side.

### Where it appears and how big

- It slides in from its edge of the screen the pointer is on, over every other window, a full-screen one included. Where another screen lies past that edge, it appears in its place without the slide, so that nothing of it crosses the other screen.
- It is as long as its edge and a third of the screen deep until you drag an edge of it: as wide as the screen and a third of its height at the top or the bottom, as high as the screen and a third of its width at a side. After that its size is kept, as shares of the screen: one along the edge and one out of it, so the size goes along when another edge is chosen.
- It stays against its edge and centred along it: both sides move at once when one is dragged.

### Its background

The quick terminal's background is the one last chosen with a Console group's background button (the system's look until one is). A Console's terminal has its ready bell in its top right corner; the quick terminal has no ready bell and has a background button there instead. That button, or the terminal menu, switches between the dark and the light background.

### Putting it away

Any of these takes it away:

- the key again;
- Esc at its prompt (the [shell integration](console-terminals.md) says when no command is running; in a program Esc is the program's);
- the keyboard focus going to another window.

The shell lives on, hidden, for the next time. Closing its last tab, or `exit`, puts a fresh shell in it.

Called up over another application, the quick terminal gives that application the keyboard focus back as it goes, so no window of Shellder's comes forward.
