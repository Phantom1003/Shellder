# The Files window

The Files window is a window per host with two panes side by side. Each pane shows the file tree of one machine: this host, this machine, or another host. A drag from one pane to the other copies. It is the place to go anywhere on a host: its panes have the path bar, the favourites, the dates and sizes that the smaller file tree of the Console's Files panel ([The file tree and previews](console-files.md)) leaves out.

{{#include figures/files-window.html}}

## Opening the window

- *Files* in the host's submenu of the menu bar menu;
- *Open in the Files window* in the context menu of a directory in the card, or of the blank of the [Files panel](console-files.md#the-files-panel), and the panel's *Files window* button, which also send the window's pane on the host to that directory.

*Back* in the pane returns to where it was. A window whose panes both show other machines is left as it is.

A window opened for the first time shows the host in the left pane and this machine in the right one. The host's pane opens at the home folder of the account, or at `~/Shellder` when the host has such a folder; this machine's at your home folder.

## The two panes

A pane has, from top to bottom: the host picker and the [file toolbar](#the-file-toolbar) on one line, the [path bar](#the-path-bar), the column headings, and the [file tree](#the-file-tree).

Each pane keeps its own folder, its own open folders, its own selection and its own order. They are not the Console's either: nothing done in the window moves the Files panel's tree, and nothing done there moves the window's.

## The host picker

The host picker is the button at a pane's top left, labelled with the machine the pane shows. Its menu lists *Local* (this machine, which counts as a host here) and then every host of the ssh config. Picking one points the pane at that machine, at its home folder.

A host with a master up is reached through the master. Any other host is reached on a login of its own, see [Without a master](#without-a-master).

Both panes can show any machine: the host and this machine, two hosts, or two folders of the same machine. Nothing is copied between two panes that show the same machine.

## Copying

There are three ways to copy from one pane to the other:

| Way | Where the copy lands |
|---|---|
| Drag file rows from one pane onto the other | In the folder under the pointer, in the folder of the file under it, or, dropped on the blank, in the folder the pane shows. |
| The copy-across button, the arrow at the end of the file toolbar that points at the other pane | In the folder the other pane shows. It copies what is selected. |
| *Copy to …* in the context menu of a row | The same as the copy-across button. |

The copy-across button and *Copy to …* are greyed while nothing is selected or both panes show the same machine. A folder is copied with everything in it.

A copy between this machine and a host is an sftp; a copy between two hosts is an scp.

Files dragged in from the desktop onto a pane that shows a host are copied too, into the folder under the pointer. So are file rows dragged in from another window: another Files window, or the Files panel of a Console.

## The file toolbar

The buttons above a pane's file tree, from left to right, after the host picker. Each is an icon; the name given here is its tooltip.

| Button | What it does |
|---|---|
| *Favourites* (a star) | Opens the [favourites](#favourites). The star is filled while the folder shown is one of them. |
| *New Folder* | Asks for a name and makes a folder (see [New folders and files](#new-folders-and-files)). |
| *New File* | Asks for a name and makes an empty file. |
| *Delete* | Deletes what is selected, after asking. Greyed while nothing is selected. On this machine it reads *Move to Trash*. |
| *Show the entries whose name starts with a dot* | Shows or hides the hidden files. |
| *Back to the directory before this one* | Returns to the folder shown before. Greyed when there is none. |
| *Up one directory* | Shows the folder above the one shown. |
| *Refresh* | Reads the folder shown, and every folder open under it, again. |
| *Copy what is selected to …* (an arrow towards the other pane) | The copy-across button, see [Copying](#copying). |


## The file tree

A pane's file tree shows one folder, the *folder shown*, and everything opened under it.

### Column headings and sorting

The column headings are *Name*, *Date Modified* and *Size*. A click on one sorts the tree by that column, and a second click turns the order round; the sort arrow (↑ or ↓) beside the heading says which way. Sorted by name, folders come first. Sorted by date or by size, folders sit among the files, so what changed last, or the biggest thing, is at the top whatever it is. The order is kept on this machine.

### File rows and folders

Every entry of a folder is a file row: its icon, its name, its date and its size.

- The **disclosure arrow** at a folder's left opens and closes the folder in the tree, in place.
- A **double click** on a folder enters it: it becomes the folder shown.
- The button at the right of a folder's row, there while the pointer is on the row (*Shut every folder inside*), closes every folder open inside it.

Every folder shown keeps the shape of its tree while the tree shows another. Entered again, by a double click, *Back* or *Up one directory*, its folders are open as they were left and the tree is scrolled as it was; after *Back* or *Up one directory* the folder just left is selected.


### Selecting and clicking

| Action | What it does |
|---|---|
| Click on a row | Selects it. Only its disclosure arrow opens a folder in place. |
| Double click on a folder | Enters it. |
| Double click on a file of this machine | Opens it in its application. A host's file has no preview in this window: it is shown in the Console, from [the Files panel](console-files.md). |
| ⇧-click | Selects every row from the one clicked last to this one. |
| ⌘-click | Adds the row to the selection, or takes it out. |
| Click on one of several selected rows | Leaves that row alone selected. |
| Click on the blank under the rows | Selects nothing. |

With the keyboard focus in the tree: ↑ and ↓ move the selection, → opens the selected folder and ← closes it, ↩ enters a folder, and ⌘⌫ deletes what is selected, after asking.
## The path bar

The path bar under the file toolbar is the path of the folder shown, each part a button: the first is the root (`/`, labelled *Local* on this machine), the last the folder shown. A click on a part shows that folder; a click on the last one reads the folder again. A name too long for the bar is cut short; the tooltip has the whole path.

A click on the bar beside the parts, or *Go to folder…* in the blank's context menu, makes the bar a field with the path in it, selected, to type or paste another:

| Key | What it does |
|---|---|
| ↩ | Shows the folder typed, or the folder marked in the list. |
| ⇥ | Takes the marked folder into the field, or the first when none is marked, with a `/` after it. |
| ↓, ↑ | Move the mark in the list. |
| Esc | Leaves the folder shown; so does a click anywhere else. |

A path that begins with `~` starts at the home directory, and one that does not begin with `/` is under the folder shown; `..` is the folder above. While a name is typed, the folders of the directory before it whose names begin that way are listed under the field, the first one marked; after a `/` the list is that directory's folders, none marked. A click on a folder in the list shows it.

A directory whose path was typed here is also listed under *Recent* in the host's card in the Console, see [Recent directories](console.md#recent-directories).

## Favourites

*Favourites* in the file toolbar opens a panel of folders to go to, for the host or machine the pane shows. A click on a row shows its folder.

- At the top is a field: what is typed there filters every row by name and by path.
- *Favourites* are the folders kept. A row can be dragged by the handle at its left to another place in the list. The pencil that comes out at its right gives it a name of its own (the path then shows beside it; an empty name gives the folder's back), and the ✕ takes it out of the favourites.
- *Recent* are the folders shown last, the latest first, five at most, without the favourites and the folder shown. The pin at a row's right keeps it as a favourite.
- *Places* are, on this machine, the home directory and the folders in it such as Desktop and Downloads; on a host, the home directory, the uploads folder, `/`, `/tmp`, `/etc` and `/var/log`.
- The row at the foot, *Add …*, keeps the folder shown; for a folder that is kept it reads *Remove …*.

| Key | What it does |
|---|---|
| ↓, ↑ | Move the mark through the rows. |
| ↩ | Shows the folder marked. |
| ⌘D | Keeps the folder shown, or takes it out. |
| Esc | Closes the panel. |

A folder is also kept without the panel: *Add to Favourites* in a folder row's context menu and in the blank's (for a folder that is kept, *Remove from Favourites*), or a drag of folders from the tree onto the star.

The favourites and the recent folders are kept on this machine, a list for each host and one for this machine, and are the same in every window. The *Recent* of a Console's [host card](console.md#recent-directories) is another list.


## Context menus

A right click on a row that is not selected selects it first; on a selected row the menu is for everything selected.

| Item | Shown for | What it does |
|---|---|---|
| *Open* | one folder, or one file of this machine | Enters the folder; opens the file in its application. |
| *Open here* | one folder, the blank | Begins a [task](console-tabs.md#beginning-a-task) in the Console with a shell in that folder, or in the folder shown, on the machine the pane shows. The Console window used last comes to the front, or one opens. The directory goes to the top of [the recent ones](console.md#recent-directories). |
| *Add to Favourites* / *Remove from Favourites* | one folder, the blank | Keeps the folder among the [favourites](#favourites), or takes it out. |
| *Copy to …* | any selection | As the copy-across button, see [Copying](#copying). |
| *New folder…*, *New file…* | a row, the blank | Into the folder clicked, beside the file clicked, or into the folder shown. |
| *Go to folder…* | the blank | Makes the [path bar](#the-path-bar) a field to type a path into. |
| *Copy path* (*Copy n paths*) | any selection, the blank | Puts the paths of what is selected, or the path of the folder shown, on the clipboard, as the machine they are on has them, a line each. |
| *Rename…* | one row | Gives the entry another name where it is. |
| *Delete…* (*Move to Trash* on this machine) | any selection | Deletes what is selected, after asking. |
| *Back*, *Up one directory* | the blank | As the toolbar's. |
| *Show hidden files* / *Hide hidden files* | the blank | As the toolbar's eye. |
| *Refresh* | a row, the blank | As the toolbar's. |

## New folders and files

*New Folder* and *New File* ask for a name in a dialog, which says where the new entry goes (*It goes into …*): into the selected folder, into the folder around the selected file, or into the folder shown when nothing is selected. From a context menu that is the folder clicked, the folder of the file clicked, or, on the blank, the folder shown.

## Renaming

*Rename…* is there for one row alone. The dialog starts with the present name; a file's name is selected up to its extension, the part a rename mostly keeps.

- A name that is taken is refused: nothing is written over. The copies strip says why.
- A renamed folder stays open as it was, and the row stays selected.
- A preview tab of the file, or of a file in the renamed folder, follows it to the new name.

## The copies strip

The copies strip is the one line under the two panes (its label on screen is *Transfers*). Copies of one host run one at a time; the rest wait in the queue. From left to right the strip holds:

- an arrow that opens and closes the [copies list](#the-copies-list);
- the copy under way: an icon for its direction, its name and where it goes (`name → folder`), a progress bar with its percentage (a bar without one while the size is not known), and a button that stops it (*Stop this copy*). What a stopped copy has written stays, and the next one waiting starts;
- with no copy under way, what happened last: the last copy finished, or a message (an entry deleted, a rename, an error);
- how many copies wait (*+n waiting*), with a × that takes every waiting copy off the queue;
- *Clear*, which takes the copies that are over off the copies list.

A narrow strip drops the parts least missed first: its label, the word beside the count, the name (the strip's tooltip has it), then the percentage.

## The copies list

The copies list opens under the copies strip and holds every copy of this host, the newest first, up to two hundred. Its top edge drags to make it taller or lower. A row shows the copy's state, its name, where it came from and where it went (`machine:path → machine:path`), and one of:

| Status | Meaning |
|---|---|
| *Waiting* | In the queue. The × on the row takes this copy off the queue. |
| a progress bar | Under way. |
| a size and a time | Done. |
| *Cancelled* | Stopped, or taken off the queue. |
| *Skipped, it was already there* | Answered *Skip* at the name question. |
| the error | Failed; the text is what sftp or scp said. |

A copy that was cancelled, skipped or failed has a button to ask for it again: ▷ (*Continue where it stopped*) or ↻ (*Try Again*), see [Continuing a copy](#continuing-a-copy). An empty list says *Nothing has been copied yet.*

The copies belong to the host, not to the window: they go on when the Console or the Files window closes, and end when Shellder quits.

## The name question

A copy writes over what is there, so before each copy starts Shellder looks whether its name is taken where it lands, and asks first when it is: *Replace “name”?*

- *Replace* writes over the entry that is there.
- *Skip* leaves it alone; the copy is listed as skipped.
- *Apply to all* gives the same answer to the rest of the same drop. It is offered when more copies of that drop wait.

The queue waits for the answer. The name question is asked in the Console's file tree and in the Files window of the host alike; answered in one, it goes away in the other.

## Continuing a copy

A copy that stopped, because it was stopped or because it failed, can be continued from what it wrote itself (▷): it is not asked about the name again, since something being there is the point. These start over instead:

- a copy that was replacing a file;
- an upload of a folder, or of a file that had not begun;
- a copy between two hosts;
- a copy taken off the queue before it started, and one that was skipped. These get their name question again.

## Deleting

On a host, *Delete* asks first (*Delete “name” on host?*) and removes the entry for good: the question says that it cannot be undone. On this machine nothing is removed: the button and the menu item read *Move to Trash*, the question asks *Move “name” to the Trash?*, and the entry goes to the system's Trash, from where it can be put back.

## Without a master

A Files window does not need the host's master. On a host without a master up, or whose master has no socket (see [Without a socket](without-a-socket.md)), the window logs in on its own:

- **Listings go through a session**: one `ssh host sh`, logged in when the window first asks for a listing and kept open. It runs the listings, creates and deletes. There is one login per host, however many listings, and the session is closed when Shellder quits.
- **Copies log in on their own**: they are the same sftp (scp between two hosts) as through a master, only each copy logs in for itself, so a copy costs a login. On a host with a one-time code, each copy takes the next code: a code just used is not sent again.
- **A copy that stopped** is continued from what landed, as through a master.

The questions of these logins (a password, a code, a host key) are answered the way a master's are: from the stored credentials, or in [the prompt window](prompt-window.md).

The Console's file tree and its preview tabs read a host the same way: through the master when one is up, through the session otherwise.
