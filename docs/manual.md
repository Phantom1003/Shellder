# shellder manual

shellder keeps `ssh -M -N` master connections open in the background so that every
later `ssh host`, `scp`, `rsync`, VS Code Remote, … reuses the socket and never
asks for a password again. When a master has to be (re)established it answers
the password / key passphrase / TOTP prompt itself from your keychain, and
falls back to asking you in a dialog for anything it cannot answer (unknown
host keys included). It runs on macOS and Linux. A host without a
`ControlPath`, or any host on a platform whose OpenSSH has no ControlMaster
(Windows), is kept connected all the same, for the port forwards its config
asks for: the same `ssh -N`, only without the socket, so other ssh commands
cannot reuse it. The Console and Files windows then log in on their own, with
shellder answering the prompts, see "Console and Files" below.

## Principles

* Your `~/.ssh/config` is the only configuration. shellder lists every
  `Host` block (following `Include`), resolves it with `ssh -G`, and never
  writes to that file. ControlMaster/ControlPath/ControlPersist come from your
  config. If a host has no `ControlPath`, its connection is kept alive
  without a socket (the host page shows the snippet that would give it one).
* The master runs as `ssh -M -N <alias>` plus a few process-only options
  (`ControlPersist=no` so shellder owns the process, `NumberOfPasswordPrompts=1`,
  `LogLevel=ERROR`, and `ServerAliveInterval` only if your config leaves it at 0).
* Secrets live in the keychain in a single item, the "shellder vault"
  (service `shellder:vault`, a JSON object keyed by host): a generic password
  in the login keychain on macOS, a Secret Service item on Linux. One item
  means the keychain asks for permission at most once.
* Secrets only ever leave the keychain towards an ssh the app itself started.
  Each master gets a pseudo-terminal of its own as its controlling terminal,
  which is where ssh asks its questions (`/dev/tty`); the app reads them off
  that terminal and writes the answer back. There is no helper program and
  no socket, so nothing outside the app can ask it for a secret. The CLI has
  no command that prints a secret or logs in with one.
* State outside the keychain: `~/Library/Application Support/shellder/` on
  macOS, `~/.local/state/shellder/` on Linux (`prefs.json`, the lock, the
  last TOTP code, `shellder.log`), and optionally the login item
  (`~/Library/LaunchAgents/local.shellder.plist`,
  `~/.config/autostart/local.shellder.desktop`).

## Connecting and locking

A host can be connected and it can be locked. Both buttons are on its page
in the Host Settings window.

***Connect* is one connection attempt.**

* If the attempt succeeds the master stays up, and the host's dot turns
  green. The connection lasts as long as it lasts: when the link drops, the
  host is off again.
* If the attempt fails (wrong password, cancelled prompt, declined host key,
  unreachable, no ControlPath) the host is off again and nothing is
  retried. The page says so, and the reason is in the log.
* *Disconnect* closes the master, and stops a host that waits for its next
  try. *Close socket* additionally runs `ssh -O exit`, which also works for
  a master started by an interactive `ssh`.

A connection is not remembered: after a restart every host that is not
locked starts off.

The dot next to a host is yellow while an attempt or a retry is under way,
green once the master is up, blue once it is up and locked, cyan when the
master up is not shellder's own (one left by an interactive `ssh` with
`ControlMaster auto`; the lock does not keep that one, and *Take over*
replaces it), red after a failed attempt until the next one, and grey
otherwise.

**The lock keeps a connection connected.** Locking a host connects it if it
is off, and from then on shellder brings the connection back by itself: a
dropped link is reconnected by the *reconnect rule*, and a locked host is
connected again when shellder starts. Only a link that keeps dying right
after connecting gives up after three tries.

The reconnect rule says how long shellder waits before each new try and
how long it keeps trying. The default rule, in Settings, is the one every
host follows: waits that double from 5 s up to 10 min, and no giving up. A
host's page can give it a rule of its own (the *Reconnect rule* row, next
to Keep-alive), remembered per host; it is a whole rule, so a later change
of the default does not reach it. A rule has:

| field | meaning |
|---|---|
| waits between tries | *doubling*: each wait twice the one before, up to the longest; *the same every time*: one wait for every try |
| first wait / wait | the wait after the first failed try, in seconds (1 s to 1 h) |
| longest wait | where the doubling stops, in seconds (up to a day) |
| give up after | how long the connection may stay down before the host goes off (and the lock with it), or never |

A try that fails right away (the server unreachable, the login refused)
counts the waits up; a connection that held for a while starts them over.
With doubling waits, the third quick failure in a row goes straight to the
longest wait, so a wrong password does not hammer the server; with a fixed
wait it is your wait every time, so keep it a reasonable one on hosts that
ban clients for failed logins. A change to a rule reaches a host that is
waiting for its next try at once: the wait is counted again under the new
rule.

Disconnecting a host clears its lock, and so does a failed attempt that is
not retried. Unlocking by hand leaves the connection as
it is, it just stops being brought back.

Locked hosts are the only thing remembered across launches (and what
`shellder lock`, `unlock` and `status` work on).

Some servers close a session-less `ssh -N` connection within seconds. The
master then dies like any other drop (an unlocked host goes off with the
error, a locked one retries and gives up after a few quick failures). If that
is what you see, pick another *keep-alive mode* in the Keep-alive tool on the
host's page. The choice is remembered per host:

| mode | what the server sees | notes |
|---|---|---|
| `-N` (default) | a connection with no session | cleanest, but some servers reject it |
| idle shell | `sshd: you@pts/N → -bash`, an idle login in `w` | indistinguishable from an open terminal, SIGHUP on disconnect |
| cat | `sshd: you@notty → cat` | no pty/login scripts, exits on EOF when the link drops |

## Console and Files

A host can have a Console window of its own: ⌘T in the Host Settings
window opens the selected host's, and the host's menu bar submenu offers
the same, with *Shell* (`ssh host` in the application that handles
`ssh://` links; that ssh is not shellder's and asks you itself) and
*Files* beside it. The host's page on the right is about the connection:
its state, the master's controls, the credentials and the
configuration. The button in the page's top left corner
folds the host list away and brings it back (⌘⇧S); the choice is kept
on this machine.

The Console is a left side bar, the task shown in the middle and a right
side bar. A task is what you are working on with everything opened for
it: tabs of any kind (terminals, a file's preview, a diff) on any hosts,
in groups side by side. A window holds several and shows one, the
programs in the others going on. (A *session* is only what runs on a
host under tmux or screen; a tab can be attached to one.) A task
belongs to a directory of a machine and gets a name of a colour and an
animal, a fruit or a vegetable (*Teal Squirrel*). ⌘⇧N, or the + at the head
of the Tasks panel, asks for a name (the one drawn until another is
typed; a click on its silhouette draws another), the host and the
directory (the one of the tab with the keyboard at first; its folders
are listed to click through, and what is typed filters them), and
begins the task with a shell there. A double click on the task's name in
the panel makes it a field where it stands (Return keeps it, Esc does
not). The pencil on the row, *Edit…* in its menu or a double click on
its directory asks for the host, the directory and the name again; a
task given to another host is kept there from then on, its tabs staying
where they run. Its mark is the silhouette of what its first name says,
in that colour, whatever the task is called later. *Set to* and a directory is
there while the task's shell is in another one than the task, and makes
it the task's. A `cd` alone changes nothing about the task. *Move to a new task* in a tab's menu makes
one of that tab, and a tab dragged onto a task's row in the panel moves
there, as does a tab's row of the panel itself; dropped on a tab's row
of the other task, it goes into that tab's group, right after it.

The machine a task's directory is on keeps the task, this one or a host:
a file a task in `~/.local/state/shellder/tasks` there (under
`$XDG_STATE_HOME` where that is set), written a moment after something
in it changed. The host needs no Shellder, only an `sh`. Any Shellder
that reaches the host lists the task in the host's card and opens it
with its groups and tabs, its temporary sessions being the same shells.
One client has a task at a time: opened by another, it says *Open
elsewhere* in the first one's Tasks panel, its shells let go there, and
a click on the row, or Return in a tab, takes it back as the other left
it. A host that is not up is caught up with once it is; a task another
client opened meanwhile is as that client left it. *Close* takes a task
out of the window (it stays on its machine, its temporary sessions
running; what is no such session ends), *End* deletes it from its
machine and ends its shells, as closing its last tab does; both ask
first when something runs that would end. The window's last task stays,
empty.

A task's tabs may be on the hosts its machine knows, the entries of that
machine's own ssh config, with nothing about them here: a right click on
the + beside the tabs lists them (`gpu-box › node-3`), beside the task's
directory, this machine and its own hosts. The connection goes through
the machine, with the address, the user and the port its config says.
The keys stay there: an ssh agent started on it for the while signs with
them, and a passphrase is asked for in the prompt window. A
`ProxyJump` or `ProxyCommand` of that config is run there and never
here. The machine's sshd must allow forwarding (`AllowTcpForwarding` and
`AllowStreamLocalForwarding`, both on by default), and a login only
Kerberos gives is not passed on.

The left side bar has a strip of icons under the traffic lights (the
strip and the top line of the right side bar drag the window): Tasks (below),
Targets, and the gear of Settings at its foot. Targets is this machine
and the hosts, a card each. A card's row is the host's dot, its name
with what is wrong with it underneath (a failed attempt's reason in
red), *Retry now* while it waits to be tried again, *Take over* when
someone else's master is up, the lock (only where ssh has ControlMaster,
macOS and Linux; dimmed while unlocked) and a + that begins a task there;
no *Connect*, a shell logging in by itself. A
click on the row opens the card under it, one at a time, whatever tab is
brought up meanwhile, and has the parts of the right side bar that
follow the tab show that host until another tab is brought up; a second click shuts it. An open card has the
host in short, two lines on every host: its address, cores and memory
(the system, the uptime and every address in the tooltip), then a meter
each for the CPU, the memory, the GPUs where there are any and the disk,
their details in the tooltips; it is read every ten seconds while the
panel is on screen, through the host's master, a host that is not up not
at all. Under that, *Tasks* is the tasks the host keeps, whichever
Shellder began them, each its mark, its name and its directory, the
ones open here brighter; a click opens one, or shows it, the pencil on
its row edits it, and its menu has *Open*, *Edit…*, *Close* and *End*. Those of a host that is not up are the
ones read last. The row's + begins a task: a tree of the host's folders
and files, from home, with a field for a path (`~` is home), where a
click on a folder's name begins a task there with a shell in it, on a
file's one with its preview, and the arrow opens a folder in the tree.
Hidden files are listed where the Files panel shows them. The row's menu
begins a task too, adds the host to the right side bar (*Add to the side
bar*), reconnects, disconnects and opens the Host Settings window on the
host's page, and the buttons at the panel's top right read the ssh
config again, open it in the editor and open the Host Settings window
(⌘⇧,). With the keyboard in the panel, ↩ on a host's row is its + and ⇧↩
opens its card.
A red or yellow dot on the Targets button says that a host is in
trouble, red for a failed attempt, yellow for a locked host that dropped
and is being brought back, until the panel has been shown; an orange one
on that of Tasks that a tab waits.

The right side bar is the left one's mirror: a strip of icons down the
window's edge, which stays where it is when the side bar is folded, and
beside it one panel, *Status*, *Sessions*, *Ports*, *Diff*, *Files*, and
*Jobs* and *Containers* where a host has them. Every panel is a list of
hosts, a part each, and all of them work the same way. The panel's top
line is for all of it: its name, a button that reads it again (⌘R), for
Status how often the hosts are read, and *+ Host*, which adds one. A
part's head is its host, whose name opens the same list of hosts. When
there are several parts, a chevron folds one to its head (a folded part of
Status goes on saying the CPU and the memory), a cross takes one out, and
the line between two drags, as far as a part's head, where letting go
folds it. A part is as high as what is in it, the next one right under
it; the ones there is no room for in full share the rest of the column and
scroll. Every panel has a part for the host that keeps the task shown.
When that changes, with another task or because the task was given to
another host, the new host's part comes on top and the others stay; so
does a host added with *+ Host*, and only the cross takes one out. A host
is in a panel once, and one that has a part keeps its place. Going from
tab to tab changes no part; the name of the tab's host is the one in
bold. What depends on a tab, Diff's git tree and the process tree, is
read in each part from the tab last used on its host. The parts are kept
on this machine, panel by panel: Status may watch three hosts while Files
shows two. A host that is not connected when the window opens is
not logged in to by itself; its part has a *Connect* button. A tab on
another host than the one the window opened on names its host. This
machine, *Local*, is a host like the others: the Status tab
reads it the way it reads a host, Sessions lists the tmux and screen
sessions running here, Ports its listening ports, opened at 127.0.0.1
with no forward, and a new tab is your login shell, started as a
terminal application starts it, with no ssh in between (its Files panel
has nothing to upload or download; a drag still copies to a host's); a command of the Status tab that wants a password (a signal to
another account's process) asks in the prompt window, as on a host. A
click on the open tab of either side bar folds it away, as an editor's
side bar does, its icons staying, and the terminals take the room (so
does ⌘B for the left one and ⌘⇧S for the right one, or dragging the edge
well under its minimum width); a click on an icon brings it back, and
the choice is kept on this machine. The icons of the right side bar are
dragged into another order, kept too. A window too narrow for both side
bars beside the terminals (half a small screen) folds the right one, and
narrower still the left one; an icon brings one out there, the other
folding meanwhile, and both come back once there is room. The right side
bar:

* *Status*: uptime and load, CPU, memory and swap, the GPUs (`nvidia-smi`,
  where there is one), the disks, the network, the busiest processes and
  who is logged in, read again every few seconds (the interval is at the
  panel's top, ⌘R reads now). The eye
  on the Usage card chooses which cards are shown; a card switched off is
  not read either, so the host is spared its commands (`top`'s one-second
  sample on macOS, `nvidia-smi`, a `df` that waits on a dead network
  mount, `ps` and its sort), which matters on a host that is slow to
  answer or busy with something else. The choice is kept per host, on
  this machine. Memory, swap and a GPU's memory are in binary units
  (GiB, 1024-based, as the kernel and the system's own tools count
  them); disks, files and traffic in decimal ones (GB, as Finder and
  the drive makers do). The + on the Swap row (Linux) adds a swap file, made with
  `fallocate` (`dd` where the file system will not swap on such a file),
  `mkswap` and `swapon`, and gone at the next boot: nothing is written to
  fstab. The file is `/shellder.swap`; a name already taken gets a number (`/shellder.swap2`, `3`…),
  so several can be added. Its name carries "shellder", which is how the Status tab tells
  it from the host's own swap and lists it under the gauge with a button
  that switches it off and removes it, after asking (what is in it goes
  back into memory first). The host wants root for either:
  `sudo` without a password where the account has it, otherwise `sudo`
  asks for one, and the question comes to the prompt window like ssh's
  own (see below). A double click on a
  disk shows it in the Files panel. A volume on a removable
  drive (USB, a card, a disc; `lsblk` says which, `diskutil` on macOS)
  has two buttons: unmount it, and eject the drive, which unmounts every
  volume on it and powers it off so that it can be pulled. The drive's
  volumes that are not mounted are listed under the disks with a mount
  button. On Linux this goes through udisks (`udisksctl`), then plain
  `mount`/`umount` (an fstab entry with `user`), then `sudo -n` where the
  account has it without a password; what the host answers is shown.
  udisks lets a user at the host's own console mount and power off, but
  an ssh session is not that, so over ssh it asks polkit, which wants an
  administrator's password (unmounting what you mounted yourself needs
  none). When the host would do it for a password, polkit or `sudo`,
  the action is run again on a terminal of Shellder's own, and what the
  host asks on it is answered the way ssh's questions are: with the
  password stored for the host, when there is one and the host takes it,
  and otherwise in the prompt window, which says what the action is
  (`mount /dev/sdb1`, `kill -TERM 1234`) above the host's own words.
  The password typed there can be saved as the host's. Cancelling the
  question ends the action; nothing opens in a tab. A polkit rule on the
  host spares the question, letting the account's group through, here
  `plugdev`:

  ```
  # /etc/polkit-1/rules.d/50-mount-over-ssh.rules
  polkit.addRule(function (action, subject) {
      if ((action.id == "org.freedesktop.udisks2.filesystem-mount" ||
           action.id == "org.freedesktop.udisks2.filesystem-unmount-others" ||
           action.id == "org.freedesktop.udisks2.eject-media" ||
           action.id == "org.freedesktop.udisks2.power-off-drive") &&
          subject.isInGroup("plugdev"))
          return polkit.Result.YES;
  });
  ```

  Without one, an fstab entry with `user` for the volume or passwordless
  `sudo` for `mount`, `umount` and `eject` does the same.
  The *Network* card lists the interfaces that have an address (IPv4 and
  global IPv6; not the loopback, not link-local ones), each with what
  came in and went out per second since the reading before, from the
  host's counters (`/proc/net/dev`, `netstat -ibn` on macOS and the BSDs;
  `ip -o addr` or `ifconfig` for the addresses). The *Processes* table
  has the twenty busiest by CPU and the twenty busiest by memory; a click
  on a heading sorts by that column, a second one the other way (kept on
  this machine). A click on a cell copies what it holds, whole (the
  command line the column cuts short, not the row); the right button
  offers the process a signal: SIGTERM, SIGKILL,
  SIGINT, SIGHUP, SIGSTOP or SIGCONT, sent with `kill` as this account,
  or through `sudo` for another user's process, the password asked for
  the way a mount's is. The button in the card's title turns
  the table into the process tree of the host's tab: the panes
  of its tmux session, its screen session, its container (where the
  host's `ps` sees the container's processes: not on a Docker Desktop),
  or, for a shell tab and anything else, the ssh logins of this account,
  the shells under an `sshd` session process and everything they run;
  the Console's own readings are left out (what it is rooted at is the
  title's tooltip). It has no user column: a process run as another user
  than its parent (a `sudo`) names that user before its command, and a
  command shows its program by name, not by directory (the tooltip and
  a copy give it whole). The tree follows the tab
  selected and is read with every reading in place of the busiest; a
  click on a row offers the same signals, and the button brings the
  busiest back (the choice is kept on this machine).
* *Files*: the host's files from its home on, names only, under a line
  with the folder shown (a click opens the folder picker under it, a
  path to type and the tree of its folders) and back, up, home, the
  directory of the host's tab and the Files window; a folder's *Open*
  shows that folder. Whatever else shows a folder or a file on its host
  (a disk, a session's folder button, *Open in Files*, a ⌘-click on a
  path in a terminal) shows it here, in that host's part, which is added
  when there is none.
  The date and the size are in a row's tooltip. A folder opens and
  closes in the tree by the chevron at its left or a double click; the
  button at the right of its row, under the pointer, shuts every folder
  inside it. A click on a file shows it in the group with the keyboard,
  in a preview tab that the next one clicked takes over; a double click
  (or Return, or *Open* in its menu) keeps the tab.
  On rows the right-click menu has: *Open* (a folder in the panel, a
  file), *Open here* (a folder: a shell in it, in the group with the
  keyboard),
  on a folder *Upload here…* (files picked on this machine) and *Add to
  Favourites*, *Download…* (a folder on this machine for what is
  selected), *New folder…* and *New file…* (in the folder, or beside the
  file), *Copy path* (the paths of what is selected to the clipboard, as
  the machine they are on has them, a line each), on one row alone
  *Rename…* (another name where it is, a file's selected up to its
  extension; a name that is taken is refused, nothing is written over; a
  folder stays open as it was and a preview tab of the file, or of one
  in the folder, follows it), *Delete…* and *Refresh*. On the blank, for
  the directory shown: *Upload here…*, *Open here*, the new folder and
  file, the favourite, *Copy path*, *Back* and *Up one directory*, the
  hidden files shown or not, *Refresh* and *Open in the Files window*.
  Files dragged in from the desktop are copied into the folder they are
  dropped on. Rows dragged onto a terminal tab are typed into it as
  their paths, quoted where needed, a space after each. The host's
  copies are a line at the foot of the panel while there are any.
  The Files window is two trees side by side, this host, this machine or
  another host in either one, where a drag copies, with what the panel's
  tree leaves out: the dates and sizes under headings that sort, a
  toolbar (the favourites under its star, new folder, new file, delete,
  hidden files, back, up, refresh, the copy across) and the path bar.
  The card's *Files window* button opens it, and the panel's too, its
  pane on this host going to the folder the panel shows (*Back* there
  returns to where it was; a window whose panes both show other machines
  is left as it is).
  A double click enters a folder there. A click beside the path bar's
  folders makes it a field to type a path into, which may begin with `~`
  for the home directory or be one under the folder shown; the folders
  that begin as the name being typed does are listed under the field,
  Tab takes the marked one, ↩ shows it or what was typed, Esc leaves the
  folder shown. The star's panel lists the favourites,
  the folders shown last (its own *Recent*, a pin keeps one) and the
  places: the home directory and a few fixed ones. What is typed into
  its field filters the rows, ↑ and ↓ move the mark, ↩ shows the folder
  marked, ⌘D keeps the folder shown or takes it out, as the row at the
  foot does. A favourite is dragged by its handle to another place, the
  pencil gives it a name of its own and the ✕ takes it out; *Add to
  Favourites* in a folder's context menu and a drag of folders onto the
  star keep one too. The favourites and the recent folders are kept on
  this machine, a list for each host and one for this machine, the same
  in every window. Every directory shown keeps the shape of its tree
  while the pane shows another: entered again, by a double click, *Back*
  or *Up*, its folders are open as they were left, the pane scrolled as
  it was, and after *Back* or *Up* the folder just left is selected. Its
  panes have the same menus as the panel's tree, with *Copy to* the other
  pane instead of the downloads and uploads, *Open* for a file of this
  machine only, *Go to folder…*, and *Open here* beginning a task: the
  Console used last comes to the front, or one opens, with a shell in
  that folder on the machine the pane shows. The folder shown
  in the panel, the folders open in it and what is selected are not the
  window's, and nothing done in one moves the other. What they share is
  the host's: the copies, listed in both, with their questions, and a
  folder that changed (a new file, a rename, a copy that landed), read
  again wherever it shows. A download goes to the folder picked and an
  upload into the folder it was asked on: no pane of the window is
  pointed anywhere for either. A name already taken where a copy lands
  is asked about first (*Replace* or *Skip*, *Apply to all* for the rest
  of the same drop). A copy that stopped can be continued from what it
  wrote itself (▷); one that was replacing a file starts over, as does
  an upload of a folder or of a file that had not begun.
  What a preview tab shows: text as
  it is, its lines numbered (the numbers are not part of a selection),
  coloured by its syntax when its name, or the first line of a
  script without a suffix, says the language (up to 512 KB; a button
  turns the colours off, and that choice is kept), with a button that
  wraps long lines; Markdown rendered (links
  open in the browser, images from the web show, relative ones as their
  alt text, code blocks coloured as their fence says); a web page in a
  frame that runs no script and reaches
  nothing outside itself (its own styles apply, images from the web
  load, a link to the web or a mail address opens in the browser, a
  link to a place in the page goes there, one to a file beside
  it goes nowhere); a PDF page by page, as wide as the tab, its text selectable
  and copied as plain text (a scanned page has none), a paragraph's
  lines as one line and a word cut at a line's end put together (a
  word with a hyphen of its own, "counter-based", keeps it when the
  pages copied from have it so inside a line; a paragraph that goes on
  in the next column or on the next page is one too, the page's number
  between its halves coming after it; a list's items, a table's rows and
  a program's lines stay lines), its links
  followed: one into the document scrolls to the place it names and
  the arrows on the header (⌘←, ⌘→) go back and forward again, as
  they do for a web page's links into itself, one to the web opens in the
  browser (the link under the pointer is marked and says where it
  goes; the header names the page at the top); an image; a video or a
  recording in the system's player, in the formats it can decode. A
  button on a Markdown or HTML tab shows the file as written instead.
  A picture, a video or a PDF is fitted to the tab's width (⌘0) or to its
  height, or scaled with ⌘+ and ⌘−, ⌘ and the wheel, a pinch on the
  trackpad (macOS), or the buttons (a PDF's pages grow and shrink about
  the point under the pointer for the wheel and the pinch); a
  text's letters scale the same way; the percentage on the header goes
  back to the file's own size. A PDF's pages are one under the other,
  or two by two side by side with the book button on the header (each
  half the tab's width when fitted to it), a choice every preview keeps.
  ⌘F, or the magnifier on the header, finds in a text, a Markdown page,
  a web page or a PDF (all its pages): every match is marked, ↩ and ⇧↩
  go to the next and the previous one, a capital in the text makes the
  search mind the case, Esc closes the strip.
  The bytes come over through the master or the session like a listing,
  up to 16 MB for a text, 32 MB for a PDF or an image, 64 MB for a video
  or a recording: a cut-off text says so, anything else that big is not
  shown. While the tab is on screen the file is followed: changed (and
  the same for two looks in a row, a second apart here, two and a half
  on a host, so a PDF still being written is not read half done), it
  is read again and drawn where the reader was, the old content
  staying until then; a web page's own scroll is not kept. The last
  button on the header of a host's file (not in the quick terminal)
  downloads it to a folder picked on this machine, the whole file
  whatever the tab could show, as *Download…* in the tree does; the copy
  is listed in that host's Files panel. A right click on the
  header's path, or on the tab, has *Copy path*, and the tab's menu
  *Open in Files* besides: the file's folder in the Files panel, the file
  selected.
* *Sessions*: the tmux sessions (with their windows) and GNU screen
  sessions. A click attaches one in a terminal tab (`tmux attach`,
  `screen -x`), or brings up the tab it is already in. Like a row of the
  *Diff* tab, a single click uses the temporary tab, in italics, of
  the group that has the keyboard, which the next session clicked takes over (the client in it detaches,
  the session lives on); a double click on the row, or on the tab
  itself, keeps the tab. Each row shows the
  session's current directory (tmux: the active window's; screen: the
  shell's, read from `/proc`, so Linux only), with two buttons: the
  folder shows that directory in the Files panel, the terminal opens a
  shell of the host in it, in a tab named after it. The pencil gives it
  another name (`tmux rename-session`, `screen -X sessionname`) and the
  cross ends it, with everything in it (`tmux kill-session`,
  `screen -X quit`).
* *Jobs*, where the host has a Slurm or PBS client: your jobs. A running
  Slurm job opens a shell on its nodes (`srun --jobid … --overlap --pty
  bash`), a running PBS job a shell on its first node (`ssh` from the
  login node). Each job's row shows its working directory (Slurm's
  `WorkDir`, PBS's `PBS_O_WORKDIR`), queued ones too, with the same
  folder and terminal buttons as a session.
* *Containers*, where the host has Docker or Podman: a click opens a shell
  inside one (`docker exec -it`). A container's bind mounts are listed
  by their host side, with the folder and terminal buttons: the host's
  card, or a shell on the host, there (a menu when there are several).
* *Ports*: the forwards you set up, and the host's own ports. A forward
  (the + on the Forwards label) goes either way: `-L` makes a port here
  reach a port on the host, `-R` makes a port on the host reach one here.
  Both ports are yours to pick or left to shellder (a free one here, one
  sshd allocates on the host). The forward is made on the master
  (`ssh -O forward`, so the host has to be connected with a socket) and
  lives as long as the master; its row says whether it is up, starts it
  again after a reconnect, stops it (`ssh -O cancel`) or forgets it. A
  click on a `-L` forward opens its near end here (made first when it is
  not up): in the VNC viewer (Screen Sharing on macOS) when a VNC server
  is at the far end, in the browser otherwise. Under the forwards, the
  direct connections (the + on their label): a port opened at the host's
  own address (the `HostName` of its ssh config) with no tunnel, a click
  away, in the VNC viewer for a port from 5900 to 5999 and in the
  browser otherwise; × forgets one. Under them, the
  host's own ports: the VNC servers (Xvnc, Xtigervnc, x11vnc…, and on a
  Mac its Screen Sharing or Remote Management, whose port 5900 launchd
  holds as root, so that only `launchctl` can tell it is on) until the +
  on the label adds another: one of the listeners this account sees
  (`ss`, or `lsof` on macOS; with its program where the host names it,
  which `ss` does only for the user's own, and `lsof` lists only those at
  all), or any port by hand, for what it cannot see. A port from 5900 to
  5999 that nothing names otherwise counts as VNC; × takes a port off the
  list. A click on one opens it here through a `-L` forward to it, made
  on the spot when there is none and kept with the others; the globe
  opens it at the host's own address instead (the `HostName` of its ssh
  config), with no tunnel, for a host reachable that way. What you set up
  is kept on this machine, per host.
* *Diff*: the git tree the host's tab is in (a shell's
  directory, as the shell integration says it, a preview's folder, a
  diff tab's tree), read every few seconds while it is shown and when
  a command ends there, with `git --no-optional-locks`, so that it
  never holds the tree's lock: the branch, ↑ and ↓ against its
  upstream, then *Changes* (*Staged* and the rest, a file a row with
  its letter, M A D R or ?, and its lines added and taken out) or
  *History* (the last 300 commits). A click shows a file's diff, or a
  commit's, in the group's temporary diff tab, a double click in one
  of its own; a file's is read again when the tree changes. Its menu
  opens the file, shows it in the Files panel or copies its path (a
  commit's hash). A diff longer than 4 MB, or of more than 20000
  lines, is cut, and says so.

The window opens with a shell on the host in its first terminal tab; the
+ beside the tabs (or ⌘T) opens another shell in the task shown, on the
host of the tab with the keyboard and in the directory of its shell when
it says where it is (the shell integration, below), else in the task's. A new tmux or screen session is the + at the head of the
*Sessions* tab's tmux or screen part, an interactive job (`srun --pty bash`, `qsub -I`) the +
at the head of the *Jobs* tab, where the host has a scheduler; × closes a tab, ⌘W the one with the
keyboard (with no tab open, ⌘W closes the window, as ⌘⇧W does at any
time); ⌘⇧T or ⌘Z brings the terminal tab closed last back, its command
run again. A new session asks for a name (or none, and the tool numbers it),
the directory it starts in (its home at first, chosen as a task's is)
and a command to run in it instead of the shell,
which the session ends with (`cmd; exec $SHELL` keeps a shell after
it). The tabs of a task are in groups, as an editor's are: the split button at the right of a tab row, a tab's
right-click menu, ⌘D (right) and ⌘⇧D (down) put a second group beside
or under it, showing what the tab shows (a terminal's command run once
more: another shell in the same directory, the session attached a second
time; a preview's file); the dividers between groups drag. A tab dragged
onto another group's tab row moves there; dragged to an edge of a group
it splits the group there, to the middle it moves in. New tabs open in
the group with the keyboard; ⌘⇧↩ shows that group alone, as large as the
window, and again, the button that took the split one's place, the
keyboard moving to another group or any change of the layout bring the
others back. A group whose last tab closes goes, as does one closed
with ⌘⌥W (the last one stays, empty). ⌘⇧ held for a moment draws the
host wheel over the terminals, this machine and the hosts round a
centre, each with its colour, the way a game offers its weapons: a
shell on another host, in the task shown. Nothing is marked when it
opens: the middle is a ✕, red while the mark is there, and letting ⌘ go
then opens nothing. An
arrow marks the host that lies its way from the middle, its state
under its name, then walks the
mark to the next host along the circle the way it points (at the top →
is clockwise and ← back, on the right side ↓ is clockwise; at the far
side that way it stays, so the circle is traced with →, ↓, ←, ↑ in
turn), the pointer marks too, and letting ⌘ go opens a shell on the
host marked, in the group with the keyboard, the host's name on its tab
when it is not the one the window opened on: a shell for the moment, which
the window does not bring back when it opens again, and the one the
wheel opened on that host before while it still runs, so going back and
forth opens no more shells than one a host; ⌘⇧↑ and ⌘⇧↓ draw it at
once, the mark at the top or at the bottom. With more than seven hosts
the wheel has eight slices: this machine at the top, six hosts, and at
the bottom one for the rest, which has their list under it while it is
marked, a search field and the hosts: a key that brings the mark to
that slice marks the list's first host with it, and nothing has to be
held over the list: ⌘ let go there leaves the wheel up, ↓ and ↑ walk
the list, ↩ or a click opens a shell on the host marked, and with no
modifier held what is typed filters every host by name; the pin on a row (Space on
the one marked) gives its host a slice of its own, six at most, in the
order they were pinned, the list's first hosts taking the slices left,
and the pinned ones stand at the list's end under a line, where the pin
takes one off again (kept on this machine, for every Console window).
The mouse's left and right buttons
pressed together anywhere in the window (one within 0.4 s of the other,
the first still held) draw it at once round the pointer, which then
marks by the way it lies from the centre, at any distance, or by the
row of the list it is over, nothing marked back in the middle, and
letting a button go opens the shell once the pointer has marked a host
of the wheel or is over a row of the list (let go where they were
pressed, on the slice of the rest or on the list's search field, the
wheel stays for a click on a host, on the ✕ to put it away, or the
keys; the page sees nothing of the second press, and a right press's
menu waits for the left button: it opens when the right button is let
go, or held 0.2 s, and is the page's own then, since the system's menu,
which comes with the press, would keep the left button's press to
itself; where the page has no menu a right click offers *Copy* for a
selection and nothing else, and a text field keeps the system's menu and
draws no wheel from a right press); the quick
terminal, which has no tabs, starts its shell again on the host picked;
any other shortcut closes
it and runs (⌘⇧I takes the window into immersive mode: the terminals
alone, no bar, column or tab rows, and on macOS no title bar; the keys
⌃⌥ and an arrow put the window in a half or a quarter of the screen,
⌃⌥↩ over the whole of it and back again and ⌃⌥⇧← and ⌃⌥⇧→ on the
screen before or after, since there is nothing left to drag it by).
The window comes back as it was closed: the tasks, their groups and their
tabs are kept on this machine under the host the window opened on, and
once a task is first shown its terminals connect again, each on its host, and run their commands (a session made
here is attached again, or made again when it is gone), the previews
show their files. Of a group's plain shells only one comes back, the
one that was shown, in its directory: the groups are laid out as they
were, with a shell each rather than a login for every shell whose
screen is gone anyway. Tabs of one-off actions (a mount asking
for a password, an interactive job) are not kept, and a group that held
nothing else does not come back. Closing a tab hangs up on
it (a tmux or screen client detaches); the session itself, and anything
in it, lives on, as it does when the window closes or the connection
drops. The button beside the split one gives the group's terminals a
dark or a light background, whatever the system's look, and with a
preview up it does the same for the files the group's previews show,
a choice of their own (a dark shell beside a light file); a group split
off it starts with the same choices, and they are kept with the layout.
A tab whose ssh ended cleanly (an `exit`, a detach) closes itself;
one that ended any other way says so, and Return in it tries again; one
whose connection was lost (exit status 255) tries again by itself when it
is brought up or clicked. In the
terminals ⌘C copies a selection (and is the interrupt otherwise), ⌘V
pastes, ⌘K clears; ⌘ and the wheel, ⌘+ and ⌘− make the letters
bigger or smaller and ⌘0 puts them back, in every terminal of the window
and the ones opened after it, and the size is kept for the next window. When the
shell in a tab asks for a password itself (`sudo`, `su`: a line ending in
a password prompt that the cursor waits after, once the output has been
still for a moment) and a password is stored for the host, a small box in
the tab's top right corner offers to type it, naming the account
(`alice@work`): a click on it or ⌘↩ types the stored password with a
Return, on the app's side, the page never seeing it; typing anything
else, the ×, or a minute without an answer puts the box away, and the
same prompt is not offered twice. A password stored while the prompt
waits is offered then. A prompt carrying a `user@host` (a login from the shell to
another host) or asking for a passphrase gets no offer: the stored
password is this host's. The host is the one the tab was opened on: a
shell that went on to another host with an `ssh` typed into it is still
offered the tab's host's password, and a tab on this machine, which has
no password stored, none. Nothing is typed without the click.

### The terminals

A terminal tab is xterm.js on the screen pty of an `ssh -t host …` (or
of your login shell, on this machine), drawn with WebGL where the view
gives a context, with the width of emoji and East Asian characters as
Unicode 11 has it. What a program on the host writes to the clipboard
(OSC 52: tmux with `set-clipboard on`, a vim with its clipboard) lands
on this machine's; a program asking to read it gets nothing, since
anything printed on a host could ask. Web addresses in the text, and links a program marks
(OSC 8), are links: a ⌘-click (Ctrl elsewhere) opens one in the
browser; a plain click is a click. tmux passes a program's links on
only to a terminal it knows takes them: a tmux the Console starts (a
session of the *Sessions* tab, a new one) is told so (`tmux -T
hyperlinks`, from tmux 3.2 on; the links come with 3.4), and one you
start yourself in a shell tab needs `set -as terminal-features
",xterm-256color:hyperlinks"` in its `tmux.conf`, or a link such as
Claude Code's session name shows as bare text. Paths are links too, absolute ones
and ones under the shell's directory when it says where it is (below):
a ⌘-click shows the file in the Files panel, in the part of the
terminal's host, its directory opened there and the file selected (a
path ending in a slash opens that directory);
⌥⌘-click shows the file in a preview
tab of the group instead. ⌘F finds in the terminal:
a strip in the tab's top right corner, every match marked and the one
reached brighter, with the count; ↩ and ⇧↩ go to the next and the
previous match, a capital in the text makes the search mind the case,
Esc puts the strip away and the keyboard back in the terminal. The
bell in the same corner, switched on by a click, tells every time the
terminal is ready for input again (its command done, with the shell
integration below, or a question waited on) until switched off or the
terminal ends: a
notification of the system's when the window is behind another,
whatever the notifications switch says; the tab's group lit by an orange
glow when the window is in front but the tab is not up or the keyboard
is in another group, until the terminal gets the keyboard; a toast when
it was being watched. The bell beside the group's sun and moon switches
every tab's bell on, those opened in the group later too, and off again;
a tab's own can still be switched either way. The bells are kept with
the layout.
The right button over a terminal offers copy, paste, select all, the
last command's output (Select last), find and clear, and Open in Files,
which shows the directory the shell is in in the Files panel
(the one it started in when the shell integration is off), the right side
bar coming out for it when folded away. A tab that is not up gets a dot when
output arrives in it, orange when its bell rang, green or red when a
command of its ended well or badly (with the shell integration, below);
the dot goes when the tab is brought up. What happens in a tab nobody
is watching (not up, or in a window that is not in front) is also told
as a notification of the system's, the Dock asking for attention: a
command that failed, one that took more than ten seconds when it ends,
one whose output rested a few seconds on a question (`[y/N]`,
`Password:`, a line ending in `?`), the bell, and a program's own
notification (OSC 9, iTerm2's; OSC 777, Ghostty's and rxvt's; OSC 99,
kitty's, whose title and body, chunks and `o=unfocused` or
`o=invisible` are taken, and whose question what the terminal takes
is answered); the same in the tab in front is a toast. A notification
shows as a banner also while Shellder is in front (its tab is out of
sight then). A click on a notification brings its window up and the
tab in it; the notifications
of a tab leave the notification centre once the tab has been looked
at, and no more than a dozen of the Console's are left standing. The
notifications are a switch in Settings. macOS shows none
for a binary outside an app bundle (a `cargo tauri dev` run): the log
says `notification not shown`, once, and why.
The Tasks panel, the left side bar's and no host's, has this window's
tasks, each a card, the newest first and the one shown brighter: its
mark, its name, an orange dot while a tab of it waits,
under the name its directory in grey, with the machine for one that is
not this one, a pencil (*Edit…*) and a × (*Close*) under the pointer
and *Edit…*, *Close* and *End* in its menu, and under these a
row for each tab; a task that is one idle shell in its directory has no
row under it. Then come the *Other windows*, their tasks and tabs, under *This
machine* the tasks it keeps that no window has open, and under *Detached* the
temporary sessions detached here (below), a click bringing one back in a task of
its own. A click on a row brings its tab up, its task and its window
with it. A tab's row says what runs there and which of these it is.
Waiting: its output rested on a question or a password is asked for at
the prompt, its bell rang or its program sent a notification while
nobody watched it, or its program says it is blocked. Running: a command
that has run for more than ten seconds or reports its progress (the row
has the bar); a program typed into (a remote shell, a REPL, an agent)
only while it still writes ten seconds after the last key, a full-screen
program never. Ended: a command that failed, or one that ran long (ten
seconds, or what *A command is long after* in Settings says) and ended,
while nobody watched, and a program typed into that wrote for a while
and stopped. Connection lost: a tab whose terminal is gone (the
connection dropped, the login failed), with *Connect again* in its menu.
Idle: the rest, a shell at its prompt, a full-screen program, a preview.
A tab whose ready bell is on has a bell on its row. A right click on a
terminal's row acts on its tab in whichever window it is: the ready bell
switched (*Ring when ready*, *Stop the ready bell*), a temporary session
detached, an idle tab marked unread, to come back to (shown as ended,
*Unread*, until it is looked at), what ended in a tab marked seen
without going there, the tab closed (with a command running in it, its
window comes forward and asks first). ⌘. shows the panel with the
keyboard in it: ↑ ↓ choose a row, ↩ opens it, ⌘. again or Esc gives the
keyboard back; a column folded away, or an immersive window's, comes out
for it and goes again with the panel it had.
The quick terminal has no column: ⌘. opens the Activity list there, the
tabs of every window that are not idle, by what they are doing, in a menu
at the window's top right. ⌘⇧. goes to the next tab that waits without either, round
all of them. A tab looked at (up in its group, the window
in front) loses what ended there, its bell and its notification; a
question stays until it is answered, and the tab has an orange dot
while it is not up. An orange dot on the button says that a tab waits,
in any window (the pointer resting on it says how many); the same tabs
head the menu bar item's menu (*Waiting*, with *Running*, *Ended* and
*Lost* under it, eight a section at most) and show on its
icon, as a dot or a number, and on the Dock icon as a badge. A program can say its
state itself (OSC 7501, the program status protocol of Rex:
`state=working`, `blocked`, `done`, `error` or `idle`, an `id` for one
task of several, `kind`, `progress`, and `title` and `msg` in base64),
which is taken before what the terminal makes out; what it said of a
task at work goes with its command, what ended stays until looked at,
and a program that asks (`OSC 7501 ; ?`) is told which states are
understood. In a terminal on screen
the bell does what *Bell* in Settings says: the
terminal's edge flashes orange for a moment (the default), a sound
plays, both, or neither; a tab out of sight is marked either way. The
sound is picked below *Bell*: the system's alert sound (the one chosen
in the system's Sound settings), another of the system's sounds (on
macOS those of the Sounds folders, `~/Library/Sounds` included; on
Linux the sound themes'), or a file of your own (AIFF, WAV, MP3, M4A,
Ogg, FLAC); ▶ beside it plays it. A notification can come with a sound
too, picked the same way below *Notifications* (none by default), and
under it each kind of news has a row of its own, a notification, one
without the sound or none: a command that waits for input (or a program
that says by OSC 7501 that it waits), one that failed, one that finished
after running long (ten seconds, or what *A command is long after*
says), the bell, a program's own notification. On
macOS one of the system's sounds is the notification centre's to play,
so it keeps quiet with the notification in a Focus and follows the
app's sound switch in the system's Notifications settings; a file of
your own the notification centre cannot play, so Shellder plays it
itself, Focus or not (a copy put in `~/Library/Sounds` is listed among
the system's). A bell told as a notification with a sound does not
also play the bell's.
A program's progress (OSC 9;4, ConEmu's, which systemd, winget and
others say) is a thin bar along its tab's foot (in the quick terminal,
along the top of the terminal): red for an error, orange paused, a
piece sliding when it gives no percent; it goes at the next prompt,
when the terminal ends, or a quarter of a minute after the program's
last word on it. OSC 1337 `RequestAttention=yes` (iTerm2's) has the
Dock ask for attention until the app is active, `once` once, and
marks the tab as the bell does. A program in a tmux pane is heard
only through tmux: the bell gets through by itself (unless the
`tmux.conf` has `bell-action none` or `visual-bell on`), but tmux keeps
every notification to itself unless the program wraps it in tmux's
passthrough, as programs do when they find themselves under tmux, and
`allow-passthrough` is on. A tmux the Console starts switches it on for
its server when it is off (an `all` of yours is left as it is); one you
start yourself in a shell tab needs `set -g allow-passthrough on` in its
`tmux.conf`. A picture on the clipboard (a screenshot, say) is pasted as
a file's path: the picture is written to a PNG file where the
terminal's programs can read it, `/tmp/shellder-paste-UID` on the
terminal's host (under `$TMPDIR` where that is set), copied
there as any file is, or the state directory's `paste` on this machine,
and the path is pasted with a space after it, for a program that takes
pictures by their path (an agent); the folder is the user's alone and
its pictures older than a week go with the next paste. Several lines pasted into a shell that is not
reading a bracketed paste would run as they land, every line but the
last, so a strip asks first (⌘↩ pastes, Esc does not); a shell of
today, or an editor, reads a bracketed paste and is not asked for.

Temporary sessions (*Keep temporary sessions in tmux* in Settings, on by default): a
new shell tab's shell runs in a tmux session on its host, on a tmux
server of the app's own (`tmux -L shellder`, no config file), and the
tab is its client in control mode, so nothing of tmux shows. The shell
outlives the connection: a tab that connects again, after a drop, a
quit or a closed window, is the same shell with what it showed. Closing
the tab ends the shell; *Detach* in the tab's menu leaves it on the
host. When the window closes or Shellder quits, *Keep* in Settings says
what stays: *Unfinished*, the default, a shell with a command running,
with jobs in the background or with something you have not dealt with (a
command that failed or ended unseen; after one that ran long, or a
shell come back to, until a key is typed in it), while the others end,
a tab that comes back to one beginning a new shell in its directory;
*All*, every one. A connection that drops ends none. The Sessions panel
of a host lists, under *Temporary sessions*, the ones there that no tab of this
Shellder shows, whichever Shellder began them, with the command one is
running and *Open elsewhere* on one that another client shows: a click
brings it into a tab of the task shown, the other client's tab then
saying *Open elsewhere* (Return there takes it back), and the row's
cross ends it, after asking. *Detached* in the Tasks panel has only the
ones whose tab here was detached, or closed while its connection was
lost. *Idle limit* (10) is how
many idle ones no tab shows stay on a host: over it the ones used
longest ago end, never one at work, one detached by hand, or one that
does not say what it is at. tmux 3.2 or later on the host, a plain shell
without one. That server has `allow-passthrough` on: the tab gets a
program's notification wrapped or not, but a program that finds the
option off says nothing (Claude Code). Claude Code notifies only a
terminal it knows by name: choose a channel in its `/config`
(*Notifications*: Kitty, iTerm2 or Ghostty), and it does here too.

The shell integration: a shell started from the Console (a new tab or
task, *Open here*, not a tmux or screen session, whose shell was started
before) gets a few lines of ours in its startup, for bash, zsh and
fish, which mark the prompt, the command and its end with its exit
status (OSC 133, what iTerm2, VS Code and Ghostty speak too: a shell
that already has one of theirs is understood as well), say what the
command is (`cmdline_url`, as kitty and fish do; read off the screen
where the shell does not say) and report the
shell's directory (OSC 7), with whether something runs. The Console then names the tab after the
directory (unless the shell sets a title itself), opens a new shell
(⌘T, +) in the directory of the shell with the keyboard, scrolls to the
previous or the next prompt with ⌘↑ and ⌘↓ (the command reached, prompt
to output, is framed for a moment), selects the last command's
output with ⌘⇧A, tells of a command's end and of one waiting for input (above), and
asks before closing a tab, or the window, with a command still running
in it. On a host the
lines go over in the ssh command and land in a directory made for the
tab, which the shell deletes once it has read them; nothing is written
into your dotfiles. bash gets them as the rcfile of an interactive
shell that first reads what a login shell would (`/etc/profile`, then
`~/.bash_profile`, `~/.bash_login` or `~/.profile`); its command start
needs bash 4.4 (`PS0`), an older bash marks prompts and directories
only. zsh gets them through a `ZDOTDIR` of ours whose `.zshenv` puts
yours back, so your files are read as always, and the hooks go in at
the first prompt, after `.zshrc`; fish through a `vendor_conf.d` on
`XDG_DATA_DIRS`. Any other shell starts as it is. A prompt theme that
draws the prompt anew (Powerlevel10k) may drop the prompt-end mark; the
command's name is then read from the line as best it can be
(Powerlevel10k's own `POWERLEVEL9K_TERM_SHELL_INTEGRATION=true` puts
the marks back). Inside tmux the marks of the inner shell do not reach
the Console. The integration is a switch in Settings.

The gear in the Console's bar (⌘, in any window) opens the Settings
window, the app's one, in pages picked from the bar at its top: General
and Connections, the app's own (see "The app" below), then the
terminals', the same for every Console window: Terminal, Manners, Quick
terminal, Theme and Keys. Opened for no page in particular it shows the
one shown last. Terminal is the terminals' letters (the family,
picked from the fonts installed on this machine, the monospaced ones
listed first and the system's monospace font, SF Mono on a Mac, at the
top as the default; the size is ⌘+ and ⌘− in the Console), line height, cursor
shape and blink, scrollback, the
colours for light and for dark terminals (the window's own two,
Solarized, One, GitHub, Catppuccin, Gruvbox, Tokyo Night, Nord, Dracula,
and your theme files; the group's light/dark button picks between the
two chosen), how see-through the window is (a slider, which the Console
windows follow as it moves: they are transparent
windows, so the opacity reaches them all at once; the side bars, the tab
rows and the terminals take it alike, as Ghostty's `background-opacity`
does) and how much what is behind it is
blurred (Background blur, macOS only: off and five steps, a tick at
each, sharp at the left end and blurred at the right; the window
server's own blur of the backdrop, as Ghostty and iTerm2 have it; off
unless asked, since a blur is redrawn with every frame and can make
typing feel slow) and the padding round
the terminal, at its sides (above and below, the grid has only what an
integer number of rows leaves over, split between the two; what the
columns leave over is split likewise, on top of the padding; an immersive
window has no padding at all); Manners is copy on select, the questions before a paste and before a close, the
bell (a flash, a sound, both or neither, and which sound), the
notifications and their sound, the shell integration and WebGL (off by default: the DOM renderer
lets WebKit draw the letters itself, which looks better than WebGL's
glyph atlas on a Mac; WebGL is faster with a screenful of output, so
try it when a `cat` or a `htop` feels slow). All reach the
terminals open now. Theme is the palettes side by side: on the left the
window's own colours, the built-in palettes and your theme files, each
with a swatch, under a switch that says which side is being chosen,
light or dark terminals, the palette that side has marked; a click
chooses the one clicked for that side, and the terminals open follow. On
the right, the palette chosen: a sample terminal in its colours and
every colour it sets (background, foreground, cursor, the text under
the cursor, the selection and the selected text, then the sixteen
colours a program names, palette 0 to 15), each with its value or with
what it falls back on when the palette leaves it out (the cursor on the
foreground, the selection on the accent, an unset colour on xterm's
own), and a well to change it. A theme file takes the change on the
spot, the line replaced in the file and the rest of it kept, and the ×
beside a colour of its own takes the line out again; a built-in palette
or the default is not changed: Duplicate makes a copy as a theme file,
named as you say and chosen for the side, and the wells work on that.
The pencil and the bin beside Duplicate rename and delete a theme
file (a built-in palette has neither); a right click on a palette in
the list offers the same, and choosing it for the light or the dark
terminals.
The theme files live in a folder (`themes` in the state directory; the
button under the list opens it), one file per theme in Ghostty's
format, `background = 1d1f21`, `foreground = c5c8c6`, `palette =
0=#1d1f21` up to 15, and `cursor-color`, `cursor-text`,
`selection-background`, `selection-foreground` when it has them; a
`#` line is a comment. Ghostty's own themes and the Ghostty exports of
iTerm2-Color-Schemes go in as they are, named after their file; a file
put there or changed in an editor shows up in the list when the window
comes back to the front, and in the terminals when it is chosen. Keys is the table under "Keys" below, each a
chip to click and press anew. And the *quick terminal*, as
Ghostty has it: a key that works in every application (click the
field, press the keys, a modifier among them; ⌫ takes the key off)
brings a shell on the host chosen (or this machine) in from an edge
of the screen the pointer is on (the top, or the one *Comes from*
names: the bottom, the left side, the right side), over every other
window (a full-screen one included), with no bar, column or tab row:
as long as its edge and a third of the screen deep until you drag an
edge of it, after which its size is kept (as shares of the screen, one
along the edge and one out of it) and it stays against its edge and
centred along it, both sides moving at once; where another screen lies
past the edge it appears in place, without the slide;
its background is the one last chosen with a Console group's button
(the system's look until one is), and the sun or moon in its
terminal's top right corner, where a Console's terminal has its bell
(the quick terminal has none), or its right-click menu switches it;
the key again, Esc at its prompt (the shell integration says when no
command is running; in a program Esc is the program's) or the keyboard
going to another window take it away, and the shell lives on, hidden,
for the next time (closing its last tab, or `exit`, puts a fresh shell
in it). Called up over another application, it gives that application
the keyboard back as it goes, so no window of Shellder's comes forward.
A held key repeats in the terminals: the app switches macOS's accent
popup (press and hold) off for itself, as terminal applications do.

The readings come from one shell script: `/proc`, `df -P`, `ps`, `who`,
`ss`, `ip`, `tmux list-sessions`, `screen -ls`, `docker ps`, `squeue` and
`qstat -f` on Linux; a macOS host answers through `sysctl`, `vm_stat`,
`top`, `netstat`, `ifconfig` and `lsof`. Only the parts of the Status
tab that are shown are in it. Who is logged in is `who`'s, from utmp,
except on a Linux that keeps no utmp (Ubuntu 26.04 keeps its logins in
systemd-logind alone), which answers through `loginctl`. Its count is
not the same: utmp has a line for each terminal, logind a session for
each ssh connection, however many terminals it carries, and for one
with none, the app's own master to the host among them.

Neither the Files view nor the Console needs the master: through it when
it is up, and then without a login; on a login of its own otherwise. That
login is the same as a master's: ssh asks on a controlling terminal that
only shellder reads, the answer comes from the keychain or the prompt
window, and what is typed into the Console's terminals never reaches a
password prompt.

### Keys

The Console's keys are the ones terminals with tabs and splits usually
have; the window's own are ⌘R and ⌘⇧S. On Linux the defaults are the
Ctrl+Shift ones (Ctrl+Shift+T for a tab, and so on). The keyboard
button at the window's top right lists them all: a click on a key, then
the keys to use instead, changes it; × takes a key off, + gives an action
another, Esc stops a change, and the arrow beside a row puts its default
back, Reset all every one's. A key two actions share is marked, and the
one higher in the list gets it. The keys are kept on this machine, for
every Console window. What follows are the defaults on macOS.

| key | does |
| --- | --- |
| ⌘⇧N | a new task, its host, directory and name asked for (Ctrl+Alt+Shift+N on Linux) |
| ⌘T | a new shell in the task shown, on the host and in the directory of the tab with the keyboard |
| ⌘W | closes the tab with the keyboard; with no tab open, the window |
| ⌘⌥W | closes the group, every tab of it |
| ⌘⇧W | closes the window |
| ⌘⇧T, ⌘Z | the terminal tab closed last comes back, its command run again |
| ⌘N | another Console window on the host |
| ⌘⇧ held, ⌘⇧↑, ⌘⇧↓ | the host wheel: the hosts round a centre over the terminals (held a moment, the modifiers alone draw it, nothing marked and the ✕ in the middle red; with an arrow, at once, the mark at the top or the bottom); an arrow marks the host that lies its way from the middle, then walks the mark to the next host along the circle the way it points (at the top → is clockwise, on the right side ↓ is; at the far side that way it stays), the pointer marks too, letting ⌘ go opens a shell on the host marked, the window staying on its host (nothing with the mark in the middle); with more than seven hosts the bottom slice is the rest's, its list under it with the first host marked, where nothing has to be held: ↓ and ↑ walk it and ↩ opens the shell; Esc puts the wheel away, any other shortcut closes it and runs |
| ⌘⇧I | immersive mode: the terminals alone, without the side bars, the tab rows or (on macOS) the traffic lights; again brings them back; the terminals run to the window's edges there, without the padding from Settings, and the window's corners are drawn small (on macOS), so the cells sit well beside them. Not kept: a Console opens with its bars. the keys of a visit bring a side bar out for it there, and it goes back with the keyboard (⌘⌥ towards the tabs, Esc, its key again, a tab opened from it) |
| ⌃⌥←, ⌃⌥→ | the window in the left or right half of the screen, keeping its height (a top half becomes the top left quarter). How an immersive window, with nothing to drag it by, is moved; the keys lift the window's minimum size, so a quarter fits a small screen |
| ⌃⌥↑, ⌃⌥↓ | the window a step up or down: from the bottom half to the full height, then to the top half, keeping its width (so a quarter goes back to its half, then to the other quarter) |
| ⌃⌥↩ | the window over the whole screen and, pressed there again, back where it was |
| ⌃⌥⇧←, ⌃⌥⇧→ | the window to the screen before or after this one (the screens in order from left to right, side by side from top to bottom, round at the ends), where it is now: the same half or quarter, or its size and its distance from the corner, held within the screen |
| ⌘1 … ⌘8, ⌘9 | that tab of the group, its last |
| ⌘⇧], ⌘⇧[, ⌃Tab, ⌃⇧Tab | the next, the previous tab of the group |
| ⌃⌘[, ⌃⌘] | back to the tab looked at before, in any group or task, and forward again; a file or diff whose tab is closed is opened again, a closed terminal is passed over. A mouse's back and forward buttons do the same, within a PDF or a web page first while the pointer is on one with a link to go back from |
| ⌘D, ⌘⇧D | a second group to the right, below, showing what the tab shows |
| ⌘], ⌘[ | the keyboard to the next, the previous group (left to right, top to bottom) |
| ⌘⌥↑ ↓ ← → | the keyboard to the group that way |
| ⌘⌃↑ ↓ ← → | the group's divider moved that way, ten pixels at a time |
| ⌘⌃= | every split's groups the same size |
| ⌘⇧↩ | the group alone, as large as the window, and back |
| ⌘↩, ⌃⌘F | the window full screen, and back (with a password offered in the tab, ⌘↩ types it instead) |
| ⌘C, ⌘V, ⌘A, ⌘K | copies a selection (the interrupt without one), pastes, selects all, clears the terminal |
| ⌘F | finds in the terminal, or in the file a preview tab shows (a text, a Markdown page, a web page, a PDF): ↩ and ⇧↩ the next and the previous match, Esc back to the terminal or the file |
| ⌘↑, ⌘↓ | the terminal scrolled to the previous, the next prompt (the shell integration marks them) |
| ⌘⇧A | selects the last command's output (the shell integration tells where it is) |
| ⌘+, ⌘−, ⌘0, ⌘ and the wheel | the letters bigger, smaller, back to 13 points |
| ⌘Home, ⌘End, ⌘PageUp, ⌘PageDown | the terminal scrolled to its top, its bottom, a page up, a page down (fn with ⌘ and an arrow on a laptop) |
| ⌘←, ⌘→, ⌘⌫ | ^A, ^E, ^U to the shell: the line's start, its end, the line gone |
| ⌥←, ⌥→ | ESC b, ESC f to the shell: a word back, forward |
| ⇧↩ | ESC ↩ to the program, as ⌥↩: a new line without sending the line (an agent's prompt, zsh's line editor), tmux passing it on |
| ⌘R | the Status tab read again now |
| ⌘B | the left side bar folded away, and back |
| ⌘⇧S | the right side bar folded away, and back |
| ⌘⇧L, ⌘⌥→ from the rightmost group | the keyboard to the right side bar, and back (⌘⇧L again, ⌘⌥←, Esc; ⌘⌥← from the leftmost group goes to the left side bar): a side bar folded away is unfolded for the visit and folds again when the keyboard leaves, which it does by itself once a row opened a tab; inside, Tab and ⇧Tab go from tab to tab, the file tree has its arrows and ↩, the lists of tasks, hosts, sessions, jobs, containers, ports and changes are walked with ↑ ↓, ↩ does what a click does and ⇧↩ what a double click does (on a host's row, ↩ is its + and ⇧↩ opens its card; on a task's row, ⇧↩ edits it) |
| ⌘. | the Tasks panel with the keyboard in it: this window's tasks and tabs, then the other windows'; ↑ ↓ choose a row, ↩ goes to it, ⌘. again or Esc goes back (the Activity list in the quick terminal) |
| ⌘⇧. | to the next tab that waits for you, in any window, the one that has waited longest first |
| ⌘, | Settings (the gear) |
| ⌘⇧P | the command palette: the window's tabs and tasks, the panels, the hosts and every action, found by typing |
| ⌘⇧, | the Host Settings window, on the page of the host the Console shows |
| ⌘Q | quits |

### Without a socket

A host whose master owns no socket, because its config has no `ControlPath`
or because the platform's ssh has no ControlMaster, is still connected,
locked, reconnected and shown like any other: shellder runs the same ssh
without `-M`, which keeps the connection and the port forwards its config
asks for (`LocalForward`, `RemoteForward`, `DynamicForward`) alive, and
takes "Authenticated to host" from ssh's own output as the sign that it is
up, since there is no socket to check. The dot says "Connected (no socket)".
What such a master cannot do is serve other ssh commands, Console or Files
windows: those log in on their own.

A Files window on a host without a master up lists through a *session*: one
`ssh host sh` logged in when the window first asks for a listing and kept
open, which runs the listings, creates and deletes; one login per host,
however many listings, closed when shellder quits. The copies are the same
sftp (scp between two hosts) as through a master, only each one logs in on
its own, its questions answered the same way, so a copy costs a login (on a
host with a one-time code, the next code: a code just used is not sent
again). A copy that stopped goes on from what landed, as through a master.

`shellder status` can only ask a master with a socket whether it is up; one
without is marked `?`, kept alive by the app alone.
`SHELLDER_NO_CONTROLMASTER=1` shows the app the way a platform without
ControlMaster sees it, on one that has it.

## Jump hosts

A host whose `ProxyJump` names another `Host` entry from the same config is
connected through shellder's own master for that entry. Connecting the inner
host connects the jump host as well, brings it up first, then connects
the inner host, whose hop reuses the jump host's socket instead of opening a
throw-away connection of its own. The jump host's list entry says which hosts
go through it. Disconnecting the inner host leaves the jump host up, it is a
connected host like any other now. Disconnecting the jump host (or
*Close socket* on it) takes the hosts behind it down with it,
and a jump host that fails to connect fails the hosts waiting for it with the
same reason. The lock follows the same rules: locking the inner host locks
its jump hosts, unlocking a jump host unlocks the hosts behind it. Chains
(`ProxyJump` through a host that itself has one) work the same way. A hop
that is not a `Host` entry, or one without a `ControlPath`, is left to ssh.

## How prompts are answered

ssh never reads a password from stdin: it opens its controlling terminal.
shellder gives every master a pseudo-terminal as its controlling terminal
and nothing else (stdin, stdout and stderr stay on pipes, so ssh's
diagnostics go to the log and never mix with the questions). Text ssh
leaves on that terminal without a newline, ending in `:` or `?`, is a
question; the app:

1. works out which host the prompt belongs to (ProxyJump hops print
   `user@host`, which is matched against the resolved config of every host),
2. answers from the keychain (TOTP codes are generated and never reused),
3. otherwise opens a dialog: a password or passphrase (with "save in
   keychain"), a verification code, a host key confirmation with the
   fingerprint, or free text. It is a small window of its own, floating
   over the others and, on macOS, over a full-screen window too: a
   Console in full screen stays where it is while a tab's login asks.

Cancelling a dialog ends the attempt and leaves the host off, so a wrong
guess never hammers the server.

A ProxyJump hop asks on the same terminal, before the host behind it, and
its prompt carries its own `user@host`, which is how it is told apart.

## App icon

`build.sh` takes `scripts/icon-source.png` (or `.jpg`) and has the Tauri CLI
crop and scale it to every size the bundle wants. The menu bar icon is a
monochrome template made from the same picture (light pixels opaque, dark
ones transparent), checked in as `src-tauri/icons/tray.png`, so macOS tints
it like its own status icons. After changing the source picture, make it
again with

```bash
cargo run --release --manifest-path scripts/menubar-template/Cargo.toml -- \
    scripts/icon-source.png src-tauri/icons/tray.png 36
```

## Build & run

```bash
./build.sh            # -> build/Shellder.app (macOS), build/*.deb and *.AppImage (Linux)
./build.sh --install  # also copy to ~/Applications and launch (macOS)
```

`build.sh` installs what is missing: Rust (with rustup), the Tauri CLI and,
on Linux, the development packages of what every Tauri app links against
(webkit2gtk 4.1, libayatana-appindicator, librsvg, dbus and the rest, through
apt, dnf, pacman or zypper). `./build.sh --deps` does only that.

The app opens with a Console: a launch, the Dock icon with no window
open and *Open Shellder* in the menu bar item's menu bring up the
Console that had the keyboard last, or open one on the host the last one
showed (this machine the first time, or when that host is gone from the
ssh config). The app has a Host Settings window (the host list,
each host's page with its connection, credentials, log panel; opened from a Console's host
menu or *Host Settings* in a host's submenu of the menu bar item's menu), a Settings window (its General page: start at
login, silent start, background behaviour, menu bar icon, language,
updates; its Connections page: the default reconnect rule and the
keychain; the terminals' settings are its other pages, see "The
terminals" above) and a menu bar item. By default closing the last window
quits the app and its masters. With "Run in background" switched on,
closing the window instead leaves the Dock
and keeps the connections alive in the background, reachable from the menu
bar icon (a click shows its menu) or by launching it again. A Console or
Files window minimized to the Dock still counts as open: closing the Host Settings
window beside it leaves the app in the Dock with that window. Quitting
takes every ssh the app started with it, the terminals', the sessions'
and the copies' included, and none of them is allowed to persist as a
background master (ControlPersist is off for them, whatever the config
says): macOS 26 reports an app whose processes stay behind as still
running in the background.

A click on the menu bar icon, with either button, shows its menu: at its
head the tabs of every Console window that wait, are at work, ended
unseen or lost their connection, under *Waiting*, *Running*, *Ended* and
*Lost*, a line each (what runs, the host, the progress of a
program that reports it; an item brings the tab up); then a submenu per
host; then *Open Shellder*, *Settings* and *Quit Shellder*. The menu
shows what was true when it opened.

While tabs wait, the icon says so as "Menu bar style" in Settings has it:
*Dot* (a dot at the picture's corner), *Count* (their number beside the
icon, the default) or *Count and host* (the number and the host of the
tab that has waited longest).

The icon is faded while no master is up and plain as soon as one is; errors
and prompts do not change it. On Linux the panel shows the picture as drawn,
dark; "Invert menu bar icon" (shown there only, since macOS tints the picture
itself) turns it light for a dark panel.

"Start silently" skips the window when the login item starts the app; a
double click or `open` always opens it. It can only be switched on together
with "Start at login" and "Run in background" (without the latter there
would be no window and no icon) and goes off with "Run in background".
`shellder --background` forces a start without a window for a single launch.
Both "Start at login" and "Start silently" are off until you switch them on:
nothing is written to `~/Library/LaunchAgents` before you ask for it.

The interface language is chosen in Settings: English unless you pick
another, whatever the system language, and a change shows after a relaunch.
English and Simplified Chinese are built in, the log stays English. To add a
language, copy `ui/lang/zh-Hans.json` to `ui/lang/<lang>.json` (a BCP 47 name
such as `ja` or `zh-Hant`), translate the right-hand sides (the keys are the
English text, `{name}` is a placeholder) and add the language to the list at
the top of `ui/settings.js`. Keys a translation lacks fall back to English.

Settings ends with the version and a "Software update" row. With "Check for
updates automatically" on (the default) the app reads the latest release's
`latest.json` from GitHub a few seconds after launch and once a day, and says
so in Settings, in the Host Settings window's bottom bar and in the menu bar item's
menu. Nothing is installed until you click "Install and relaunch": that
downloads the release's updater artifact for this platform, checks its
signature against the key built into the app, swaps it for the running
bundle in place and relaunches. "Check now" asks right away. A release only
counts when its version is newer than the running one, so a local build with
the same number stays put. Release builds are signed with the maintainer's
Apple Development certificate, so the first launch after updating from a
build you signed yourself may show one keychain dialog, see "Keychain"
below.

The same binary is also a CLI:

```bash
shellder hosts                    # Host entries and their ControlPath
shellder lock socjump             # keep this host connected
shellder status                   # UP/down per locked host
shellder add-secret socjump password
shellder install | uninstall      # login item
```

## Notes

### Keychain

The login keychain checks two things before handing a secret to an app: the
item's access list (who may read it) and the app's *partition* (`teamid:…`
for Apple-signed apps, otherwise the build's cdhash). A partition mismatch is
the dialog that insists on the keychain password. To make rebuilds silent,
sign with an Apple-issued certificate that carries a Team ID: sign into Xcode
with any Apple ID (Settings → Accounts → Manage Certificates → + → Apple
Development, where a free account's "Personal Team" is enough), and
`build.sh` picks it up automatically (or set `SHELLDER_SIGN_IDENTITY`). The
first read under a new identity asks for the keychain password once: answer
"Always Allow", which puts that identity on the vault for good ("Allow" is
for this one read and the next one asks again). shellder never deletes or
re-creates the vault, so two copies with different signatures (say a release
in `/Applications` started at login and a build of your own started by hand)
share it after one dialog each. Without such a certificate `build.sh` stops
instead of signing ad hoc, since an ad hoc build is a new identity on every
rebuild that asks again; `SHELLDER_SIGN_IDENTITY=-` forces ad hoc anyway when
you must. A dialog dismissed at launch is not asked again for five minutes,
the Keychain section of Settings asks right away. These dialogs never offer
Touch ID.

### The keychain on Linux

The vault is one item in the Secret Service's default keyring, so a keyring
daemon (GNOME Keyring, KWallet) must be running and unlocked; on a desktop
session it is. A session that has no default keyring yet (autologin, a login
without a password) reads as an empty vault, and the first secret saved
creates one: the daemon asks for a password for it then. The menu bar icon
needs a StatusNotifier host (KDE has one, GNOME needs the AppIndicator
extension).

### A wrong password

`NumberOfPasswordPrompts=1` means a bad secret produces exactly one failed
login, and the host goes off rather than being retried. Some servers ban
the client IP for a while after a handful of failures.

### Isolated testing

Used for the automated end-to-end test against a local sshd container:
`SHELLDER_SSH_CONFIG=<file>` makes shellder read that ssh config (passed to
ssh as `-F`), `SHELLDER_STATE_DIR` relocates the prefs, the lock and the log,
`SHELLDER_NO_CONTROLMASTER=1` takes ControlMaster away. Run the binary
directly (`build/Shellder.app/Contents/MacOS/shellder`) so the variables are
inherited.
