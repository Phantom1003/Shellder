# The Console

The Console is a host's window of readings and terminals. It shows what the host is doing (load, memory, disks, processes), its files, its tmux and screen sessions, its jobs, containers and ports, and beside all that it holds terminals on the host in tabs. One window can be switched from host to host, and this machine has a Console too.

{{#include figures/console.html}}

## Opening a Console

Shellder opens with a Console: launching the app, a click on its Dock icon while no window is open and *Open Shellder* in the menu bar panel or the menu bar menu all bring up the Console that had the keyboard focus last. With no Console window open they open one, on the host the last one showed, and on this machine the first time or when that host is gone from the ssh config.

Every host has a Console window of its own. There are four ways in:

- The [host menu](#switching-the-window-to-another-host) of a Console, which switches that window to the host, or brings up the window the host already has.
- The *Console* button on a [host row](host-settings.md), there while the pointer is on the row.
- ⌘T in the Host Settings window, for the selected host.
- The host submenu of the menu bar menu: *Console*, with *Shell* and *Files* beside it.

The window opens with a shell on the host in its first terminal tab.

## The three regions

The window is a top bar, a side bar on the left and the tab area on the right.

| Region | What it holds |
|---|---|
| **Top bar** | The host menu (the host's name) at the left, and at the right the settings button (the gear). The rest of the bar drags the window. |
| **Side bar** | The panel switcher, a strip of icons down the window's left edge, and one panel at a time beside it. |
| **Tab area** | One group of tabs, or several split apart. Each group has its tab bar and shows one of its tabs: a terminal or a preview. |

The settings button opens the Settings window (⌘,), described in [Terminal settings](console-settings.md). The tab area has pages of its own: [Tabs, groups and splits](console-tabs.md) and [Inside a terminal](console-terminals.md).

## The side bar and its panels

Each panel button of the panel switcher shows its panel; its name is the button's tooltip. The first button is the Activity panel's, which belongs to no host; a line under it sets it apart from the panels of the host the window shows. The panel shown is kept per host, on this machine.

| Panel | What it shows |
|---|---|
| [Activity panel](console-tabs.md#the-activity-panel) | Every terminal tab of every Console window: the ones that wait for you, are at work, ended while not looked at, or are idle. |
| [Status panel](console-status.md) | The host's readings, in cards: uptime and load, CPU, memory and swap, GPUs, disks, network, processes, who is logged in. |
| [Files panel](console-files.md) | The host's file tree, with its copies strip. |
| [Sessions panel](console-sessions.md) | The host's tmux and screen sessions. |
| [Jobs panel](console-sessions.md) | Your Slurm and PBS jobs. Its button is there only where the host has a Slurm or PBS client. |
| [Containers panel](console-sessions.md) | The Docker or Podman containers. Its button is there only where the host has Docker or Podman. |
| [Ports panel](console-ports.md) | The forwards, the direct connections and the host's own ports. |

### Folding the side bar

The side bar folds away to the panel switcher, as an editor's side bar does, and the tab area takes the window. Any of these folds it:

- a click on the panel button of the panel that is shown,
- ⌘⇧S,
- dragging the side bar's edge well under its minimum width.

A click on a panel button brings it back, as does ⌘⇧S or dragging the edge back out. Whether the side bar is folded is kept on this machine.

### The side bar visit

The keyboard focus can be taken into the side bar and back without the pointer.

| Key | What it does |
|---|---|
| ⌘⇧L, or ⌘⌥← from the leftmost group | The keyboard focus goes into the side bar. |
| ⌘⇧L again, ⌘⌥→, Esc | The keyboard focus goes back to the tab that had it. |
| Tab, ⇧Tab | The next, the previous panel. |
| ↑, ↓ | Walk the rows of the Sessions, Jobs, Containers and Ports panels. |
| ↩ | Does what a click on the row does. |
| ⇧↩ | Does what a double click on the row does (a session's tab is kept). |

In the Files panel the file tree has its own keys, the arrows and ↩ among them; see [the Files panel](console-files.md).

A folded side bar is unfolded for the visit and folds again when the keyboard focus leaves. It leaves by itself once a row opened a tab: the new tab takes the keyboard focus. In [immersive mode](console-window.md), where the window shows no side bar, ⌘⌥← from the leftmost group, ⌘⇧L or ⌘⇧S bring it out for a visit in the same way, and it goes back with the keyboard focus.

These are the default keys on macOS; on Linux the defaults are the Ctrl+Shift ones. All of them can be changed, see [Keys](keys.md).

## Switching the window to another host

The host menu lists this machine first, as *Local*, then every host of the host list, a row each. The host the window shows is checked. A row has what a [host row](host-settings.md) of the Host Settings window has, so the hosts are connected and locked from here:

| Part | What it does |
|---|---|
| The status dot and the line under the name | The connection's state, in the colours and words of the Host Settings window; a failed attempt says why, in red |
| *Retry now* | On a host that is waiting to be tried again: tries at once |
| The gear (while the pointer is on the row) | Opens the [Host Settings window](host-settings.md) on this host's page: its connection, credentials, reconnect rule and configuration |
| The lock | Locks or unlocks the host; shown always on a locked host, on the others while the pointer is on the row |
| The Connect switch | On is one attempt to connect, off closes the master. See [The switch and the lock](switch-and-lock.md) |

These controls leave the menu open, and the rows follow the hosts' states while it is. Under the hosts is *Host settings…* (⌘⇧,), which opens the Host Settings window on the page of the host the window shows; the ssh config is read again and opened in your editor from there. A list with more hosts than fit scrolls, and its scroll bar stays in sight while the menu is open.

A dot beside the host menu in the top bar says that a host is in trouble: red for a host whose attempt failed, yellow for a locked host that dropped and is being brought back. The pointer resting on it says which host and why, and it goes once the host menu has been opened.

Picking a host switches the window to it, where it is and as big as it is:

- The side bar reads the new host, and what it keeps per host (the panel shown, the cards chosen) is the new host's.
- New tabs open on the new host.
- The tabs already open stay as they are, each on the host it runs on. A tab that runs on another host than the window shows names its host at its start.
- A host that already has a Console window is not shown twice: that window is brought up instead.

The [host wheel](console-window.md) does not switch the window: it opens a shell on another host, from the keyboard or with the mouse's two buttons pressed together.

## The command palette

⌘⇧P opens the **command palette**, a search field in the middle of the window with a list under it of what the Console can do:

- the window's other tabs, each by its title: choosing one brings it up;
- the side bar's panels;
- every action that has a key, with its key at the row's right, so the palette is also where a key half remembered is looked up (the full list is in [Keys](keys.md));
- the hosts: *Switch this window to …* is what the host menu does, and *A shell on …* opens a shell tab on that host without switching the window, as the [host wheel](console-window.md#the-host-wheel) does.

Type a few letters and the list narrows to what matches. Every word typed has to be found in a row, in any order; a tab is also found by its host and its directory, an action by its English name whatever the interface's language. A word at the start of a word of the row counts for more than one inside a word, and letters in their order with others between them still find a row (`gst` finds `git status`).

| Key | What it does |
| --- | --- |
| ↑ ↓ | move the mark |
| ↩, or a click | does what the marked row says |
| Esc, ⌘⇧P again, or a click elsewhere | puts the palette away; the keyboard is the terminal's again |

While nothing is typed, the rows chosen last lead the list. They are kept on this machine, for every Console.

## The Console of this machine

Switched to *Local*, the Console is this machine's:

- The Status panel reads this machine the way it reads a host.
- The Files panel is this machine's own file tree. There is nothing to upload or download; a drag still copies to a host's Console or Files window.
- The Sessions panel lists the tmux and screen sessions running here.
- The Ports panel lists this machine's listening ports, opened at `127.0.0.1` with no forward.
- A new tab is your login shell, started as a terminal application starts it, with no ssh in between.

A command of the Status panel that wants a password (a signal to another account's process, say) asks in the [prompt window](prompt-window.md), as on a host.

## How the readings are obtained

The readings come from one shell script, run on the host.

- On Linux it uses `/proc`, `df -P`, `ps`, `who`, `ss`, `ip`, `tmux list-sessions`, `screen -ls`, `docker ps`, `squeue` and `qstat -f`.
- A macOS host answers through `sysctl`, `vm_stat`, `top`, `netstat`, `ifconfig` and `lsof`.

Only the parts of the Status panel that are shown are in the script, so a card switched off with the card picker costs the host nothing.

Who is logged in is what `who` says, from utmp. A Linux that keeps no utmp (Ubuntu 26.04 keeps its logins in systemd-logind alone) answers through `loginctl` instead. The two do not count the same: utmp has a line for each terminal, while logind has a session for each ssh connection, however many terminals it carries, and also for a connection that carries none. Shellder's own master to the host is one of those.

## No master needed

Neither the Console nor the [Files window](files-window.md) needs the master. When the master is up they go through it, and then without a login. Otherwise they log in on their own (see [Without a socket](without-a-socket.md)).

That login is the same as a master's: ssh asks on a controlling terminal that only Shellder reads, and the answer comes from the [keychain](keychain.md) or the [prompt window](prompt-window.md). What is typed into the Console's terminals never reaches a password question of that login.

## More about the Console

- [The Status panel](console-status.md)
- [The Files panel and preview tabs](console-files.md)
- [Sessions, jobs and containers](console-sessions.md)
- [The Ports panel](console-ports.md)
- [Tabs, groups and splits](console-tabs.md)
- [Inside a terminal](console-terminals.md)
- [The host wheel, immersive mode and the quick terminal](console-window.md)
- [Terminal settings](console-settings.md)
- [Keys](keys.md)
- [Terms](terms.md)
