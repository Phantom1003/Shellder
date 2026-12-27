// The view of a host's files, shared by the Files window (two panes, any
// machine in either) and the Console's Files tab (one pane, the host):
// the trees, what a drag or a drop does, the path bar and the favourites,
// and the copies
// underneath. The model is the app's, one per host (`files_*`), with
// panes of its own for each: `left` and `right` are the window's, `tab`
// the Console's, so the folder one shows, what is open and selected in
// it and its order are its own. The copies and their questions are the
// host's, and both show them.
import { invoke, listen, t, el, clear, icon, fmtBytes, fmtTime, fmtFileDate, dialog, toast, menu, menuAt, pointAnchor, popup, smoothWheel, dropPoint, hostKey, clipboardWrite, LOCAL } from './shellder.js';

/// The drag type of rows from a tree: `[{source, path}]` as JSON.
export const DRAG = 'application/x-shellder-rows';

// The rows of a drag begun in a tree, while it lasts. On macOS the page
// never gets an HTML drop: wry answers every drag itself (Tauri's
// drag-drop handler) and WebKit is not told of it, so a drag of the
// page's own lands as the webview's native drop event, with no paths,
// at a position (`nativeDrops`); the HTML handlers serve where that
// event is not the only one. `true` once a drop took the rows, so the
// other path does not repeat it; forgotten a moment after the drag
// ends, since the native drop can arrive after the source's dragend.
let dragged = null;
let dragForgets = null;

function takeDrag() {
  const rows = Array.isArray(dragged) ? dragged : null;
  if (rows) dragged = true;
  return rows;
}

/// What an HTML drop event brings: the rows of this page's drag, or of
/// another window's through the data transfer; nothing when the native
/// drop already took them.
export function dropRows(e) {
  if (dragged === true) return null;
  const rows = takeDrag();
  if (rows) return rows;
  const raw = e.dataTransfer.types.includes(DRAG) ? e.dataTransfer.getData(DRAG) : '';
  return raw ? JSON.parse(raw) : null;
}

/// The rows a picker draws of one directory; a path reaches the others.
const PICKER_ROWS = 1000;

/// A popup to pick a folder on one side (`where` names it): the path at
/// the top, to edit and confirm with Return, and under it the tree of
/// that path: the directories inside it (`list(path)` gives them, as
/// {title, path}), each one opening on demand and a click away;
/// `pick(path)` is the click. Typing another path in the field shows
/// that path's tree instead; the buttons go up a directory and `home`.
/// `above` puts the popup over a dialog's backdrop. With `files` it picks
/// a file as well: `list` gives {title, path, dir}, the files too, a row
/// says at its end what a click opens (`files`: {dir, file}, a word
/// each), a path typed may begin with `~` or go on from home, and `pick`
/// is told whether the row was a directory's, null for a path typed;
/// without `files.file` it looks the same and lists directories alone.
/// `leave` is Esc.
export function folderPicker(anchor, { where, root: at, home, list, pick, above = false, files = null, leave = () => {} }) {
  const m = el('div.menu.folders', { class: [above && 'above', files && 'pickany'].filter(Boolean).join(' ') });
  let close = null;
  const go = (path, dir) => { close(); pick(path, dir); };
  const typed = () => { const v = field.value.trim(); return v && files ? typedPath(v, home, home) : v; };
  let timer = null;
  const parent = path => { const bare = path.replace(/\/+$/, ''); const i = bare.lastIndexOf('/'); return i <= 0 ? '/' : bare.slice(0, i); };
  const field = el('input.text.path', { value: at, spellcheck: false, placeholder: t('A path on {where}', { where }),
    onkeydown: e => {
      if (e.key === 'Enter') { e.preventDefault(); const v = typed(); if (v) go(v, null); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); leave(); }
    },
    oninput: () => { clearTimeout(timer); timer = setTimeout(() => { const v = typed(); if (v && v !== root) show(v, true); }, 300); } });
  const tree = el('div.tree');
  smoothWheel(tree);
  const listed = new Map(); // path -> what is listed of it, null while they load, {error} when they could not be listed
  const opened = new Set();
  let root = at;
  const fetch = async path => {
    listed.set(path, null);
    try { listed.set(path, await list(path)); }
    catch (e) { listed.set(path, { error: String(e) }); }
    draw();
  };
  const what = dir => files && el('span.what', dir ? files.dir : files.file);
  const leaf = (k, depth) => el('div.item', { title: k.path, style: `padding-left: ${6 + depth * 14}px`, onclick: () => go(k.path, false) },
    el('span.disclosure'), icon('doc'), el('span.label', k.title), what(false));
  const node = (path, title, depth) => {
    const open = opened.has(path);
    const disclosure = el('span.disclosure', { class: open ? 'open' : '', onclick: e => { e.stopPropagation(); toggle(path); } }, icon('chevron'));
    const rows = [el('div.item', { style: `padding-left: ${6 + depth * 14}px`, onclick: () => go(path, true) }, disclosure, files && icon('folder'), files ? el('span.label', title) : title, what(true))];
    if (open) {
      const got = listed.get(path);
      const note = text => el('div.note', { style: `padding-left: ${26 + depth * 14}px` }, text);
      if (got && got.error) rows.push(note(got.error));
      else if (got && !got.length) rows.push(note(files && files.file ? t('Empty folder') : t('No folders inside')));
      else if (got) {
        for (const k of got.slice(0, PICKER_ROWS)) rows.push(...(k.dir === false ? [leaf(k, depth + 1)] : node(k.path, k.title, depth + 1)));
        if (got.length > PICKER_ROWS) rows.push(note(t('{n} more items', { n: got.length - PICKER_ROWS })));
      }
    }
    return rows;
  };
  const toggle = path => { if (opened.has(path)) opened.delete(path); else { opened.add(path); if (!listed.has(path)) fetch(path); } draw(); };
  const draw = () => { clear(tree); tree.append(...node(root, root, 0)); };
  const up = el('button', { title: t('Up one directory'), onclick: () => show(parent(root)) }, icon('arrowup'));
  // A path typed stays as it is typed.
  const show = (path, asTyped = false) => {
    root = path;
    if (!asTyped && field.value !== path) field.value = path;
    up.disabled = parent(path) === path;
    opened.clear(); opened.add(path);
    if (!listed.has(path)) fetch(path);
    draw();
  };
  m.append(el('div.pathrow', up, el('button', { title: t('Home'), onclick: () => show(home) }, icon('home')), field), tree);
  close = popup(anchor, m);
  if (!close) return;
  show(at);
  field.focus();
  field.select();
}

/// The path a text typed into the path bar means: `~` is `home`, one
/// that does not start at the root is under `root`, the folder shown,
/// and `.`, `..` and doubled slashes are taken out.
export function typedPath(text, root, home) {
  let s = text.trim();
  if (s === '~' || s.startsWith('~/')) s = home + s.slice(1);
  else if (!s.startsWith('/')) s = `${root || '/'}/${s}`;
  const parts = [];
  for (const part of s.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop(); else parts.push(part);
  }
  return '/' + parts.join('/');
}

/// A field a path is typed into, the folders it may go on with offered
/// in a popup under it: ↑ and ↓ mark one, Tab takes it into the field,
/// Return or a click goes to it, or to what is typed. `at()` says what
/// the path is told from, {root, home}, `list(path)` a directory's
/// folders, `go(path)` is where it ends; `leave(esc)` is Esc, Return
/// with nothing typed (true) or the keyboard going elsewhere (false).
/// Returns what puts the popup away.
function completesPath(field, { at, list: folders, go, leave }) {
  const list = el('div.menu.pathlist');
  smoothWheel(list);
  const listed = new Map();   // directory -> its folders
  let closeList = null, shown = [], mark = -1, timer = null, asked = 0;
  const hide = () => { if (closeList) { closeList(); closeList = null; } };
  const stop = () => { asked++; clearTimeout(timer); shown = []; mark = -1; hide(); };
  const end = path => { stop(); go(path); };
  const split = text => { const i = text.lastIndexOf('/'); return { dir: text.slice(0, i + 1), name: text.slice(i + 1) }; };
  const draw = () => {
    if (!shown.length) { hide(); return; }
    list.replaceChildren(...shown.map((s, i) => el('div.item', { class: i === mark ? 'marked' : '', onmousedown: e => e.preventDefault(), onclick: () => end(s.path) }, icon('folder'), el('span.label', s.title))));
    if (!closeList) { list.style.minWidth = `${Math.max(160, field.offsetWidth)}px`; closeList = popup(field, list); }
    const row = list.children[mark];
    if (row) row.scrollIntoView({ block: 'nearest' });
  };
  const suggest = async () => {
    const { dir, name } = split(field.value.trimStart());
    const n = ++asked;
    clearTimeout(timer);
    let from;
    try { from = await at(); } catch { return; }
    if (n !== asked) return;
    const path = typedPath(dir || '.', from.root, from.home);
    const fill = dirs => {
      const low = name.toLowerCase();
      shown = dirs.filter(d => d.title.toLowerCase().startsWith(low));
      const exact = shown.findIndex(d => d.title === name);
      if (exact > 0) shown.unshift(...shown.splice(exact, 1));
      mark = name && shown.length ? 0 : -1;
      draw();
    };
    if (listed.has(path)) { fill(listed.get(path)); return; }
    timer = setTimeout(async () => {
      let dirs = [];
      try { dirs = await folders(path); } catch { dirs = []; }
      listed.set(path, dirs);
      if (n === asked) fill(dirs);
    }, 150);
  };
  field.addEventListener('input', suggest);
  field.addEventListener('blur', () => { stop(); leave(false); });
  field.addEventListener('keydown', async e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      const text = field.value.trim();
      if (mark >= 0 && shown[mark]) end(shown[mark].path);
      else if (!text) { stop(); leave(true); }
      else {
        const n = ++asked;
        let from;
        try { from = await at(); } catch (err) { toast(String(err), true); return; }
        if (n === asked) end(typedPath(text, from.root, from.home));
      }
    } else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      stop();
      leave(true);
    } else if (e.key === 'Tab' && shown.length) {
      e.preventDefault();
      field.value = split(field.value.trimStart()).dir + shown[mark >= 0 ? mark : 0].title + '/';
      suggest();
    } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && shown.length) {
      e.preventDefault();
      const n = shown.length;
      mark = e.key === 'ArrowDown' ? (mark + 1) % n : (mark <= 0 ? n - 1 : mark - 1);
      draw();
    }
  });
  return stop;
}

// As keys.js tells a Mac, which the Files window does not load.
const MAC = document.documentElement.classList.contains('mac') || /^Mac/.test(navigator.platform);

// A side's favourites: the folders its star keeps, in their order, each
// `{path, name}`, the name the one given to it or none; and the folders
// it showed last, the latest first. Both in localStorage, which every
// window shares: this machine's are one list, each host has its own.
const FAVOURITES = 'files-favourites:';
const RECENT = 'files-recent:';
const RECENT_KEPT = 12;
const RECENT_SHOWN = 5;
/// The directories opened by their path, a list per host the latest
/// first, in localStorage, which every window shares: typed into the
/// Files window's path bar, or a task begun in one from the Console's
/// Targets panel, whose cards list them. Home and / are never in it.
export const OPENED = 'opened-dirs:';
const OPENED_KEPT = 8;
export const openedDirs = h => { const v = stored(OPENED + h); return Array.isArray(v) ? v.filter(p => typeof p === 'string') : []; };
export function saveOpenedDirs(h, list) { try { localStorage.setItem(OPENED + h, JSON.stringify(list.slice(0, OPENED_KEPT))); } catch {} }
export function rememberDir(h, path, home = null) { if (path !== '/' && path !== home) saveOpenedDirs(h, [path, ...openedDirs(h).filter(p => p !== path)]); }
const hostOf = source => source.kind === 'local' ? LOCAL : source.host;
const sideKey = source => source.kind === 'local' ? 'local' : `host:${source.host}`;
function stored(key) {
  try { const list = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(list) ? list : []; }
  catch { return []; }
}
function favourites(source) {
  return stored(FAVOURITES + sideKey(source)).filter(f => f && typeof f.path === 'string').map(f => ({ path: f.path, name: typeof f.name === 'string' ? f.name : '' }));
}
function saveFavourites(source, list) {
  try { localStorage.setItem(FAVOURITES + sideKey(source), JSON.stringify(list.map(f => f.name ? { path: f.path, name: f.name } : { path: f.path }))); } catch {}
}
const isFavourite = (source, path) => !!path && favourites(source).some(f => f.path === path);
/// `path` kept among the side's favourites, at their end, or taken out.
function toggleFavourite(source, path) {
  const list = favourites(source);
  const i = list.findIndex(f => f.path === path);
  if (i >= 0) list.splice(i, 1); else list.push({ path, name: '' });
  saveFavourites(source, list);
}
function recentFolders(source) { return stored(RECENT + sideKey(source)).filter(x => typeof x === 'string'); }
function visited(source, path) {
  try { localStorage.setItem(RECENT + sideKey(source), JSON.stringify([path, ...recentFolders(source).filter(x => x !== path)].slice(0, RECENT_KEPT))); } catch {}
}

// Icons drawn once per name and copied after: a row has two or three, and
// icon() parses each one's markup anew.
const iconCopies = new Map();
function ico(name, cls) {
  const k = `${name}.${cls || ''}`;
  let i = iconCopies.get(k);
  if (!i) iconCopies.set(k, i = icon(name, cls));
  return i.cloneNode(true);
}

/// Past this many rows a tree draws only the ones in view, and a few
/// either side; the rest is room to scroll through.
const WINDOWED_FROM = 300;
const OVERSCAN = 30;
/// A row's height until one is measured, about what app.css makes it.
const ROW_HEIGHT = 22;

/// The pane of the model that a single view draws: the Console's own.
export const TAB = 'tab';

/// Draw into `root`. `single`: one pane, the model's `tab`, which shows
/// `host`, its tree alone, a name a row (no toolbar, no path, no other
/// columns: the page says which folder it is and goes to another), its
/// copies drawn into `copiesIn` while there are any, their list shut
/// until asked for; otherwise the window's two side by side, the copies
/// under them.
/// `onUpload(dir)` and `onDownload(paths)` are what the single pane's
/// context menu offers: a drop of files from this machine into `dir`, a
/// copy of `paths` to a folder here. `onWindow(dir)` is its menu's
/// Files window, given the folder shown. `onOpen(row, keep)` is what
/// a click on a file does there: one click may show it for a look (`keep`
/// false), a double click, Return or *Open* in the menu for good;
/// without it a double click opens a file on this machine in its
/// application.
/// `onShell(dir, host)` is *Open here* in the menus of a folder and of
/// the blank: a terminal in that directory, on the machine the pane
/// shows. `dropOutside(node)` says what a drag of rows may end on outside
/// the trees: `{node, drop(rows)}` for an element under the pointer that
/// takes them, or null.
export function createFilesView(root, { host, single = false, copiesIn = null, transferHeight: initialHeight = 160, onUpload = null, onDownload = null, onWindow = null, onOpen = null, onShell = null, dropOutside = null } = {}) {
  let snap = null;
  let transferHeight = initialHeight;
  // The panes of the model this view draws, and what it keeps for each.
  const KEYS = single ? [TAB] : ['left', 'right'];
  const perPane = make => Object.fromEntries(KEYS.map(k => [k, make()]));
  let lastClicked = perPane(() => null);
  let pressed = null;     // the row the mouse went down on, for the click it may end as
  const shownRoot = perPane(() => null);   // the root each pane last drew
  const scrollAt = perPane(() => ({}));    // root -> where the tree was scrolled to, while it showed
  const scrollDue = perPane(() => null);   // {root, top}: to scroll to once that root's rows are there
  let asking = null;      // {id, stop}: the question about a taken name on screen
  // A snapshot that came while the view was out of the page (the Console
  // keeps one per host it has shown): drawn when it is back.
  let stale = false;
  const call = (cmd, args) => invoke(cmd, { host, ...args });
  /// The pane beside `key` in the window, where a selection is copied
  /// to; the single view's has none.
  const beside = key => single ? null : snap.panes[key === 'left' ? 'right' : 'left'];

  // What is on the page: the panes by key, each with its elements and what
  // they were drawn from; the box they are in, and the copies under it.
  const panes = {};
  let drawn = false;
  const panesBox = el('div.panes');
  const transfersBox = el('div.transfers');
  const watcher = new ResizeObserver(entries => {
    for (const e of entries) {
      if (e.target === root) { if (stale && root.isConnected) { stale = false; draw(); } else if (drawn) fitStrip(); continue; }
      const v = Object.values(panes).find(x => x.tree === e.target);
      if (v && v.windowed) drawWindow(v, false);
    }
  });
  watcher.observe(root);

  // MARK: panes

  function sourceTitle(src) { return src.kind === 'local' ? t('Local') : src.host; }

  /// What a pane has selected, in the order of its rows.
  function selection(v) {
    if (!v.selected.size) return [];
    return v.rows.filter(r => v.selected.has(r.path)).map(r => r.path);
  }

  function rowAt(v, path) {
    const i = v.index.get(path);
    return i === undefined ? null : v.rows[i];
  }

  function topBar(key, p) {
    const op = beside(key);
    const local = p.source.kind === 'local';
    return el('div.top', { 'data-tauri-drag-region': true },
      key === 'left' ? el('div.titlebar-pad', { 'data-tauri-drag-region': true }) : null,
      el('button.source', { title: t('Show another machine in this pane: a host with a master up through it, any other on a login of its own'), onclick: e => menu(e.currentTarget, [
          { title: t('Local'), icon: 'laptop', run: () => call('files_set_source', { pane: key, source: { kind: 'local' } }) },
          ...(snap.hosts.length ? [{ sep: true }] : []),
          ...snap.hosts.map(h => ({ title: h, icon: 'server', run: () => call('files_set_source', { pane: key, source: { kind: 'host', host: h } }) })),
        ]) }, icon(local ? 'laptop' : 'server'), el('span.label', p.title), icon('chevrondown')),
      el('button.fav', { title: t('Favourites'), class: isFavourite(p.source, p.root) ? 'on' : '', onclick: e => favouritesPanel(e.currentTarget, key),
        // A folder dragged onto it is kept (where the page gets the drop; `targetAt` otherwise).
        ondragover: e => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; e.currentTarget.classList.add('droptarget'); } },
        ondragleave: e => e.currentTarget.classList.remove('droptarget'),
        ondrop: e => { e.currentTarget.classList.remove('droptarget'); const rows = dropRows(e); if (rows) { e.preventDefault(); e.stopPropagation(); keepRows(key, rows); } } }, icon('star')),
      el('div.spacer', { 'data-tauri-drag-region': true }),
      el('button', { title: t('New Folder'), onclick: () => create(key, true) }, icon('folderplus')),
      el('button', { title: t('New File'), onclick: () => create(key, false) }, icon('docplus')),
      el('button', { title: local ? t('Move to Trash') : t('Delete'), disabled: !p.selected.length, onclick: () => remove(key) }, icon('trash')),
      el('button', { title: t('Show the entries whose name starts with a dot'), class: p.showHidden ? 'active' : '', onclick: () => call('files_nav', { pane: key, action: 'toggle-hidden' }) }, icon(p.showHidden ? 'eye' : 'eyeoff')),
      el('button', { title: t('Back to the directory before this one'), disabled: !p.canGoBack, onclick: () => call('files_nav', { pane: key, action: 'back' }) }, icon('arrowleft')),
      el('button', { title: t('Up one directory'), onclick: () => call('files_nav', { pane: key, action: 'up' }) }, icon('arrowup')),
      el('button', { title: t('Refresh'), onclick: () => call('files_nav', { pane: key, action: 'reload' }) }, icon('refresh')),
      el('div.sep'),
      el('button', { title: t('Copy what is selected to {where}', { where: op.title }), disabled: !snap.canCopy[key], onclick: () => call('files_copy_selection', { pane: key }) }, icon(key === 'left' ? 'arrowright' : 'arrowleft')));
  }

  const TITLES = () => ({ name: t('Name'), modified: t('Date Modified'), size: t('Size') });
  const COLUMNS = ['name', 'modified', 'size'];

  /// A column's heading: its title and, on the column the rows are sorted
  /// by, the arrow beside it, in a box that keeps them on one line
  /// (app.css). The box's names are the view's own: the Console's page
  /// has rules on short names for everything in it, and a box named
  /// `head` was stacked by one of them, the arrow under its title.
  const headCell = (col, title, arrow, onclick) => el('th.sortable', { class: col === 'size' ? 'end' : '', onclick },
    el('div.colhead', el('span.coltitle', title), arrow ? el('span.colarrow', arrow) : null));

  /// The date's and the size's columns, as wide as the widest thing they
  /// can hold: their title with a sort arrow beside it, and the widest
  /// date or size this language's formats make. Read from the page, not
  /// reckoned: a table of the view's own cells, out of sight and in boxes
  /// named as the view's are, which the page's rules lay out with every
  /// column as wide as what is in it. Hard widths once wrapped a title
  /// under its arrow (the Console's column) and cut dates short in other
  /// languages, and widths reckoned from the fonts and paddings would
  /// hold only while app.css keeps them; widths read from the rows drawn
  /// would change as a long tree scrolls.
  let widths = null;
  function columnWidths() {
    if (widths) return widths;
    const titles = TITLES();
    const day = Math.floor(Date.now() / 1000);
    const dates = [day, day - 86400, null];
    for (let m = 0; m < 12; m++) dates.push(new Date(2088, m, 28, 23, 58).getTime() / 1000);
    const sizes = [999, 9900, 999e3, 999e6, 999e9, 999e12];
    const none = { selected: new Set() };
    const row = (modified, size, isDir) => rowEl(none, { name: '', path: '', isDir, size, modified, depth: 0 });
    const table = el('table', { style: 'table-layout:auto;width:auto' },
      el('thead', ['↑', '↓'].map(arrow => el('tr', COLUMNS.map(col => headCell(col, titles[col], arrow))))),
      // A folder's size cell holds the button that shuts the folders inside.
      el('tbody', row(null, 0, true), dates.map((d, i) => row(d, sizes[i % sizes.length], false))));
    const box = root.cloneNode(false);
    box.removeAttribute('id');
    box.append(el('div.panes', el('div.pane', el('div.tree', table))));
    // Room for any table: one squeezed would give a title's column less
    // than the title, which may be cut short.
    const probe = el('div', { style: 'position:fixed;left:0;top:0;width:10000px;visibility:hidden;pointer-events:none' }, box);
    document.body.append(probe);
    const [, modified, size] = [...table.tHead.rows[0].cells].map(c => Math.ceil(c.getBoundingClientRect().width) + 1);
    probe.remove();
    // A page that is not laid out has no widths to read: the columns
    // share the table, and the next view asks again.
    if (!(modified > 1 && size > 1)) return null;
    return widths = { modified, size };
  }

  function header(key, p) {
    const titles = TITLES();
    return el('tr', COLUMNS.map(col => {
      const active = p.sort.key === col;
      return headCell(col, titles[col], active ? (p.sort.ascending ? '↑' : '↓') : null,
        () => call('files_set_sort', { pane: key, sort: { key: col, ascending: active ? !p.sort.ascending : col === 'name' } }));
    }));
  }

  /// The columns' widths, given once to the table: the name takes what is left.
  function colgroup() {
    if (single) return el('colgroup', el('col'));
    const w = columnWidths();
    return el('colgroup', el('col'), ...['modified', 'size'].map(c => el('col', { style: w ? `width:${w[c]}px` : '' })));
  }

  /// A pane's elements, made once and kept while it shows: its tree keeps
  /// its scroll position and the keyboard across snapshots, and what the
  /// mouse does on a row is handled by the tree, for whichever rows are
  /// drawn at the time.
  function makePane(key) {
    const tree = el('div.tree');
    const table = el('table');
    const thead = el('thead');
    const body = el('tbody');
    table.append(colgroup(), thead, body);
    tree.append(table);
    const v = { key, tree, table, thead, body, top: el('div.top'), error: el('div.error', { style: 'display:none' }), path: el('div.pathbar'),
      version: null, topKey: null, sortKey: null, pathKey: null, rows: [], index: new Map(), selected: new Set(),
      windowed: false, start: 0, end: 0, rowHeight: ROW_HEIGHT, frame: 0, mark: null, pathEdit: null };
    v.el = el('div.pane', { dataset: { pane: key } }, single ? null : [v.top, v.path], tree, v.error);
    const cur = () => snap.panes[key];
    // A folder entered: the pane shows it, or, in the single pane, whose
    // folder is the page's to choose, it opens or shuts where it is.
    const enter = r => single ? call('files_nav', { pane: key, action: 'toggle', path: r.path }) : call('files_set_root', { pane: key, path: r.path });

    tree.addEventListener('click', e => {
      const act = e.target.closest('button.act');
      if (act) { e.stopPropagation(); const tr = act.closest('tr[data-path]'); if (tr) call('files_nav', { pane: key, action: 'collapse-all', path: tr.dataset.path }); return; }
      if (e.target === tree || e.target === table || e.target.closest('tr.gap')) call('files_select', { pane: key, paths: [] });
    });
    tree.addEventListener('mousedown', e => {
      const tr = e.target.closest('tr[data-path]');
      if (!tr || e.target.closest('button.act')) return;
      const r = rowAt(v, tr.dataset.path);
      if (!r) return;
      if (r.isDir && e.target.closest('.disclosure')) {
        e.preventDefault();
        if (e.button === 0) call('files_nav', { pane: key, action: 'toggle', path: r.path });
        return;
      }
      if (e.button !== 0) return;
      pressed = e.shiftKey || e.metaKey || e.ctrlKey ? null : { path: r.path, x: e.clientX, y: e.clientY, detail: e.detail };
      const selected = v.selected.has(r.path);
      let paths;
      const from = e.shiftKey && lastClicked[key] !== null ? v.index.get(lastClicked[key]) : undefined;
      if (from !== undefined) {
        const [a, b] = [from, v.index.get(r.path)].sort((x, y) => x - y);
        paths = v.rows.slice(a, b + 1).map(x => x.path);
      } else if (e.metaKey || e.ctrlKey) {
        paths = selected ? selection(v).filter(x => x !== r.path) : [...selection(v), r.path];
        lastClicked[key] = r.path;
      } else {
        // Kept for a drag of several rows; a click that does not become
        // one narrows it to this row when the mouse comes up.
        if (selected) { if (pressed && v.selected.size > 1) pressed.narrow = true; return; }
        paths = [r.path];
        lastClicked[key] = r.path;
      }
      // Drawn at once; the snapshot that follows says the same.
      v.selected = new Set(paths);
      markSelection(v);
      call('files_select', { pane: key, paths });
    });
    // A click on a file, judged when the mouse comes up, so that a drag
    // that starts on it is not one. The file shows for a look; the second
    // press of a double click does not. A folder's row only selects: its
    // disclosure opens and closes it. A click on one of several rows
    // selected leaves that row alone selected, as Finder does.
    tree.addEventListener('mouseup', e => {
      const was = pressed;
      pressed = null;
      if (!was || e.button !== 0) return;
      const tr = e.target.closest('tr[data-path]');
      if (!tr || tr.dataset.path !== was.path || Math.abs(e.clientX - was.x) > 4 || Math.abs(e.clientY - was.y) > 4) return;
      if (was.narrow) {
        lastClicked[key] = was.path;
        v.selected = new Set([was.path]);
        markSelection(v);
        call('files_select', { pane: key, paths: [was.path] });
      }
      if (was.detail !== 1 || !onOpen) return;
      const r = rowAt(v, was.path);
      if (r && !r.isDir) onOpen(r, false);
    });
    tree.addEventListener('dblclick', e => {
      const tr = e.target.closest('tr[data-path]');
      const r = tr && rowAt(v, tr.dataset.path);
      if (!r || e.target.closest('button.act') || e.target.closest('.disclosure') && r.isDir) return;
      if (r.isDir) enter(r);
      else if (onOpen) onOpen(r, true);
      else if (cur().source.kind === 'local') invoke('open_path', { path: r.path, editor: false });
    });
    tree.addEventListener('contextmenu', e => {
      e.preventDefault();
      const tr = e.target.closest('tr[data-path]');
      const r = tr && rowAt(v, tr.dataset.path);
      if (r) rowMenu(v, r, e); else blankMenu(v, e);
    });
    tree.addEventListener('dragstart', e => {
      const tr = e.target.closest && e.target.closest('tr[data-path]');
      if (!tr) return;
      const path = tr.dataset.path;
      const paths = v.selected.has(path) ? selection(v) : [path];
      const rows = paths.map(p => ({ source: cur().source, path: p }));
      e.dataTransfer.setData(DRAG, JSON.stringify(rows));
      e.dataTransfer.effectAllowed = 'copy';
      clearTimeout(dragForgets);
      dragged = rows;
    });
    tree.addEventListener('dragend', () => { clearTimeout(dragForgets); dragForgets = setTimeout(() => { dragged = null; }, 1000); });
    // What a drop here does: rows from the other side are copied over,
    // into the folder under the pointer, beside the file, or into the
    // folder shown.
    const unmark = () => { if (v.mark) v.mark.classList.remove('droptarget'); v.mark = null; };
    tree.addEventListener('dragover', e => {
      if (!e.dataTransfer.types.includes(DRAG)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'copy';
      const node = e.target.closest('tr[data-path]') || tree;
      if (node !== v.mark) { unmark(); node.classList.add('droptarget'); v.mark = node; }
    });
    tree.addEventListener('dragleave', e => { if (!tree.contains(e.relatedTarget)) unmark(); });
    tree.addEventListener('drop', async e => {
      unmark();
      const rows = dropRows(e);
      if (!rows) return;
      e.preventDefault();
      e.stopPropagation();
      const tr = e.target.closest('tr[data-path]');
      await call('files_drop', { pane: key, dragged: rows, onto: tr ? tr.dataset.path : null });
    });
    tree.addEventListener('keydown', e => {
      const sel = selection(v);
      if (e.key === 'Backspace' && (e.metaKey || e.ctrlKey) && sel.length) { e.preventDefault(); remove(key); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const at = sel.length ? v.index.get(lastClicked[key] !== null && v.selected.has(lastClicked[key]) ? lastClicked[key] : sel[sel.length - 1]) : undefined;
        const from = at === undefined ? -1 : at;
        const next = Math.max(0, Math.min(v.rows.length - 1, from + (e.key === 'ArrowDown' ? 1 : -1)));
        const r = v.rows[next];
        if (r) {
          lastClicked[key] = r.path;
          v.selected = new Set([r.path]);
          reveal(v, next);
          markSelection(v);
          call('files_select', { pane: key, paths: [r.path] });
        }
      }
      if (e.key === 'ArrowRight' && sel.length === 1) call('files_nav', { pane: key, action: 'expand', path: sel[0] });
      if (e.key === 'ArrowLeft' && sel.length === 1) call('files_nav', { pane: key, action: 'collapse', path: sel[0] });
      if (e.key === 'Enter' && sel.length === 1) { const r = rowAt(v, sel[0]); if (r && r.isDir) enter(r); else if (r && onOpen) onOpen(r, true); }
    });
    tree.addEventListener('scroll', () => {
      if (v.windowed && !v.frame) v.frame = requestAnimationFrame(() => { v.frame = 0; drawWindow(v, false); });
    }, { passive: true });
    tree.tabIndex = 0;
    smoothWheel(tree);
    watcher.observe(tree);
    return v;
  }

  /// One row, without handlers of its own: the tree's take its clicks.
  function rowEl(v, r) {
    const disclosure = el('span.disclosure', { class: r.isDir && r.expanded ? 'open' : '' }, r.isDir ? ico('chevron') : null);
    // The cell stays a table cell (one made a flex box is taken out of
    // the table's layout); the row of things in it is the box inside.
    const name = el('td.name', { style: `padding-left:${8 + r.depth * 16}px`, title: r.error || null }, el('div.cell', disclosure, ico(r.isDir ? 'folder' : 'doc', r.isDir ? 'dir' : 'file'),
      el('span.label', r.name), r.loading ? el('span.caption', ' …') : null, r.error ? ico('warning', 'orange') : null));
    if (single) {
      name.title = r.error || [r.name, r.modified !== null && r.modified !== undefined ? fmtFileDate(r.modified) : null, r.isDir ? null : fmtBytes(r.size)].filter(Boolean).join('\n');
      return el('tr', { class: v.selected.has(r.path) ? 'selected' : '', draggable: true, dataset: { path: r.path } }, name);
    }
    // A folder has no size: its cell holds the button, shown under the
    // pointer, that shuts every folder inside it.
    const size = r.isDir
      ? el('td.size', el('button.act', { title: t('Shut every folder inside') }, ico('collapseall')))
      : el('td.size', fmtBytes(r.size));
    const date = el('td.date', fmtFileDate(r.modified));
    return el('tr', { class: v.selected.has(r.path) ? 'selected' : '', draggable: true, dataset: { path: r.path } }, name, date, size);
  }

  /// Room for rows not drawn, above or below those that are.
  const gap = px => el('tr.gap', el('td', { colSpan: 3, style: `height:${px}px;padding:0;background:none` }));

  /// The rows, all of them or those in view: drawn again from scratch,
  /// for rows that changed.
  function drawRows(v) {
    v.windowed = v.rows.length > WINDOWED_FROM;
    if (!v.windowed) {
      const f = document.createDocumentFragment();
      for (const r of v.rows) f.append(rowEl(v, r));
      v.body.replaceChildren(f);
      v.start = 0; v.end = v.rows.length;
      measure(v);
      return;
    }
    drawWindow(v, true);
  }

  /// The part of a long tree in view, and some of either side, between
  /// two gaps as high as the rows they stand for. Drawn again when the
  /// view nears an end of what is drawn. The first row drawn after a gap
  /// keeps its place among odd and even, so the stripes do not shift.
  function drawWindow(v, force) {
    if (!v.windowed) return;
    const h = v.rowHeight;
    const n = v.rows.length;
    const view = v.tree.clientHeight || 800;
    const top = v.tree.scrollTop;
    const first = Math.max(0, Math.floor(top / h));
    const last = Math.min(n, Math.ceil((top + view) / h));
    if (!force && first >= v.start && last <= v.end) return;
    // After the gap, the first row is the tbody's second child: an odd
    // index keeps the stripes where the whole list has them.
    let start = Math.max(0, first - OVERSCAN);
    if (start && start % 2 === 0) start--;
    const end = Math.min(n, last + OVERSCAN);
    const f = document.createDocumentFragment();
    if (start) f.append(gap(start * h));
    for (let i = start; i < end; i++) f.append(rowEl(v, v.rows[i]));
    if (end < n) f.append(gap((n - end) * h));
    v.body.replaceChildren(f);
    v.start = start; v.end = end;
    if (measure(v)) drawWindow(v, true);
  }

  /// A row's height as drawn: what the gaps of a long tree are made of.
  /// True when it is not what they were made with. Measured from the
  /// second row on, since the first carries half of the header's border.
  function measure(v) {
    const drawn = v.body.querySelectorAll('tr[data-path]');
    if (drawn.length < 3) return false;
    const h = (drawn[drawn.length - 1].getBoundingClientRect().bottom - drawn[1].getBoundingClientRect().top) / (drawn.length - 1);
    if (!h || Math.abs(h - v.rowHeight) < 0.01) return false;
    v.rowHeight = h;
    return v.windowed;
  }

  /// Scroll the tree so that row `i` is in view, below the sticky header.
  function reveal(v, i) {
    const head = v.thead.getBoundingClientRect().height;
    const top = i * v.rowHeight;
    const t = v.tree;
    if (top < t.scrollTop) t.scrollTop = top;
    else if (head + top + v.rowHeight > t.scrollTop + t.clientHeight) t.scrollTop = head + top + v.rowHeight - t.clientHeight;
    drawWindow(v, false);
  }

  /// The selection drawn on the rows there are, nothing else redrawn.
  function markSelection(v) {
    for (const tr of v.body.children) if (tr.dataset.path) tr.classList.toggle('selected', v.selected.has(tr.dataset.path));
  }

  /// Draw a pane from its part of the snapshot: what changed, and only
  /// that. The rows come again when the pane's version moved, the
  /// selection alone is put on the rows drawn, and the bar above when
  /// what it shows changed.
  function updatePane(v, p) {
    const key = v.key;
    const op = beside(key);
    if (!single) {
      const topKey = JSON.stringify([p.version, p.selected.length > 0, !!snap.canCopy[key], op && op.title]);
      if (topKey !== v.topKey) { const top = topBar(key, p); v.top.replaceWith(top); v.top = top; v.topKey = topKey; }
      const sortKey = JSON.stringify(p.sort);
      if (sortKey !== v.sortKey) { v.thead.replaceChildren(header(key, p)); v.sortKey = sortKey; }
      const pathKey = JSON.stringify([p.source, p.root]);
      if (pathKey !== v.pathKey) { if (v.pathEdit) v.pathEdit.end(false); if (p.root) visited(p.source, p.root); const bar = pathBar(v, p); v.path.replaceWith(bar); v.path = bar; v.pathKey = pathKey; }
    }
    if (p.error) { v.error.style.display = ''; v.error.replaceChildren(icon('warning', 'orange'), el('span.selectable.wraps', p.error)); }
    else v.error.style.display = 'none';
    const sameSelection = p.selected.length === v.selected.size && p.selected.every(x => v.selected.has(x));
    if (p.version === v.version) {
      if (!sameSelection) { v.selected = new Set(p.selected); markSelection(v); }
      return;
    }
    v.version = p.version;
    v.rows = p.rows;
    v.index = new Map(p.rows.map((r, i) => [r.path, i]));
    v.selected = new Set(p.selected);
    // A pane whose root changed remembers where its tree was, per root,
    // and a root shown again (Back) is scrolled to where it was once its
    // rows are there.
    const tree = v.tree;
    const moved = shownRoot[key] !== p.root;
    if (moved) {
      if (shownRoot[key] !== null) scrollAt[key][shownRoot[key]] = tree.scrollTop;
      scrollDue[key] = scrollAt[key][p.root] ? { root: p.root, top: scrollAt[key][p.root] } : null;
      shownRoot[key] = p.root;
      tree.scrollTop = 0;
    }
    drawRows(v);
    const due = scrollDue[key];
    if (due && due.root === p.root && tree.scrollHeight - tree.clientHeight >= due.top) { tree.scrollTop = due.top; scrollDue[key] = null; drawWindow(v, false); }
    else if (due && due.root !== p.root) scrollDue[key] = null;
  }

  // A row's menu: what the buttons above do to the rows selected, the
  // row clicked when it was not, and another name for a row alone. A
  // new folder goes into the folder clicked, or beside the file. The
  // paths copied are as the machine they are on has them, a line each.
  function rowMenu(v, r, e) {
    const key = v.key;
    const p = snap.panes[key];
    const selected = v.selected.has(r.path);
    const paths = selected ? selection(v) : [r.path];
    if (!selected) { lastClicked[key] = r.path; v.selected = new Set(paths); markSelection(v); call('files_select', { pane: key, paths }); }
    const one = paths.length === 1;
    const local = p.source.kind === 'local';
    const op = beside(key);
    menuAt(e.clientX, e.clientY, [
      one && r.isDir ? { title: t('Open'), icon: 'folder', run: () => call('files_set_root', { pane: key, path: r.path }) } : null,
      one && !r.isDir && onOpen ? { title: t('Open'), icon: 'doc', run: () => onOpen(r, true) } : null,
      one && r.isDir && onShell ? { title: t('Open here'), icon: 'terminal', run: () => onShell(r.path, hostOf(p.source)) } : null,
      one && !r.isDir && !onOpen && local ? { title: t('Open'), icon: 'doc', run: () => invoke('open_path', { path: r.path, editor: false }) } : null,
      one && r.isDir && onUpload ? { title: t('Upload here…'), icon: 'arrowupcircle', run: () => onUpload(r.path) } : null,
      one && r.isDir ? favouriteItem(p.source, r.path) : null,
      onDownload ? { title: one ? t('Download…') : t('Download {n} items…', { n: paths.length }), icon: 'arrowdowncircle', run: () => onDownload(paths) } : null,
      op ? { title: t('Copy to {where}', { where: op.title }), icon: key === 'left' ? 'arrowright' : 'arrowleft',
        disabled: JSON.stringify(p.source) === JSON.stringify(op.source) || !op.root, run: () => call('files_copy_selection', { pane: key }) } : null,
      { sep: true },
      ...createItems(key),
      { sep: true },
      copyPathItem(paths),
      one ? { title: t('Rename…'), icon: 'pencil', run: () => rename(key, r) } : null,
      { title: local ? t('Move to Trash') : t('Delete…'), icon: 'trash', run: () => remove(key, paths) },
      { sep: true },
      refreshItem(key)]);
  }

  // The blank's menu: what the buttons above do to the folder shown.
  // Like a click there it leaves nothing selected, so a new folder goes
  // into the folder shown.
  function blankMenu(v, e) {
    const key = v.key;
    const p = snap.panes[key];
    if (v.selected.size) { v.selected = new Set(); markSelection(v); call('files_select', { pane: key, paths: [] }); }
    const at = pointAnchor(e.clientX, e.clientY);
    menu(at, [
      onUpload ? { title: t('Upload here…'), icon: 'arrowupcircle', disabled: !p.root, run: () => onUpload(p.root) } : null,
      onShell ? { title: t('Open here'), icon: 'terminal', disabled: !p.root, run: () => onShell(p.root, hostOf(p.source)) } : null,
      { sep: true },
      ...createItems(key),
      { sep: true },
      single ? null : { title: t('Go to folder…'), icon: 'folder', run: () => editPath(v) },
      p.root ? favouriteItem(p.source, p.root) : null,
      { ...copyPathItem([p.root]), disabled: !p.root },
      { title: t('Back'), icon: 'arrowleft', disabled: !p.canGoBack, run: () => call('files_nav', { pane: key, action: 'back' }) },
      { title: t('Up one directory'), icon: 'arrowup', disabled: p.root === '/', run: () => call('files_nav', { pane: key, action: 'up' }) },
      { sep: true },
      { title: p.showHidden ? t('Hide hidden files') : t('Show hidden files'), icon: p.showHidden ? 'eyeoff' : 'eye', run: () => call('files_nav', { pane: key, action: 'toggle-hidden' }) },
      refreshItem(key),
      { sep: true },
      onWindow ? { title: t('Open in the Files window'), icon: 'link', run: () => onWindow(snap.panes[key].root) } : null]);
  }

  /// The path of the folder shown, under the toolbar: each folder on
  /// the way a button, and the room beside them a click away from
  /// typing a path (`editPath`).
  function pathBar(v, p) {
    const key = v.key;
    const bar = el('div.pathbar', { title: t('Type a path'), onclick: e => { if (e.target === bar) editPath(v); } });
    const parts = p.root.split('/').filter(Boolean);
    bar.append(el('button', { title: '/', onclick: () => call('files_set_root', { pane: key, path: '/' }) }, icon('folder'), el('span.label', p.source.kind === 'local' ? t('Local') : '/')));
    let acc = '';
    for (const part of parts) {
      acc += '/' + part;
      const path = acc;
      // The name in a label of its own, cut short when the bar is too
      // narrow (app.css); the whole path is the tooltip.
      bar.append(el('span.sepchev', icon('chevron')), el('button', { title: path, onclick: () => call('files_set_root', { pane: key, path }) }, el('span.label', part)));
    }
    return bar;
  }

  /// The path bar as a field: the path to type or paste, Return shows
  /// it (`typedPath`), Esc or a click elsewhere leaves the folder shown.
  /// Under it the folders that begin as the last name typed does, of
  /// the directory typed before it, asked of the pane's side once per
  /// directory: Tab takes the marked one into the field, the arrows move
  /// the mark, and Return or a click shows the one marked. The first is
  /// marked while a name is being typed, none after a slash, where
  /// Return means the directory typed.
  function editPath(v) {
    if (v.pathEdit) { v.pathEdit.field.focus(); return; }
    const key = v.key, bar = v.path, p = snap.panes[key];
    const field = el('input.text.path', { value: p.root, spellcheck: false, autocapitalize: 'off', autocomplete: 'off', placeholder: t('A path on {where}', { where: p.title }) });
    let over = false;
    /// `redraw` false when the pane is about to draw the bar itself.
    const end = (redraw = true) => {
      if (over) return;
      over = true;
      stop();
      v.pathEdit = null;
      if (redraw && v.path === bar) { const fresh = pathBar(v, snap.panes[key]); bar.replaceWith(fresh); v.path = fresh; }
    };
    const stop = completesPath(field, { at: () => ({ root: p.root, home: p.home }), list: path => call('files_subdirectories', { pane: key, path }),
      go: path => {
        end();
        v.tree.focus();
        call('files_set_root', { pane: key, path });
        // One mistyped is not remembered: it has to be there to be listed.
        const h = hostOf(p.source);
        call('files_subdirectories', { pane: key, path, source: p.source }).then(() => rememberDir(h, path, p.home), () => {});
      },
      leave: esc => { end(); if (esc) v.tree.focus(); } });
    v.pathEdit = { end, field };
    bar.classList.add('editing');
    bar.removeAttribute('title');
    bar.replaceChildren(field);
    field.focus();
    field.select();
  }

  /// Every pane's star, filled when the folder it shows is a favourite:
  /// set on the button there, since a toolbar drawn again would take a
  /// panel's anchor away from under it.
  function markStars() {
    if (!drawn) return;
    for (const k of KEYS) {
      const star = panes[k].top.querySelector('button.fav');
      if (star) star.classList.toggle('on', isFavourite(snap.panes[k].source, snap.panes[k].root));
    }
  }

  /// The directories among `rows`, a drag's, kept as favourites of the
  /// side `key` shows: what a drop on its star does. Rows of another
  /// side are not its folders, and a file is none.
  function keepRows(key, rows) {
    const source = snap.panes[key].source;
    const same = JSON.stringify(source);
    let kept = false;
    for (const r of rows) {
      if (JSON.stringify(r.source) !== same || isFavourite(source, r.path)) continue;
      const row = KEYS.map(k => JSON.stringify(snap.panes[k].source) === same ? rowAt(panes[k], r.path) : null).find(Boolean);
      if (row && row.isDir) { toggleFavourite(source, r.path); kept = true; }
    }
    if (kept) markStars();
  }

  /// The star's panel, for the side the pane shows: a field that
  /// filters what is under it by name and path, the favourites (a
  /// handle to drag one to another place, a pencil for a name of its
  /// own, a ✕ that takes it out), the folders shown last that are no
  /// favourites (a pin keeps one), and the places: the directory of
  /// the Console's shell and what the model names. ↑ and ↓ move the
  /// mark, ↩ shows the folder marked, ⌘D keeps the folder shown or
  /// takes it out, as the row at the foot does.
  function favouritesPanel(anchor, key) {
    const p = snap.panes[key];
    const source = p.source;
    const m = el('div.menu.places');
    const field = el('input.text', { placeholder: t('Filter'), spellcheck: false, autocapitalize: 'off', autocomplete: 'off' });
    const body = el('div.list');
    const foot = el('div.foot');
    smoothWheel(body);
    let close = null, items = [], mark = -1, renaming = null, dragging = null;
    const go = path => { close(); call('files_set_root', { pane: key, path }); };
    const nameOf = path => path.split('/').filter(Boolean).pop() || '/';
    const short = path => p.home && path === p.home ? '~' : p.home && path.startsWith(p.home + '/') ? '~' + path.slice(p.home.length) : path;
    const above = path => { const i = path.replace(/\/+$/, '').lastIndexOf('/'); return i <= 0 ? '/' : path.slice(0, i); };
    const toggle = path => { toggleFavourite(source, path); markStars(); draw(); };
    const setMark = i => { mark = i; [...body.querySelectorAll('.item')].forEach((n, k) => n.classList.toggle('marked', k === i)); };
    const act = (name, title, run) => el('button.act', { title, onmousedown: e => e.preventDefault(), onclick: e => { e.stopPropagation(); run(); } }, icon(name));

    /// A favourite's row, with the field for its name while it is renamed.
    const named = (f, done) => {
      const input = el('input.text.rename', { value: f.name || nameOf(f.path), spellcheck: false, onclick: e => e.stopPropagation() });
      let over = false;
      const end = keep => {
        if (over) return;
        over = true;
        if (keep) {
          const name = input.value.trim();
          saveFavourites(source, favourites(source).map(x => x.path === f.path ? { path: x.path, name: name === nameOf(f.path) ? '' : name } : x));
        }
        done();
      };
      input.addEventListener('keydown', e => {
        e.stopPropagation();
        if (e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Enter') { e.preventDefault(); end(true); }
        else if (e.key === 'Escape') { e.preventDefault(); end(false); }
      });
      input.addEventListener('blur', () => end(true));
      return input;
    };

    /// A favourite taken by its handle: it goes where the pointer is,
    /// row by row, and the order is kept as it goes.
    const drag = (path, e) => {
      if (e.button !== 0) return;
      // Nothing is drawn again under the press: the popup takes a press
      // whose target has left it for one outside, and closes.
      e.preventDefault();
      e.stopPropagation();
      dragging = path;
      e.currentTarget.closest('.item').classList.add('dragging');
      const move = ev => {
        const rows = [...body.querySelectorAll('.item.fav')];
        let to = rows.findIndex(n => { const r = n.getBoundingClientRect(); return ev.clientY < r.top + r.height / 2; });
        if (to < 0) to = rows.length;
        const list = favourites(source);
        const from = list.findIndex(f => f.path === path);
        if (from < 0) return;
        if (to > from) to -= 1;
        if (to === from) return;
        list.splice(to, 0, ...list.splice(from, 1));
        saveFavourites(source, list);
        draw();
      };
      const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); dragging = null; draw(); };
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
    };

    const draw = () => {
      const low = field.value.trim().toLowerCase();
      const has = (...texts) => !low || texts.some(x => x.toLowerCase().includes(low));
      const favs = favourites(source);
      const kept = new Set(favs.map(f => f.path));
      const rows = [];
      items = [];
      let rename = null;
      const row = (cls, path, ...kids) => {
        const i = items.length;
        items.push(path);
        return el(`div.item${cls}`, { title: path, class: i === mark ? 'marked' : '', onmouseenter: () => { if (!dragging) setMark(i); }, onclick: () => go(path) }, ...kids);
      };
      const section = (title, list) => { if (list.length) rows.push(el('div.head', title), ...list); };

      section(t('Favourites'), favs.filter(f => has(f.name, nameOf(f.path), f.path)).map(f => {
        const editing = renaming === f.path;
        if (editing) rename = named(f, () => { renaming = null; draw(); field.focus(); });
        return row(`.fav${dragging === f.path ? '.dragging' : ''}`, f.path,
          low ? null : el('span.grip', { title: t('Drag to reorder'), onmousedown: e => drag(f.path, e), onclick: e => e.stopPropagation() }, icon('grip')),
          icon('star'),
          editing ? rename : el('span.label', f.name || nameOf(f.path)),
          editing ? null : el('span.where', f.name ? short(f.path) : f.path === '/' ? '' : short(above(f.path))),
          editing ? null : act('pencil', t('Rename'), () => { renaming = f.path; draw(); }),
          editing ? null : act('close', t('Remove'), () => toggle(f.path)));
      }));
      section(t('Recent'), recentFolders(source).filter(x => x !== p.root && !kept.has(x) && has(nameOf(x), x)).slice(0, RECENT_SHOWN).map(x =>
        row('', x, icon('clock'), el('span.label', nameOf(x)), el('span.where', x === '/' ? '' : short(above(x))), act('pin', t('Keep in Favourites'), () => toggle(x)))));
      const places = [];
      for (const s of p.shortcuts || []) places.push({ title: t(s.title), path: s.path, icon: s.path === p.home ? 'home' : 'folder' });
      section(t('Places'), places.filter(x => has(x.title, x.path)).map(x =>
        row('', x.path, icon(x.icon), el('span.label', x.title), el('span.where', x.title === x.path ? '' : short(x.path)))));
      if (!rows.length) rows.push(el('div.note', t('No folders')));
      if (mark >= items.length) mark = items.length - 1;
      body.replaceChildren(...rows);
      if (mark >= 0) setMark(mark);

      const on = kept.has(p.root);
      foot.replaceChildren(
        p.root ? el('div.add', { onmousedown: e => e.preventDefault(), onclick: () => toggle(p.root) }, icon(on ? 'close' : 'plus'),
          el('span.label', on ? t('Remove {name}', { name: nameOf(p.root) }) : t('Add {name}', { name: nameOf(p.root) })), el('span.key', MAC ? '⌘D' : 'Ctrl+D')) : null,
        el('span.spacer'), el('span.key', t('↩ Open')));
      if (rename) { rename.focus(); rename.select(); }
    };

    field.addEventListener('input', () => { mark = field.value.trim() ? 0 : -1; draw(); });
    m.addEventListener('keydown', e => {
      if (e.isComposing || e.keyCode === 229) return;
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'd') { e.preventDefault(); e.stopPropagation(); if (p.root) toggle(p.root); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); panes[key].tree.focus(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (items[mark]) go(items[mark]); }
      else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && items.length) {
        e.preventDefault();
        const n = items.length;
        setMark(e.key === 'ArrowDown' ? (mark + 1) % n : (mark <= 0 ? n - 1 : mark - 1));
        const at = body.querySelectorAll('.item')[mark];
        if (at) at.scrollIntoView({ block: 'nearest' });
      }
    });
    m.append(el('div.filter', icon('search'), field), body, foot);
    draw();
    close = popup(anchor, m);
    if (close) field.focus();
  }

  // What the menus share with the buttons.
  const createItems = key => [
    { title: t('New folder…'), icon: 'folderplus', run: () => create(key, true) },
    { title: t('New file…'), icon: 'docplus', run: () => create(key, false) }];
  const copyPathItem = paths => ({ title: paths.length === 1 ? t('Copy path') : t('Copy {n} paths', { n: paths.length }), icon: 'copy',
    run: () => clipboardWrite(paths.join('\n')).catch(e => toast(String(e), true)) });
  const favouriteItem = (source, path) => ({ title: isFavourite(source, path) ? t('Remove from Favourites') : t('Add to Favourites'), icon: 'star',
    run: () => { toggleFavourite(source, path); markStars(); } });
  const refreshItem = key => ({ title: t('Refresh'), icon: 'refresh', run: () => call('files_nav', { pane: key, action: 'reload' }) });

  async function create(key, directory) {
    const target = await call('files_target', { pane: key });
    const r = await dialog({ title: directory ? t('New Folder') : t('New File'), message: t('It goes into {dir}', { dir: target }), input: true,
      preset: directory ? t('untitled folder') : t('untitled.txt'), action: t('Create') });
    if (r.ok && r.value) call('files_create', { pane: key, name: r.value, directory });
  }

  // Another name for a row, where it is. A file's starts out selected
  // up to its extension, the part a rename mostly keeps. The model
  // refuses a name that is taken, and says so under the tree.
  async function rename(key, r) {
    const dot = r.isDir ? -1 : r.name.lastIndexOf('.');
    const a = await dialog({ title: t('Rename “{name}”', { name: r.name }), input: true, preset: r.name, select: dot > 0 ? [0, dot] : null, action: t('Rename'),
      validate: ({ value }) => value.includes('/') ? t('A name cannot contain a slash.') : null });
    if (a.ok && a.value && a.value !== r.name) call('files_rename', { pane: key, path: r.path, name: a.value });
  }

  async function remove(key, paths = panes[key] ? selection(panes[key]) : snap.panes[key].selected) {
    const p = snap.panes[key];
    if (!paths.length) return;
    const local = p.source.kind === 'local';
    const name = paths[0].split('/').pop();
    const title = paths.length === 1
      ? (local ? t('Move “{name}” to the Trash?', { name }) : t('Delete “{name}” on {where}?', { name, where: p.title }))
      : (local ? t('Move {n} items to the Trash?', { n: paths.length }) : t('Delete {n} items on {where}?', { n: paths.length, where: p.title }));
    const r = await dialog({ title, message: local ? null : t('This cannot be undone.'), action: local ? t('Move to Trash') : t('Delete'), destructive: true });
    if (r.ok) call('files_delete', { pane: key, paths });
  }

  // MARK: transfers

  function stateIcon(rec) {
    const map = { waiting: 'clock', running: rec.isUpload ? 'arrowupcircle' : 'arrowdowncircle', done: 'circlecheck', cancelled: 'xcircle', skipped: 'minuscircle', failed: 'warning' };
    const i = icon(map[rec.state.kind]);
    i.style.color = rec.state.kind === 'running' ? 'var(--accent)' : rec.state.kind === 'failed' ? 'var(--orange)' : 'var(--secondary)';
    return i;
  }

  function statusText(rec) {
    switch (rec.state.kind) {
      case 'waiting': return t('Waiting');
      case 'running': return t('Copying…');
      case 'cancelled': return t('Cancelled');
      case 'skipped': return t('Skipped, it was already there');
      case 'failed': return rec.state.why;
      case 'done': return (rec.total != null ? fmtBytes(rec.total) + ' · ' : '') + fmtTime(rec.endedAt || rec.queuedAt);
    }
  }

  /// A progress bar and its percentage, which the progress events move
  /// in place (`showProgress`).
  const bar = (rec, cls) => [el('div.bar', el('div', { dataset: { progress: rec.id }, style: `width:${Math.round(rec.progress * 100)}%` })),
    el(cls, { dataset: { percent: rec.id } }, `${Math.round(rec.progress * 100)}%`)];

  function showProgress(id, fraction) {
    for (const b of transfersBox.querySelectorAll(`[data-progress="${id}"]`)) b.style.width = `${Math.round(fraction * 100)}%`;
    for (const s of transfersBox.querySelectorAll(`[data-percent="${id}"]`)) s.textContent = `${Math.round(fraction * 100)}%`;
  }

  let stripKey, listKey;
  // The single view's list is its own to open; the window's is the model's.
  let listOpen = false;
  const list = el('div.history');
  const handle = el('div.drag-handle');
  handle.onmousedown = e => {
    const startY = e.clientY, startH = list.offsetHeight;
    const move = ev => { transferHeight = Math.min(600, Math.max(60, startH - (ev.clientY - startY))); list.style.height = `${transferHeight}px`; };
    const up = () => { document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up); invoke('set_setting', { key: 'transferPanelHeight', value: transferHeight }).catch(e => toast(String(e), true)); };
    document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
  };
  const strip = el('div.strip');

  /// The strip is one line at any width, the Console's column too:
  /// app.css lets the bar shorten first, to a stub, and then the name be
  /// cut, to a few letters; what still does not fit goes whole, the
  /// least missed first: the strip's title, then the word beside the
  /// count of the waiting, then the name (the strip's tooltip has it),
  /// then the percentage beside the bar. A strip that is not laid out
  /// (its view put away) keeps what it had.
  const FITS = ['tight', 'tighter', 'tightest', 'bare'];
  function fitStrip() {
    if (!strip.clientWidth) return;
    strip.classList.remove(...FITS);
    for (const c of FITS) { if (strip.scrollWidth <= strip.clientWidth) break; strip.classList.add(c); }
  }

  /// The copies under the panes: the strip, and the list when it is
  /// open. Each drawn again only when what it shows changed, a running
  /// copy's progress aside, which is moved where it is.
  function drawTransfers() {
    const s = snap;
    const shown = single ? listOpen : s.showHistory;
    if (single) transfersBox.style.display = s.active || s.queued || s.notice || s.transfers.length ? '' : 'none';
    const canClear = s.transfers.some(r => !['waiting', 'running'].includes(r.state.kind));
    const nowStrip = JSON.stringify([s.active && { ...s.active, progress: s.active.progress != null }, s.queued, s.notice, s.noticeIsError,
      s.lastFinished && [s.lastFinished.id, s.lastFinished.state], shown, canClear]);
    const stripChanged = nowStrip !== stripKey;
    if (stripChanged) {
      stripKey = nowStrip;
      const toggle = el('button', { title: t('Every copy this window has run'), onclick: () => { if (single) { listOpen = !listOpen; drawTransfers(); } else call('files_transfer', { action: 'history', on: !shown }); } }, icon('chevron', shown ? 'open' : ''));
      toggle.firstChild.style.transform = shown ? 'rotate(90deg)' : '';
      const parts = [toggle, el('span.striplabel', t('Transfers'))];
      // What a copy is, or what the last one came to: cut when the strip is short, whole in its tooltip.
      const what = (cls, text) => el('span.stripwhat', { class: cls, title: text }, text);
      strip.title = s.active ? `${s.active.name} → ${s.active.job.destination}` : '';
      if (s.active) {
        const a = s.active;
        parts.push(stateIcon(a), what('', `${a.name} → ${a.job.destination}`));
        if (a.progress != null) parts.push(...bar(a, 'span.secondary.strippercent'));
        else parts.push(el('div.bar.indeterminate', el('div')));
        parts.push(el('button', { title: t('Stop this copy'), onclick: () => call('files_transfer', { action: 'cancel' }) }, icon('xcircle')));
      } else if (s.notice) {
        parts.push(icon(s.noticeIsError ? 'warning' : 'circlecheck', s.noticeIsError ? 'orange' : ''), what(s.noticeIsError ? 'selectable red' : 'selectable secondary', s.notice));
      } else if (s.lastFinished) {
        parts.push(stateIcon(s.lastFinished), what('secondary', `${s.lastFinished.name} → ${s.lastFinished.job.destination}`));
      }
      const waiting = t('+{n} waiting', { n: s.queued });
      if (s.queued) parts.push(el('span.secondary.stripqueue', { title: waiting }, el('span.queueall', waiting), el('span.queuefew', `+${s.queued}`)),
        el('button', { title: t('Take every waiting copy off the queue'), onclick: () => call('files_transfer', { action: 'cancel-all-waiting' }) }, icon('close')));
      parts.push(el('div.spacer'), el('button', { disabled: !canClear, onclick: () => call('files_transfer', { action: 'clear' }) }, t('Clear')));
      strip.replaceChildren(...parts);
    }
    const nowList = shown ? JSON.stringify([s.transfers.map(r => [r.id, r.state, r.total, r.endedAt, r.canResume, r.progress != null]), s.canRetry]) : null;
    if (nowList !== listKey) {
      listKey = nowList;
      if (shown) {
        const scrolled = list.scrollTop;
        list.style.height = `${single ? Math.min(transferHeight, 120) : transferHeight}px`;
        const rows = [];
        if (!s.transfers.length) rows.push(el('div.empty', t('Nothing has been copied yet.')));
        for (const rec of [...s.transfers].reverse()) {
          const r = el('div.trow', { title: `${sourceTitle(rec.job.from)}:${rec.job.source} → ${sourceTitle(rec.job.to)}:${rec.job.destination}\n${statusText(rec)}` },
            stateIcon(rec), el('span.copyname', rec.name),
            el('span.where', `${sourceTitle(rec.job.from)}:${rec.job.source}  →  ${sourceTitle(rec.job.to)}:${rec.job.destination}`));
          if (rec.state.kind === 'running' && rec.progress != null) r.append(...bar(rec, 'span.status'));
          else r.append(el('span.status', { class: rec.state.kind === 'failed' ? 'err' : '' }, statusText(rec)));
          if (rec.state.kind === 'waiting') r.append(el('button.borderless', { title: t('Take this copy off the queue'), onclick: () => call('files_transfer', { action: 'cancel-waiting', id: rec.id }) }, icon('close')));
          if (s.canRetry.includes(rec.id)) {
            const goOn = rec.canResume && rec.state.kind !== 'skipped';
            r.append(el('button.borderless', { title: goOn ? t('Continue where it stopped') : t('Try Again'), onclick: () => call('files_transfer', { action: 'retry', id: rec.id }) }, icon(goOn ? 'play' : 'refresh')));
          }
          rows.push(r);
        }
        list.replaceChildren(...rows);
        list.scrollTop = scrolled;
        transfersBox.replaceChildren(handle, strip, list);
      } else transfersBox.replaceChildren(strip);
    }
    for (const rec of [s.active, ...s.transfers]) if (rec && rec.progress != null) showProgress(rec.id, rec.progress);
    if (stripChanged) fitStrip();
  }

  /// The question about a taken name, as the snapshot has it: asked once
  /// per question, and taken off the screen when it is no longer the one
  /// asked (answered in another window, its copy taken off the queue).
  /// The answer names its question, so a late one changes nothing. Asked
  /// with the view out of the page too: the queue waits for the answer.
  function syncQuestion(q) {
    if (asking && (!q || asking.id !== q.id)) { asking.stop.abort(); asking = null; }
    if (q && !asking) askReplace(q);
  }

  async function askReplace(q) {
    const mine = asking = { id: q.id, stop: new AbortController() };
    const r = await dialog({ title: t('Replace “{name}”?', { name: q.name }), message: t('{where}:{dir} already has one.', { where: q.toTitle, dir: q.destination }),
      action: t('Replace'), destructive: true, cancel: t('Skip'), extra: q.offerAll ? t('Apply to all') : null, signal: mine.stop.signal });
    if (asking === mine) asking = null;
    if (r.gone) return;
    const answer = r.ok ? (r.extra ? 'replaceAll' : 'replace') : (r.extra ? 'skipAll' : 'skip');
    call('files_transfer', { action: 'answer', id: q.id, answer });
  }

  /// The folder button's popup: the pane's path at the top, to edit and
  /// confirm with Return, and under it the tree of that path, where a
  /// click shows the folder as the pane's root.
  // MARK: render

  /// A snapshot. One older than the one drawn (a call's answer that an
  /// event overtook) is dropped; one that comes while the view is out of
  /// the page is drawn when it is back.
  function render(s) {
    if (snap && s.seq != null && snap.seq != null && s.seq < snap.seq) return;
    snap = s;
    syncQuestion(s.question);
    if (!root.isConnected) { stale = true; return; }
    stale = false;
    draw();
  }

  /// The panes are made with the first snapshot and kept: each is drawn
  /// from its own part of every one after.
  function draw() {
    const s = snap;
    if (!drawn) {
      for (const k of KEYS) panes[k] = makePane(k);
      panesBox.replaceChildren(...KEYS.map(k => panes[k].el));
      root.replaceChildren(panesBox);
      (copiesIn || root).append(transfersBox);
      drawn = true;
    }
    for (const k of KEYS) updatePane(panes[k], s.panes[k]);
    drawTransfers();
  }

  /// A favourite kept or dropped in another window: the stars here say
  /// whether theirs is one.
  window.addEventListener('storage', e => { if (e.key && e.key.startsWith(FAVOURITES)) markStars(); });

  /// The running copy's progress, between snapshots: kept in the one
  /// drawn and moved on its bar.
  listen(`files-progress:${hostKey(host)}`, x => {
    if (!snap) return;
    for (const rec of [snap.active, ...snap.transfers]) if (rec && rec.id === x.id) rec.progress = x.progress;
    if (!root.isConnected) { stale = true; return; }
    if (drawn) drawTransfers();
  });

  /// The webview's own drag events: files dragged in from the desktop
  /// land in the pane under the cursor; a drag of rows begun here (no
  /// paths in the event) lands where the HTML drop would have, on a
  /// pane or on what `dropOutside` names.
  function nativeDrops() {
    const w = window.__TAURI__.webview.getCurrentWebview();
    w.onDragDropEvent(e => {
      // A view out of the page (another host's, kept while the Console
      // shows a host) leaves the drop to the one in it.
      if (!root.isConnected) return;
      const p = e.payload;
      for (const n of document.querySelectorAll('.droptarget')) n.classList.remove('droptarget');
      if (p.type === 'over') {
        const target = targetAt(p.position);
        if (target) target.node.classList.add('droptarget');
      } else if (p.type === 'drop') {
        const target = targetAt(p.position);
        if (!target) return;
        if (p.paths.length) { if (!target.drop) call('files_drop_local', { pane: target.pane, paths: p.paths, onto: target.path }); }
        else {
          const rows = takeDrag();
          if (rows && target.drop) target.drop(rows);
          else if (rows) call('files_drop', { pane: target.pane, dragged: rows, onto: target.path });
        }
      }
    });
  }

  function targetAt(position) {
    const at = dropPoint(position);
    const node = document.elementFromPoint(at.x, at.y);
    if (!node) return null;
    const paneEl = node.closest('.pane');
    if (!paneEl || !paneEl.dataset.pane) return dropOutside ? dropOutside(node) : null;
    // A folder dragged onto the star is kept among the favourites.
    const star = node.closest('button.fav');
    if (star) return { pane: paneEl.dataset.pane, path: null, node: star, drop: rows => keepRows(paneEl.dataset.pane, rows) };
    const tr = node.closest('tr[data-path]');
    return { pane: paneEl.dataset.pane, path: tr ? tr.dataset.path : null, node: tr || paneEl.querySelector('.tree') };
  }

  return { render, nativeDrops, setTransferHeight: h => { transferHeight = h; list.style.height = `${single ? Math.min(h, 120) : h}px`; } };
}
