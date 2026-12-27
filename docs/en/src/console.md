# The Console

The Console is the window you work in: terminals, previews and diffs in tabs, on any host, gathered into [tasks](console-tabs.md#tasks). On its left are the tasks and the hosts; on its right, what a host is doing, the one you are on or any others: the load, memory, disks and processes, the tmux and screen sessions, the ports, the git changes, the files, the jobs and containers. This machine is one of the hosts.

{{#include figures/console.html}}

## Opening a Console

Shellder opens with a Console: launching the app, a click on its Dock icon while no window is open and *Open Shellder* in the menu bar menu all bring up the Console that had the keyboard focus last. With no Console window open they open one, on the host the last one opened on, and on this machine the first time or when that host is gone from the ssh config.

A Console opens tasks on every host (the + of a host card in the [Targets panel](#the-targets-panel)), so one window is enough. A host can still have a Console window of its own, opened on it:

- ⌘T in the [Host Settings window](host-settings.md), for the selected host.
- The host submenu of the menu bar menu: *Console*, with *Shell* and *Files* beside it.

The window opens with a shell on the host, or with the tasks it was closed with.

## The three regions

The window is the left side bar, the tab area in the middle and the right side bar.

| Region | What it holds |
|---|---|
| **Left side bar** | Under the traffic lights, its panel switcher, a strip of icons: the Tasks panel, the Targets panel, and at its foot the settings button (the gear). Beside the strip, the panel shown. |
| **Tab area** | The task shown: one group of tabs, or several split apart. Each group has its tab bar and shows one of its tabs: a terminal, a preview or a diff. |
| **Right side bar** | The left one's mirror: its panel switcher down the window's edge, and beside it the panel shown, with a part for each host it was given. |

The settings button opens the Settings window (⌘,), described in [Terminal settings](console-settings.md). The tab area has pages of its own: [Tasks, tabs and groups](console-tabs.md) and [Inside a terminal](console-terminals.md). The strip at the top of the left side bar, the top line of the right one and the tab bars drag the window.

## The left side bar

| Panel | What it shows |
|---|---|
| [Tasks panel](console-tabs.md#the-tasks-panel) | The tasks of this window, each with its tabs and what they are doing; then the tasks of the other windows and the detached shells. |
| [Targets panel](#the-targets-panel) | This machine and every host of the host list, a card each. |

The Tasks panel's button carries an orange dot while a tab waits for you; the Targets panel's a red or yellow one while a host is in trouble (red for a host whose attempt failed, yellow for a locked host that dropped and is being brought back), until the panel has been shown. The panel shown is kept on this machine.

### The Targets panel

The Targets panel has this machine first, as *Local*, then every host of the host list, a **host card** each. A card is one row until it is opened:

| Part | What it does |
|---|---|
| The status dot, and a line under the name | The connection's state, in the colours of the Host Settings window. A host in trouble says why under its name, in red for a failed attempt. The pointer resting on the row says the state in words. |
| *Retry now* | On a host that is waiting to be tried again: tries at once. |
| *Take over* | On a host whose master someone else started: closes it and starts one of Shellder's own. |
| The lock | Locks or unlocks the host (see [Connecting and locking](switch-and-lock.md)); dimmed while the host is unlocked. It is there only where the platform's ssh has ControlMaster (macOS, Linux), and not where ssh runs inside Shellder (a phone). |
| + (*New task*) | A new task on that host, with a shell in the home directory. |

What is opened from this panel, a shell, a directory or a file, is a [task](console-tabs.md#tasks) of its own, unless *Add to this task* is chosen for it.

The row's context menu has *New task*, *Add to the side bar* (a [part](#the-hosts-of-a-panel) for this host in the panel open in the right side bar), *Reconnect* and *Disconnect* while the host is on, and *Host Settings*, which opens the [Host Settings window](host-settings.md) on the host's page (its connection, credentials, reconnect rule and configuration). There is no *Connect* here: a shell logs in by itself, through the master when one is up. The connect button is on the host page.

*Tasks* in that menu lists the tasks of the Shellder that runs on that host, when one does: every Shellder writes its own Console windows' tasks to `~/.cache/shellder/tasks` on its machine (under `$XDG_CACHE_HOME` where that is set), and this one reads them there through the host's connection. A task chosen opens here as it is laid out there, with its tabs on other hosts too: a tab on that machine itself is a tab on the host, and a tab on another host is found by that host's address, whatever either machine's ssh config calls it; a tab on a host this machine has no entry for is left out. A kept shell is the same shell on both machines, so closing its tab here ends it there. What is opened is a task of this window from then on, and nothing is written back. On any host but the one read from, no command is taken from the file: a shell opens in its directory and a tmux or screen session is attached to by name.

The three buttons at the panel's top right read `~/.ssh/config` again, open it in your editor, and open the Host Settings window (⌘⇧,) on the page of the host of the tab with the keyboard focus, or of the card opened since.

#### An open card

A click on the row opens the card under it, and a second click shuts it. One card is open at a time, and it stays open whichever tab is brought up. Opening a card also has the right side bar's parts that follow the tab show its host, until another tab is brought up.

{{#include figures/console-targets.html}}

At the top of an open card is the **host summary**, two lines on every host:

- the host's address, its cores and its memory. The tooltip has the system, the uptime and every address with its interface;
- a meter each for the CPU, the memory, the GPUs (where the host has any, their load on average) and the disk (`/`). The tooltips say the rest: the load, what is used of how much, each GPU, each disk. A narrow side bar leaves out the percentages and keeps the bars.

It is read every ten seconds while the panel is on screen, through the host's master, or comes with the readings when the host is also the one the right side bar shows. A host that is not up has no summary. The full readings are in the [Status panel](console-status.md).

#### Recent directories

Under *Recent* the card lists directories of the host, the last opened first, eight at most. A directory gets there in one of three ways: its path is typed into the [path bar](files-window.md#the-path-bar) of a Files window, a shell is opened in it with *Open here*, or it is picked with the button beside *Recent*. Where your shells happen to be is not recorded, and the home directory is never listed. The list is kept on this machine, for each host, and is the same in every window. While it is empty the card says *None*.

A click on a directory begins a [task](console-tabs.md#beginning-a-task) there, with a shell in it. The card shows no files. The directory's context menu:

| Item | What it does |
|---|---|
| *Open here* | A new task, with a shell in the directory, as a click does. |
| *Add to this task* | A shell in the directory, in the task shown. |
| *Open in Files* | Shows the directory in the [Files panel](console-files.md#the-files-panel). |
| *Open in the Files window* | Shows the directory in the [Files window](files-window.md). |
| *Copy path* | Puts its path on the clipboard. |
| *Remove from list* | Takes it off the list. |

The folder button beside *Recent* begins a task anywhere else on the host. It opens a tree of the host's folders and files, from the home directory:

- a click on a folder's name begins a task with a shell in it, and the arrow before the name shows what is in the folder;
- a click on a file begins a task with its [preview](console-files.md#the-preview-tab);
- a path can be typed in the field at the top, `~` being the home directory; Return opens it, a folder or a file.

Hidden files are listed when the host's Files panel shows them. A path typed reaches them either way.

Whatever else in the Console shows a folder or a file on its host (a disk of the Status panel, a session's folder button, *Open in Files*, a ⌘-click on a path in a terminal) shows it in the [Files panel](console-files.md#the-files-panel).

## The right side bar and its panels

The right side bar is the left one's mirror: a strip of panel buttons down the window's edge, which stays where it is when the side bar is folded, and beside it one panel. A button's tooltip is its panel's name. The panel shown is kept on this machine, the same for every host.

| Panel | What it shows |
|---|---|
| [Status panel](console-status.md) | The host's readings, in cards: uptime and load, CPU, memory and swap, GPUs, disks, network, processes, who is logged in. |
| [Sessions panel](console-sessions.md) | The host's tmux and screen sessions. |
| [Jobs panel](console-sessions.md) | Your Slurm and PBS jobs. Its button is there only while a host of the panel, or the one you are on, has a Slurm or PBS client. |
| [Containers panel](console-sessions.md) | The Docker or Podman containers. Its button is there only while such a host has Docker or Podman. |
| [Ports panel](console-ports.md) | The forwards, the direct connections and the host's own ports. |
| [Diff panel](#the-diff-panel) | The git changes and history of the directory a tab is in. |
| [Files panel](console-files.md#the-files-panel) | The host's files. |

### The hosts of a panel

Every panel is a list of hosts, a **part** each, and works the same way.

{{#include figures/console-hosts.html}}

The line at the top of the panel is for all of it: its name, the refresh button (⌘R), in the Status panel how often the readings are taken, and *+ Host*, which adds a part for another host.

Each part has a **part head**, the same on all of them:

| Part head | What it does |
|---|---|
| The host's name | Chooses another host for this part, or *Active tab*. |
| The pin | Filled, the part stays on its host. Empty, it follows the tab with the keyboard focus from host to host. A click changes it. |
| The chevron at the left | Folds the part to its head, and back; so does a double click on the head. A folded part of the Status panel goes on saying the CPU and the memory. |
| The cross | Takes the part out of the panel. |

The chevron and the cross are there when the panel has several parts. A part is as high as what is in it, and the next one, folded or not, is right under it. Parts that do not fit in full share the rest of the height and scroll, each by itself: the line between two parts drags, and a double click on it makes them equal.

Three rules hold in every panel:

- One part at most follows the tab. A panel starts with that one; the parts added with *+ Host* are pinned.
- A host is in a panel once. When the tab's host has a part of its own already, the part that follows stays as it was, so going from tab to tab moves nothing. The name of the tab's host is the one in bold.
- What depends on a tab, the git tree of the Diff panel and the process tree, is read in each part from the tab last used on its host.

Each panel keeps its own parts, on this machine: Status may watch three hosts while Files shows two. A host is read while the panel that shows it is on screen. A pinned host that is not connected when a window opens is not logged in to by itself: its part has a *Connect* button.

### The Diff panel

The Diff panel reads the git tree that the host's tab is in, the one with the keyboard focus or the one last used on that host: a shell's directory (the [shell integration](console-terminals.md) tells it), the folder of a preview's file, a diff tab's tree. It is read through the master, or the Console's own login, every few seconds while the panel is shown and when a command ends in a tab of that host; git is run with `--no-optional-locks`, so it never holds the tree's lock while you work in it.

At its top are the branch, how far it is ahead (↑) of its upstream or behind (↓), and the tree's folder. Under them two views:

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
| ⌘., or ⌘⌥← from the leftmost group | The keyboard focus goes into the left side bar (⌘. on the Tasks panel). |
| ⌘⇧L or ⌘. again, ⌘⌥ towards the tabs, Esc | The keyboard focus goes back to the tab that had it. |
| Tab, ⇧Tab | The next, the previous panel. |
| ↑, ↓ | Walk the rows of the Tasks, Targets, Sessions, Jobs, Containers, Ports and Diff panels. |
| ↩ | Does what a click on the row does; on a host's row, what its + does (a new task). |
| ⇧↩ | Does what a double click on the row does (a session's tab is kept); on a host's row, opens or shuts the card, as a click on the row does. |

The file tree of the Files panel has its own keys, the arrows and ↩ among them; see [The file tree and previews](console-files.md).

A folded side bar is unfolded for the visit and folds again when the keyboard focus leaves. It leaves by itself once a row opened a tab: the new tab takes the keyboard focus. In [immersive mode](console-window.md), where the window shows no side bar, the same keys bring one out for a visit, and it goes back with the keyboard focus.

These are the default keys on macOS; on Linux the defaults are the Ctrl+Shift ones. All of them can be changed, see [Keys](keys.md).

## The command palette

⌘⇧P opens the **command palette**, a search field in the middle of the window with a list under it of what the Console can do:

- the window's other tabs, each by its title, with its task's name when it is in another task: choosing one brings it up;
- the window's other tasks;
- the panels of both side bars;
- every action that has a key, with its key at the row's right, so the palette is also where a key half remembered is looked up (the full list is in [Keys](keys.md));
- the hosts: *A shell on …* opens a shell tab on that host in the task shown, as the [host wheel](console-window.md#the-host-wheel) does.

Type a few letters and the list narrows to what matches. Every word typed has to be found in a row, in any order; a tab is also found by its host and its directory, an action by its English name whatever the interface's language. A word at the start of a word of the row counts for more than one inside a word, and letters in their order with others between them still find a row (`gst` finds `git status`).

| Key | What it does |
| --- | --- |
| ↑ ↓ | move the mark |
| ↩, or a click | does what the marked row says |
| Esc, ⌘⇧P again, or a click elsewhere | puts the palette away; the keyboard is the terminal's again |

While nothing is typed, the rows chosen last lead the list. They are kept on this machine, for every Console.

## The Console of this machine

This machine (*Local*) is shown as a host is, in the right side bar and in its card:

- The Status panel and the card's host summary read this machine the way they read a host.
- The card's directories and the Files panel's tree are this machine's own. There is nothing to upload or download; a drag still copies to a host's file tree.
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
- [The file tree and preview tabs](console-files.md)
- [Sessions, jobs and containers](console-sessions.md)
- [The Ports panel](console-ports.md)
- [Tasks, tabs and groups](console-tabs.md)
- [Inside a terminal](console-terminals.md)
- [The host wheel, immersive mode and the quick terminal](console-window.md)
- [Terminal settings](console-settings.md)
- [Keys](keys.md)
- [Terms](terms.md)
