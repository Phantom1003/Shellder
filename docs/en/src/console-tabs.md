# Tasks, tabs and groups

The tab area is the middle of the Console. It shows one task at a time. A task holds tabs, each a terminal, a preview of a file or a diff, and the tabs are in groups, as an editor's are: a group has a tab bar and shows one of its tabs, and a split puts a second group beside or under it. This page is about tasks, tabs and groups themselves; what happens inside a terminal is in [Inside a terminal](console-terminals.md), and what a preview shows in [The file tree and previews](console-files.md).

{{#include figures/console-tabs.html}}

## Tasks

A **task** is what you are working on, with everything opened for it: a shell on one host, another on a second, a file beside them, a diff. Its tabs can be of any kind and on any hosts. A window holds as many tasks as you like and shows one; the programs in the others go on. The [Tasks panel](#the-tasks-panel) lists them. A task belongs to a directory, and is kept by the machine that directory is on.

A task is not a session. A session, in this book, is what runs on a host under tmux or screen; a tab of a task can be attached to one.

### Beginning a task

| Way | What the task begins with |
|---|---|
| + in the head of the Tasks panel, or ⌘⇧N | A shell in the directory chosen in the [New task sheet](#its-name-and-its-directory). |
| + on a host's row in the [Targets panel](console.md#the-targets-panel) | A shell in the folder picked, or the preview of the file picked. |
| *Open here* in the context menu of a folder in the [Files window](files-window.md#context-menus) | A shell in that folder. |
| *Move to a new task* in a tab's context menu | That tab. |

What is opened from the right side bar goes into the task shown.

### Its name and its directory

A new task gets a name made of a colour and an animal, a fruit or a vegetable, such as *Teal Squirrel*, that no other task of its machine has. The silhouette before the name shows that animal, fruit or vegetable in that colour, and stays when the task is given another name. Under the name, in grey, is the task's directory.

⌘⇧N asks for both, and for the host:

{{#include figures/console-new-task.html}}

- **Name**: left empty, the task gets the name shown in grey. A click on the silhouette draws another.
- **Host**: the machine the directory is on, which keeps the task. A click on it lists the others.
- **Directory**: starts as the directory of the tab with the keyboard focus. Click through the folders, or type (`~` is home): what is typed filters them, ↑ and ↓ mark one, and Tab or ↩ goes into it. ↩ with none marked creates the task. On a host that is not up, *Connect* lists its folders.

A directory that is not there is said in the sheet, which stays open.

All three can be changed later: press the pencil that is on the task's row under the pointer, choose *Edit…* in the row's context menu, or double-click the directory in the row. A task given to another host is kept by that host from then on. Its tabs stay where they run, and the shells in them go on.

To change the name alone, double-click it in the Tasks panel: it becomes a field. ↩ or a click elsewhere keeps what was typed, Esc keeps the old name, and an empty field brings back the name the task got at first.

A `cd` in a shell does not change the task's directory. When the shell shown in the task is in another one, on the task's host or on another, the menu also has *Set to* with that place, which makes it the task's.

### Where a task is kept

The machine that a task's directory is on keeps the task: its name, its directory, its groups and its tabs. A task in a directory of this machine is kept here, one in a directory of a host on that host. The host needs no Shellder for that, only a shell: a task is a file in `~/.local/state/shellder/tasks` there (under `$XDG_STATE_HOME` where that is set), written a moment after something in the task changed.

So any Shellder that can connect to the host opens the same task, from the [host's card](console.md#the-hosts-tasks), on another computer or on the phone. Its [temporary sessions](console-terminals.md#temporary-sessions) are the same shells, with what they showed.

One client has a task at a time. The one that opens it last takes it over: the other shows *Open elsewhere* in the task's row and its shells are let go. A click on that row, or Return in one of its tabs, takes the task back as the other client left it.

While the host cannot be reached, a task open here can still be looked at and changed, and is written to the host once that is up again. If another client opened the task meanwhile, that client's version is the one that counts.

A tab on a host that only the client that opened it knows is not opened on another client, and is kept in the task for the one that can.

### Hosts behind the task's machine

A task on `gpu-box` can have tabs on the hosts that `gpu-box` knows, that is, the `Host` entries of its own `~/.ssh/config`. They need no entry in this machine's config, and this machine needs none of their keys. A right click on the [new-tab button](#opening-a-tab) lists them, and their name is shown as `gpu-box › node-3`. Such a host works as any other: shells, files, copies and forwards.

- The connection goes through `gpu-box`, which only passes it on. The address, the user and the port are the ones `gpu-box`'s config says.
- The keys stay on `gpu-box`: an ssh agent started there for as long as it is needed signs with them. A key with a passphrase asks for it in the prompt window.
- A `ProxyJump` or `ProxyCommand` in `gpu-box`'s config is run on `gpu-box`, never on this machine.
- `gpu-box`'s sshd must allow forwarding (`AllowTcpForwarding`, `AllowStreamLocalForwarding`; both are allowed unless switched off).
- A login that only Kerberos gives is not passed on.

### Closing and ending a task

*Close* in the context menu of a task's row, or the × there while the pointer is on it, takes the task out of this window. The task stays on its machine with its temporary sessions running, and opens again from the host's card, or for this machine from *This machine* in the Tasks panel. A tab that is no temporary session ends, so with a command running in one Shellder asks first (*Close this task?*).

*End* deletes the task from its machine and ends its shells; with a command still running it asks first. Closing the last tab of a task ends the task too. The window's last task stays, empty.

### Moving a tab to another task

Drag the tab from its tab bar, or its row in the Tasks panel, onto a task's row in the Tasks panel, or choose *Move to a new task* in its context menu. Dropped on a tab's row of that task, it goes into that tab's group, right after it. What runs in it goes on.

## The tab area

A task starts as one group. Each group has:

- a **tab bar**: the group's tabs, the new-tab button after the last of them, and the group buttons at the right. The blank between them drags the window. When there are more tabs than fit, the tab bar scrolls sideways (the wheel does it too) and the new-tab button moves to the right, beside the group buttons, so it is never out of reach;
- under it, the tab shown.

The keys on this page are the defaults on macOS. All of them can be changed, see [Keys](keys.md).

## Kinds of tab

| Kind | What it is | How it opens |
|---|---|---|
| Shell tab | A terminal tab with a shell on the host. | The new-tab button, ⌘T, whatever [begins a task](#beginning-a-task) with a shell, the terminal button of a session, job or container row, the [host wheel](console-window.md#the-host-wheel). |
| Session tab | A terminal tab attached to a tmux or screen session. | A click on a session row in [the Sessions panel](console-sessions.md). |
| Job tab | A terminal tab with a shell in a Slurm or PBS job. | A running job's row, or a new interactive job, in the Jobs panel. |
| Container tab | A terminal tab with a shell inside a container. | A click on a container row in the Containers panel. |
| Preview tab | A file. | A click on a file in [the Files panel](console-files.md), a ⌥⌘-click on a path in a terminal. |
| Diff tab | A file's changes, or a commit's, as git shows them: a bar per file, each hunk under its `@@` line, a line with its numbers on either side. | A click on a row of [the Diff panel](console.md#the-diff-panel). |

A shell tab is named by its shell when the shell sets a title, otherwise after the directory it is in. The other terminal tabs are named after what they run, a preview tab after its file, and a diff tab after its file or its commit.

## Opening a tab

The new-tab button (the + after the last tab) or ⌘T opens another shell tab in the task shown, in the group with the keyboard focus. It is on the host of the tab with the keyboard focus, whichever card is open in the Targets panel, and starts in that tab's directory when the shell says where it is (the shell integration, see [Inside a terminal](console-terminals.md)), otherwise in the task's directory, or at home on a host that is not the task's machine.

A right click on the new-tab button lists where else the shell can be: the task's directory, the hosts that the task's machine knows (as `gpu-box › node-3`, see [Hosts behind the task's machine](#hosts-behind-the-tasks-machine)), this machine, and the hosts of this machine's own list.

What is opened from the right side bar, a session, a job, a container or a diff, opens in the task shown too, see [Sessions, jobs and containers](console-sessions.md). What is opened from the Targets panel begins [a task](#beginning-a-task).

## Switching tabs

A click on a tab shows it, and a click on a task in the Tasks panel, or on a tab under it, shows that task. From the keyboard:

| Key | Does |
|---|---|
| ⌘1 … ⌘8 | Shows that tab of the group. |
| ⌘9 | Shows the group's last tab. |
| ⌘⇧], ⌃Tab | Shows the next tab of the group. |
| ⌘⇧[, ⌃⇧Tab | Shows the previous tab of the group. |
| ⌃⌘[, ⌃⌘] | Goes back to the tab looked at before, in any group or task, and forward again. |

The [command palette](console.md#the-command-palette) (⌘⇧P) finds a tab of any task, and a task, by name.

## Temporary and kept tabs

A single click on a session row, on a file in the Files panel or on a row of the Diff panel opens it in a temporary tab: a tab for a look, its name in italics, which the next single click takes over. Each group has one temporary tab of each kind: a terminal, a preview and a diff. When the next session clicked takes over a temporary terminal tab, the client in it detaches and the session lives on.

A kept tab stays until it is closed. A tab is kept when:

- its row is opened with a double click;
- the temporary tab itself is double-clicked;
- *Keep this tab* is chosen in the tab's context menu.

A session that is already open in a tab of the window is brought up instead of opened again, and so is a file that is already open in the group.

## Closing a tab

| Way | Closes |
|---|---|
| The × on a tab | That tab. |
| ⌘W | The tab with the keyboard focus. With no tab open, the window. |
| ⌘⇧W | The window, at any time. |
| *Close* in the tab's context menu | That tab. |
| *Close the others in this group* | Every other tab of the group. |

Closing a terminal tab hangs up on it. A tmux or screen client detaches; the session itself, and anything in it, lives on, as it does when the window closes or the connection drops. Closing a preview tab lets its file go.

When a command is still running in the tab, Shellder asks first: *Close this tab?*, with the command's name. The shell integration is what tells that a command is running; the question can be switched off in the Settings window (*Ask before closing a tab with a command running*, see [Terminal settings](console-settings.md)).

## Reopening a tab

⌘⇧T or ⌘Z brings the terminal tab closed last back, its command run again: a shell in the same directory, a session attached again. It comes back in the group it was in when that group is still there, as a task of its own when it was all its task had, and in the group with the keyboard focus otherwise. Pressed again, it brings back the one closed before that. Preview tabs and the tabs of one-off actions are not brought back this way.

## The ended tab

A terminal tab whose command ended cleanly (an `exit`, a detach) closes itself. One that ended any other way stays as an ended tab: its name is in italics, its last output stays on screen with a line that says it is closed and with which exit status, and Return in it connects again. One whose connection was lost (exit status 255) connects again by itself when it is brought up or clicked.

## Tab marks, the host label and tab progress

A **tab mark** is a dot on a tab that is not the one shown. It says what happened there meanwhile, and goes when the tab is selected.

| Dot | Meaning |
|---|---|
| Orange | The terminal bell rang there, or its ready bell did, or the tab waits for you (see [The Tasks panel](#the-tasks-panel)). |
| Green | A command finished there. |
| Red | A command failed there. |
| Grey | There is new output. |

The green and the red dot need the shell integration, which tells when a command ends and how. The bells are described in [Inside a terminal](console-terminals.md).

The **host label** is the host's name at the start of a tab that runs on another host than the one the window opened on (*Local* for this machine): whatever was opened from the [Targets panel](console.md#the-targets-panel), the [host wheel](console-window.md) or the right side bar on another host.

**Tab progress** is a thin bar along a tab's foot, drawn while the program in it reports its progress (see [Inside a terminal](console-terminals.md)).

## The Tasks panel

The **Tasks panel** is a panel of the left side bar. It has every task of this window and what its tabs are doing, then the tasks of the other Console windows, so that no window has to be searched for the tab that needs you. Its panel button carries an orange dot while a tab waits, in any window.

{{#include figures/console-activity.html}}

From top to bottom:

- **This window's tasks**, each a card of its own, the newest first, the one shown brighter. A **task row** has the task's silhouette, its name, an orange dot while one of its tabs waits, and under the name, in grey, the task's directory, with the machine for one that is not this one; *Open elsewhere* stands there instead while another client has the task. Under it is a row for each tab, with the tab's host when that is not the task's machine. A task that is one idle shell in its directory has no such rows.
- ***Other windows***: their tasks and tabs. A click on one brings its window forward.
- ***This machine***: the tasks this machine keeps that no window has open. A click opens one.
- ***Detached***: the [temporary sessions](console-terminals.md#temporary-sessions) that no tab shows, detached or closed while their connection was lost. A click brings one back in a task of its own; its row's menu has *Attach* and *End*.

An **activity row**, the row of a tab, names what runs in the tab (a program's own title for it, when it reports one with OSC 7501, before the command; for a shell at its prompt, its directory), what it waits for or how it ended, and for how long. Its icon says which of these it is:

| State | A tab is in it when |
|---|---|
| Waiting | its output rested a few seconds on a question (`[y/N]`, `Password:`, a line ending in `?`), or a password is asked for at its prompt; the terminal bell rang there or a program sent a notification while the tab was not being looked at; or its program says that it is blocked. |
| Running | a command has run there for more than ten seconds, or reports its progress (the row then has the bar and the percent). A program that was typed into (a remote shell, a REPL, an agent) counts only while it still writes ten seconds after the last key, and a full-screen program (an editor, a pager) never does. |
| Ended | a command failed there, or one that ran long ended (ten seconds, or what *A command is long after* in the Settings window says), while the tab was not being looked at; or a program that was typed into wrote for a while and then stopped (*Stopped writing*). |
| Connection lost | its terminal is gone and the tab is still there: the connection dropped, or the login failed. The row says the exit status and since when. |
| Idle | none of the above: a shell at its prompt, a full-screen program, a preview, a diff. |

A tab whose [ready bell](console-terminals.md) is on has a bell on its row.

- A click on a row brings its tab up, with its task and its window; the right side bar follows the tab.
- ⌘. shows the panel and takes the keyboard focus into it, as a side bar visit does: ↑ and ↓ choose a row, ↩ goes to the chosen one, ⌘. again or Esc gives the keyboard focus back to the tab. A side bar folded away comes out for it and folds again, with the panel it had.
- ⌘⇧. goes to the next tab that waits, without the panel: round all of them, in every task and window, the one that has waited longest first.

A tab is looked at when it is the one shown in its group, its task is the one shown and its window is in front. Looking at a tab takes what ended there off its row, and a bell or a notification with it; a question stays until it is answered. A tab that waits has an orange tab mark while it is not the one shown.

### The rows' menus

A right click on a task row has [*Edit…*](#its-name-and-its-directory), [*Close* and *End*](#closing-and-ending-a-task). A right click on the row of a terminal tab acts on that tab, in whichever window it is:

| Item | What it does |
|---|---|
| *Ring when ready*, *Stop the ready bell* | Switches the tab's ready bell. |
| *Connect again* (a tab whose connection is lost) | Starts the tab's terminal again, as Return in the tab does. |
| *Detach* (a temporary session) | Closes the tab and leaves its shell on the host, listed under *Detached*. |
| *Mark as unread* (an idle tab) | Shows the tab as ended, with *Unread*, to come back to, until it is looked at. |
| *Mark as seen* (a tab where something ended) | Takes what ended there off the row without going to the tab. |
| *Close* | Closes the tab. With a command still running in it, its window comes forward and asks first. |

The row of a preview or a diff of this window has [the tab's own menu](#the-tab-context-menu).

## The Activity list

The quick terminal has no side bar. ⌘. opens the **Activity list** there instead: the tabs of every Console window that are not idle, in a menu at the window's top right, under *Waiting*, *Running*, *Ended* and *Connection lost*. ↑ and ↓ choose a row, ↩ goes to the chosen one, Esc puts the list away.

The [menu bar menu](host-settings.md#the-menu-bar-menu) lists the same tabs, without a Console in front. The tabs that wait also show on the menu bar icon, as a dot or a number, and the Dock icon carries their number as a badge.

A command's start and end are told by the shell integration; the questions, the bell, the notifications and the progress need none. A program can also say its state itself, with the escape sequence OSC 7501 (`state=working`, `blocked`, `done` or `error`, with a message the row shows): *blocked* is a tab that waits, and what a program says of itself is taken before what the terminal makes out.

## The tab context menu

| Item | What it does |
|---|---|
| *Split right* | A second group to the right, showing what this tab shows. |
| *Split down* | A second group below, showing what this tab shows. |
| *Keep this tab* | Makes a temporary tab a kept tab. Only on a temporary tab. |
| *Move to a new task* | Takes the tab out of this task into one of its own. Only when the task has more than one tab. |
| *Detach* | Closes the tab and leaves its shell on the host. Only on a [temporary session](console-terminals.md#temporary-sessions). |
| *Open in Files* | Shows the folder of the file shown in the Files panel, with the file selected. A folded right side bar comes out for it. Only on a preview tab. |
| *Copy path* | Puts the path of the file shown on the clipboard. Only on a preview tab. |
| *Close* | Closes the tab. |
| *Close the others in this group* | Closes every other tab of the group. Only when the group has more than one. |

## Groups

### Splitting

A split puts a second group beside a group or under it. Three ways to make one:

- the split button, the last of the group buttons: its menu offers *Split right* and *Split down*;
- *Split right* and *Split down* in a tab's context menu;
- ⌘D (right) and ⌘⇧D (down), for the group with the keyboard focus.

The new group shows what the tab shows. A terminal's command is run once more: another shell in the same directory, the session attached a second time. A preview's file is shown again. The tab of a one-off action gives a plain shell. The new group starts with the background choices of the group it was split off.

### Dragging a tab

A tab can be dragged to another place. While it is dragged, the drop zone under the pointer is shown:

| Drop zone | What the drop does |
|---|---|
| A tab bar | The tab moves there, between the tabs where it is dropped. Within its own tab bar, this reorders the tabs. |
| An edge of a group (left, right, top or bottom) | The group is split there, and the tab goes into the new group. |
| The middle of a group | The tab moves into that group, after its last tab. |
| A task's row in the Tasks panel | The tab moves into that task. |

A group whose last tab is dragged away goes, and a task with it when that was its last group.

### Dividers

The divider between two groups drags. From the keyboard, ⌘⌃ and an arrow move the divider of the group with the keyboard focus that way, ten pixels at a time, and ⌘⌃= gives every split's groups the same size.

### Moving the keyboard focus

A click in a group gives it the keyboard focus, and new tabs open in the group that has it.

| Key | Moves the keyboard focus to |
|---|---|
| ⌘] | The next group (left to right, top to bottom). |
| ⌘[ | The previous group. |
| ⌘⌥ and an arrow | The group that way. |

⌘⌥← from the leftmost group goes on into the side bar, see [The Console](console.md).

### Solo

⌘⇧↩ shows the group with the keyboard focus solo: alone, as large as the tab area. The others come back with:

- ⌘⇧↩ again;
- the button that took the split button's place in the tab bar;
- the keyboard focus moving to another group;
- any change of the layout.

### Closing a group

A group whose last tab closes goes, and its room goes to its neighbours. ⌘⌥W closes the group with the keyboard focus, every tab of it; a tab with a command still running asks as it does when closed alone.

Closing a task's last group closes the task. The last group of the window's last task stays, empty: it says that no tab is open, and that + opens a shell. With no tab open, ⌘W closes the window.

## The group buttons

The buttons at the right of a tab bar, which stay in sight however many tabs there are:

| Button | What it does |
|---|---|
| The group's ready bell (a bell) | Switches the ready bell on or off for every tab of the group, new ones included. See [Inside a terminal](console-terminals.md). |
| The background button (a sun or a moon) | Gives the group's terminals a dark or a light background, whatever the system's look. With a preview tab shown, it does the same for the files the group's previews show, a choice of their own: a dark shell can sit beside a light file. |
| The split button | Offers *Split right* and *Split down*. While the group is shown solo, a button that brings the other groups back takes its place. |

The background choices are kept with the layout. The colours themselves are the palettes chosen in [the Settings window](console-settings.md).

## The layout comes back with the window

The layout is kept on this machine, under the host the window opened on, and saved with every change. A Console window opened again comes back as it was closed:

- the tasks, their names and the one that was shown;
- the groups of each, their splits and the sizes of the splits;
- each group's tabs, the tab it showed, and whether a tab was temporary;
- each group's background choices and ready bells;
- the group that had the keyboard focus.

A task's tabs start when the task is first shown, so opening the window logs in only where the task shown has its tabs. The terminal tabs then connect again, each on its host, and run their commands: a session made in the Console is attached again, or made again when it is gone. The preview tabs show their files.

Two things do not come back:

- **Of a group's plain shells only one comes back**: the one that was shown (the first, when the tab shown was not a shell), in its directory. The groups are laid out as they were, with a shell each, rather than a login for every shell whose screen is gone anyway.
- **Tabs of one-off actions**, such as an interactive job, are not kept, and a group that held nothing else does not come back.

Immersive mode and the quick terminal's tabs are not kept, see [Features of the Console window](console-window.md).
