# The Console

The Console is a host's window of readings and terminals. It shows what the host is doing (load, memory, disks, processes), its files, its tmux and screen sessions, its jobs, containers and ports, its git changes, and beside all that it holds terminals in tabs, on any host. Its right side bar is the host of the tab you are in, and this machine has a Console too.

{{#include figures/console.html}}

## Opening a Console

Shellder opens with a Console: launching the app, a click on its Dock icon while no window is open and *Open Shellder* in the menu bar panel or the menu bar menu all bring up the Console that had the keyboard focus last. With no Console window open they open one, on the host the last one opened on, and on this machine the first time or when that host is gone from the ssh config.

A Console opens tabs on every host (a click in the [Targets panel](#the-targets-panel)), so one window is enough. A host can still have a Console window of its own, opened on it:

- The *Console* button on a [host row](host-settings.md), there while the pointer is on the row.
- ⌘T in the Host Settings window, for the selected host.
- The host submenu of the menu bar menu: *Console*, with *Shell* and *Files* beside it.

The window opens with a shell on the host in its first terminal tab.

## The three regions

The window is the left side bar, the tab area in the middle and the right side bar.

| Region | What it holds |
|---|---|
| **Left side bar** | Under the traffic lights, its panel switcher, a strip of icons: the Activity panel, the Targets panel, and at its foot the settings button (the gear). Beside the strip, the panel shown. |
| **Tab area** | One group of tabs, or several split apart. Each group has its tab bar and shows one of its tabs: a terminal, a preview or a diff. |
| **Right side bar** | At its top the host of the tab with the keyboard focus, its status dot and name, and the panel buttons of that host; under them, one panel at a time. |

The settings button opens the Settings window (⌘,), described in [Terminal settings](console-settings.md). The tab area has pages of its own: [Tabs, groups and splits](console-tabs.md) and [Inside a terminal](console-terminals.md). The strip at the top of the left side bar, the head of the right one and the tab bars drag the window.

## The left side bar

| Panel | What it shows |
|---|---|
| [Activity panel](console-tabs.md#the-activity-panel) | Every terminal tab of every Console window: the ones that wait for you, are at work, ended while not looked at, or are idle. |
| [Targets panel](#the-targets-panel) | This machine and every host of the host list: a click opens a shell there. |

The Activity panel's button carries an orange dot while a tab waits for you; the Targets panel's a red or yellow one while a host is in trouble (red for a host whose attempt failed, yellow for a locked host that dropped and is being brought back), until the panel has been shown. The panel shown is kept on this machine.

### The Targets panel

The Targets panel lists this machine first, as *Local*, then every host of the host list, a row each. The host the right side bar shows is in bold. The panel is there to open sessions: its rows carry what that needs and little else.

| Part | What it does |
|---|---|
| The status dot, and a line under the name | The connection's state, in the colours of the Host Settings window; a host in trouble says why under its name, in red for a failed attempt. The pointer resting on the row says the state in words |
| *Retry now* | On a host that is waiting to be tried again: tries at once |
| *Take over* | On a host whose master someone else started: closes it and starts one of Shellder's own |
| The lock | Locks or unlocks the host (see [The switch and the lock](switch-and-lock.md)); shown always on a locked host, on the others while the pointer is on the row |
| + | A new session: a shell tab on that host in the group with the keyboard focus. A click on the row does the same |

The row's context menu has the rest: *Reconnect* and *Disconnect* while the host is on, and *Host Settings*, which opens the [Host Settings window](host-settings.md) on the host's page (its connection, credentials, reconnect rule and configuration). There is no Connect switch here: a session logs in by itself, through the master when one is up. The switches are in the Host Settings window.

The button at the panel's top right opens the Host Settings window (⌘⇧,) on the page of the host the right side bar shows; the ssh config is read again and opened in your editor from there.

## The right side bar and its panels

The right side bar belongs to the host of the tab that has the keyboard focus: a click on a tab of another host, or a tab opened there, moves it to that host. What it shows of a host (the panel, the cards chosen, the forwards) is that host's, and comes back when the side bar does. Each panel button shows its panel; its name is the button's tooltip. The panel shown is kept on this machine, the same for every host.

| Panel | What it shows |
|---|---|
| [Status panel](console-status.md) | The host's readings, in cards: uptime and load, CPU, memory and swap, GPUs, disks, network, processes, who is logged in. |
| [Files panel](console-files.md) | The host's file tree, with its copies strip. |
| [Sessions panel](console-sessions.md) | The host's tmux and screen sessions. |
| [Jobs panel](console-sessions.md) | Your Slurm and PBS jobs. Its button is there only where the host has a Slurm or PBS client. |
| [Containers panel](console-sessions.md) | The Docker or Podman containers. Its button is there only where the host has Docker or Podman. |
| [Ports panel](console-ports.md) | The forwards, the direct connections and the host's own ports. |
| [Diff panel](#the-diff-panel) | The git changes and history of the directory the tab is in. |

### The Diff panel

The Diff panel reads the git tree that the tab with the keyboard focus is in: a shell's directory (the [shell integration](console-terminals.md) tells it), the folder of a preview's file, a diff tab's tree. It is read through the master, or the Console's own login, every few seconds while the panel is shown and when a command ends in a tab of that host; git is run with `--no-optional-locks`, so it never holds the tree's lock while you work in it.

At its top are the branch, how far it is ahead (↑) of its upstream or behind (↓), the tree's folder, and a button that reads it again. Under them two views:

- **Changes**: *Staged*, what the next commit takes, and *Changes*, what it does not yet, a file a row: a letter for what happened to it (M modified, A added, D deleted, R renamed, ? untracked), its path, and the lines added and taken out.
- **History**: the last 300 commits, with their branches and tags, author and age.

A click on a row shows the file's diff, or the commit's, in a temporary [diff tab](console-tabs.md) of the group with the keyboard focus; the next row clicked takes that tab over, and a double click keeps it. A diff tab of a file follows the file: it is read again when the panel finds the tree changed. A row's context menu also opens the file in a preview tab, shows it in the Files panel, or copies its path (a commit's: its hash).

A shell without the shell integration says no directory; a directory outside a git tree says so, and a host without git too.

### Folding a side bar

Each side bar folds away to its panel switcher, as an editor's side bar does, and the tab area takes the room. Any of these folds it:

- a click on the panel button of the panel that is shown,
- ⌘B for the left side bar, ⌘⇧S for the right one,
- dragging the side bar's edge well under its minimum width.

A click on a panel button brings it back, as does the key again or dragging the edge back out. Whether each side bar is folded is kept on this machine.

### The side bar visit

The keyboard focus can be taken into a side bar and back without the pointer.

| Key | What it does |
|---|---|
| ⌘⇧L, or ⌘⌥→ from the rightmost group | The keyboard focus goes into the right side bar. |
| ⌘., or ⌘⌥← from the leftmost group | The keyboard focus goes into the left side bar (⌘. on the Activity panel). |
| ⌘⇧L or ⌘. again, ⌘⌥ towards the tabs, Esc | The keyboard focus goes back to the tab that had it. |
| Tab, ⇧Tab | The next, the previous panel. |
| ↑, ↓ | Walk the rows of the Targets, Activity, Sessions, Jobs, Containers, Ports and Diff panels. |
| ↩ | Does what a click on the row does. |
| ⇧↩ | Does what a double click on the row does (a session's tab is kept). |

In the Files panel the file tree has its own keys, the arrows and ↩ among them; see [the Files panel](console-files.md).

A folded side bar is unfolded for the visit and folds again when the keyboard focus leaves. It leaves by itself once a row opened a tab: the new tab takes the keyboard focus. In [immersive mode](console-window.md), where the window shows no side bar, the same keys bring one out for a visit, and it goes back with the keyboard focus.

These are the default keys on macOS; on Linux the defaults are the Ctrl+Shift ones. All of them can be changed, see [Keys](keys.md).

## The command palette

⌘⇧P opens the **command palette**, a search field in the middle of the window with a list under it of what the Console can do:

- the window's other tabs, each by its title: choosing one brings it up;
- the panels of both side bars;
- every action that has a key, with its key at the row's right, so the palette is also where a key half remembered is looked up (the full list is in [Keys](keys.md));
- the hosts: *A shell on …* opens a shell tab on that host, as a click in the Targets panel or the [host wheel](console-window.md#the-host-wheel) does.

Type a few letters and the list narrows to what matches. Every word typed has to be found in a row, in any order; a tab is also found by its host and its directory, an action by its English name whatever the interface's language. A word at the start of a word of the row counts for more than one inside a word, and letters in their order with others between them still find a row (`gst` finds `git status`).

| Key | What it does |
| --- | --- |
| ↑ ↓ | move the mark |
| ↩, or a click | does what the marked row says |
| Esc, ⌘⇧P again, or a click elsewhere | puts the palette away; the keyboard is the terminal's again |

While nothing is typed, the rows chosen last lead the list. They are kept on this machine, for every Console.

## The Console of this machine

With a tab on this machine (*Local*), the right side bar is this machine's:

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
