# The file tree and previews

The Files panel of the Console shows a host's files as a file tree, and a click on a file in it shows the file in a [preview tab](#the-preview-tab), in the tab area. The tree is kept small, names only: the dates and sizes, the path bar and the favourites are in [the Files window](files-window.md), which shows the same files in two wide panes.

{{#include figures/console-files.html}}

## The Files panel

*Files* is a panel of the [right side bar](console.md#the-right-side-bar-and-its-panels). It starts at the host's home. A line above the tree names the folder shown, and a click on the name opens the folder picker, where another is clicked in a tree of folders or its path typed (it may begin with `~`); the buttons beside it are *Back*, *Up one directory*, *Home*, *Directory of the tab* (where the shell last used on that host is) and *Files window*. *Open* in a folder's menu shows that folder.

These show a folder in the Files panel, the right side bar coming out for it:

- *Open in Files* in the menu of a [recent directory](console.md#recent-directories);
- a double click on a disk in [the Status panel](console-status.md);
- the folder button of a session row, a job row or a container row ([Sessions, jobs and containers](console-sessions.md));
- a ⌘-click on a path link in a terminal, and *Open in Files* in its menu ([Inside a terminal](console-terminals.md));
- *Open in Files* in the menu of a preview tab and of a row of the Diff panel.

Like every panel it is [a list of hosts](console.md#the-hosts-of-a-panel): *+ Host* adds another, and two hosts' files stand one under the other. A folder of a host that has no part yet adds one.

## What the tree shows

The tree shows the folder named above it and everything opened under it, the folders first, each by name. The tooltip of a row has its date and its size.

The Console keeps the tree of each host as it was: which folder is shown, which folders are open, what is selected and where it is scrolled, whatever the panel shows meanwhile.

## Clicking and selecting

| Action | What it does |
|---|---|
| Click on a row | Selects it. A file is also shown in a [temporary tab](console-tabs.md) of the group with the keyboard focus. |
| Click on a folder's disclosure arrow, or a double click on the folder | Opens and closes it in the tree. |
| Double click on a file | Shows it in a preview tab that is kept. |
| The button at the right of a folder's row, there while the pointer is on it (*Shut every folder inside*) | Closes every folder open inside it. |
| ⇧-click, ⌘-click | Selects every row up to this one; adds this one to the selection or takes it out. |
| Click on the blank under the rows | Selects nothing. |

With the keyboard focus in the tree: ↑ and ↓ move the selection, → opens the selected folder and ← closes it, ↩ does what a double click does, and ⌘⌫ deletes what is selected, after asking.

## Context menus

A right click on a row that is not selected selects it first; on a selected row the menu is for everything selected.

| Item | Shown for | What it does |
|---|---|---|
| *Open* | one folder, one file | Shows the folder in the panel; shows the file in a preview tab that is kept. |
| *Open here* | one folder, the blank | A shell in that folder, or in the folder shown, in the group with the keyboard focus. The directory goes to the top of [the recent ones](console.md#recent-directories). |
| *Upload here…* | one folder, the blank | Copies files picked on this machine into the folder. |
| *Add to Favourites* / *Remove from Favourites* | one folder, the blank | Keeps the folder among the Files window's [favourites](files-window.md#favourites), or takes it out. |
| *Download…* (*Download n items…*) | any selection | Copies what is selected to a folder picked on this machine. |
| *New folder…*, *New file…* | a row, the blank | Into the folder clicked, beside the file clicked, or into the folder shown. |
| *Copy path* (*Copy n paths*) | any selection, the blank | Puts the paths on the clipboard, as the machine they are on has them, a line each. |
| *Rename…* | one row | Gives the entry another name where it is, see [Renaming](files-window.md#renaming). |
| *Delete…* (*Move to Trash* on this machine) | any selection | Deletes what is selected, after asking, see [Deleting](files-window.md#deleting). |
| *Back*, *Up one directory* | the blank | As the buttons above the tree. |
| *Show hidden files* / *Hide hidden files* | the blank | Shows or hides the names that start with a dot. |
| *Refresh* | a row, the blank | Reads the directory, and every folder open under it, again. |
| *Open in the Files window* | the blank | Shows the directory in [the Files window](files-window.md). |

On this machine the menus have no *Upload here…* or *Download…*.

## Uploading and downloading

- *Upload here…* opens the system's file dialog: the files picked on this machine are copied into the folder the item was asked on.
- *Download…* opens the system's folder dialog: what is selected is copied into the folder picked on this machine.

Files dragged in from the desktop are copied to the host too: into the folder under the pointer, into the folder of the file under it, or, dropped on the blank, into the folder shown. File rows dragged in from another machine's tree (a pane of a Files window, another Console) are copied the same way.

While the host has copies, a line at the foot of the Files panel shows the one under way, and the arrow at its left opens the list of them. The line and the list are the Files window's [copies strip](files-window.md#the-copies-strip) and [copies list](files-window.md#the-copies-list), which describe them; a name that is taken is [asked about](files-window.md#the-name-question) in both places.

## Rows dragged onto a terminal

File rows dragged onto a terminal tab are typed into it as their paths, quoted where needed, with a space after each. Only rows of the terminal's own host are typed.

## What is the tree's own, and what is shared

The folder shown in the panel, the folders open in it and what is selected are not the Files window's, and nothing done in one moves the other. What the two share is the host's:

- the copies, listed in both, with their name questions;
- a folder that changed (a new file, a rename, a copy that landed), which is read again wherever it shows.

## The preview tab

{{#include figures/preview.html}}

A preview tab shows a file of the file tree in the tab area, the way an editor does. It has a preview header along its top and the file under it. For tabs in general see [Tabs and groups](console-tabs.md).

### Opening a file

A click on a file in the Files panel shows it in the group with the keyboard focus, in a temporary tab that the next file clicked takes over; a double click, or *Open* in its menu, keeps the tab. A ⌥⌘-click on a path in a terminal shows that file in the terminal's own group, and *Open the file* in the Diff panel's menu in the group with the keyboard focus.

A file that is already open in the group is brought up instead of opened again. A split shows the same file twice.

### What each kind of file shows

| Kind of file | What the preview shows |
|---|---|
| Text | The text as it is, its lines numbered (the numbers are not part of a selection). It is coloured by its syntax when its name, or the first line of a script without a suffix, says the language, up to 512 KB. Buttons wrap long lines and turn the colours off. |
| Markdown (`.md`, `.markdown`) | The page rendered. Links open in the browser; images from the web show, relative ones as their alt text; code blocks are coloured as their fence says. |
| Web page (`.html`, `.htm`, `.xhtml`) | The page in a sandboxed frame that runs no script and reaches nothing outside itself. Its own styles apply and images from the web load. A link to the web or a mail address opens in the browser. A link to a place in the page goes there; a link to a file beside it goes nowhere. |
| PDF | The pages one under the other, as wide as the tab. The text is selectable and copied as plain text (a scanned page has none). A copy gives a paragraph's lines as one line, a word cut at a line's end put together; a word with a hyphen of its own ("counter-based") keeps it when the pages copied from have it so inside a line. A paragraph that goes on in the next column or on the next page is one line too, the page's number between its two halves coming after it. A list's items, a table's rows and a program's lines stay lines. Links are followed, see below. |
| Image | The picture, fitted to the tab's width. |
| Video, audio | The system's player, in the formats it can decode. |
| Anything else | A file that is not text has no preview, and the tab says so. |

In a PDF or a web page, a link into the document scrolls to the place it names, and the arrows on the preview header go back (⌘←) and forward again (⌘→); a link to the web opens in the browser. The link under the pointer is marked and says where it goes. The preview header names the page at the top of the tab.

### The preview header

The preview header holds the file's path, then its size (with the page for a PDF, the pixels of a picture or a video, the length of a recording), then the buttons that apply to what is shown. Each is an icon; the name given here is its tooltip. A right click on the path offers *Copy path*, as the tab's context menu does.

| Button | Shown for | What it does |
|---|---|---|
| *Back to where the link was (⌘←)* | a PDF or a web page, after a link into it | Returns to where the link was followed. |
| *Forward again (⌘→)* | the same, after going back | Returns to where the link led. |
| *Find in the file (⌘F)* | text, Markdown, web page, PDF | Opens the [find strip](#the-find-strip). |
| *Wrap long lines* | text | Wraps lines longer than the tab is wide. |
| *Colour the syntax* | text whose language is known | Turns the syntax colours off and on. The choice is kept. |
| *The file as written, instead of the page it makes* | Markdown, web page | Switches to the source view and back. |
| *As wide as the tab (⌘0)*, *As tall as the tab* | image, video, PDF | Fit, see below. |
| *Two pages side by side* | PDF | The two-page view. |
| *Smaller*, the percentage, *Bigger* | everything but a web page and audio | Zoom, see below. |
| *Read it again* | all | Reads the file again now. |
| *Download to a folder on this machine…* | a file on a host | See [Downloading the file](#downloading-the-file). |

### The source view

The source view shows a Markdown file or a web page as written, instead of as the page it makes: as text, with numbered lines and syntax colours, and everything a text preview has.

### Fit and zoom

A picture, a video or a PDF is fitted to the tab's width (⌘0, the first fit button) or to its height (the second). Anything but a web page is scaled with:

- ⌘+ and ⌘−;
- ⌘ and the wheel;
- a pinch on the trackpad (macOS);
- the *Smaller* and *Bigger* buttons.

A text's letters, and a Markdown page, scale the same way. For the wheel and the pinch, a PDF's pages grow and shrink about the point under the pointer. The percentage on the preview header says the size now; a click on it goes back to the file's own size.

A PDF's pages are one under the other, or, in the two-page view, two by two side by side, each half the tab's width when fitted to it. The choice is one every preview keeps.

### The find strip

⌘F, or the magnifier on the preview header, opens the find strip in a text, a Markdown page, a web page or a PDF (all its pages):

- every match is marked, the one reached brighter, and the strip shows the count;
- ↩ goes to the next match and ⇧↩ to the previous one, as the strip's arrows do;
- a capital in the text makes the search mind the case;
- Esc closes the strip.

A web page is searched as it is shown, its source view as written. A picture, a video and a recording have no find strip. The find strip of a terminal works the same way, see [Inside a terminal](console-terminals.md).

### Size limits

The bytes come over through the host's master or its session, like a listing (see [The Files window](files-window.md)), up to a limit per kind:

| Kind | Limit | Past the limit |
|---|---|---|
| Text, Markdown, web page | 16 MB | The first 16 MB are shown, and a note says so. |
| PDF, image | 32 MB | Not shown. |
| Video, audio | 64 MB | Not shown. |

### Follow

While the preview tab is on screen, the file is followed: when it changes, it is read again and drawn where the reader was, the old content staying on screen until then. A web page's own scroll is not kept.

A change is read once the file is the same for two looks in a row, a second apart on this machine and two and a half on a host, so a PDF still being written is not read half done.

### Downloading the file

The last button on the preview header of a host's file downloads it to a folder picked on this machine: the whole file, whatever the tab could show, as *Download…* in the tree does. The copy is listed at the foot of that host's Files panel, and in its Files window. The button is not there for a file of this machine, nor in the [quick terminal](console-window.md).
