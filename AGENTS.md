# Notes for agents working on Shellder

Shellder is a desktop app plus CLI (one binary, built with Tauri 2 from
`src-tauri/`, the pages in `ui/`) that keeps `ssh -M` ControlMaster
connections alive and answers ssh's prompts itself: every ssh it starts (a
master, a Console window's terminal, a Files window's session) gets a
pseudo-terminal as its controlling terminal, and the questions ssh writes to
`/dev/tty` are answered on that pty. Secrets live in one keychain item, the
"shellder vault" (the login keychain on macOS, the Secret Service on Linux).
The user manual is `docs/manual.md`. macOS and Linux are the targets and
build. A host without a ControlPath, or any host where `core::platform`
says the OpenSSH has no ControlMaster (Windows), gets the same master
without `-M` and without a socket (`ssh::multiplexed`): kept alive for its
port forwards, established when ssh prints "Authenticated to host"
(LogLevel VERBOSE) instead of when `ssh -O check` answers, no health check
but its own process. Console and Files windows cannot go through it and
log in on their own. The Windows build itself is not done
(the Unix pty, `flock`, signals and `ps` in `core` need their ConPTY and
Win32 counterparts), nor is a mobile build (no ssh binary to run there).
The in-process ssh client a phone needs is `core::embedded` (russh on
its ring backend, under a tokio runtime of its own): a `Connection` per
host is the master, logging in through its ProxyJump hops, checking the
host key against the known_hosts files itself and asking its questions
through the same `PromptHandler`, worded as OpenSSH words them; `exec`
runs a command, `open` a channel with or without a pty, given to the
threads as a local socket (`Stream`). The app goes through it where
`platform::embedded_ssh` says so (a phone; `SHELLDER_EMBEDDED_SSH=1` on
the desktop, the test hook), with no ControlMaster then: the daemon's
master is a `Connection` (`embedded::Master`, the other body of
`ssh::MasterProc`, pid 0), put in `embedded`'s list once up; a host's
commands (`remote::shell`) are an `sh` fed on a channel of it, or of a
connection logged in for them while no master is up
(`embedded::for_host`, which whoever asks during its login waits for);
a terminal and a kept shell's client run in a channel (`term::channel`:
the tab there at once, its keys waiting for the channel, a failed login
said in the tab); an action on a terminal is the pty reader on a
channel's socket; a copy is sftp on a channel (`embedded::sftp`, `-r
-p` and `-a` as the sftp binary does them, between two hosts through
this machine); a forward is the master connection's own (`direct-tcpip`
listeners here, `tcpip-forward` there); a ProxyJump hop that is a host
with its master up goes through that master. Where there is no ssh
binary at all (a phone, `platform::ssh_binary`), `sshconfig` reads the
config and answers as `ssh -G` would for the keys the app reads. The
iOS app builds and runs in the simulator (below, *iOS*); Android has not
been compiled yet (it needs the NDK). A phone has a page of its own
instead of the Console, `ui/phone.html` (`platform::phone_ui`: iOS and
Android, or `SHELLDER_PHONE=1` on the desktop), one window labelled
`phone`, a stack of views on a tab bar, its words those of
`docs/terms.py` as the Console's are: *Activity* (the sessions, each
a group of tabs as a Console's group is, the newest first, a tab a row
with what it is doing, and the kept shells no tab shows), *Hosts* (with
the lock), a host's page (its panels, the Console's right side bar's:
Status, the Console's cards, swap files, disks' buttons and signals to
processes included, Files, Sessions, the host's tabs and kept shells
and then its tmux and screen sessions, Jobs and Containers where the
host has them (`readLists`, `panelsOf`), Tasks (`tasksPart`: the ones
the host keeps, each opened as a session with `g.task` set,
`openTask`, written back by `writeTask` with the layout of the Console
that made it kept, tasks.js's `changed`), Ports with what listens there,
and Diff; and *New session*) and *Settings* (the SSH keys, kept
shells, the font size). A tab is a terminal, a file's preview or a
diff (`openPage`, its box kept in `#terms` with the terminals' while
another tab is shown, its content made the first time it is on
screen); a session is a group (`place`, `groups`), and a tab's More
(`tabMenu`) opens its host's page on a panel with `from` the tab: what
that page opens (a file, a diff, a shell, a session) goes into the
tab's group next to it and takes its place on screen (`openFrom`), the
Diff panel reads the tab's folder (`tabDir`: a shell's from OSC 7), and
a page opened from Hosts opens a session of its own. A kept shell is
said nowhere to be one: it is how a shell tab runs. A terminal is the
whole screen with a bar of
keys over the keyboard (esc, tab, ctrl and alt held for the next key,
arrows that repeat). The keyboard a tap on the terminal brings is the
page's own, English, under that bar (`keyboard`: letters, 123, #+=, a
key typing when pressed); its globe is the phone's own keyboard, for
another language, and the bar's last key comes back to the page's or
puts it away (`kbd`, `setKbd`). The terminal's textarea keeps the
focus with `inputmode` none, which WebKit shows no keyboard for, and
`text` for the phone's: WebKit brings its keyboard up or away when the
focused field's `inputmode` changes, while a field a script blurs and
focuses again gets none. A touch on a key cancels its `touchstart`
(`holdFocus`), or the click after it took the focus off the terminal;
what is drawn in a key takes no pointer, since a press that draws it
anew left that touch with a target off the page. A key of a keyboard
attached takes the page's away (`hard`). A sideways swipe anywhere
on a tab but the keys
(`swipeTabs`, the screen following the finger) goes to the next or
the previous tab of its group (on a page, once what is under the
finger cannot scroll that way any more: `scrollsSideways`), one up or
down a terminal scrolls (`scrollBy`, going on for a
while when let go moving: xterm.js 6 scrolls nothing by touch) and a
pinch sets the font size. What scrolls is the history on the normal
screen (a kept shell's is all of its pane's, from the capture), a
full-screen program as the mouse's wheel would, a notch to three
lines, and a host's tmux session opened from its Sessions with tmux's
mouse off through its copy mode on the host (`console_scroll`, `-e`,
one command at a time), the wheel being arrow keys to its shell.
The history's scroll bar is the page's (`.sbar`, `barShow`; xterm's,
a grey box too thin for a finger, is hidden): shown while it scrolls
and a moment after, a finger put within 36 points of the right edge
meanwhile holds it (`barHold`, no click after it).
ssh's questions come as a sheet from the bottom (`.drawer`: the
preview's PDF is a `.sheet`, and a phone rule of that name once made it
a box of its own that scrolled and drew no page), out of
`state.prompt` (no prompt window: `present_prompt` does nothing there).
A host added or edited there is written into the ssh config file itself
(`core::hostedit`: the block whose `Host` line names that host alone,
its other lines kept; `host_save`, `host_remove`; an import,
`config_import`, is `hostedit::merge`: a pasted block takes the place
of the one with the same `Host` line, so pasting a config again brings
the phone's up to date), and
keys are made or imported into `~/.ssh` (`core::keygen`, Ed25519 through
russh's `ssh_key`). A phone ends an app it put away without asking, so
the kept shells it knows of are in the state directory
(`kept-shells.json`, `kept_list`, `kept_save`), not in localStorage:
at the next start every one is under *Detached*.

## Layout

* `src-tauri/src/core/`: everything below the windows, no Tauri in it.
  `config` (paths, tunables, the deadlines), `log`, `prefs` (one JSON file,
  written by one writer at a time; one that does not parse is kept as
  `prefs.json.unreadable` by the next write), `catalog`
  (ssh config parsing, `ssh -G`), `sshconfig` (the config read here as
  `ssh -G` would answer, where no ssh binary is), `platform` (what this
  OS's ssh can do, and whether ssh is `embedded`),
  `ssh` (running ssh/scp, `spawn_asking` which gives a process its asking
  pty, the master), `pty` (the controlling terminal and the reader that
  answers questions), `prompt` (what a question is, and its `Origin`:
  master, terminal, session, or an action of the Console run on a
  terminal of its own, `ssh::run_on_terminal`, so that the host's own
  question on it, sudo's or polkit's, is answered like ssh's: never in
  a tab), `daemon` (one thread, the switch/lock
  semantics), `reconnect` (the rule a locked host is brought back by: the
  waits between tries, fixed or doubling, and the give-up; a default rule
  in the prefs and a host's own, each a `Partial` whose unset fields fall
  back on the rule below; the daemon reads it afresh at every failure and
  `ui/reconnect.js` draws the rows both Settings and the host's page
  edit it with), `term` (a Console window's terminal, `ssh -t host tmux
  attach`: a second pty for its screen; a tmux the Console starts is
  told it takes links, `-T hyperlinks`, and turns `allow-passthrough`
  on when it is off, since tmux keeps a program's OSC 9/777/99
  notifications to itself otherwise), `monitor` (the Console's
  readings, tmux/screen/VNC sessions included: one shell script, its
  output parsed; a directory, the scripts in `.sh` files embedded with
  `include_str!` and joined into one line, each line tagged with the part
  it reads: a card of the Status tab (`PARTS`) or a list of the other
  tabs (`TAB_PARTS`), read only when the page names it; a reading is
  given up after `config::READING_DEADLINE`),
  `session` (a host's `ssh host sh` kept open, the Files listings when no
  master is up; callers that come during its login wait for that login
  instead of starting their own), `keychain` (on iOS the same item in
  the app's own keychain), `totp`, `autostart` (LaunchAgent / XDG autostart),
  `hostedit` (a `Host` block of the ssh config written, read back and
  taken out for the phone's host form, the file replaced whole through a
  temporary one), `keygen` (the keys in `~/.ssh` the phone lists, makes
  and imports),
  `tasks` (the tasks a machine keeps: a file a task in
  `${XDG_STATE_HOME:-~/.local/state}/shellder/tasks` on the machine its
  directory is on, `<state>/tasks` for this machine under a state
  directory of a copy's own; two lines, `shellder-task CLIENT` and the
  JSON, `{id, name, tag, dir, layout, focused}`, read and written by an
  `sh` there, no Shellder needed. `CLIENT` is the window that has it,
  a random word of the state directory's (`<state>/client`) and the
  window's label, and only that one writes it: `task_write` says `ok`,
  `taken` or `gone`, `task_take` makes it the caller's and gives what it
  says, `tasks_list` and `task_end` are the rest. The hosts in a file
  are the machine's own: `theirs` and `ours` map them, a tab on the
  machine itself having none, one on a host its ssh config names that
  name (here `hops`' `VIA~NAME`), one only the writer knows its address,
  `far`, opened where a host here has the same; no command is taken from
  the file for a `far` tab, since the file is that account's word. What
  cannot be opened is `lost`, kept in the page's task and written back),
  `hops` (a host only another machine's ssh config names, reached
  through that machine: `VIA~NAME` everywhere in the app, `A › b` in the
  pages, `hostName`. `resolve` asks the machine, `ssh -G` and its
  known_hosts there, and what it says is read as addresses and names,
  checked character by character; `write_config` writes
  `<state>/hops.config`, which includes the user's config and which
  every ssh that names such a host gets as `-F` (`ssh::base_args_for`),
  so all else is as for any host. A ProxyJump or ProxyCommand of the
  machine's is run on the machine, never here. The keys stay there: the
  entry's `IdentityAgent` is a socket of ours, joined to an `ssh-agent`
  started on the machine for the while; embedded ssh does the same over
  channels. `Model::reach` (`hop_ready`) has to have run before anything
  names one, which shellder.js's `invoke` sees to for every command with
  a `host`; `hop_names` lists a machine's. They are in `hosts` with
  `via` set and in no list a user sees, `ownHosts`),
  `paste` (a picture on the clipboard pasted into a terminal as a
  file's path: the PNG written to the state directory's `paste`, or
  copied by `transfer` into `${TMPDIR:-/tmp}/shellder-paste-UID` on the
  terminal's host, a directory of that name that is not the user's own
  refused, pictures older than a week pruned there with the next one; `commands::paste_image` reads the clipboard through the
  clipboard plugin, and console.js asks it whenever a paste comes with
  no text),
  `tmuxcc` (tmux's control mode, `tmux -C`, as far as a terminal that
  keeps its content needs it: the lines a
  client is told read into events, a pane's output unescaped, a
  command's answer as a block, and the commands it sends, what is typed
  as `send-keys -H`, the size, the pane's content and modes asked for
  on coming back and the bytes that draw them, `restore`; it starts no
  process), `term/kept` (a kept shell, a *temporary session*, 临时会话, in the
  interface and the books, the maintainer's name for it; *Keep
  temporary sessions in tmux*,
  `terminal.keepShells`, on by default, tmux never required: a shell
  tab's shell in a tmux session on its host, on a server of the app's own, `-L shellder -f /dev/null`, the
  tab its client in control mode on pipes, `ssh -T`, no screen pty;
  `Terminal::open_kept`, and `Terminal` then has `control` where it
  has `screen` otherwise; the reader drops the pane's output until its
  capture is answered, since all of it is in the capture, and draws
  the pane again after a `%pause`; `close` hangs up and leaves the
  session, which is what a page reloaded does and a connection that
  drops amounts to, `end` sends `kill-session`, which is a tab closed,
  `terminals::close` with `leave` false; a window closed and a quit
  decide by what the shell is at (`terminals::end_handled`): the page
  has said of each tab whether the user is done with it (`term_handled`,
  activity.js's `handled`: at its prompt, nothing unseen, asked or
  reported there, and a key typed since a long command ended or since
  the tab came back to it, `x.due`), and such a shell is told to end if
  it is idle (`Terminal::leave`, tmux's own `if-shell` on the host, so a
  command begun meanwhile keeps it), unless `terminal.keepWhat` is
  `all`; tmux's `destroy-unattached` is not used, since a dropped
  connection would end the shell too; what a shell is at is known on its
  host: the integration ends the directory it reports with
  `#shellder=idle`, `jobs` or `run`, which tmux keeps as `pane_path`
  whether or not a client is there (said last at a prompt, after a hook
  that reports the directory too, oh-my-zsh's), and the client writes
  `@shellder-seen`, `@shellder-cmd` (when the command began and its
  words) and `@shellder-left` (*Detach*) on the session; `kept::rows`
  reads a host's, whichever Shellder began them (`kept_shells`), a shell
  without a word taken for idle when it is alone on its terminal and for
  unknown otherwise, and each such reading ends the idle ones over
  `terminal.keepLimit` that no client is on, no tab of this app holds
  (`kept_holds`) and nobody detached, the ones used longest ago first
  (`surplus`); a client that attaches detaches the other (`-A -D`), whose
  terminal ends with 75, `TAKEN`; a terminal come back to is told what
  the shell is at as marks of ours (`tmuxcc::word`: `133;A;back=1`, or a
  `133;C` with `start=`); the client starts the server by itself first,
  tried again, and with `exit-empty` off for that moment: two clients
  that found no server at the same time both failed on tmux 3.5a; its
  input goes through a `cat`, and a client still there two seconds after
  that ended is killed: tmux keeps a control client until its output is
  taken, so one whose connection dropped under a flood stayed for ever
  and its shell seemed to be shown by another client; the
  command looks for tmux
  on the PATH and then where Homebrew and MacPorts put it, which the
  PATH of a command given to ssh lacks on a Mac; a host without tmux
  3.2 has the command exit 69, `NO_TMUX`, and console.js opens the tab again
  as a plain shell; the tab carries the session's name, `x.keep`, in
  the saved layout too; the server gets `set -gq allow-passthrough on`,
  not for the tab, which gets a pane's output as written, but for the
  programs that say nothing when they find it off (Claude Code's
  notifications, which also need a channel chosen in its `/config`: its
  `auto` knows iTerm2, kitty and Ghostty by name and no other);
  tmux answers a program's questions to the
  terminal itself, so console.js keeps xterm.js from answering them a
  second time, `keptQuiet`; what a host has is in its Sessions panel
  (`shellRows`, under *Temporary sessions*), read with the panel's reading
  (`readKept`, every ten seconds at most), and not in the Tasks panel,
  which is no host's: it was there for a day and the maintainer had it
  moved; the Tasks panel's *Detached* is only the shells whose tab in
  this app went and left them, a list in localStorage, `kept-detached`,
  a shell found gone from its host taken off it; both end one through
  `kept_end`),
  `git` (the Console's Diff panel: a tree's status, a file's diff, the
  log and a commit, each one command through `remote::shell_within`,
  `git --no-optional-locks -c core.quotepath=off`, porcelain v2 with
  `-z` carried as `\x01` and the parts of one reading split by
  `\x1e`; exit 127, 3 and 4 of its preamble are no git, no such
  directory and no tree; a diff is cut at 4 MB, `head -c` on the
  host, the log at 300 commits, the files at 3000),
  `remotefs` (`ls` through the master or the session, this machine's
  files; a command through the master is `ssh -T host sh` with the
  command on its stdin, never given to the login shell, which may be a
  tcsh or a fish), `transfer` (one sftp/scp with progress, resumable; it logs in on
  its own, with an asking pty, when no master is up; a resumed upload
  uses `put -a` only on a file cut short, since sftp fails it on one
  missing or whole, and is copied afresh otherwise), `shellint` (the
  shell integration: the scripts in `src-tauri/shell-integration/`, one
  each for bash, zsh and fish and `setup.sh` that installs them and
  starts the shell, embedded with `include_str!`; a host gets them
  base64 in a one-line `sh -c` ssh command, this machine from the state
  directory; `term::Launch` says whether a terminal runs a command or a
  shell, in which directory, with or without them; the command's start
  carries its words, `133;C;cmdline_url=`, percent-encoded, kitty's and
  fish's way, since the screen does not tell them under powerlevel10k,
  which sets the prompt after every hook, our B mark lost, and with its
  transient prompt draws the line anew as the command starts: every
  command was once listed by its last word; bash takes them from the
  history's last entry and says nothing when that is not a new one;
  the comments are taken out of what is sent, since tmux refuses a
  command of more than 16 KB, which a kept shell's is one of).
* `src-tauri/src/app/`: `model` (the state every window draws from, and the
  `PromptHandler` that answers ssh; `TerminalView` spells out the
  terminals' settings with their defaults), `files` (the Files model, one
  per host: the Files window's two panes, `left` and `right`, and a
  third, `tab`, that is a Console's Files panel's own, so the folder shown,
  the folders open, the selection and the order of one are not the
  other's; a view opening starts its own panes only (`files_open` with
  `tab`); what is the host's is shared: the copies and their questions,
  and a directory read again in every pane that shows it; the Console's
  uploads and downloads name both ends (`copy`, `files_upload`,
  `files_download`), no pane pointed at a folder for them, and its
  button for the window sends the window's pane on the host to the
  tab's folder, `show_in_window`),
  `terminals` (the Console windows' terminals, by window label; each
  one's reader waits for its page, `Flow`), `commands`
  (what the pages may call), `windows` (the windows with terminals, a
  Console's and the quick terminal, are always built transparent and
  unpainted, the page painting what is opaque, and take the click that
  brings them forward (`accept_first_mouse`), which console.js's
  `watchFirstClick` turns into the keyboard for the terminal under it
  and swallows anywhere else (AppKit kept that click, and WebKit gave
  the keyboard back to the column or a field, so a click on a terminal
  took two), and
  `apply_terminal_effects` puts the macOS blur on or off live: the window
  server's `CGSSetWindowBackgroundBlurRadius`, private but what every
  terminal with the look uses, not an AppKit material, which tints and
  all but hides the backdrop in the light appearance, and
  `match_corners` sets such a window's corner radius again through
  AppKit's private setter, since on macOS 26 the window server clips the
  pixels to the system corner but blurs within the old one, a sliver of
  blurred backdrop showing outside a see-through terminal's bottom
  corners otherwise;
  `toggle_quick_terminal` is the global shortcut's: the
  `quick` window, the Console page with `quick=1`, undecorated and
  always on top, sized to the pointer's screen and slid in from the
  edge chosen (`quick_edge` in the prefs, the top without), centred
  along it and sized as last dragged (`quick_width` along the edge and
  `quick_height` out of it, shares of the screen; `quick_size`,
  `quick_rest` and `quick_away` are the geometry, with unit tests; it
  waits past the whole screen's edge, or in place with no slide where
  another screen lies there), hidden rather
  than closed, by Esc at the prompt (`quick_hide`) or on losing focus;
  put away with the keyboard, it first makes the application it came
  over active again and orders out once ours has let go
  (`hide_quick`, `put_away_quick`), since a window of an active app put
  away has AppKit bring another of its windows forward, the Host Settings
  window over that application;
  a window of ours that takes the keyboard just as it comes (the app's
  activation handing it to the Console that had it last) gives it back
  (`quick_keeps_keyboard`); the window is built shown and key, just
  past the screen's edge where nothing of it is seen (`quick_place`,
  `build_unpainted` with `shown`), since putting the web view into a
  window makes the app active (wry does), and an app made active with
  no key window has AppKit key the Console that had the keyboard last
  and bring it forward over the application the key was pressed in;
  its terminals' background is the one last
  chosen with a Console group's button (`console-term-theme` in
  localStorage);
  `console_showing` skips it, or switching a Console to Local would
  find it), `tray` (the menu bar item: the picture
  faded while no master is up, the tabs that wait said as
  `tray_style` in the prefs has it, `Style`: a dot drawn into the
  picture, their number beside it, or the number and the host of the
  one waiting longest; one menu on either button (a web panel under
  the item was tried and dropped: wordier than a menu, and AppKit
  moved it whenever its page changed its height): the tabs that are
  not at rest at its head in `sections` (*Waiting*, *Running*,
  *Ended*, *Lost*, eight each, a line a tab, `tab_line`),
  the hosts as submenus, then *Open Shellder*, *Settings* and *Quit*;
  built again whenever `signature` changed, which `activity::publish`
  has it look at when a tab not at rest changed, its progress
  included: a menu already open shows what it was opened with),
  `updater`, `notices` (the Console's
  notifications of the system's: each carries its window label and tab
  number, a click brings that tab up through `windows::bring_up` and
  the page's `notice-clicked`, a tab looked at takes its own away
  (`notices_seen`), and no more than a dozen are left standing; on
  macOS they are `NSUserNotification`s with a delegate of the app's
  (`ShellderNoticeDelegate`), since the notification plugin reports no
  click on one without buttons, and they show as banners with the app
  in front too; on Linux they go through the plugin, whose click is the
  `default` action),
  `activity` (what the tabs of every Console window are doing, for the
  Tasks panel and the Activity list: each page says its own terminal tabs (each
  with its task's number and name, `task` and `within`), the
  ones that wait for the user, are at work or ended unseen and the
  ones at rest (`idle`, which only the panel lists) and the ones whose
  terminal is gone (`lost`, which console.js says of a tab that ended
  and is still there; `activity_report`,
  whenever they changed), the app keeps them by window label, forgets
  a window's when it is destroyed and sends every page the whole list
  (the `activity` event); a row's action on a tab of another window
  is `activity_act`, handed to that window's page; a row's jump is
  `activity_go`, the window brought
  up as for a notification and its page sent `notice-clicked`, and
  `activity_next` goes round the waiting tabs, the longest wait first;
  the tabs not at rest head the tray's menu, the number of those that
  wait is the tray's title and the Dock's badge, and those are told
  only when a tab not at rest changed, not when one at rest did),
  `sound` (the bell's and the notifications' sound: a file, the
  system's alert sound for none; `sounds` lists the system's, the
  macOS Sounds folders or the Linux sound themes; on macOS a file of a
  Sounds folder goes to the notification centre by name, played with
  the notification and quiet in a Focus, any other is played by the
  app with `NSSound`, on Linux by the first of `pw-play`, `paplay`,
  `canberra-gtk-play`, `aplay` found). The
  quick terminal's key is
  registered in `app/mod.rs` (`apply_quick_terminal`) at start and when
  its own settings change (a refusal shows in the settings window as
  `quickKeyError`); `disable_press_and_hold` there sets
  `ApplePressAndHoldEnabled` off for the app, so a held key repeats.
  A Console page's close goes through its own `onCloseRequested`
  (asking about running commands), which ends in `destroy()`:
  `core:window:allow-destroy` must stay in the capability, or no
  Console window closes.
* `src-tauri/src/cli.rs`: the subcommands. `src/main.rs` picks the mode.
* `src-tauri/capabilities/default.json` names the window labels (`main`,
  `files-*`, `console-*`, …) that may call the app at all: a window with a
  label it does not cover gets every `invoke` refused and its page stays
  blank, so a new kind of window goes in there first (`phone` is one).
  `capabilities/desktop.json` is what only a desktop may call (the
  updater), so that the iOS build, which has no such plugin, takes the
  rest.
* What a phone has none of is `#[cfg(desktop)]`: the tray, the updater,
  the global shortcut, the window-state plugin and the Trash
  (`Cargo.toml` takes those crates on the desktop only), and
  `windows.rs`'s `phone` module gives the window builder and window the
  methods that place, size or dress a desktop window as ones that do
  nothing, so the code that makes the windows is the same. `lib.rs`'s
  `mobile_main` is the app there (the crate is also a `staticlib`, which
  the Xcode project links); the state directory is the container's
  `Library/Application Support/shellder`, and `~` (so `~/.ssh`, the
  keys) its `Library`: a device lets the app write nothing at the
  container's top, which the simulator does (`config::get`).
* `ui/`: plain HTML/JS/CSS, no bundler, no npm. `shellder.js` is the glue
  (`invoke`, events, `t()` translations, DOM helpers, icons, popup menus);
  one page per window (`index`, `consoleprefs`, `prompt`, `files`, `console`,
  `phone`, the whole app on a phone, with `phone.js` and `phone.css`; a
  text field there goes through `asTyped`, which sets `autocorrect`,
  `spellcheck` and the rest as attributes: `el()` leaves out an
  attribute whose value is `false`, and WebKit's `autocorrect`
  property is a boolean that `'off'` turns on);
  `filesview.js` is the file trees and copies strip that the Files window
  (two panes) and the Console's Files panel (`single`: one pane, the
  model's `tab`, its tree alone, a name a row) both draw (the window's path bar is under the toolbar, and a click beside
  its folders makes it a field, `editPath`: what is typed is read by
  `typedPath`, `~` and a path under the folder shown included, and the
  folders it may go on with are asked through `files_subdirectories`,
  once a directory, in a `popup()` under the field; the toolbar's star
  is the favourites, `favouritesPanel`: in localStorage, which every
  window shares, a list for each host and one for this machine of
  `{path, name}` in their order (`files-favourites:`) and the folders
  shown last (`files-recent:`, written when a pane's root changes),
  over the places, what the model sends with a pane, `shortcuts`; a favourite is reordered with mouse
  events, not an HTML drag, which lands nowhere on macOS, and nothing
  is drawn again under a press in the panel, since `popup()` takes a
  press whose target has left it for one outside; a folder dragged
  onto the star is kept through `targetAt`, as a drop on a pane lands;
  `folderPicker`, the popup with a tree of folders, is only the
  Console's: its new session dialog's, a Targets card's (`pickTask`)
  and the Files panel's, under the folder's name in its head
  (`panelHead`; a dialog with a field there was refused); a row's
  *Rename…* is the model's `rename`: never over a name that is taken,
  the panes going on under the new path, and `files-renamed` sent to
  every window, which a Console's preview tabs follow);
  `composer.js` is the sheet a task is made and changed with, and a
  tmux or screen session made (`composer`), one line under the other with
  no boxes, every line's picture in one column and its words in the
  next: the mark and the name, the host (a button with a list,
  `pickHost`) and the directory in one line, the folders under it to
  walk through, and what `check` throws, said in the sheet, still open;
  the maintainer found the grid of labels and fields before it stiff,
  and two rows of hosts as chips over a card heavy; the rest still ask with shellder.js's
  `dialog`, and a phone with its `formSheet`;
  `activity.js` is what a tab is doing as the Activity list says it,
  with no DOM and nothing of the app in it (`Tests/activity.sh` runs
  it in node): `statusOf` works waiting, working, failed or done out of
  the facts console.js gathers of a tab (a question on its last line,
  the bell or a notification unseen, the command running and since
  when, the last key typed into it and the last output, the alternate
  screen, what ended unseen), and it reads the command as the shell says
  it (`commandSaid`) or as the screen has it (`afterPrompt`) and OSC 7501, a program's own
  word on its state (`parseReport`, `applyReport`: a record per `id`,
  replaced whole, the live ones dropped at the prompt, the ended ones
  when looked at); `grouped` is the order the rows are shown in, the
  ones at rest last and in places that do not change, and `busy` the
  rows without the ones at rest; console.js draws the tabs twice: the
  Tasks panel (`tasksPanel`, the left side bar's first, its key in the
  page still `activity`: this window's tasks, each its name, its
  directory (`taskWhere`) and its tabs with what they are doing, a task
  that is one idle shell in its directory one line; then the other
  windows' by window and task, out of what their pages said; then *This
  machine*, the ones it keeps that no window has open; then the kept
  shells *Detached*; a tab's
  right click, `activityMenu`, switches the tab's bell, marks it
  unread or seen, closes it, done here for a tab of this window,
  `activityAct`, and handed to the tab's own window through
  `activity_act` and the `activity-act` event otherwise) and the
  Activity list (`activityList`, a `popup()` at the top right of the
  quick terminal, which has no column: the rows of `busy`); ⌘.
  (`toggleActivity`) is the panel with the keyboard in it, a left
  side bar folded away coming out for the visit and going again with
  the panel it had (`leftBack`); the dot on the panel's button says
  that a tab waits; it says the window's tabs to the app once a second at most
  (`reportActivity`, in the order of the tabs), a tab being "looked
  at" (`seen`) when it is up in a group in sight and the window has the
  keyboard;
  `palette.js` is the command palette's list (⌘⇧P), with no DOM either
  (`Tests/palette.sh`): which items match what was typed and in which
  order, the ones used last first; console.js gathers the items
  (`paletteItems`: the window's other tabs, both side bars' panels, every
  action of keys.js that is more than a key, the hosts) and draws them
  (`togglePalette`, a `popup()` in the window's middle); an action of
  the terminal's own runs through `terminalAction`, which a key in a
  terminal goes through too, any other through `runAction`;
  `trail.js` is places gone back and forward among, with no DOM either
  (`Tests/trail.sh`): the tabs looked at (console.js's `note`, `goTrail`,
  ⌃⌘[ and ⌃⌘] and a mouse's back and forward buttons, which wry would
  give to the page's own history: a file or a diff is a place whichever
  tab shows it, opened again when its tab is closed, a terminal is its
  tab) and, in preview.js, where a link into a PDF or a web page was
  followed (⌘←, ⌘→);
  `diffparse.js` reads a unified diff, git's, into files, hunks and
  lines (with no DOM: `Tests/diff.sh`), and `diffview.js` draws one in
  a Console's diff tab (`createDiffView`, the same `preview` face as
  a preview's: `focus`, `find`, `refresh`, `dispose`), the lines cut
  at 20000; console.js's Diff panel (`diffPanel`) reads the tree of
  the tab with the keyboard (`tabDir`: a shell's `cwd`, a preview's
  folder, a diff tab's `root`) every few seconds while shown and when
  a command ends there, and a row opens the diff in the group's
  temporary diff tab (`openDiff`, `kind` 'diff', not in the saved
  layout);
  `ports.js` is a host's forwards and listed ports, drawn by the Console's
  Ports tab (kept in localStorage per host, which every window shares);
  `preview.js` is the Console's preview tab for a file of that tree (text,
  Markdown, a web page in a sandboxed frame, PDF, image, video, audio;
  the bytes come through `files_read`, base64 over the master or the
  session, raw over the IPC, up to a limit per kind; a tab on screen
  follows its file through `files_stamp`, inode, size and time, and
  draws a change into a box laid over the old one unseen until it is
  at the reader's place; ⌘F searches a text, a Markdown page, a web
  page (in its frame's document, marked with that document's own
  highlights, its scrolls told by `webPage`'s watch) or a PDF,
  every match kept as a number, its place in the text, and the ones
  in view marked with the CSS Highlight API, ranges that leave the
  content as it is; a PDF's are found in pdf.js's text of every page and
  marked on the pages whose words are laid out; a copy from a PDF goes
  through `pdfcopy.js`: the lines read from pdf.js's words with where
  they lie, the ones that begin a paragraph told by that, the rest
  joined to the line before, a word cut at a line's end put together
  unless the pages the copy is from have it with its hyphen inside a
  line (their words as laid out: nothing is read for a copy)). Translations
  are `ui/lang/<lang>.json`, keyed by the English text, `{name}`
  placeholders. `ui/icons.js` is generated by `scripts/icons.py` from
  Lucide. `ui/themes.js` is the terminals' palettes, the built-in ones
  and the user's theme files (`<state>/themes/*`, Ghostty's format,
  read by `terminal_themes`, written by `theme_write`, renamed by
  `theme_rename` and deleted by `theme_delete`, which emit
  `themes-changed` to every window so the Consoles read them again); `ui/consoleprefs.js` the Settings
  window, the app's one (`termprefs` label; ⌘, in any window, the gear
  in a Console's bar, `open_window` with `settings` and, to come up on
  one page, a `page`, which a window already open hears as
  `settings-page` and one just built asks for, `settings_page`), whose
  first two pages are the app's own, `ui/settings.js`'s (General and
  Connections, sections in cards), and whose others are
  `ui/termprefs.js`'s (every row a `set_setting` of
  a `terminal.*` key or the quick terminal's; `themePage` is the Theme
  page, the palettes listed with swatches beside the one chosen colour
  by colour, a colour changed written to its theme file, a built-in
  palette copied to a file first) and `keys.js`'s `keysView`. `ui/vendor/` is
  checked in with each licence: xterm.js (MIT) and
  its addons as published on npm (`@xterm/xterm`,
  `addon-unicode11`, `addon-clipboard` (OSC 52, given a write-only
  provider: a host must never be able to read the clipboard),
  `addon-web-links`,
  `addon-search`, `addon-webgl` (loaded by console.js the first time a
  terminal wants WebGL; its blendFunc is wrapped there
  to blend the alpha channel with ONE / ONE_MINUS_SRC_ALPHA: as the
  addon has it, SRC_ALPHA for alpha too, a see-through light background
  came out solid white and every glyph edge on a coloured cell got a
  pale fringe, since the canvas pixels fell short of their alpha and
  WebKit composites the canvas as premultiplied; on a one-to-one display
  the page also reports a pixel ratio of two so the glyph atlas is drawn
  large and scaled down, see `REAL_DPR`); the UMD builds, so a `<script>`
  tag is
  enough; take a newer one from
  `https://cdn.jsdelivr.net/npm/@xterm/xterm@VERSION/lib/xterm.js`,
  `css/xterm.css` and `@xterm/addon-NAME@VERSION/lib/addon-NAME.js`, the
  addons' versions being the ones published with that xterm);
  marked (MIT, `marked@VERSION/lib/marked.esm.js`), whose HTML
  `preview.js` rebuilds element by element from a list of tags it keeps,
  since a file from a host must not run anything in a window that can
  call the app; highlight.js (BSD-3-Clause,
  `@highlightjs/cdn-assets@VERSION/es/highlight.min.js`, the ES module
  with the common languages, and `es/languages/NAME.min.js` for
  dockerfile, nginx and apache as `highlight-NAME.min.js`, each loaded
  with `import()` when a file of that language is shown; its HTML is
  rebuilt the way marked's is, text and spans with its classes); and pdf.js (Apache-2.0, the legacy build for the oldest
  WebKit the app runs on: `pdfjs-dist@VERSION/legacy/build/pdf.min.mjs`
  and `pdf.worker.min.mjs`, both from the same version, loaded with
  `import()` only when a PDF is shown; a document is let go with its
  loading task's `destroy()`: this version's document has none, and
  calling it once kept a closed tab's button on screen).
* `scripts/`: `icon-source.png` (the app icon's source), `icons.py`,
  `things.py` (the tasks' silhouettes, `ui/things.js`),
  `ios-rust.sh` (the iOS Xcode project's Rust build, see *iOS*),
  `menubar-template` (a small Rust crate that makes the menu bar picture),
  `latest-json.sh` (the updater's manifest, used by the release job).
* `Tests/`: shell scripts that need Docker, see below. `docs/`: the manual
  and its pictures, and the documentation site around them:
  `docs/build.sh` builds it into `build/site` (`--serve` serves it under
  `/Shellder/`, its path on GitHub Pages; `--api` adds rustdoc's
  reference of the crate, private items included, under `api/`;
  `--front` builds the front page and its demo alone, without mdBook),
  and `.github/workflows/docs.yml` publishes what is on `main`. The site
  is the front page `docs/site/` (plain HTML and CSS, both languages in
  the one page, an element with a `lang` showing in its language only;
  dressed in `ui/app.css`'s colours) and its demo, which is most of the
  page: the app's own pages, not pictures of them. The build copies
  `ui/` to `app/` and puts `docs/site/demo/shim.js` in front of every
  page there, a `window.__TAURI__` whose calls go to
  `docs/site/demo/backend.js`: hosts that connect after a
  moment (`db-staging` never does, and is tried again while locked),
  readings that move, a file tree with copies that fill a bar, the log,
  and a shell of a handful of commands that sends the shell
  integration's marks, so the tab marks, the progress bar and the
  password offer are the page's own doing. It starts from
  `docs/site/demo/data.js`, written by `docs/shots/shoot.py --demo`
  from the same data as the pictures, never by hand. The backend is
  the front page's, one for all windows (a page of `app/` opened on
  its own loads one for itself); what crosses between it and a page is
  copied, and an event is sent after the call that caused it, as over
  the app's IPC: a page told of its own click while it handles the
  mouse coming down redraws under it. `docs/site/demo/desk.js` is the
  desk the windows stand on, each a frame at the size the app gives
  the window, the one clicked in front, drawn 1200 points wide and
  scaled down on a narrower page; on a Mac the pages get the `mac`
  class and the desk draws the traffic lights (their signs under the
  pointer, as a Mac shows them; the yellow one puts a window away
  until its button over the desk opens it again, the green one gives
  it the whole desk), elsewhere a title bar,
  and the keys are the visitor's platform's (`keys.js`). Under the
  windows is a wallpaper (`demo/wall.jpg`: a manta ray from below, the
  water's surface behind it; no photograph but a picture computed for
  this page by `docs/shots/wall.py`, which needs numpy, scipy and
  Pillow and takes a minute: the surface a field of waves that each
  pixel is bent through, the ray a surface with a thickness posed in
  a stroke of its wings, the numbers of the pose and the light to be
  set in the environment; the picture is checked in and the site's
  build runs no such script), there for the terminals' opacity and
  blur: a Console
  whose opacity is turned down paints itself see-through as in the
  app, and the desk leaves that window unpainted and blurs what is
  behind it with `backdrop-filter` (the backend's `set_setting` tells
  it, `desk.effects`), where the app has the window server do it. Its "Show
  me" buttons do a step in the Console by its own buttons and keys.
  A browser keeps ⌘T, ⌘W and the like for itself, so the page names
  no step that needs them. Then
  two mdBook books, `docs/en` and `docs/zh`, a page having the same file
  name in both: the button `docs/theme/lang.js` puts in a book's bar
  goes to the other language's page of that name, to that book's first
  page when there is none. The books' pages are one per window or
  feature, written from `docs/manual.md` (which is in neither book) in
  the names of `docs/terms.py`: the one list of what every part of the
  app is called, in both languages, from which `python3 docs/terms.py`
  writes the two Terms pages; a page names a part by its term there and
  by no other word (*tab* is what a Console's right side holds, what
  its side bar shows is a *panel*), and quotes a button's label as the
  interface has it. A page shows lines of a source file with
  `{{#include}}` (`reference.md`), read when the book is built. The
  pictures are `docs/images`, copied to the site's `images/`
  (`../images/…` from a page), and the ones of the windows are taken
  by `docs/shots/shoot.py` (macOS, swiftc, cargo; `--keep-data` and
  scene names to retake some), with no window of the app's and nothing
  on the desktop: `shoot.swift` draws a page of `ui/` in the system's
  WebKit in a window on no screen, at two pixels a point, over
  `stub.js`, a stand-in for the app that answers the page's calls with
  what the real code says of hosts that do not exist
  (`src-tauri/tests/doc_data.rs`, ignored unless the script runs it:
  the model's state of a made-up ssh config, the readings' parser on
  its fixture, the Files model on a small tree; this machine's paths
  and user are taken out before a page sees them) and what
  `scenes.py` adds (`dress`: masters up, credentials, copies, a
  terminal's words). A scene of `scenes.py` is a page, the steps that
  bring it to what the picture shows, and the parts it names, each an
  expression for its element; the script writes
  `docs/images/<lang>/<scene>.png` and
  `docs/<lang>/src/figures/<scene>.html`, the picture with a numbered
  pin on each part and the parts' names from `terms.py` underneath,
  which a page takes in with `{{#include figures/<scene>.html}}`. A
  Console page in such a window is told it has the keyboard
  (`document.hasFocus`), or it swallows the first click as the one
  that brought the window forward. A scene's `ends` names what
  its picture ends under, for a panel shorter than its window (the
  Status panel's). The README's two pictures are scenes of the same
  script with `window` (`front-main`, `front-console`, in both
  languages): the page drawn under the mac
  class and put by `frame.swift` into a window's shape, its round
  corners, edge and traffic lights drawn there, on a blurred backdrop
  with a shadow; no window of the app's is captured for them. The
  pictures and figures are checked in: the site's build takes none.

## Tests

`cargo test` in `src-tauri` runs the unit tests (prompt classification,
`ls` parsing, TOTP vectors, the keychain's decisions, the catalog parser)
and the integration tests in `src-tauri/tests/`:

* `pty_prompt.rs`: a shell script asking on `/dev/tty` is answered through
  the pty while its stdout stays on the pipe. Needs nothing; CI runs it.
* `keychain_access.rs`: the "Try again" for a keychain that refused
  (`Model::request_keychain_access`) comes back, under
  `SHELLDER_NO_KEYCHAIN` so no keychain is touched: it deadlocked on the
  model's own state once. Needs nothing; CI runs it.
* `cli.rs`: the subcommands, run as the binary itself with a state
  directory and an ssh config of its own and the keychain off: what they
  print and how they exit, a lock taking the jump host along and an
  unlock the hosts behind it, and a secret piped in that ends up in no
  file. Needs `ssh` (for `ssh -G`); CI runs it.
* `ssh_master.rs`: a real master against a throwaway `sshd` on a high port,
  run as this user: the host key confirmation and the key passphrase both
  come down the pty, the socket comes up, and commands through it run in
  `sh`, a name with quotes and backslashes intact. Needs `/usr/sbin/sshd` and
  `ssh-keygen`; a password login needs root, so it is not covered.
* `keepalive.rs`: a host without a ControlPath against the same throwaway
  sshd (`tests/common/mod.rs`): the master starts without `-M`, comes up on
  the "Authenticated to" line, has no socket to check.
* `session.rs`: the same throwaway sshd (`tests/common/mod.rs`) for a host
  without a ControlPath: the session logs in once and runs commands; the
  copies (sftp logging in on its own) go up and down, a file and a
  directory, go on from a cut copy, report failures and can be cancelled;
  the Console's readings (`monitor::fetch`) come through the session; and
  a `Terminal` gets a shell whose output comes back and which follows a
  resize. Its ignored test does the listings and copies against the
  BusyBox host of `Tests/files-window.sh`, without a ControlPath.
* `embedded.rs`: `core::embedded` against the throwaway sshd of
  `tests/common`: the host key asked about and learnt, the passphrase,
  a command's output, errors, status, input and deadline, a pty that
  follows a resize, a pipe both ways, a login through a ProxyJump hop,
  no login when nobody answers, a changed host key refused. Three
  seconds; CI does not run it.
* `embedded_app.rs`: the app's own ways to a host under
  `SHELLDER_EMBEDDED_SSH`, against the same sshd: commands, a listing, a
  file's bytes and a reading through one login that four callers share;
  a terminal that takes keys and a size given before its channel opened
  and ends with its shell's status, one hung up on; copies up and down,
  a folder, cut short and completed both ways, into a folder that is not
  there, cancelled; then the daemon's master (`ssh::spawn_master`): up
  with one question, carrying commands and copies with no login of
  their own, a local and a remote forward through it and taken back, a
  host behind it whose hop is the master, and that host gone with it.
  Six seconds; CI does not run it. `kept_shell.rs` and
  `terminal_action.rs` do their host part a second time the same way,
  and `sshconfig`'s unit test holds its answers for eleven hosts of a
  config to what `ssh -G` says.
* `kept_shell.rs`: a kept shell on this machine (`Terminal::open_kept_on`)
  on a tmux server of the test's own, killed at the end: output and
  keys, the size, hung up on and back with all the pane held, each line
  once, and the same shell, a flood not taken for eight seconds (tmux
  pauses the pane, the terminal is drawn again and goes on; tmux looks
  at how far behind a client is only when more output comes, so the
  flood has to go on past the pause), ended with its session; then the
  same without the flood on the throwaway sshd of `tests/common`, the
  login's questions answered on the asking pty; taken over by another
  client, and left with the word to end if idle, which one at work
  outlives. Half a minute; skipped
  without tmux 3.2; CI does not run it. A tmux server that ends by
  itself leaves its socket file in `/tmp/tmux-UID`: the test removes
  it.
* `kept_leave.rs`: what becomes of a kept shell as its tab goes, on this
  machine with a zsh and the shell integration: at its prompt it ends,
  at work it stays, is listed with its command and says so to the
  terminal that comes back, taken over it says that, and over the limit
  the idle one used longest ago ends. Eight seconds; skipped without
  tmux or zsh; CI does not run it. `kept`'s ignored unit test does the
  listing in a Debian container, bash, zsh, fish and dash, and four
  clients started at once with no server: `cargo test --lib a_linux_hosts
  -- --ignored`, with Docker.
* `tmux_control.rs`: `core::tmuxcc` against a real tmux, a server of the
  test's own (its socket named after the test's pid, no config file,
  killed and its socket file removed at the end): a client on pipes with
  no terminal gets a shell's output as written, an OSC 133 included,
  types in hex, sets the size, and one that comes back after the first
  went gets all the pane held and the same shell. A command's echo
  holds the command's words: what is waited for is spelled so that only
  the output has it. Skipped without tmux; CI does not run it.
* `transfer_resume.rs`: a copy cut short is completed by a resumed one, in
  both directions and for a directory, and the Files model's "continue"
  does not ask whether the name is taken. Goes through this machine's own
  sshd (Remote Login on, your key in `authorized_keys`), skipped otherwise.
* `files_window.rs`: nine tests against trees on this machine, which
  `cargo test` runs (a folder shut whole, Back bringing the folders
  back as they were open, a refresh keeping the folders open deeper
  down, listings that overlap, waiting copies taken off the queue, a
  rename keeping the row selected and its folders open, refused for a
  name that is taken, a pane inside the folder renamed going on under
  the new path, a
  drop or upload landing in the folder it is on, the one shown too, and
  a drop's question about a taken name: *Apply to all* for that drop
  only, an answer to a question no longer asked ignored, no going on
  from a copy that was replacing a file, the folder copied into read
  again, and the Console's tab with a tree of its own beside the
  window's: neither moved by what the other does, a tab opened starting
  no pane of the window's, an upload and a download queued between the
  places they name, and what a Targets card's picker lists); the
  other ignored unless
  `Tests/files-window.sh` runs it. The
  script brings two sshd's up in Docker (BusyBox `ls` on one, GNU on the
  other, this machine's `ls` for the BSDs) and the test drives `FilesModel`
  the way the panes do: listings, drops both ways and between hosts, new
  folders and files, renaming (GNU's mv and BusyBox's), deleting,
  queueing, cancelling, dates and sort orders. Deleting on this machine
  is the Trash, which the `trash` crate reaches by scripting the Finder
  (`osascript`): in a session that may not, those steps hang.
  The script then runs `session.rs`'s ignored test against the BusyBox
  host without its ControlPath (its `ash` reads input in chunks, which the
  session's protocol must be safe against).
* `monitor`'s ignored unit test runs the reading script in plain
  `alpine` (BusyBox) and `debian` (dash) containers and parses what they
  say: `cargo test --lib monitor -- --ignored`, with Docker.

`cargo bench` in `src-tauri` runs the performance tests, two programs
with the small timer in `benches/harness` (no test harness, no crate for
it; the `bench` profile is the release one, so the first build takes a
couple of minutes). `parsing` starts no process: a question told apart, a
listing of ten thousand files, a host's readings, an ssh config of two
thousand hosts, a file's base64, the prefs. `pipes` does: the lines a pty
reader takes before a question, a terminal's output, a listing and a
reading of this machine, and against the throwaway sshd of
`tests/common` (skipped without one) a session's login and its commands,
the same through a master, a file read, an upload and a download. Each
prints the median of its runs and is held to a budget several times
what it takes on an ordinary machine, so that a budget is missed by work
that got slower in kind, not by a busy machine; one missed makes the
run exit 1, `SHELLDER_BENCH_LAX=1` only prints, and `cargo bench --bench
pipes -- session` runs the measurements with that word in their name.
The lines of `pipes` that begin "plain" are the same work without the
app, printed for the line above each to be read against and held to
nothing: the bytes on a pipe instead of a pty, ssh and scp as a script
runs them, an askpass program answering (a login of ours takes some
50 ms longer than plain ssh's there, each of its two questions being
known for one only after 20 ms of silence; a terminal's output is the
pty's own pace, the reader being a bare loop). A
reading of a Mac takes a second and a half whatever carries it: the
script samples the CPU with `top -l 2 -s 1` there. CI does not run them.

`Tests/render-bench.sh` measures what drawing a terminal costs, on macOS
with `swiftc` and `python3`, nothing of the app built or started: the
page in `Tests/render-bench/` gives xterm.js the same output the way
console.js does (base64 in 16 KB pieces, `atob`, `term.write`) with no
renderer (the terminal never opened: the parser alone), the DOM renderer
and the WebGL one, for plain lines, coloured ones, wide characters and a
full screen redrawn, and says the rate, the share of the time that went
into drawing, the frames and the longest stall between two.
`webkit.swift` runs it in the system's WebKit in a window on no screen
(so what the window server does with the pixels, the see-through window
and its blur, is not in it) and pushes one run in through
`evaluateJavaScript`, as an event of the app's arrives, at the pace a
pty gives a flood: whether the page keeps up. It holds nothing to a
budget; the page opened in a browser by hand measures that browser.

`Tests/gui-bench.sh` measures the same in the app's own window, where
the bytes take the real way (the pty, `term.rs`'s reader, a `term-data`
event a piece, console.js, xterm.js, the window server). It builds the
`probe` profile (`cargo build --profile probe`: the release build with
debug assertions, so that SHELLDER_PROBE is honoured), starts that
binary isolated (its own state directory and ssh config, the keychain
off) and serves it `Tests/gui-bench/probe.js`, which in this machine's
Console, the window the app comes up with, opens tabs through the page's
`window.__shellder.run`, each playing a file between two marks (an OSC
7777 of its own, which xterm hands the probe when it has parsed that
far): the rate, the frames, the longest stall, how far behind the
terminal is when the last piece has come, and a key's way round (written
to the pty, echoed, parsed, drawn), for the DOM and the WebGL renderer,
opaque and see-through with the blur. The windows open on a display that
is no screen (`display.swift`: CoreGraphics' CGVirtualDisplay, by name,
which the window server composites at 60 Hz), placed there through the
state directory's `window-state.json`, so the desktop keeps what it
shows; the app coming up takes the keyboard for a moment and the
application that had it is put in front again (`open -b`).
`GUI_BENCH_SCREEN=1` opens them on the real screen. A run that fails
says what the page said. The window takes 20 to 35 MB a second where a
pty gives 65: the page says what it parsed (`term_ack`, every 256 KB)
and the terminal's reader hands on no more while a megabyte is out
(`terminals::Flow`), which is what keeps a flood from queueing up in the
page until xterm throws it away at 50 MB ("write data discarded") and
the terminal within some 30 ms of its program; a page not on screen
(`term_hold`) is not waited for, its timers running late, nor one that
says nothing for ten seconds. A tab whose
command ends well is closed by the page at once, with what xterm had
not parsed, so the files' script stays (`exec sleep`) until the probe
closes its tab.

`Tests/scroll-bars.sh` takes the scroll bars with the mouse, on macOS
with `swiftc` and `python3`, nothing of the app built or started: the
page in `Tests/scroll-bars/` has an area that begins under the strip
that moves the window, one that scrolls sideways (both under
`shellder.js`, which draws their thumbs) and a long web page as
preview.js shows one (`webPage`: the frame that runs no script, the
thumb this page draws over its edge), and `drag.swift` runs it in the
system's WebKit in a window on no screen, presses on each bar, drags it
to its end (the web page's across the frame, where the pointer is the
frame's) and tells from the colour in the area's middle, in a picture
of the view, whether it scrolled; the page itself checks what no drag
shows: that the thumb under the strip starts under it, and that the web
page runs no script, has no bar of its own, shows no thumb at rest,
shows it once it scrolls and loses it again, and that a search of it
finds its text and not its script's, marks it in the frame and
scrolls to a match; a line beside the web page dragged into it and let
go there has to be heard to its end (the frames take no pointer while a
button is down in the page, `pressing` in shellder.js); before the drags it clicks
the web page's link to the web, twice, and the page has to have asked
the app to open it each time. Once with the system's
bars shown always and once shown only while scrolling, the setting
given to that process alone (`-AppleShowScrollBars`, the argument
domain). A pointer that only moves reaches no page in a window that is
not the active one, so that a bar comes out under the pointer is not
checked; CI does not run the script.

`Tests/web-page-keys.sh` clicks in a web page's preview and types, on
macOS with `swiftc` and `python3`, in the system's WebKit in a window on
no screen: of a key pressed while the frame has the keyboard this page
hears nothing, so `webPage` takes the keyboard back to the preview's box
within a tenth of a second (`takeBack`; not from a field or a control
of the page, nor on a phone) and does there what the frame did with it
(`heldKeys`: the scrolling keys, ⌘A, a copy of the page's selection,
with its links' own addresses and a program's `pre`; what was selected
in this page before is let go, or the copy would be of that),
a link into the page is gone back from and forward to again,
and a `framepress` event on the box gives the Console's group the
keyboard as a mousedown does elsewhere. The script puts the clipboard
back as it was; CI does not run it.

`Tests/ime-input.sh` checks that what an input method puts into a
terminal at once is sent once (`ui/imeinput.js`, the Console's terminals
and the phone's), on macOS with `swiftc` and `python3`: the page in
`Tests/ime-input/` gives xterm.js the events as WebKit sends them, in
the system's WebKit in a window on no screen
(`Tests/render-bench/webkit.swift`). On macOS the text comes before its
keydown (（ and ） with 9 still held when 0 comes); on iOS some
milliseconds after it, a space at the end a no-break one in the textarea
(， and a space after a Pinyin word). The events are the page's own, no
input method runs; CI does not run the script.

`Tests/pdf-copy.sh` runs `Tests/pdf-copy/test.mjs` in node (its own
test runner, no npm): lines set as a page sets them, in columns, and
what a copy of them gives (`paragraphStarts` and `joined` of
`ui/pdfcopy.js`, which know no DOM): paragraphs flush and ragged, a
list's items, a program's lines told by their letters all one width
(pdf.js calls TeX's typewriter a serif), a paragraph going on in the
next column and on the next page, the hyphens. `linesOf`, which reads
the lines from pdf.js's words, needs a web view and is not run; CI does
not run the script.

`Tests/front-door.sh` checks what the app opens with, in the app
itself: the debug binary started isolated as `Tests/gui-bench.sh`
starts its own, on the same display that is no screen, with an ssh
config of two hosts that are never connected, kept shells off in its
prefs (as `Tests/gui-bench.sh` has them: a kept one would stay on the
user's own tmux server), and
`Tests/front-door/probe.js` in its pages: the first page has to be this
machine's Console and no Host Settings window may come by itself, the Console's
Targets panel has to have this machine and both hosts with their locks
and their + and no switch, this machine's card open right under its row
with its summary and the one task the window began, named after a
colour and a thing, and its +, which has to begin a task with a preview
for a file and with a shell for a folder, that task put away by *Close*,
still in the card, opened again under its name and gone from the
machine's files after *End*, the Files panel's button in the right side bar, whose one part is this machine's and which
takes a host added as a part above it with the same buttons and lets it go
again, and has a folded part right under a short one; *Open here* in the Files window has
to begin one task in the Console, whose Tasks panel has to list a command
run there by all of its words, and, that Console closed, to open
another for it, whose own tabs come back too; and *Host Settings* in a
host row's menu has to bring the Host Settings window up on that host's
page. `serve.py` there holds the pages to that order. Its shells start
with an empty `ZDOTDIR`: the user's own startup files may stop to ask
something (oh-my-zsh, whether to update) before the first prompt. It leaves
its work directory in `/tmp`; CI does not run it.

`Tests/kept-shell.sh` does a kept shell in the app itself, started as
`Tests/front-door.sh` starts it, on the display that is no screen and
with a tmux server of its own (`SHELLDER_TMUX_SOCKET`, killed at the
end): `Tests/kept-shell/probe.js` turns the setting on, opens a shell
tab, and holds the page to it: a kept one, its output, one answer and
not two to a program that asks for the cursor's place, *Detach* by
the tab's menu, the row under *Detached*, the tab that comes back
with every line once and the same shell, no session left once the
tab is closed, a shell begun by another client in the host's Sessions
panel with its command and brought back, and after a quit the shells at rest gone and the one
at work and the one whose long command nobody answered still there. The
probe runs the page's timers and frames by its server's clock, so the
test does its work with the screen locked too. CI does not run it.

`Tests/activity.sh` runs `Tests/activity/test.mjs` in node (its own test
runner, no npm): `ui/activity.js` on facts made there: a shell at its
prompt saying nothing, a command at work after ten seconds, a program
typed into at work only while it writes and listed once it stops, a
full-screen program never, a question before all else, the list's order
with the tabs at rest last and in their places, and OSC 7501 read as its
specification has it (what is left out, what refuses a report whole, the
records kept and dropped), and the command as the shell or the screen
says it. Gathering the facts from a terminal and
drawing the list are console.js's and are not run; CI does not run the
script.

`Tests/tasks.sh` runs `Tests/tasks/test.mjs` in node the same way:
`ui/tasks.js`: the names drawn, none twice, a digest that says the same
for the same task, a layout with tabs taken out and put in. CI does not
run the script.

`Tests/hops.sh` goes to hosts behind another machine, against two
containers (`Tests/hops/containers.sh`: `box`, whose port is published
here, and one behind it that only the box has keys for; Docker):
`src-tauri/tests/hops.rs`, ignored otherwise, run with the ssh binary
and with embedded ssh at the same time: a key with and without a
passphrase, one behind the box's own ProxyCommand and ProxyJump,
commands, copies, a master, a task written, taken and refused, and no
agent left on the box. Half a minute; CI does not run it.

`Tests/task-clients.sh` has one task on two clients in the app itself,
a Console and the phone's page with embedded ssh, on the same
containers and the display that is no screen
(`Tests/task-clients/probe.js`; the two wait for each other through
`serve.py`'s `/until`): begun on the box with a shell on a host only the
box knows, opened on the phone with both shells as they were, open
elsewhere in the Console and taken back with the phone's tab in it, put
away, opened again from the card, and ended with its shells on both
hosts. `TASK_CLIENTS_MASTER=1` gives the Console's box a ControlPath.
Half a minute; CI does not run it.

`Tests/palette.sh` runs `Tests/palette/test.mjs` in node the same way:
`ui/palette.js` on lists made there: a word at a word's start before
one inside it and that before letters in their order, every word typed
to be found, the title before the further words, other scripts found
as typed, and what was used last first. CI does not run the script.

`Tests/trail.sh` runs `Tests/trail/test.mjs` in node the same way:
`ui/trail.js` on places made there: back and forward, what a visit after
going back forgets, a place that is gone passed over. CI does not run the
script.

`Tests/diff.sh` runs `Tests/diff/test.mjs` in node the same way:
`ui/diffparse.js` on diffs as git writes them: a file of two hunks, one
added, deleted, renamed, binary and with its mode changed, the head of
a commit (`git show`), names git quoted, nothing at all. `core::git`'s
unit tests read a tree made in the temporary directory through this
machine (`a_real_repository`). CI does not run the script.

`Tests/drop-unlocked.sh` drives the built binary and a throwaway sshd in
Docker: an unlocked host whose master the server closes right after login
must switch off with the error, not retry. `Tests/linux-build.sh` is the
Linux build from nothing: a bare Ubuntu container (24.04 and 26.04 by
default) gets `./build.sh --deps`, runs the unit tests CI runs and a full
`./build.sh`, and the AppImage has to answer `help`. About a quarter of an
hour per version, most of it compiling the Tauri CLI; the sources are
copied in, not mounted, since a directory mounted from macOS is
case-insensitive and appimagetool's `.DirIcon` link collides there. Prefer
adding a test over repeating steps in a conversation.

## Build

```bash
./build.sh              # cargo tauri build, wraps it as build/Shellder.app (macOS) or build/*.deb, *.AppImage (Linux)
./build.sh --debug      # unsigned debug build, no updater artifacts
./build.sh --install    # also copies to ~/Applications and relaunches (kills the running app!)
./build.sh --deps       # only installs what a build needs (Rust, Tauri CLI, the Linux packages)
```

* `build.sh` installs what is missing and nothing else: Rust with rustup,
  the Tauri CLI, and on Linux the development packages through apt, dnf,
  pacman or zypper (the lists are `linux_packages` in `build.sh`; CI runs
  `./build.sh --deps` first). A build that finds everything asks nothing.
* `build.sh` signs with the first Apple Development / Developer ID identity
  in the keychain, or the one in `SHELLDER_SIGN_IDENTITY`. There is no ad hoc
  fallback for a release build; `SHELLDER_SIGN_IDENTITY=-` asks for it,
  `--debug` builds are left unsigned. Keep the bundle id `local.shellder`:
  the vault item trusts it.
* The updater artifacts (`Shellder.app.tar.gz` + `.sig`, `.AppImage` +
  `.sig`) are only made when `TAURI_SIGNING_PRIVATE_KEY` is set (the
  minisign key whose public half is in `tauri.conf.json`). Without it the
  build skips them.
* Icons are generated from `scripts/icon-source.png` by `cargo tauri icon`
  into `src-tauri/icons/` (ignored by git), except the menu bar picture
  `tray.png`, which is checked in and comes from the small Rust tool in
  `scripts/menubar-template` (the command is in `docs/manual.md`). The faded
  copy shown while no master is up is made at run time (`app/tray.rs`).
* Never run `--install` while testing: it does `pkill -x shellder`.

### iOS

`src-tauri/gen/` (the Xcode project `cargo tauri ios init` makes) is not
checked in. What it takes, on a Mac with Xcode: `brew install xcodegen
cocoapods`, the Rust targets `aarch64-apple-ios` and
`aarch64-apple-ios-sim`, then in `src-tauri`:

```bash
cargo tauri ios init
cargo tauri icon ../scripts/icon-source.png
cargo tauri ios build --debug --target aarch64-sim
xcrun simctl install booted gen/apple/build/arm64-sim/Shellder.app
xcrun simctl launch booted local.shellder
```

With `xcode-select` pointing at the Command Line Tools, every step needs
`DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer` (and the
Tauri CLI's own `xcodebuild` calls `/usr/bin/xcodebuild`, which follows
`xcode-select`: point it at Xcode, or put wrappers that set the variable
first on the PATH), and `LANG=en_US.UTF-8` for CocoaPods. `simctl
install` keeps the app's container (its `.ssh`, state directory and
pages' storage); `simctl get_app_container booted local.shellder data`
names it. A variable reaches the app as `SIMCTL_CHILD_NAME=value` on
`simctl launch`: `SIMCTL_CHILD_SHELLDER_PROBE=http://127.0.0.1:PORT`
has the page load a probe from this Mac (the simulator shares its
network, so a test sshd in Docker on `127.0.0.1` is reached as it is
here).

The project's "Build Rust Code" phase runs `cargo tauri ios xcode-script`,
which asks a `cargo tauri ios build`, `run` or `dev` that is running for
its options and fails otherwise ("the `tauri ios dev` or `tauri ios
build` command must be running"), and Xcode does not have `~/.cargo/bin`
on its PATH. So after `ios init`, the phase's command in
`gen/apple/project.yml` and in the `.pbxproj` is
`"${PROJECT_DIR:?}/../../../scripts/ios-rust.sh"` with the arguments it
had: `scripts/ios-rust.sh` hands over to `xcode-script` while such a
command runs (its `.tauri/cli-options-server.json` is there) and
otherwise builds the library as `cargo tauri ios build` does
(`--no-default-features --features tauri/custom-protocol`, the pages
embedded) into `Externals/<arch>/<configuration>/libapp.a`; then ⌘R in
Xcode builds and runs the app on a phone. A phone needs a team under
*Signing & Capabilities* (a Personal Team's profile lasts a week) and
the bundle id `local.shellder`. `cargo tauri ios run` with a phone
archives the app and then fails to export it ("Couldn't load
-exportOptionsPlist", tauri-cli 2.12.1); `xcrun devicectl device install
app --device NAME
gen/apple/build/shellder_iOS.xcarchive/Products/Applications/Shellder.app`
installs what it archived.

## CI (`.github/workflows/build.yml`)

* Runs on every push to `main`, every PR, every `v*` tag and manual
  dispatch. A job has forty minutes.
* Matrix: `macos-26` (GA, blocking), `xcode-27` (preview, `continue-on-error`),
  `ubuntu-24.04` (builds the release), `ubuntu-26.04`.
* "Dependencies" is `./build.sh --deps`: the apt packages on Ubuntu and the
  Tauri CLI, the same list a developer's build installs. The rust-cache key
  includes `matrix.runner`: the cache carries `~/.cargo/bin`, and a Tauri
  CLI built on one Ubuntu does not run on the other.
* The "Icons" step runs `cargo tauri icon` before the unit tests: the
  icons are not checked in, and `tauri::generate_context!()` reads them at
  compile time, so without that step `cargo test` fails to compile.
* "Unit tests" (`cargo test --lib --test pty_prompt --test keychain_access
  --test cli`)
  runs on ordinary commits only: a `v*` tag run and a `[release] ...`
  commit on `main` skip it, so a release build does not repeat tests that
  the commits before it already passed.
* macOS imports the maintainer's Apple Development certificate from
  `SHELLDER_SIGN_P12` / `SHELLDER_SIGN_P12_PASSWORD` into a throwaway
  keychain; the job fails without them, so pull requests from forks do not
  build. `TAURI_SIGNING_PRIVATE_KEY` (+ `_PASSWORD`) signs the updater
  artifacts on both platforms. The keychain is deleted at the end of the job.
* "Verify bundle" only checks the bundle's structure: on macOS codesign
  `--verify --strict`, a `TeamIdentifier` in the signature (not ad hoc),
  `plutil -lint`, the icns, and `shellder help` runs; on Linux the deb and
  AppImage exist and the deb's metadata reads. No functional test runs on CI.
* A `v*` tag publishes a GitHub Release with the macOS zip, the Linux deb
  and AppImage, the signed updater artifacts and `latest.json`
  (`scripts/latest-json.sh`), which is what the app's updater reads.

## One binary, two modes

`src/main.rs` picks the mode from argv:

1. Any argument: CLI subcommand (`shellder help` lists them: `status`,
   `hosts`, `lock`, `unlock`, `add-secret`, `del-secret`, `install`,
   `uninstall`). Works without the app running, but there is no command
   that prints a secret or logs in with one.
2. No arguments: GUI (`--background` starts without a window; `--login` is
   what the login item passes, the only launch that honours "start
   silently").

There is no askpass helper: nothing outside the app ever handles a prompt,
so there is no socket and no peer verification.

## Isolation hooks

Set these on the binary you launch. Run
`build/Shellder.app/Contents/MacOS/shellder` directly so the variables are
inherited (`open` would not pass them).

| Variable | Effect | Default |
| --- | --- | --- |
| `SHELLDER_SSH_CONFIG` | ssh config to use, passed to ssh as `-F` | `~/.ssh/config` |
| `SHELLDER_STATE_DIR` | `prefs.json`, `app.lock`, `vault.stamp`, TOTP replay markers, `shellder.log`, and `window-state.json` (the window positions, which otherwise live where tauri-plugin-window-state keeps them, keyed by the bundle id) | `~/Library/Application Support/shellder` (macOS), `$XDG_STATE_HOME/shellder` (Linux) |
| `SHELLDER_UPDATE_API` | URL of the updater's `latest.json` | the latest GitHub release's `latest.json` |
| `SHELLDER_NO_CONTROLMASTER` | `1`: the app as a platform without ControlMaster sees it (masters without a socket; Console and Files log in on their own) | unset |
| `SHELLDER_EMBEDDED_SSH` | `1`: ssh in this process (`core::embedded`), as on a phone: the master a connection, every terminal, command, copy and forward a channel of it; the config still read by `ssh -G` | unset |
| `SHELLDER_NO_KEYCHAIN` | `1`: the vault reads as empty and is never written, so a test copy (an unsigned debug build above all) raises no keychain dialog on the user's screen | unset |
| `SHELLDER_TMUX_SOCKET` | the socket name of the tmux server the kept shells are on (`core::term::kept`), on this machine and on the hosts: a test copy's own, which the test kills | `shellder` |
| `SHELLDER_PHONE` | `1`: the phone's page (`ui/phone.html`, one `phone` window) instead of the Console, as on a phone | unset |
| `SHELLDER_PROBE` | a URL (debug builds only): every page loads `probe.js` from it once drawn, a script of yours that reads the real web view (computed styles, what a wheel does, `invoke` calls) and reports back, say with an `<img>` GET to the same server; for a session that has no screen to look at (WebKit then does not put a page it takes for hidden to sleep, and the frames the page waits for, none of which come then, are in `window.__FRAMES` for the probe to run) | unset |

Things that are **not** isolated:

* **The pages' own storage, before macOS 14.** What a page keeps in
  localStorage (a Console's layout per host, with the tabs it brings
  back, the ports and wheel pins) is WebKit's, kept by the binary's
  name or bundle id (`~/Library/WebKit/shellder` for a binary run from
  `target/`), not in the state directory, and a test copy's Console
  once restored the tabs the maintainer's dev build had, on their
  hosts' names, which the test's ssh config then had ssh look up as
  plain host names. A copy with `SHELLDER_STATE_DIR` now gives its
  windows a data store of their own (`windows::build_unpainted`): on
  macOS 14 and later one of WebKit's by name, a UUID made from the
  state directory's path (`config::page_store`), the same store for the
  same directory at every start and shared by that copy's windows; on
  Linux the directory `pages` in the state directory. On macOS the
  store is still not *in* the state directory: it is
  `~/Library/WebKit/<binary's name or bundle id>/WebsiteDataStore/<uuid>`,
  some half a megabyte, and stays when the state directory is deleted,
  so every test run with a `mktemp` state directory leaves one. The
  log's "the pages' storage is this state directory's own (uuid)" names
  it; they can be deleted while no copy that uses them runs.
  `Tests/front-door.sh` fails when a Console brings back a tab that is
  not this machine's.

* **The keychain vault.** `shellder add-secret` writes to the user's real
  vault. Use throwaway host aliases (for example `shjt-*`) and run
  `shellder del-secret HOST KIND` when done. Never delete the vault item
  itself (`shellder:vault`), see below.
* **The login item.** `shellder install` writes
  `~/Library/LaunchAgents/local.shellder.plist` (macOS) or
  `~/.config/autostart/local.shellder.desktop` (Linux). Do not run it from a
  test copy.
`app.lock` is an `flock` in the state dir, so a test GUI with its own
`SHELLDER_STATE_DIR` runs beside the user's app and writes its own
`shellder.log` there. A GUI that finds the lock taken (a second copy with
the same state dir) exits at once with "shellder is already running"; only
a process started by `app::restart` (marked `SHELLDER_RELAUNCH=1`) waits
up to ten seconds for the old one to let go. A GUI instance truncates its log at start (previous
content moves to `.log.old`), CLI runs append.

## End-to-end test against a local sshd (Docker)

The recipe that has worked:

1. `docker run -d --name shjt -p 127.0.0.1:2222:22 alpine sh -c 'apk add openssh && ssh-keygen -A && adduser -D t && echo t:pw | chpasswd && /usr/sbin/sshd -D -e'`
   (or an image with `google-authenticator` PAM for TOTP tests).
2. Write a throwaway ssh config with a `Host` entry: `HostName 127.0.0.1`,
   `Port 2222`, `User t`, `ControlMaster auto`, `ControlPath /tmp/shjt/cm-%C`,
   `StrictHostKeyChecking no`, `UserKnownHostsFile /dev/null`.
3. Store the password: `printf 'pw\n' | SHELLDER_SSH_CONFIG=... shellder add-secret HOST password`
   (stdin is read when it is not a TTY).
4. Lock the host (`shellder lock HOST` with the same env), start the GUI
   binary with the same env plus `--background`, then check
   `ssh -F <config> -O check HOST` and the log for `master established`.
   There is no CLI login: only an ssh the app started gets an answer.
5. Clean up: `del-secret`, `docker rm -f shjt`, `rm -rf /tmp/shjt`.

Without Docker, `cargo test --test ssh_master` covers the prompt path with a
key passphrase and a host key confirmation against a throwaway sshd started
as the current user (password authentication needs root, so it is not
covered that way).

Gotchas:

* ControlPath must be short (unix socket paths are limited to about 104
  bytes). Use `/tmp/shjt`, not a deep scratch directory.
* ProxyJump: two sshd containers on one docker network, only the jump host
  published to 127.0.0.1. Alpine's sshd ships `AllowTcpForwarding no`; sed it
  to `yes` and `kill -HUP 1` in the container, or the hop fails with
  "stdio forwarding failed". Hosts whose jump hosts go round in a loop
  are switched off with that error, not left waiting.
* `pkill -f` inside `docker exec sh -c '...'` matches its own shell, anchor
  the pattern with `^`.
* Wrong secrets: `NumberOfPasswordPrompts=1` means one failed login per
  attempt, and after three quick failures the daemon backs off to ten
  minutes. Real servers may ban the client IP after a few failures, so never
  point tests at a real host with a guessed password.
* Host key confirmations need the app (it shows the fingerprint). Use
  `StrictHostKeyChecking no` in the test config.
* **Nothing the app started may outlive it.** macOS 26 (loginwindow's
  `quitsupport`) keeps an app in the running list after its process
  exited while a process of its coalition is alive, and after half a
  minute tells the user it "is running in the background". A ssh of
  ours that became the master under a `ControlMaster auto` config and
  forked a ControlPersist master was such a process: every ssh the app
  starts gets `ControlPersist=no` (`ssh::base_args`), and
  `Model::shutdown` waits for the terminals and sessions to be reaped
  before the process exits. `log show --predicate 'subsystem ==
  "com.apple.launchservices" AND category == "quitsupport"'` names the
  pid that held the app up. An app that ends without that shutdown (a
  kill -9, a `cargo tauri dev` rebuild) leaves its terminals, sessions
  and copies behind: the pty hangup never reaches them once nobody
  holds the asking pty, and a remote shell on a pty survives the end of
  its input, so they wait for ever, each holding a session on the user's
  own master until its MaxSessions is full and every new tab logs in on
  its own. So every ssh, scp and sftp the app starts carries `-o
  Tag=shellder` (`ssh::base_args`, `ssh::TAG`), and `ssh::kill_orphans`
  (at the daemon's start and when a Console window opens) hangs up every
  tagged process whose parent is init, SIGTERM for a `-M` master, SIGHUP
  for the rest; the tag says nothing about what a process is,
  `is_our_master` looks for `-M` or ppid 1 besides.
* **How a question is recognised.** The pty reader logs every complete line
  as `SSH host: line` and treats text left without a newline for 20 ms,
  ending in `:` or `?`, as a question (`pty::quiet_for`: the pty is the
  process's controlling terminal and nothing else, so what comes down
  it was written to `/dev/tty`, and ssh writes only its questions
  there, each whole in one write, a host key's with the echo on as a
  secret's with it off; on an action's pty, which is ssh's standard
  streams and carries a host's output in the network's pieces, 200 ms);
  the whole text since the last answer
  is the prompt (so a host key's fingerprint lines are part of it). A
  `PROMPT` line in the log says what was asked and how it was answered.
  The reader shows the text as a terminal would (a backspace takes a
  character off) and drops the echo of its own answer, a line of stars
  (sudo's pwfeedback) included: nothing says how long a password was.
  ssh's stderr stays on a pipe and never reaches the pty. A question left
  unanswered (cancelled, a stored secret the server rejected) ends a
  master's attempt through the daemon and an action through its handler;
  a terminal's or a session's ssh is hung up by the reader, or it would
  wait at the question for ever.
* **Windows are built hidden** (`windows::build`) and come on screen when
  their page calls `window_ready` (`pageReady()` in `shellder.js`, after
  the first render); `present` only records the wish until then, with a
  three-second fallback for a page that never gets there. The window is
  painted in app.css's `--bg` for the appearance, and the page gets the
  language as `window.__SHELLDER_LANG` so `startPage()` fetches the
  translation and the state side by side. tauri-plugin-window-state
  restores the saved size and position while the window is built, but
  not its visibility (`StateFlags::VISIBLE` is off: restored, it would
  show the window there and then) nor its decorations
  (`StateFlags::DECORATIONS` is off: the plugin keeps them per window
  label, and a label last closed in immersive mode, which takes them
  away, came back without its title bar under a page drawing its bars;
  the mode is not kept, a Console opens with its bars). A size set from code is
  not held to `min_inner_size` (that binds the user's dragging only), so a window
  restored below its minimum is put back to its default size
  (`windows::keep_above_minimum`, a warning in the log).
* **Popups go through `popup()` (or `menu()`) in `shellder.js`.** A
  `position: fixed` box placed at its button is no wider than the room
  between the button and the window's right edge, so a menu opened from
  a button near that edge (a card title's +) wraps its lines and then
  measures as fitting: it hugs the edge, squeezed, instead of moving
  left. `popup()` measures the box at the window's left edge first, then
  places it. A page's own copy of that placement code got this wrong
  once; do not write another.
* **A Console's context menus open late.** On macOS `contextmenu` comes
  with the right button's press, and the system's own menu (wherever the
  page has none: a preview's text, the column) then keeps every mouse
  event to itself until it is put away, the left button's press too, so
  the two buttons drew no wheel when the right one went first.
  `watchWheelPress` (console.js) swallows the event of a right press and
  sends it again when the button is let go or after `MENU_HOLD`: a
  handler sees a synthetic event (`isTrusted` false), and the system's
  menu is not to be had from one, so where no handler takes it there is
  `selectionMenu` (*Copy*) and nothing else. A text field keeps the
  system's menu at the press.
* **The scroll bars are the page's own.** WebKit's have no width
  (app.css); `shellder.js` draws a thumb (`.thumb`, `pointer-events:
  none`) over an area's right edge while it scrolls up or down, and one
  over its bottom edge (`.thumb.x`) while it scrolls sideways, and the
  pointer in that edge's last 12 pixels (`THUMB_EDGE`) brings it out and
  takes the press: a drag moves it, a press beside it jumps there, and
  the press's mouse events and click never reach the element under it.
  So a control flush with a scrolling area's right edge, or with the
  bottom edge of one that scrolls sideways, loses those pixels to the
  bar, as under a system scroll bar, unless it lies over the area
  rather than in it (a column's resize handle). The terminals keep
  xterm's bar, and an area with a styled bar of its own for sideways
  (the tab row) gets no thumb that way. A thumb that ignored the
  pointer, as it once did, could not be dragged at all, and an area
  that scrolled sideways had no bar to take. An area that begins under
  the strip that moves the window (`.titlebar`, the main and the
  settings windows on macOS) has its track begin under the strip
  (`stripOver`): a press on the strip is the strip's, and a short thumb
  at the top lay under it whole. A thumb is drawn in its area's layer (`layerOf`):
  over the page and under a popup or a dialog, unless the area is in
  one; over everything, as it was, the column's lay across a popup
  opened beside it. A thumb takes its colour from its
  area (`--thumb-rgb`, `--thumb-a`, copied to it when it is made, since
  it is a child of the body): a preview's own light or dark, not the
  window's. The web page preview has the same thumbs over its frame
  (`webPage` in `preview.js`): of a frame's document this page hears no
  scroll and gets no pointer, and a listener of this page's on a
  document that runs no script is not run either, so the frame's place
  is read (every frame while it moves, ten times a second at rest) and
  told to the bars (`barMoved`), and an element over each of the
  frame's edges stands for the bar there (`barEdge`), taking the
  pointer for a drag that goes over the frame. To be read, the frame's
  document keeps this page's origin: the sandbox is `allow-same-origin`
  and nothing else, so it still runs no script, sends no form and goes
  nowhere, and without a script the origin is of no use to it; never
  add `allow-scripts` to it, the two together are no sandbox. The
  page's own bars are given no width in its own document
  (`framedPage`, `!important`, in front of the page's rules); the rule
  of app.css leaves frames out (`:not(iframe)`), since WebKit takes a
  `::-webkit-scrollbar` rule the iframe element matches for the bars of
  the frame's document and then draws none whatever the rule says,
  which no rule of the page's could undo for the boxes that scroll
  inside it (those keep the system's bars). A styled bar in the frame,
  there always, was the way before; the system's own, where it shows
  only while the page scrolls, is gone before the pointer gets to it.
  `Tests/scroll-bars.sh` drags all three. A click in the frame is not
  heard either, and the sandbox opens no window, so a link to the web
  (`http`, `https`, `mailto`) is given an address in the frame's own
  document, `about:srcdoc#` and a name with a number drawn for that
  frame (`arm` in `webPage`); a click goes there without leaving the
  page, the fragment is read with the frame's place, and the address
  the link had goes to `open_url`, as a Markdown page's link does.
* **A page's rule reaches the views drawn in it.** `body.console` is the
  Console's whole page, so `.console .head`, written for the Status
  tab's card, was also the rule of a box named `head` in the Files
  tab's tree (`filesview.js` is drawn in two pages): a column, the sort
  arrow under its title, while the Files window showed one line. A view
  drawn in more than one page (`filesview.js`, `ports.js`, `preview.js`)
  names its boxes after itself (`colhead`) and states the layout it
  depends on (`flex-flow: row nowrap`); a page's rule names the card it
  is for (`.console .crow.head`, `.console .gauge .bar`), never a short
  name alone. The file list's column widths are read from a table of
  the view's own cells laid out off screen (`columnWidths`), not
  reckoned from fonts and paddings that app.css may change.
* **The app's front door is a Console** (`windows::show_home`): a
  launch, the Dock tile with no window open (`reopen`), the menu bar
  icon (`toggle_home`, which hides the window when it is in front) and
  *Open Shellder* bring up the Console that had the keyboard last
  (`HOME`, set when a Console window is focused or the focused one is
  switched), or open one on the host kept from the last run
  (`home_host` in the prefs; this machine when it is unset or gone from
  the ssh config). The Host Settings window (the window with the host
  list and the hosts' pages, once the main window and what the app
  opened with; its label is still `main`, its page `index.html`; its list
  only chooses a host, the maintainer having had the Connect switches and
  the Console button taken off the rows, and what connects one is on its
  page, `masterControls`) is no
  longer opened by any of them:
  the Console's Targets panel opens it (the last button of its head,
  after the ones that read the ssh config again and open it in the
  editor, or a row's menu:
  `open_window` with `main` and a host is `show_host`: the window's
  page may not exist yet to hear `select-host`, so the host is also
  kept for it to ask for, `host_to_show`), and that panel (`targetsPanel`
  in console.js) opens tasks and begins them (`shellTask`). A
  row is the dot, the name, the state in words when it is in trouble,
  retry or take over when it needs them, the
  lock where ssh has ControlMaster (`platform.controlMaster` and not
  `embedded`: a ControlMaster's matter that a platform without one
  hardly needs), and a + that begins a task there (`pickTask`);
  no Connect switch; reconnect,
  disconnect and the host's page are in the row's menu, through the
  same commands (`set_locked`, `host_action`). A click on a row opens
  its card right under it (`cardOpen`, one at a time, which no change of
  tab shuts or moves) and selects the host (`follow`). A card
  (`cardBody`) has the summary (`compactStatus`: a line with the
  address, the cores and the memory and a row of meters, the CPU, the
  memory, the GPUs and the root disk, as high on every host whatever it
  has, a line for each having been refused as wordy; the rest in the
  tooltips) and, under *Tasks*, the tasks the machine keeps (`taskRow`,
  `keptRows`), or *None*. The row's + picks what a new one begins with
  (`pickTask`, filesview.js's `folderPicker` with `files`, listed by
  `files_entries`): a folder is a shell in it, a file its preview
  (`fileTask`). It opened the Files window once, which the maintainer
  refused: that window is for copies. A count of the tmux sessions on
  the row and a field for a path in the card were tried and refused: the
  sessions are the right side bar's, a path is typed in the picker or
  the Files window. The card listed recent directories once; the
  maintainer had the tasks put in their place. The card shows no files: a directory's
  tree under its row was there once, and the maintainer had it taken
  out, a directory being picked with the +;
  *Open here* in the Files window begins a task too (`open_dir`: `show_home`'s
  Console, told by `open-dir` and asked for by its page once it has
  started, `dirs_to_open`, since the window may only be built then; the
  machine is the pane's, not the window's host). The host whose card is open, when it is not
  the one selected, is read every ten seconds while the panel is on
  screen (`readCard`, `rowReads`: `COMPACT_PARTS`); the one selected is
  the panel's own reading, `poll`'s. A dot on the
  panel's button
  marks a host in trouble the panel has not shown yet
  (`hostTroubleMark`).
* **The Console is three columns**: the left side bar (`#left`: the
  strip under the traffic lights, its buttons, `#ltabs`, for Tasks,
  Targets and Settings, and the panel, `#left-body`; ⌘B folds it,
  `toggle-left`), the task shown, and the right side bar (`.side`), its
  mirror: the panel (`.sidecol`: its head, `#side-head`, in line with the
  tab bars, and `#side-body`) and the strip of its buttons down the
  window's edge (`#tabs`, `data-key` the panel's key), which stays put
  when ⌘⇧S folds it. The host selected, `host` in console.js, follows the
  tab with the keyboard when that tab changes (`follow`, from
  `renderTerms`, `followedTab`; `select` lets it follow again) and a
  Targets card's opening otherwise. The side bar's rules are the same in
  every panel, on purpose: it grew by exceptions once (the host named at
  the top and again in the part and in the summary card, a + on the first
  part only, a Diff panel with one part, a folder shown in the left side
  bar by a button of the right one) and the maintainer called it ad hoc.
  What is of the whole panel is in its head (`drawSideHead`: the name,
  the interval, a reading now, *+ Host*), what is of a host in its part's
  (`partHead`: the host, and with several parts the fold and the
  cross), and the host is named there and nowhere else. A panel is a list
  of parts, `slots[key]`, each `{host, shut, size, least}` (localStorage's
  `console-side-hosts`). The host the task shown is bound to
  (`boundHost`) has one in every panel: when that changes, `settle` puts
  the new one's on top and leaves the others, as `addPart` does for a host
  added by hand, and only the cross takes one out (the maintainer's rule;
  the parts were pinned or followed the tab before, and the
  maintainer found the pinned ones in the way). A host is in a panel once and keeps its place,
  and no change of tab changes a part. One part alone fills the column;
  several are none of them higher than what is in them (`fitParts`: the
  content measured and given to the part as its `max-height`, which
  flex-grow, a part's `size`, then goes by), so that a folded one is right
  under the part above and not at the column's foot, where the maintainer
  found it wrong. CSS alone does not do it: WebKit takes
  `max-height: max-content` there from the box as squeezed, and every part
  fell to its least height, so check a layout like this in WebKit and not
  in the Browser pane. What depends on a tab (the Diff
  panel's tree, the process tree, *Directory of the tab*) is of the tab
  last used on the part's host (`tabOn`, `lastOn`). A folder or a file is
  shown in the Files panel whoever asks (`showInFiles`, `revealInFiles`,
  through `showPart`, which adds the part). A part kept from the last run
  on a host that is not up reads nothing until its *Connect* is pressed
  (`asked`, `mayRead`), or a start would log in there. The buttons of
  Jobs and Containers, which not every host has, come last, so that the
  others keep their places, until a drag of a button makes an order of the
  user's own (`dragPanel`, `console-side-order`). The line between two
  parts goes down to a part's head and folds it there (`least`). A window
  too narrow for both side bars (half a small screen; the least is 400
  points, windows.rs) squeezes them and then folds one, not kept
  (`fitWindow`, `cramped`): the right one first, unless it was the one
  opened. (A resize handle has the class `left` too: a rule for the left
  side bar's own box is written `.console-split > .left`.) What is read and drawn of a host is a closure
  a host (`watchFor(host)`, kept in `watches`, `watchOf`; `cur()` the one
  of the host selected): its reading and the timer that takes it, the
  Status panel's cards, the rows of its sessions, jobs and containers,
  its ports (`createPorts`) and `inputs(key)`, `draw(key, into)` and
  `brief` (a folded Status part's line) for the side bar; the Diff
  panel's readings are `diffOf(h)`. `host` inside a watch is its own
  host, so nothing there asks which host is selected except through
  `hostNow()`, `watched(key, host)` and `onScreen(host)`. The watches
  that read are the one of the host
  selected and the ones of the hosts the panel on screen shows
  (`syncWatches`, at every change of either): the others stop and
  keep their last reading. A panel was once to be dragged out of the
  side bar as a tab of a group (a Files panel was, `kind` 'panel');
  the maintainer had it taken out again for the parts: what the side
  bar shows stays in the side bar, and a saved layout's panel tab is
  passed over. The Files panel's part is the host's one tree
  (`filesPanelOf`: filesview.js `single` on the model's pane `tab`,
  under a line with the folder, back, up, home, the tab's directory and
  the Files window; the host's copies are a line at its foot, and a
  preview's download goes through it whether or not it was shown). `homeHost`, the host the window
  opened on, keys the saved layout and is the host a tab's label is told
  against. The window's label comes from that host and is what
  `windows::SHOWING` keeps, which `show_console` looks in before
  building a window for a host; only the quick terminal is switched to
  another host (`switchQuick`, its shells started again there). Where
  no group lies under the traffic lights (the left side bar folded),
  `clearLights` pads the tab bar under them.
* **A task is the Console's container**, and not a session, which is only
  what runs on a host (tmux, screen, a container): tabs of any kind and
  any host in groups side by side. `tasks` in console.js, the newest
  first, each `{id, name, root, focused, zoomed, el, at}`: `root` its
  tree of splits and groups, `el` its box in `#term`, of which the shown
  one's (`task`) alone is not hidden, so that the programs of the others
  go on and their pages keep their place. `groups()` is the task shown's,
  `everyGroup()` all of them; `openTask` puts a new one in front (an
  empty one is used up first), `goTask` shows one, a tab selected shows
  its own. Its name is the one given, else its `tag`, a colour and an animal,
  a fruit or a vegetable no other task of its machine has (`newTag`, of a
  colour none of them has while there is one, since the row's mark,
  `taskMark` of `ui/taskmark.js`, is that thing's silhouette in that
  colour, whatever the task is called later: `ui/things.js`, written by
  `scripts/things.py` from game-icons.net, and a thing without a picture
  there is not in `THINGS`, the maintainer having preferred that to ones
  drawn here;
  kept in English and shown in the page's language). It ends
  with its last tab, except the window's last, which stays empty. A tab
  is moved to another by dragging it, or its row in the Tasks panel
  (`dragsTab`), onto that task's row (onto a tab's row there: into
  that tab's group, after it, `dropOnTask`), to a new one by its
  menu. ⌘⇧N asks for the host, the directory and
  the name of a new one (`askTask`, composer.js), ⌘T opens a shell in the one shown, on the host
  and in the directory of the tab with the keyboard (`hostForNew`,
  `cwdForNew`), whatever card is open. The saved layout is
  `{tasks: [{id, name, tag, machine, dir, known, sum, layout, focused}], current}`; every task comes back
  with its tabs `asleep`, which connect, or read their file, when it is
  first shown (`showTask`), so that a start logs in only where the task
  shown is.
* **The machine a task's directory is on keeps the task** (`core::tasks`;
  *the tasks the machines keep* in console.js, `ui/tasks.js` for what
  needs no page). The maintainer's rule: a task is bound to a directory,
  the machine with that directory is responsible for it, the Targets
  panel lists what each machine keeps, and the client needs no ssh
  config but that machine's (`core::hops`). A task's `machine`, `dir`
  and `tag` come with its first tab (`bindTask`), the machine of one
  begun on a host behind another being the outer one (`rootOf`).
  A task's machine and directory are changed by the user alone (`changeTask`: *Edit…*,
  and `wentTo`'s *Set to*, offered while its shell is elsewhere), never
  by a `cd`. Another machine gets the file first, under a key of its own,
  and the one that had it is told to drop it after (`moveTask`), the tabs
  staying where they run. The name alone is changed where it stands
  (`renameHere`: a double click on it): the side bar is not drawn
  while the field is there (`naming`), and `select`, which gives a tab
  the keyboard a frame later, leaves it to the field, or the first click
  of the two had the name typed into the shell. `syncSoon` writes it when its `digest` changed; `claim` takes it when
  it is first shown and `rebuild` puts another client's version in its
  place; `heard` finds it taken (`markTaken`, *Open elsewhere*) or gone;
  a kept shell that another client took (`TAKEN`) has its task looked at
  at once. Nothing of this logs in anywhere: a machine that is not
  `reachable` is caught up with later (`tasksDue`, `due`; `tasks-ended`
  and `tasks-unsent` in localStorage, `flush`), its rows being the ones
  read last (`tasks-of:`). `closeTask` puts a task away, its tabs hung
  up on, `endTask` ends it (`endFile`, `endShell`), and so does its last
  tab closed. The quick terminal keeps none.
* **A page never gets an HTML drop on macOS.** wry hands every drag to
  Tauri's drag-drop handler, which answers that it took it, so WebKit is
  not told of the drop and `ondrop` never fires, for the page's own
  drags too (the ghost shows, nothing lands). What the page gets is the
  webview's native drag-drop event, at a position, with the desktop's
  file paths or none. Its position is in the page's CSS pixels (wry
  gives AppKit's points, and GTK's widget coordinates, which Tauri
  calls physical without scaling them): `dropPoint` in `shellder.js`,
  never divided by the pixel ratio, which put every drop on a Retina
  screen at half the pointer's distance from the corner.
  `filesview.js` (`nativeDrops`) remembers the rows
  a drag of its own carries and lands them from that event, on a pane
  or on what the page's `dropOutside` names (the Console's terminals).
  The HTML handlers stay for the platforms that deliver them, and
  `dropRows` keeps the two from acting twice.
* The pty's slave side is held by `MasterProc` (a `Terminal`, a `Session`)
  for the process's lifetime. Closing it is what ends the reader thread (on
  macOS a pty whose slave nobody holds reads as hung up at once), so a
  master that is gone from the daemon takes its reader with it.
* A `Terminal` has two ptys: the controlling one for the questions, as
  everywhere, and one for ssh's standard streams, which is the screen. A
  resize sets the screen's size first, then the controlling terminal's:
  the latter is what sends ssh its SIGWINCH, and ssh then reads the size
  from its stdin, the screen.
* A `Session` is `ssh -T host sh` with stdin/stdout on pipes. Every command
  is followed by a `printf` of a marker line with the exit status, and
  nothing is written to the shell before the previous marker arrived: that
  is what keeps a BusyBox `ash` (chunked input) from swallowing what
  follows. Commands run in a subshell (`exit`, `cd` stay inside). Files
  never go over it: a copy is sftp/scp with an asking pty of its own. A
  command given a deadline (`run_within`: the Console's readings, the
  listings) that passes it loses the session, whose ssh is killed (the
  markers cannot be put back in step), and the next command logs in
  again; a session whose shell is found gone when a command is written
  is opened again once.

## Keychain

* One item: service `shellder:vault`, account `shellder`, a JSON object
  `{host: {password|passphrase|totp: secret}}`. On Linux the same item in
  the Secret Service (`keyring` crate); a session without a default keyring
  reads as an empty vault, and the first save creates one.
* On macOS updates go through `SecItemUpdate`. The app never deletes or
  re-creates the item: a `SecItemDelete` of an item another signature made
  is a second password dialog, and has also failed with
  `errSecInvalidOwnerEdit (-25244)`, so do not "fix" the vault by deleting
  it. The first read under a new signature is the one dialog ("wants to use
  your confidential information"); "Always Allow" with the password puts
  that signature on the item for good.
* The app caches the vault for the whole run. Every write touches
  `vault.stamp` in the state dir with the writer's pid, and the app drops
  its cache when another process wrote it, so `shellder add-secret` still
  shows up within a few seconds.
* A refused read is remembered for `keychain::REFUSAL_TTL` (five minutes)
  and repeated without another dialog. An item whose JSON does not parse
  is taken as a refusal too, never as an empty vault. Writes (`set`, `delete`) always ask
  the keychain afresh and fail when it refuses, they never write over a
  vault they could not read.
* The keychain partition is `teamid:` plus the Team ID of the signature, so a
  build signed by another team (or unsigned, as `--debug` builds are)
  triggers a keychain password dialog, or a refusal where no dialog is
  possible (an ssh session: "User interaction is not allowed"). To poke at
  the vault without dialogs, sign the test binary with the same Apple
  Development identity (`build.sh` does, keeping the identifier
  `local.shellder`).
* A keychain dialog blocks the app until answered. From a script `kill -9`
  the test copy to dismiss it.

## Driving a test GUI by hand

1. Copy `build/Shellder.app` to `/tmp/shjt/ShellderTest.app` and change
   `CFBundleIdentifier` in its `Info.plist` to `local.shellder.test` so
   window lookup does not resolve to the user's own running Shellder; re-sign
   with the Apple Development identity and `--identifier local.shellder`
   (keeps the vault readable).
2. Launch it with the `SHELLDER_*` variables (`open --env VAR=value ...` when
   it must be visible to System Events; a GUI started from a sandboxed shell
   is invisible to the desktop automation tools).
3. The pages are ordinary web pages: a change in `ui/` only needs the window
   reopened, not a rebuild, when running `cargo tauri dev` from `src-tauri`.
4. Quit it through the tray menu or ⌘Q; `kill` (SIGTERM) also stops the
   masters cleanly.

Quirks of the desktop automation tools:

* The status item is not a window; only display-scope screenshots and clicks
  reach it, and clicks are refused unless the test app is frontmost. A
  screenshot dismisses an open status menu, so confirm menu paths with a
  temporary log line instead of a picture.
* The tool activates the app right before a click, so judge
  activation-dependent behaviour from a log line, not from the tool run.
  Its double click is two separate clicks.
* Posting CGEvents from a scratch binary is dropped (no accessibility grant).
* The test copy is unreachable while a relaunch (language, update) is in
  flight and again once an update replaced it, since the release bundle
  carries the real bundle id: put `local.shellder.test` back and re-sign
  before driving it further.

## Testing the updater

`src-tauri/src/app/updater.rs` is tauri-plugin-updater: it reads
`SHELLDER_UPDATE_API` (a `latest.json` with `version`, `notes`, `pub_date`
and `platforms.<target>.{url, signature}`) and installs the artifact for
this platform after checking its minisign signature against the public key
in `tauri.conf.json`. To try it without a release: build with
`TAURI_SIGNING_PRIVATE_KEY` set to a key of your own, bump `version` in
`tauri.conf.json` and `Cargo.toml` for the second build, serve its
`target/release/bundle/macos/Shellder.app.tar.gz` and `.sig` with
`python3 -m http.server`, and write a `latest.json` next to them
(`scripts/latest-json.sh`). Start the first build with
`SHELLDER_UPDATE_API=http://127.0.0.1:PORT/latest.json`; the log shows
`update: version X is available` a few seconds in, "Install and relaunch" in
Settings replaces the bundle and the relaunched process logs a fresh
`daemon starting`.

## Conventions

* Commit messages: `[component] description`, English. Do not commit or push
  unless asked.
* Commit messages name no agent: no `Co-Authored-By` trailer, no "Generated
  with" line, nothing that says which tool wrote the change.
* A release is a `v*` tag on a commit of its own, `[release] x.y.z`,
  that changes nothing but the version number (`src-tauri/Cargo.toml`,
  `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`). Never tag a commit
  that also carries code, docs or CI changes, and never put such changes
  into the release commit: CI skips the unit tests on release builds, so
  anything that rides along in that commit ships untested.
* Develop on `main` in the main checkout, not on a branch or in a git
  worktree: the maintainer tests with `cargo tauri dev` from that checkout,
  so a change that lives anywhere else is invisible to them. If a session
  was started in a worktree anyway, finish by committing there, rebasing
  onto `main` and fast-forwarding `main` in the main checkout.
* Text the interface shows is a label, not a sentence: a heading, a
  list's section, a menu item, a key hint, an empty state is a word or
  two (*Ended*, *Idle*, `↩` *Open*, *No activity*), never a clause
  that explains itself (*Ended, not looked at*, *↩ goes there*, *No tab
  waits for you or is at work*), and names the thing without counting
  it (*CPU* and beside it *32 cores*, not *32 CPUs* or *32 个 CPU*; the
  hosts' names, not *2 hosts*). What a label leaves unsaid goes into
  the manual, or a tooltip where one is needed; if a control needs a
  sentence on screen to be understood, change the control. The
  maintainer reads the longer kind as written by a machine.
* Do not add migrations for prefs or the vault format.
* Never log secret values or their lengths.
* No personal data (real host names, accounts, Team IDs) in the repository.
* `cargo fmt` and `cargo clippy --all-targets` before handing over.
