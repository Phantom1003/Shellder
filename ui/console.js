// A Console window. Three columns, left to right. The left side bar has
// a strip of buttons down its edge and shows one of two panels: Tasks
// (every task of every Console window, its tabs and what they do) and
// Targets (this machine and the hosts of the ssh config, each with its
// status dot, the lock and a + that begins a task there; a click opens
// its card under the row: its CPU, memory, GPUs, disk and address, and
// the directories opened last, each opening into its files); the
// strip's foot opens Settings, the Targets panel's head the Host
// Settings window. In the middle, the task shown: tabs in groups that split like an editor's (and
// come back as they were when the window opens again): terminals (a shell
// when the window opens, more from the + menu, one for every session,
// container or job clicked in a list: xterm.js on the screen pty of an
// `ssh -t host …`), a preview for every file opened from there
// (text, Markdown, a PDF, an image: preview.js) and a diff tab for a file
// or a commit of the Diff panel (diffview.js). The right side bar belongs
// to the host selected, which is the one the tab with the keyboard runs on
// unless a Targets row picked another: its head names that host and has a
// button per panel, Status (what the host is doing — uptime and load,
// CPU, memory, swap, GPUs, disks, the network, the busiest processes, who
// is logged in — read every few seconds through its master or its
// session, each card only while it is on screen), Sessions (tmux and
// screen), Jobs (Slurm and PBS), Containers, Ports and
// Diff (the git tree the tab's directory is in: what changed, staged and
// not, and the commits). The questions ssh asks never show here: they go
// down the controlling terminal, answered from the keychain or the prompt
// window. The window has no title bar of its own: the strip under the
// traffic lights, the tab bars' blank and the right side bar's head are
// where it is dragged by.
import { invoke, listen, startPage, pageReady, t, el, clear, append, icon, steadyThumb, fmtBytes, fmtDuration, fmtFileDate, currentState, watchState, hostColor, statusSummary, isUp, isRunning, failed, dialog, toast, menu, menuAt, closeMenu, popup, closeWindow, setTitle, toggleFullscreen, resizableWidth, LOCAL, hostName, ownHosts, rootOf, isHop, hopReady, hostKey, REAL_DPR, dropPoint, clipboardWrite, clipboardRead, pointAnchor } from './shellder.js';
import * as keys from './keys.js';
import { keepImeInput } from './imeinput.js';
import { xtermTheme, themeIsDark, setThemeFiles, withAlpha, paletteBackground } from './themes.js';
import { createFilesView, folderPicker, typedPath, DRAG, dropRows, TAB } from './filesview.js';
import { createPreview } from './preview.js';
import { createTrail } from './trail.js';
import { taskMark } from './taskmark.js';
import { composer } from './composer.js';
import { newTag, nameOf, taskKey, TASK_KEY, digest, tabsIn } from './tasks.js';
import { createPorts } from './ports.js';
import { createDiffView } from './diffview.js';
import { ranked, used } from './palette.js';
import { handled, statusOf, quieted, grouped, busy, ageOf, parseReport, applyReport, dropLive, dropSeen, REPORT_ANSWER, commandSaid, afterPrompt } from './activity.js';

let host = new URLSearchParams(location.search).get('host');   // the host of the tab with the keyboard: the right side bar's, new tabs'
// The host the window opened on: its layout is kept under it, and a tab
// on another host says which on the tab.
let homeHost = host;
// The quick terminal (windows.rs, `quick=1`): the same page with nothing
// but one group of terminals, no bar, no column, no tab row; its layout
// is not kept, Esc at the prompt and the keyboard going elsewhere hide
// the window, and closing its last tab hides it with a fresh shell.
const quick = new URLSearchParams(location.search).get('quick') === '1';
// On a display with one pixel per point, the WebGL renderer draws its
// glyph atlas at that one pixel: grainy letters, none of the smoothing
// the DOM's text gets. Told the ratio is two, xterm draws its canvases
// and glyphs at twice the size and the browser scales them down, which
// comes out close to the DOM's letters. The real ratio is `REAL_DPR`
// (shellder.js), for what scales a native event's position by it.
if (REAL_DPR < 2) { try { Object.defineProperty(window, 'devicePixelRatio', { get: () => 2, configurable: true }); } catch {} }
// The host shown may be this machine (`LOCAL`): the column reads it, the
// files are its own, the shells run here. Its name in the bar
// and the title, and a file's source on it for a preview.
const hostTitle = () => label(host);
const sourceOf = h => h === LOCAL ? { kind: 'local' } : { kind: 'host', host: h };
const tabsBox = document.getElementById('tabs');
const sideHead = document.getElementById('side-head');
const sideBody = document.getElementById('side-body');
const leftEl = document.getElementById('left');
const leftStrip = document.getElementById('ltabs');
const leftBody = document.getElementById('left-body');
const leftCol = document.querySelector('.lcol');
const termBox = document.getElementById('term');
const sideEl = document.querySelector('.side');
const dark = window.matchMedia('(prefers-color-scheme: dark)');
const INTERVALS = [2, 5, 10, 30];

let interval = (() => { try { return Number(localStorage.getItem('console-interval')) || 5; } catch { return 5; } })();
let sideHidden = (() => { try { return localStorage.getItem('console-side-hidden') === '1'; } catch { return false; } })();

// MARK: readings

// The tabs of the column whose lists come from the readings, and what a
// reading is asked for each: the Ports tab names the VNC servers among
// the host's ports, which come with the sessions. What each list comes
// back as in the reading, and what the Status tab's cards do.
const TAB_LISTS = { sessions: ['sessions'], jobs: ['jobs'], containers: ['containers'], ports: ['ports', 'sessions'] };
const LIST_FIELDS = { sessions: ['tmux', 'screen', 'vnc'], jobs: ['slurm', 'pbs'], containers: ['docker'], ports: ['listeners'] };
const LISTS = Object.keys(LIST_FIELDS);
const CARD_FIELDS = ['cpuTicks', 'cpuPercent', 'memory', 'swap', 'swapFiles', 'disks', 'volumes', 'network', 'gpus', 'processes', 'logins', 'users'];
// Every list is read now and then whatever the column shows, so that a
// tab that is there only when it has something to show comes and goes.
const LISTS_EVERY = 60000;
// What a card of the Targets panel shows of its host, read while it is on
// screen whatever cards the Status panel shows: the CPU, the memory, the
// GPUs, the disks and the addresses.
const COMPACT_PARTS = ['cpu', 'memory', 'gpu', 'disks', 'network'];
const COMPACT_FIELDS = ['cpuTicks', 'cpuPercent', 'memory', 'swap', 'swapFiles', 'disks', 'volumes', 'network'];

/// The column is on screen: not folded away, and in immersive mode out
/// for the keyboard's visit; `showing(key)`, with that panel open in it.
const columnOn = () => !quick && !sideHidden && (!immersive || sideVisit);
const openSide = () => PANELS.includes(side) ? side : 'status';
const showing = key => columnOn() && openSide() === key;

// MARK: what the panels are drawn with

const pct = frac => Math.max(0, Math.min(100, frac * 100));
const level = frac => frac >= 0.9 ? 'red' : frac >= 0.7 ? 'orange' : '';
const bar = frac => el('div.bar', el('div', { class: level(frac), style: `width:${pct(frac).toFixed(1)}%` }));
const gauge = (label, frac, text, ...acts) => el('div.gauge', el('div.row', el('span.k', label), el('span.v', text), acts), bar(frac));
// Memory, swap and a GPU's memory are in binary units (GiB), disks and
// traffic in decimal ones (GB), each as its own tools count it.
const ofTotal = (g, binary = false) => t('{used} of {total}', { used: fmtBytes(g.used, binary), total: fmtBytes(g.total, binary) });
const card = (title, ...rows) => el('div', el('div.card-title', title), el('div.card', rows.map(r => el('div.crow', r))));

// The process table's order: a column and a direction, kept on this
// machine; a click on a heading sorts by it, a second one the other way.
let procSort = (() => { try { return JSON.parse(localStorage.getItem('console-proc-sort')) || { key: 'cpu', up: false }; } catch { return { key: 'cpu', up: false }; } })();

// The card shows the busiest processes, or (the button in its title)
// the process tree of the window's active tab: the panes of its tmux
// session, its screen session, its container, or for a plain shell (and
// anything else) the ssh logins of this account. The choice is kept on
// this machine; the tree is read with every reading instead of the
// busiest, and again when another tab is selected.
let procTree = (() => { try { return localStorage.getItem('console-proc-tree') === '1'; } catch { return false; } })();

function shellWord(s) { return `'${s.replace(/'/g, "'\\''")}'`; }

/// The terminal tab this is open in, if any.
const tabOf = (kind, name, h = host) => terms.find(x => x.kind === kind && x.name === name && x.host === h && !x.ended);

/// A shell on the host in `path`, in a tab of its own: a row's terminal
/// button; in the task shown.
function shellAt(path, h = host) {
  openTab('shell', path, null, false, { host: h });
}

/// `path` open in the Files panel, in the part that is `h`'s; whether it
/// is.
async function showInFiles(path, h = host) {
  if (quick) return false;
  showPart('files', h);
  const f = filesPanelOf(h);
  try {
    await f.ready;
    await invoke('files_set_root', { host: h, pane: TAB, path });
    return true;
  } catch (e) { toast(String(e), true); return false; }
}

/// A row's small button. A click on it is not the row's (which would
/// open the session), nor is a double click.
const act = (title, name, run) => el('button.act', { title, onclick: e => { e.stopPropagation(); run(e.currentTarget); }, ondblclick: e => e.stopPropagation() }, icon(name));

// MARK: a host's readings and panels

// What the right side bar reads of a host and draws from it, a host a
// closure (`watchFor`, kept in `watches`): its readings, the Status
// panel's cards, the rows of its sessions, jobs and containers, and its
// ports. `host` in there is that host, whichever one is selected.
function watchFor(host) {
  let snap = null;        // the last reading
  let prevTicks = null;   // the CPU ticks of the one before: the difference is the percentage
  let cpuPercent = null;
  let prevNet = {};       // an interface's counters at the reading before, by name
  let netRates = {};      // bytes per second since then, by name
  let error = null;       // why the last reading failed; polling stops until "Try again", or until the host's master comes back
  let readings = 0;       // the readings numbered as they start
  let underway = 0;       // the one under way, 0 when none: a fresh start forgets it (a read stuck on a dead mount), and its answer is then nobody's
  let readAgain = false;  // another was asked for while one was under way: it is taken once that one is in
  let listsAt = 0;        // when the tabs' lists were last read all together (0: not yet on this host)
  let timer = null;

  /// A reading of what the column shows: the Status tab's cards while it
  /// is on screen (and the process tree instead of the busiest, when that
  /// is what the card shows), the list of the tab open, and every list on
  /// the first reading of a host and once a minute after it, whatever is
  /// shown; a list not read keeps the reading before's, as the cards do
  /// while the Status tab is not shown. A tick with nothing of that due
  /// reads nothing. One reading at a time: another asked for meanwhile
  /// (after an action, a card switched on, a tab selected for the tree) is
  /// taken once it is in.
  async function poll() {
    if (document.hidden || quick) return;
    if (underway) { readAgain = true; return; }
    const status = watched('status', host);
    const compact = (targetsOn() && (host === hostNow() || host === cardOpen)) || (showing('status') && !status && shownIn('status').includes(host));
    const all = Date.now() - listsAt >= LISTS_EVERY;
    const parts = new Set(all ? LISTS : onScreen(host) ? TAB_LISTS[openSide()] || [] : []);
    if (status) for (const p of shownParts()) if (!(procTree && p === 'processes')) parts.add(p);
    if (compact) for (const p of COMPACT_PARTS) parts.add(p);
    if (!status && !parts.size) return;
    const run = underway = ++readings;
    readAgain = false;
    const h = host;
    // The reading is nobody's when a fresh one started meanwhile (a host
    // switch, "Try again"); one of a host the window no longer shows makes
    // way for the new host's.
    const gone = () => underway !== run || host !== h;
    const away = () => { if (underway === run) { underway = 0; poll(); } };
    try {
      const s = await invoke('console_snapshot', { host: h, parts: [...parts] });
      if (gone()) return away();
      // A monitor that reads every list says nothing of which it read.
      const read = s.readParts || LISTS;
      if (snap) for (const k of LISTS) if (!read.includes(k)) for (const f of LIST_FIELDS[k]) s[f] = snap[f];
      if (status || compact) {
        const at = Date.now() / 1000;
        if (s.cpuTicks && prevTicks) {
          const dt = s.cpuTicks.total - prevTicks.total;
          if (dt > 0) cpuPercent = (s.cpuTicks.busy - prevTicks.busy) / dt * 100;
        } else if (s.cpuPercent !== null) cpuPercent = s.cpuPercent;
        if (s.cpuTicks) prevTicks = s.cpuTicks;
        // An interface's rate: the bytes since the reading before, over the
        // time between the two.
        const rates = {};
        for (const i of s.network) {
          if (i.received === null) continue;
          const p = prevNet[i.name];
          if (p && at > p.at) rates[i.name] = { down: Math.max(0, (i.received - p.received) / (at - p.at)), up: Math.max(0, (i.sent - p.sent) / (at - p.at)) };
          prevNet[i.name] = { received: i.received, sent: i.sent, at };
        }
        netRates = rates;
        if (!status && snap) for (const f of CARD_FIELDS) if (!COMPACT_FIELDS.includes(f)) s[f] = snap[f];
      } else if (snap) for (const f of CARD_FIELDS) s[f] = snap[f];
      snap = s;
      error = null;
      if (all) listsAt = Date.now();
      nameFresh();
      if (status && procTree && shows('processes')) {
        const got = await readTree();
        if (gone()) return away();
        tree = got;
      }
    } catch (e) {
      if (gone()) return away();
      error = String(e);
      stop();
    }
    underway = 0;
    procPending = false;
    const again = readAgain && !error;
    readAgain = false;
    if (!error && watched('sessions', host)) readKept(host);
    if (watched('ports', host)) { const drawn = await ports.refresh(); if (!drawn) renderSide(); }
    else renderSide();
    renderLeft();
    if (again) poll();
  }

  function start() { stop(); poll(); timer = setInterval(poll, interval * 1000); }
  function stop() { clearInterval(timer); timer = null; }

  /// Reading afresh, whatever reading is under way, and after an error.
  function restart() { underway = 0; readAgain = false; error = null; listsAt = 0; start(); }

  /// After a failed reading the host is read again by itself once its
  /// master comes back up (the state says so), not only on "Try again".
  const masterUp = s => { const st = s && s.statuses && s.statuses[host]; return host !== LOCAL && !!(st && isUp(st.state)); };
  let wasUp = null;
  function watchMaster(s) {
    const up = masterUp(s);
    if (up && wasUp === false && error && !quick) { restart(); renderSide(); }
    wasUp = up;
  }

  function headCard() {
    const running = [];
    if (snap.uptime !== null) running.push(t('up {d}', { d: fmtDuration(snap.uptime) }));
    if (snap.load) running.push(t('load {a} {b} {c}', { a: snap.load[0].toFixed(2), b: snap.load[1].toFixed(2), c: snap.load[2].toFixed(2) }));
    const who = [];
    if (snap.cpus !== null) who.push(t('{n} cores', { n: snap.cpus }));
    if (snap.users !== null) who.push(t('{n} logged in', { n: snap.users }));
    return el('div.card', el('div.crow.head',
      // The name it has for itself, where that is not the one on the head.
      snap.hostname && snap.hostname !== host ? el('div.name', snap.hostname) : null,
      el('div.caption', [snap.os, snap.kernel !== snap.os ? snap.kernel : null].filter(Boolean).join(' · ')),
      running.length ? el('div.caption', running.join(' · ')) : null,
      who.length ? el('div.caption', who.join(' · ')) : null));
  }

  // Which cards the tab shows, kept per host on this machine: a card
  // switched off is not read either, which spares the host its commands
  // (`top`'s second on macOS, `nvidia-smi`, a `df` that waits on a dead
  // network mount, `ps` and its sort).
  const PARTS = [
    { key: 'cpu', title: () => t('CPU') },
    { key: 'memory', title: () => t('Memory and swap') },
    { key: 'gpu', title: () => t('GPUs') },
    { key: 'disks', title: () => t('Disks') },
    { key: 'network', title: () => t('Network') },
    { key: 'processes', title: () => t('Processes') },
    { key: 'logins', title: () => t('Logged in') }];
  const partsKey = () => `console-parts-${host}`;
  function shownParts() {
    try { const v = localStorage.getItem(partsKey()); if (v !== null) return new Set(JSON.parse(v)); } catch {}
    return new Set(PARTS.map(p => p.key));
  }
  const shows = key => shownParts().has(key);
  function togglePart(key) {
    const set = shownParts();
    if (set.has(key)) set.delete(key); else set.add(key);
    try { localStorage.setItem(partsKey(), JSON.stringify([...set])); } catch {}
    if (!set.has('cpu')) { prevTicks = null; cpuPercent = null; }
    if (!set.has('network')) { prevNet = {}; netRates = {}; }
    if (!error) poll();
  }

  /// The menu of cards: a check on each that is read; a click toggles it
  /// and the menu stays, for the next.
  function partsMenu(anchor) {
    const m = el('div.menu.checks');
    for (const p of PARTS) {
      const item = el('div.item', { onclick: () => { togglePart(p.key); item.firstChild.replaceChildren(...(shows(p.key) ? [icon('check')] : [])); renderSide(); } },
        el('span.check', shows(p.key) ? icon('check') : null), p.title());
      m.append(item);
    }
    popup(anchor, m);
  }

  function usageCard() {
    const rows = [];
    if (shows('cpu')) rows.push(gauge(t('CPU'), cpuPercent === null ? 0 : cpuPercent / 100, cpuPercent === null ? '—' : `${cpuPercent.toFixed(0)}%`));
    if (shows('memory')) {
      if (snap.memory) rows.push(gauge(t('Memory'), snap.memory.used / snap.memory.total, ofTotal(snap.memory, true)));
      rows.push(...swapRows());
    }
    const title = el('div.card-title', t('Usage'), el('div.spacer'),
      el('button.act', { title: t('Which cards are shown, and read'), onclick: e => partsMenu(e.currentTarget) }, icon('eye')));
    return el('div', title, rows.length ? el('div.card', rows.map(r => el('div.crow', r))) : null);
  }

  /// The Swap gauge, with a button that adds a swap file where the host
  /// takes one (Linux: `/proc/swaps` is there), and under it the files the
  /// Console added, each with a button that removes it.
  function swapRows() {
    const rows = [];
    const files = snap.swapFiles;
    const add = files !== null ? act(t('Add a swap file until the next boot…'), 'plus', () => swapDialog()) : null;
    if (snap.swap) rows.push(gauge(t('Swap'), snap.swap.used / snap.swap.total, ofTotal(snap.swap, true), add));
    else if (add) rows.push(el('div.gauge', el('div.row', el('span.k', t('Swap')), el('span.v', t('none')), add)));
    for (const f of (files || []).filter(f => f.temporary)) {
      rows.push(el('div.gauge', el('div.row', el('span.caption.k', { title: f.path }, f.path), el('span.caption.v', t('{size}, until the next boot', { size: fmtBytes(f.size, true) })),
        act(t('Switch this swap file off and remove it'), 'trash', () => removeSwap(f)))));
    }
    return rows;
  }

  /// Remove a swap file the Console added, after asking: what is in it
  /// goes back into memory first.
  async function removeSwap(f) {
    const h = host;
    const r = await dialog({ title: t('Remove the swap file {path}?', { path: f.path }),
      message: t('What is in it ({size}) goes back into memory, then the file is deleted.', { size: fmtBytes(f.size, true) }),
      action: t('Remove'), destructive: true });
    if (r.ok) swapAction(h, 'remove', f.path, 0);
  }

  /// Ask for a swap file: its size and where it goes. The name offered is
  /// the first of `/shellder.swap`, `/shellder.swap2`, … that is
  /// not on as swap already (the host numbers it again if the file is
  /// there all the same).
  async function swapDialog() {
    const h = host;
    const taken = new Set((snap.swapFiles || []).map(f => f.path));
    let free = `/${SWAP_MARK}.swap`;
    for (let n = 2; taken.has(free); n++) free = `/${SWAP_MARK}.swap${n}`;
    const gib = v => Number(v.replace(',', '.'));
    const r = await dialog({ title: t('Add swap on {host}', { host: hostName(h) }),
      message: t('A swap file, made and switched on now, gone at the next boot (nothing is written to fstab). Its name carries “{mark}”, which is how the Status tab tells it from the host\'s own swap and offers to remove it. The host wants root for it: through sudo, or a password it asks you for.', { mark: SWAP_MARK }),
      fields: [{ name: 'size', label: `${t('Size')} (GiB)`, value: '4' }, { name: 'path', label: t('File'), value: free }],
      action: t('Add'),
      validate: ({ size, path }) => {
        if (!(gib(size) > 0) || gib(size) > 1024) return t('The size is a number of GiB, up to 1024.');
        if (!path.startsWith('/') || !/^[A-Za-z0-9\/_.+-]+$/.test(path) || path.includes('..') || !path.split('/').pop().includes(SWAP_MARK)) return t('An absolute path with plain characters, its name carrying “{mark}”.', { mark: SWAP_MARK });
        return null;
      } });
    if (r.ok) swapAction(h, 'add', r.values.path, Math.round(gib(r.values.size) * 1024));
  }

  const SWAP_MARK = 'shellder';

  /// Add or remove a swap file on the host, the way a disk action goes:
  /// at once where the account may, after a password where the host wants
  /// one (`diskAction`).
  async function swapAction(h, action, path, size) {
    try {
      const r = await invoke('console_swap', { host: h, action, path, size });
      if (r.cancelled) return;
      toast(r.said.split('\n')[0] || (action === 'add' ? t('{path} added as swap', { path }) : t('{path} removed', { path })));
    } catch (e) { toast(String(e), true); }
    poll();
  }

  function gpuCard() {
    if (!shows('gpu') || !snap.gpus.length) return null;
    return card(t('GPUs'), ...snap.gpus.map(g => el('div.gauges',
      el('div.caption', `${g.index} · ${g.name}`),
      gauge(t('Load'), (g.utilization ?? 0) / 100, g.utilization === null ? '—' : `${g.utilization.toFixed(0)}%`),
      g.memory ? gauge(t('Memory'), g.memory.used / g.memory.total, ofTotal(g.memory, true)) : null)));
  }

  /// Mount or unmount a volume, or eject a drive, on the host; the host's
  /// own words (where udisks put it) or `said` in a toast, and a reading
  /// right after. A host that wants a password for it (udisks asks polkit,
  /// which over ssh has nobody to ask; sudo) is run again on a terminal of
  /// the app's, where its question is answered from the vault or in the
  /// prompt window, like ssh's own; a question cancelled there ends it,
  /// with nothing to say.
  async function diskAction(action, device, said) {
    try {
      const r = await invoke('console_disk', { host, action, device });
      if (r.cancelled) return;
      toast(r.said.split('\n')[0] || said);
    } catch (e) { toast(String(e), true); }
    poll();
  }

  /// The buttons of a volume on a removable drive: mount or unmount it,
  /// and eject the drive it is on.
  function diskButtons(device, drive, mounted) {
    const out = [mounted
      ? act(t('Unmount {device}', { device }), 'unplug', () => diskAction('unmount', device, t('{device} unmounted', { device })))
      : act(t('Mount {device}', { device }), 'plug', () => diskAction('mount', device, t('{device} mounted', { device })))];
    if (drive) out.push(act(t('Eject {drive}: unmount everything on it and power it off', { drive }), 'eject', () => diskAction('eject', drive, t('{drive} ejected', { drive }))));
    return out;
  }

  function diskCard() {
    if (!shows('disks') || (!snap.disks.length && !snap.volumes.length)) return null;
    // A double click on a mounted disk opens it in the Files panel.
    const rows = snap.disks.map(d => el('div.gauge', { title: t('Double click: show its files'), ondblclick: () => showInFiles(d.mount, host) },
      el('div.row', el('span.k', d.mount), el('span.v', t('{free} free', { free: fmtBytes(d.total - d.used) })), d.removable ? diskButtons(d.filesystem, d.drive, true) : null),
      bar(d.used / d.total),
      el('div.row', el('span.caption.k', d.filesystem), el('span.caption.v', ofTotal(d)))));
    // Volumes on removable drives that are not mounted: a mount button, no bar.
    for (const v of snap.volumes) rows.push(el('div.gauge',
      el('div.row', el('span.k', v.label || v.device), el('span.v', t('not mounted')), diskButtons(v.device, v.drive, false)),
      el('div.row', el('span.caption.k', [v.device, v.fstype].filter(Boolean).join(' · ')), el('span.caption.v', fmtBytes(v.size)))));
    return card(t('Disks'), ...rows);
  }

  /// The interfaces with an address: what comes in and goes out per
  /// second since the reading before (nothing to say at the first), and
  /// the addresses under the name.
  function networkCard() {
    if (!shows('network') || !snap.network.length) return null;
    const rate = r => fmtBytes(r) + '/s';
    return card(t('Network'), ...snap.network.map(i => {
      const r = netRates[i.name];
      const text = i.received === null ? t('no counters') : r ? `↓ ${rate(r.down)} · ↑ ${rate(r.up)}` : '—';
      return el('div.gauge', { title: i.received === null ? '' : t('{down} received, {up} sent since boot', { down: fmtBytes(i.received), up: fmtBytes(i.sent) }) },
        el('div.row', el('span.k', i.name), el('span.v', text)),
        i.addresses.length ? el('div.row', el('span.caption.k.selectable', i.addresses.join(' · '))) : null);
    }));
  }

  // What a click on a process offers.
  const SIGNALS = [
    { name: 'TERM', title: () => t('Terminate (SIGTERM)'), what: () => t('Asks it to end, with the chance to clean up.'), destructive: true },
    { name: 'KILL', title: () => t('Kill (SIGKILL)'), what: () => t('Ends it at once, with no chance to save anything.'), destructive: true },
    { name: 'INT', title: () => t('Interrupt (SIGINT)'), what: () => t('What ⌃C does in its terminal.') },
    { name: 'HUP', title: () => t('Hang up (SIGHUP)'), what: () => t('What closing its terminal does; a daemon reads its configuration again.') },
    { name: 'STOP', title: () => t('Stop (SIGSTOP)'), what: () => t('Pauses it until SIGCONT; it cannot refuse.') },
    { name: 'CONT', title: () => t('Continue (SIGCONT)'), what: () => t('Goes on after a SIGSTOP.') }];
  function sortProcesses(key) {
    procSort = procSort.key === key ? { key, up: !procSort.up } : { key, up: key === 'user' || key === 'command' || key === 'pid' };
    try { localStorage.setItem('console-proc-sort', JSON.stringify(procSort)); } catch {}
    renderSide();
  }

  function sortedProcesses() {
    const { key, up } = procSort;
    const cmp = (a, b) => typeof a[key] === 'number' ? a[key] - b[key] : String(a[key]).localeCompare(String(b[key]));
    return [...snap.processes].sort((a, b) => (up ? 1 : -1) * cmp(a, b) || a.pid - b.pid);
  }

  /// Send a signal to a process of `h`, after asking: as this account, or
  /// through sudo for another user's, the password answered as for a disk
  /// action (`diskAction`). The host is the one the process was read on,
  /// whatever the window shows by the time the question is answered.
  async function signalProcess(h, p, sig) {
    const r = await dialog({ title: t('Send {signal} to {command} ({pid})?', { signal: 'SIG' + sig.name, command: p.command, pid: p.pid }), message: sig.what(), action: t('Send'), destructive: sig.destructive });
    if (!r.ok) return;
    try {
      const out = await invoke('console_signal', { host: h, pid: p.pid, signal: sig.name });
      if (out.cancelled) return;
      toast(t('{signal} sent to {command} ({pid})', { signal: 'SIG' + sig.name, command: p.command, pid: p.pid }));
    } catch (e) { toast(String(e), true); }
    setTimeout(poll, 500);
  }

  function signalMenu(e, p, h) {
    e.preventDefault();
    menuAt(e.clientX, e.clientY, SIGNALS.map(s => ({ title: s.title(), run: () => signalProcess(h, p, s) })));
  }

  /// A click on a cell of the process table copies what the cell holds,
  /// whole: the command line that the column cuts short, not the row.
  /// (`data-copy` is the cell's value; the right button is the signals'.)
  async function copyCell(e) {
    const td = e.target.closest('td');
    if (!td || td.dataset.copy === undefined) return;
    const text = td.dataset.copy;
    try {
      await clipboardWrite(text);
      toast(t('Copied: {text}', { text: text.length > 60 ? text.slice(0, 60) + '…' : text }));
    } catch (err) { toast(String(err), true); }
  }
  const PROC_TIP = () => t('Click: copy the cell. Right click: send it a signal');

  let tree = null;          // the last tree read: {host, kind, name, rows, error}
  let procPending = false;  // the view was just switched: the reading that shows it is on its way
  const TREE_KINDS = ['tmux', 'screen', 'docker', 'podman'];

  /// What the tree is rooted at: the session of the host's tab (`tabOn`)
  /// where it has one, the ssh logins of this account otherwise.
  function treeWanted() {
    const x = tabOn(host);
    const kind = x && x.term && TREE_KINDS.includes(x.kind) ? x.kind : 'logins';
    return { host, kind, name: kind === 'logins' ? '' : x.name };
  }

  async function readTree() {
    const w = treeWanted();
    try { return { ...w, rows: (await invoke('console_tree', w)).rows, error: null }; } catch (e) { return { ...w, rows: [], error: String(e) }; }
  }

  function toggleProcTree() {
    procTree = !procTree;
    try { localStorage.setItem('console-proc-tree', procTree ? '1' : '0'); } catch {}
    tree = null;
    procPending = true;
    renderSide();
    poll();
  }

  function processCard() {
    if (!shows('processes')) return null;
    const toggle = el('button.act', { title: procTree ? t('Show the busiest processes') : t('Show the process tree of the active tab: its tmux or screen session, its container, or the ssh logins of this account'), onclick: toggleProcTree },
      icon(procTree ? 'list' : 'tree'));
    // The headings sort the busiest; a tree keeps its order, and has no
    // user column (`treeCmd` says where a process is another user's).
    const th = (key, label, cls) => procTree ? el('th', { class: cls }, label)
      : el('th', { class: cls + (procSort.key === key ? ' sorted' : ''), title: t('Sort by this column'), onclick: () => sortProcesses(key) },
        label, procSort.key === key ? el('span.dir', procSort.up ? ' ▲' : ' ▼') : null);
    const head = el('tr', th('pid', t('PID'), 'pid'), procTree ? null : th('user', t('User'), 'user'), th('cpu', t('CPU %'), 'num'), th('memory', t('Mem %'), 'num'), th('command', t('Cmd'), 'cmd'));
    const table = rows => el('div.crow.procsrow', el('table.procs', head, rows));
    // A cell shows `text` (or `shown`, the text with its decorations) and copies `text`.
    const cell = (spec, text, attrs = {}, shown = null) => el(spec, { dataset: { copy: text }, ...attrs }, shown ?? text);
    const reading = el('div.crow', el('div.caption', t('Reading…')));
    if (!procTree) {
      if (!snap.processes.length && !procPending) return null;
      const h = host;
      const rows = sortedProcesses().map(p => el('tr.proc', { title: PROC_TIP(), onclick: copyCell, oncontextmenu: e => signalMenu(e, p, h) },
        cell('td.num', String(p.pid)), cell('td', p.user), cell('td.num', p.cpu.toFixed(1)), cell('td.num', p.memory.toFixed(1)), cell('td.cmd', p.command, { title: p.command })));
      return el('div', el('div.card-title', t('Processes'), el('div.spacer'), toggle), el('div.card', snap.processes.length ? table(rows) : reading));
    }
    // What the tree is rooted at is the title's tooltip.
    const w = tree || treeWanted();
    const what = w.kind === 'logins' ? t('the ssh logins of this account') : `${w.kind}: ${w.name}`;
    const num = v => v === null ? '—' : v.toFixed(1);
    let body;
    if (!tree) body = reading;
    else if (tree.error) body = el('div.crow', el('div.red.selectable', tree.error));
    else if (!tree.rows.length) body = el('div.crow', el('div.caption', t('Nothing found: the session is gone, or its processes are not in the process list of this host.')));
    else {
      const users = new Map(tree.rows.map(p => [p.pid, p.user]));
      body = table(tree.rows.map(p => el('tr.proc', { title: [p.args, [p.user, p.tty ? t('on {tty}', { tty: p.tty }) : null].filter(Boolean).join(' · '), PROC_TIP()].join('\n'), onclick: copyCell, oncontextmenu: e => signalMenu(e, p, tree.host) },
        cell('td.num', String(p.pid)), cell('td.num', num(p.cpu)), cell('td.num', num(p.memory)), cell('td.cmd', p.args, {}, treeCmd(p, users)))));
    }
    return el('div', el('div.card-title', { title: what }, t('Process tree'), el('div.spacer'), toggle),
      el('div.card', body));
  }

  /// What a tree's command cell shows, stepped in under its parent: the
  /// program by its name rather than its directory (`/usr/bin/zsh -l` is
  /// `zsh -l`), after the user it runs as where that is not its parent's
  /// (a sudo, a setuid program). The cell copies the command line whole.
  function treeCmd(p, users) {
    const args = p.args.startsWith('/') ? p.args.replace(/^\S*\//, '') : p.args;
    const other = users.has(p.ppid) && users.get(p.ppid) !== p.user;
    return [el('span.indent', { style: `margin-left:${p.depth * 10}px` }, p.depth ? '└ ' : ''),
      other ? el('span.who', p.user) : null, args];
  }

  // One line a login, as small as the processes': the columns as wide as
  // what they hold, where it came from taking the rest.
  function loginCard() {
    if (!shows('logins') || !snap.logins.length) return null;
    const rows = snap.logins.map(l => el('tr',
      el('td', l.user), el('td', l.tty), el('td', l.since), el('td.from', { title: l.from || null }, l.from || '')));
    return el('div', el('div.card-title', t('Logged in')), el('div.card', el('div.crow.procsrow', el('table.procs.logins', rows))));
  }

  function renderStatus(into) {
    const body = el('div.stats');
    if (error) {
      body.append(el('div', el('div.card-title', t('Could not read {host}', { host: hostName(host) })), el('div.card', el('div.crow',
        el('div.red.selectable', error),
        el('div', { style: 'margin-top:8px' }, el('button', { onclick: () => { restart(); renderSide(); } }, t('Try again')))))));
    } else if (!snap) {
      body.append(el('div.caption', t('Reading {host}…', { host: hostName(host) })));
    } else {
      append(body, [headCard(), usageCard(), gpuCard(), diskCard(), networkCard(), processCard(), loginCard()]);
    }
    into.append(body);
  }

  // MARK: the session rows

  /// The buttons of a row that has directories (a session's, a job's, the
  /// host side of a container's bind mounts): show one in the Files tab,
  /// open a shell in it. Several make a menu of them.
  function dirActs(paths) {
    if (!paths.length) return [];
    const pick = (anchor, run) => paths.length === 1 ? run(paths[0]) : menu(anchor, paths.map(p => ({ title: p, run: () => run(p) })));
    return [act(t('Show its files'), 'folder', anchor => pick(anchor, p => showInFiles(p, host))),
      act(t('A shell in this directory'), 'terminal', anchor => pick(anchor, p => shellAt(p, host)))];
  }

  /// A row that opens something in a terminal tab when clicked (or brings
  /// up the tab it is already open in). `shown` is the name on the row when
  /// it is not the id; `rename` a function that asks for another name;
  /// `paths` the directories it is in (`dirActs`). With `look` (a tmux or screen session,
  /// which a hang-up only detaches) a click attaches it in the temporary
  /// tab and a double click keeps the tab, the way the Files tab shows a
  /// file (`openSession`).
  function row(kind, id, command, title, caption, { shown, rename, end, paths = [], extra, look } = {}) {
    const open = tabOf(kind, id, host);
    return el('div.session', { class: open ? 'current' : '', title: open ? t('Show its tab') : title,
      onclick: () => look ? openSession(kind, id, command, false, host) : open ? select(open) : openTab(kind, id, command, false, { host }),
      ondblclick: look ? () => openSession(kind, id, command, true, host) : null },
      icon(open ? 'play' : 'terminal', open ? 'accent' : ''),
      el('div.text',
        el('div.row', el('span.name', shown ?? id), el('div.spacer'),
          dirActs(paths),
          rename ? act(t('Rename this session'), 'pencil', rename) : null,
          end ? act(t('End this session and everything in it'), 'xcircle', end) : null),
        caption ? el('div.caption', caption) : null,
        paths.map(p => el('div.path', { title: p }, p)),
        extra));
  }

  /// A row for something that cannot be entered (a job still queued); its
  /// directories still are.
  function inertRow(name, caption, title, paths = []) {
    return el('div.session.inert', { title }, icon('clock'),
      el('div.text', el('div.row', el('span.name', name), el('div.spacer'), dirActs(paths)), el('div.caption', caption), paths.map(p => el('div.path', { title: p }, p))));
  }

  // A session's actions act on the host it was listed on, whatever the
  // window shows by the time the question is answered.
  async function rename(kind, id, current, after) {
    const h = host;
    const r = await dialog({ title: t('Rename session'), preset: current, input: true, action: t('Rename') });
    if (!r.ok || r.value === current) return;
    try {
      await invoke('console_rename', { host: h, kind, id, name: r.value });
      const open = tabOf(kind, id, h);
      if (open) { open.name = after(r.value); renderTerms(); }
      poll();
    } catch (e) { toast(String(e), true); }
  }

  async function endSession(kind, id, name) {
    const h = host;
    const r = await dialog({ title: t('End the {kind} session “{name}”?', { kind, name }), message: t('Everything running in it ends with it.'), action: t('End'), destructive: true });
    if (!r.ok) return;
    try { await invoke('console_kill', { host: h, kind, id }); poll(); } catch (e) { toast(String(e), true); }
  }

  function tmuxRow(s) {
    const facts = ['tmux', s.windows.length === 1 ? t('1 window') : t('{n} windows', { n: s.windows.length }), s.attached ? t('{n} attached', { n: s.attached }) : null,
      s.activity ? t('active {when}', { when: fmtFileDate(s.activity) }) : null].filter(Boolean).join(' · ');
    const windows = el('div.windows', s.windows.map(w => el('span.win', { class: w.active ? 'active' : '', title: [w.path, w.panes > 1 ? t('{n} panes', { n: w.panes }) : null].filter(Boolean).join(' · ') }, `${w.index}:${w.name}${w.command && w.command !== w.name ? ' (' + w.command + ')' : ''}`)));
    return row('tmux', s.name, `tmux attach-session -t ${shellWord('=' + s.name)}`, t('Open this session in a tab: a click for a look, a double click keeps the tab'), facts,
      { paths: s.path ? [s.path] : [], extra: windows, look: true, rename: () => rename('tmux', s.name, s.name, v => v), end: () => endSession('tmux', s.name, s.name) });
  }

  function screenRow(s) {
    return row('screen', s.id, `screen -x ${shellWord(s.id)}`, t('Open this session in a tab: a click for a look, a double click keeps the tab'), ['screen', t('pid {pid}', { pid: s.pid }), s.attached ? t('attached') : t('detached')].join(' · '),
      { shown: s.name, paths: s.path ? [s.path] : [], look: true, rename: () => rename('screen', s.id, s.name, v => `${s.pid}.${v}`), end: () => endSession('screen', s.id, s.name) });
  }

  function containerRow(c) {
    const tool = snap.docker.tool;
    const shell = shellWord('command -v bash >/dev/null 2>&1 && exec bash || exec sh');
    return row(tool, c.name, `${tool} exec -it ${shellWord(c.name)} sh -c ${shell}`, t('Open a shell in this container ({tool} exec)', { tool }), [c.image, c.status, c.ports].filter(Boolean).join(' · '), { paths: c.mounts });
  }

  const nodesText = n => n ? (n === 1 ? t('1 node') : t('{n} nodes', { n })) : null;

  function slurmRow(j) {
    const facts = ['Slurm', j.state, j.time !== '0:00' ? j.time : null, nodesText(j.nodes), j.reason, j.partition].filter(Boolean).join(' · ');
    const paths = j.path ? [j.path] : [];
    if (j.state !== 'RUNNING') return inertRow(`${j.id} ${j.name}`, facts, t('Only a running job can be entered'), paths);
    return row('slurm', j.id, `srun --jobid=${shellWord(j.id)} --overlap --pty bash`, t('Open a shell on the nodes of this job (srun --jobid --overlap --pty)'), facts, { shown: `${j.id} ${j.name}`, paths });
  }

  function pbsRow(j) {
    const facts = ['PBS', j.state, j.time, nodesText(j.nodes), j.node, j.queue].filter(Boolean).join(' · ');
    const paths = j.path ? [j.path] : [];
    if (j.state !== 'R' || !j.node) return inertRow(`${j.id} ${j.name}`, facts, t('Only a running job can be entered'), paths);
    return row('pbs', j.id, `ssh -t ${shellWord(j.node)}`, t('Open a shell on the first node of this job (ssh from the login node)'), facts, { shown: `${j.id} ${j.name}`, paths });
  }

  // MARK: the Ports tab

  // The forwards and the host's ports (ports.js), with what the readings
  // say listens on the host.
  const makePorts = () => createPorts(host, { listeners: () => snap ? snap.listeners : [], vncServers: () => snap ? snap.vnc : [], onChange: () => { if (watched('ports', host)) renderSide(true); } });
  let ports = makePorts();

  /// The sheet a new tmux or screen session is made with: its name (or
  /// none, and the tool numbers it), the directory it starts in and a
  /// command to run in it instead of the shell, which the session ends
  /// with.
  async function newSession(kind) {
    const h = host;
    const r = await composer({ title: t('New {kind} session', { kind }), action: t('Open'), mark: () => icon('terminal'), name: { value: '', hint: () => t('New {kind} session', { kind }) },
      hosts: [hostFace(h)], host: h, dir: '~', folders, command: true,
      check: async v => ({ ...v, dir: await dirTyped(h, v.dir, true) }) });
    if (!r) { focusTab(); return; }
    const { name, dir, cmd } = r;
    // tmux takes the directory and the command as options of its own;
    // screen starts where the shell is and runs the command in place of
    // it, so the directory is a `cd` before it and the command goes
    // through `sh -c`, one word to screen.
    const make = (flags, tool) => tool === 'tmux'
      ? ['tmux new-session', flags, dir ? `-c ${shellPath(dir)}` : '', cmd ? shellWord(cmd) : ''].filter(Boolean).join(' ')
      : [dir ? `cd ${shellPath(dir)} &&` : '', 'screen', flags, cmd ? `sh -c ${shellWord(cmd)}` : ''].filter(Boolean).join(' ');
    const command = make(name ? `-${kind === 'tmux' ? 's' : 'S'} ${shellWord(name)}` : '', kind);
    // Brought back, the session is attached, or made again when it is gone;
    // one that named itself cannot be found again.
    const again = !name ? null : make(kind === 'tmux' ? `-A -s ${shellWord(name)}` : `-R ${shellWord(name)}`, kind);
    const x = openTab(kind, name || t('new session'), command, false, { restore: !!name, again, host: h });
    // One the tool names itself is told from the sessions there were.
    if (!name && x) x.fresh = { had: new Set(listed(kind)), make: n => make(kind === 'tmux' ? `-A -s ${shellWord(n)}` : `-R ${shellWord(n)}`, kind) };
    setTimeout(poll, 1500);
  }

  const listed = kind => !snap ? [] : kind === 'tmux' ? snap.tmux.map(s => s.name) : snap.screen.map(s => s.id);

  /// A session made without a name gets the one its tool gave it, once a
  /// reading has it: the one session new since, with somebody on it and
  /// no tab of its own. The tab is then as one opened from its row.
  function nameFresh() {
    let any = false;
    for (const x of terms) {
      if (!x.fresh || x.host !== host || x.ended) continue;
      const on = x.kind === 'tmux' ? snap.tmux.filter(s => s.attached).map(s => s.name) : snap.screen.filter(s => s.attached).map(s => s.id);
      const got = on.filter(n => !x.fresh.had.has(n) && !tabOf(x.kind, n, host));
      if (got.length !== 1) continue;
      x.name = got[0];
      x.again = x.fresh.make(got[0]);
      x.restore = true;
      x.fresh = null;
      any = true;
    }
    if (any) renderTerms();
  }

  /// The Sessions tab: the kept shells no tab shows, when there are any,
  /// then a part per tool the host has, tmux then screen, each with its
  /// head (a + for a new session) and its sessions, or a word when there
  /// is none.
  function sessionRows() {
    if (!snap) return [];
    const out = [];
    const shells = shellRows();
    if (shells.length) out.push(head(t('Temporary sessions'), null, []), ...shells.map(shellRow));
    if (snap.tmux !== null) {
      out.push(head('tmux', t('A new tmux session (it survives this window)'), [{ run: () => newSession('tmux') }]));
      if (snap.tmux.length) out.push(...snap.tmux.map(tmuxRow)); else out.push(el('div.note', t('No tmux session is running.')));
    }
    if (snap.screen !== null) {
      out.push(head('screen', t('A new screen session (it survives this window)'), [{ run: () => newSession('screen') }]));
      if (snap.screen.length) out.push(...snap.screen.map(screenRow)); else out.push(el('div.note', t('No screen session is running.')));
    }
    return out;
  }

  /// The kept shells here that no tab shows (`readKept`): a click has one
  /// in a tab of the task shown, taken over from the client it is on.
  function shellRows() {
    const mine = new Set(terms.map(x => x.keep));
    return (keptOn.get(host) || []).filter(r => !mine.has(r.name)).sort((a, b) => b.at - a.at);
  }

  function shellRow(r) {
    const dir = r.dir ? isHome(host, r.dir) ? '~' : lastPart(r.dir) : null;
    const name = clip(r.state === 'run' || !dir ? r.cmd || t('Shell') : dir, 120);
    const facts = [r.state === 'run' ? t('Running') : null, r.attached ? t('Open elsewhere') : null, t('active {when}', { when: fmtFileDate(r.at) })].filter(Boolean).join(' · ');
    const h = host;
    const end = async () => {
      const q = await dialog({ title: t('End the session “{name}”?', { name }), message: t('Everything running in it ends with it.'), action: t('End'), destructive: true });
      if (!q.ok) return;
      try { await invoke('kept_end', { host: h, name: r.name }); } catch (e) { toast(String(e), true); }
      readKept(h, true);
    };
    return el('div.session', { title: t('Open this session in a tab'), onclick: () => { detachedDrop({ host: h, name: r.name }); openTab('shell', '', null, false, { host: h, keep: r.name }); } },
      icon('terminal'),
      el('div.text',
        el('div.row', el('span.name', name), el('div.spacer'), dirActs(r.dir ? [r.dir] : []), act(t('End this session and everything in it'), 'xcircle', end)),
        el('div.caption', facts), r.dir ? el('div.path', { title: r.dir }, r.dir) : null));
  }

  /// The head of the Jobs tab: a + for an interactive job.
  function jobsHead() {
    const items = [];
    if (snap && snap.slurm !== null) items.push({ title: t('Interactive Slurm job (srun --pty bash)'), run: () => openTab('slurm', t('interactive'), 'srun --pty bash -l', false, { restore: false, host }) });
    if (snap && snap.pbs !== null) items.push({ title: t('Interactive PBS job (qsub -I)'), run: () => openTab('pbs', t('interactive'), 'qsub -I', false, { restore: false, host }) });
    return head(t('Jobs'), t('An interactive job, in a tab'), items);
  }

  /// A column tab's head: its name and, with anything to start, a +.
  function head(title, tip, items) {
    return el('div.sect.tabhead', title, el('div.spacer'),
      items.length ? act(tip, 'plus', anchor => items.length === 1 ? items[0].run() : menu(anchor, items)) : null);
  }

  // MARK: the host's panels

  /// The panels of rows the readings give this host: Sessions, Jobs and
  /// Containers where the host has them, and Ports. Sessions is there
  /// before the first reading and when one fails: the Status panel's
  /// trouble is its own.
  function panels() {
    const out = [{ key: 'sessions', rows: sessionRows,
      empty: !snap ? (error ? t('Could not read {host}: {error}', { host: hostName(host), error }) : t('Reading {host}…', { host: hostName(host) }))
        : t('Neither tmux nor screen is installed on {host}.', { host: hostName(host) }) }];
    if (snap && (snap.slurm !== null || snap.pbs !== null)) {
      const jobs = [...(snap.slurm || []).map(x => ({ kind: 'slurm', x })), ...(snap.pbs || []).map(x => ({ kind: 'pbs', x }))];
      out.push({ key: 'jobs', head: jobsHead, rows: () => jobs.map(j => j.kind === 'slurm' ? slurmRow(j.x) : pbsRow(j.x)), empty: t('No job of yours is queued or running. The + above starts an interactive one.') });
    }
    if (snap && snap.docker !== null) {
      out.push({ key: 'containers', rows: () => snap.docker.list.map(containerRow), empty: t('No container is running, or {tool} is not usable by this account.', { tool: snap.docker.tool }) });
    }
    out.push({ key: 'ports', rows: ports.rows });
    return out;
  }

  /// What the panel `key` would be drawn from, of this host.
  function inputs(key) {
    const open = () => terms.filter(x => x.term && !x.ended && x.host === host).map(x => [x.kind, x.name]);
    switch (key) {
      case 'status': return [error, snap, cpuPercent, netRates, tree, procPending, procTree && !tree ? treeWanted() : null, [...shownParts()]];
      case 'sessions': return [error, snap && [snap.tmux, snap.screen], open(), shellRows()];
      case 'jobs': return [error, snap && [snap.slurm, snap.pbs], open()];
      case 'containers': return [error, snap && [snap.docker], open()];
      case 'ports': return [snap && [snap.listeners, snap.vnc]];
    }
    return null;
  }

  /// The panel `key` of this host, drawn into `into`.
  function draw(key, into) {
    if (key === 'status') { renderStatus(into); return; }
    const p = panels().find(x => x.key === key);
    if (!p) { into.append(el('div.note', snap ? t('None') : error || t('Reading…'))); return; }
    if (p.head) into.append(p.head());
    const rows = p.rows();
    if (!rows.length) into.append(el('div.note', p.empty || ''));
    else append(into, rows);
  }

  /// The Status panel in a line, for a part folded to its head.
  function brief() {
    if (error) return el('span.brief.red', { title: error }, t('Failed'));
    if (!snap) return null;
    const mem = snap.memory && snap.memory.total ? 100 * snap.memory.used / snap.memory.total : null;
    const one = (name, p) => p === null ? null : el('span', { class: level(p / 100) }, `${name} ${p.toFixed(0)}%`);
    return el('span.brief', one(t('CPU'), cpuPercent), one(t('Mem'), mem));
  }

  return { host, poll, start, stop, restart, watchMaster, inputs, draw, shows, brief,
    get snap() { return snap; }, get error() { return error; }, get cpu() { return cpuPercent; },
    get running() { return timer !== null; }, get underway() { return !!underway; }, get ports() { return ports; },
    get has() { return snap ? [snap.slurm !== null || snap.pbs !== null, snap.docker !== null] : null; } };
}

/// The readings by host, each made when first asked for and kept; the
/// one of the host selected.
const watches = new Map();
function watchOf(h) {
  let w = watches.get(h);
  if (!w) { w = watchFor(h); watches.set(h, w); }
  return w;
}
const cur = () => watchOf(host);
const hostNow = () => host;
/// A host read again in a moment, when it is being read: after what
/// changed its lists (a session's tab closed, a shell gone).
const pollSoon = h => setTimeout(() => { const w = watches.get(h); if (w && w.running) w.poll(); }, 500);
/// The watches that read: every one, or the ones a panel on screen shows.
const live = () => [...watches.values()].filter(w => w.running);

// MARK: the parts of a panel

// Every panel of the right side bar is a list of hosts, a part each, and
// every part is the same: a head with its host and, when there are
// several, a chevron that folds it and a button that takes it out; under
// it what the panel says of that host.
//
// The host the task shown is bound to has a part in every panel. When
// that changes (another task shown, or the task given to another host)
// the new one's part comes on top and the others stay (`settle`), as they
// do when a host is added by hand; only its own button takes one out. No
// host is in a panel twice, and one that has a part keeps its place. A
// change of tab changes no part: the part of the tab's host has its name
// lit, and what of a panel depends on a tab (the Diff panel's tree, the
// process tree) is, in every part, that of the tab last used on its host
// (`tabOn`).
//
// `slots` is a panel's list by its key: {host, shut (folded), size (its
// share of the height), least (its least height, once dragged under the
// usual one)}, kept on this machine.
const PANELS = ['status', 'sessions', 'ports', 'diff', 'files', 'jobs', 'containers'];
const SLOTS_KEY = 'console-side-hosts';
const slots = {};
(() => {
  let kept = null;
  try { kept = JSON.parse(localStorage.getItem(SLOTS_KEY)); } catch {}
  for (const key of PANELS) {
    slots[key] = (kept && Array.isArray(kept[key]) ? kept[key] : []).filter(o => o && typeof o.host === 'string')
      .map(o => ({ host: o.host, shut: !!o.shut, size: o.size > 0 ? Number(o.size) : 1, least: o.least > 0 ? Number(o.least) : undefined }));
  }
})();

function saveSlots() {
  try { localStorage.setItem(SLOTS_KEY, JSON.stringify(slots)); } catch {}
}

const newPart = h => ({ host: h, shut: false, size: 1 });

/// The host the task shown is bound to; the one selected for a task that
/// is bound to none yet.
const boundHost = () => task && task.machine || host;
let boundTo = null;     // as the parts were last put

/// The host of the task shown changed: a part for it on top of every
/// panel that has none. Only then, so that one taken out stays out.
function settle() {
  const h = boundHost();
  if (quick || restoring || h === boundTo) return;
  boundTo = h;
  for (const key of PANELS) if (!slots[key].some(o => o.host === h)) slots[key].unshift(newPart(h));
  saveSlots();
  syncWatches();
  renderSide(true);
}

/// The parts of the panel `key` as they are shown: the ones whose host
/// the ssh config still has.
function partsOf(key) {
  const s = currentState();
  const known = h => h === LOCAL || h === host || !s || s.hosts.some(o => o.alias === h);
  const list = slots[key].filter(o => known(o.host));
  return list.length ? list : [newPart(boundHost())];
}
const shownIn = key => partsOf(key).map(o => o.host);
/// The hosts whose parts are unfolded, all that a part alone is.
const hostsOf = key => { const all = partsOf(key); return all.filter(o => all.length < 2 || !o.shut).map(o => o.host); };
/// The side bar is on screen with `h` unfolded in the panel open;
/// `watched`, in the panel `key`.
const onScreen = h => columnOn() && hostsOf(openSide()).includes(h);
const watched = (key, h) => showing(key) && hostsOf(key).includes(h);

function setParts(key, list) {
  slots[key] = list;
  saveSlots();
  syncWatches();
  renderSide(true);
}

/// A host added to the panel `key`, on top; one it has already is
/// unfolded where it is.
function addPart(key, h) {
  asked.add(h);
  const parts = partsOf(key), has = parts.find(o => o.host === h);
  if (has) has.shut = false; else sideBody.scrollTop = 0;
  setParts(key, has ? slots[key] : [newPart(h), ...(slots[key].length ? slots[key] : parts)]);
}

/// The panel `key` brought up with a part for `h`.
function showPart(key, h) {
  side = key;
  try { localStorage.setItem(sideKey(), side); } catch {}
  if (immersive) enterSide(); else if (sideHidden) setSideHidden(false);
  addPart(key, h);
  renderSideNow();
}

// The hosts read in this run because the user went there: selected, or
// given a part. A part kept from the last run on a host that is not
// connected waits for its button instead of logging in at the start,
// with ssh's questions coming up for a host nobody has looked at.
const asked = new Set();
const mayRead = h => h === LOCAL || h === host || asked.has(h) || rowUp(currentState(), h);

/// The hosts read are the one selected and the ones the panel on screen
/// shows: their readings start, the others' stop and keep what they had.
/// A folded part is read for the line the Status panel has there.
function syncWatches() {
  if (quick) return;
  const want = new Set([host]);
  if (columnOn()) for (const h of openSide() === 'status' ? shownIn('status') : hostsOf(openSide())) if (mayRead(h)) want.add(h);
  for (const [h, w] of watches) if (!want.has(h)) w.stop();
  if (document.hidden) return;
  for (const h of want) { asked.add(h); const w = watchOf(h); if (!w.running && !w.error) w.restart(); }
}

const label = h => h === LOCAL ? t('Local') : h;

/// The hosts for the panel `key`: a click adds one, the ones it has
/// ticked.
function hostMenu(anchor, key) {
  const taken = new Set(shownIn(key));
  const item = (h, name) => ({ title: label(h), icon: taken.has(h) ? 'check' : name, run: () => addPart(key, h) });
  menu(anchor, [item(LOCAL, 'laptop'), ...ownHosts(currentState()).map(h => item(h.alias, 'server'))]);
}

/// A part's head, the same in every panel and every part.
function partHead(key, part, count) {
  const s = currentState(), h = part.host;
  const several = count > 1, shut = several && part.shut;
  const fold = () => { part.shut = !part.shut; setParts(key, slots[key]); };
  const small = (cls, title, name, run) => el('button.rowbtn', { class: cls, title, 'aria-label': title, onclick: run }, icon(name));
  return el('div.parthead', { class: several && h === host ? 'now' : '', ondblclick: e => { if (several && !e.target.closest('button')) fold(); } },
    several ? el('button.rowbtn.fold', { class: shut ? '' : 'open', title: shut ? t('Unfold') : t('Fold'), 'aria-label': shut ? t('Unfold') : t('Fold'), 'aria-expanded': String(!shut), onclick: fold }, icon('chevron')) : null,
    el('button.who', { title: h === LOCAL ? t('This machine') : `${h}\n${statusSummary(s && s.statuses[h])}`, onclick: e => hostMenu(e.currentTarget, key) },
      h === LOCAL ? icon('laptop') : el('span.dot', { class: hostColor(s && s.statuses[h], !!s && s.locked.includes(h)) }),
      el('span.label', label(h)), icon('chevrondown')),
    shut && key === 'status' && watches.has(h) ? watchOf(h).brief() : null,
    el('div.spacer'),
    several ? small('', t('Remove'), 'close', () => setParts(key, slots[key].filter(o => o !== part))) : null);
}

// In hundreds: shares that come to less than one leave room unfilled.
const grow = o => o.size * 100;

/// Several parts are none of them higher than what is in them, so that
/// the next one, folded or not, is right under it; the ones there is no
/// room for in full share the rest of the column. Measured, at every
/// drawing and whenever a content or a body changes its height: WebKit
/// takes a `max-height: max-content` here from the box as it is squeezed.
/// Under a file tree's last row there is room to press for its folder.
/// None gets lower than PART_LEAST by itself; the line between two drags
/// one down to its head, PART_HEAD high.
const TREE_FOOT = 28, PART_LEAST = 110, PART_HEAD = 28;
const leastOf = o => o && o.least || PART_LEAST;
const partSizes = new ResizeObserver(() => fitParts());
let partsSeen = new Set();   // what `partSizes` watches
function fitParts() {
  const boxes = [...sideBody.children], several = boxes.length > 1;
  const parts = new Map(partsOf(openSide()).map(o => [o.host, o]));
  const height = x => x.getBoundingClientRect().height;
  const full = boxes.map(box => {
    const view = box.querySelector('.pane .tree, .partbody:not(.fill)');
    if (!view) return null;
    const inner = view.firstElementChild;
    for (const x of [view, inner]) if (!partsSeen.has(x)) { partsSeen.add(x); partSizes.observe(x); }
    return Math.ceil(height(box) - height(view) + height(inner)) + (view.matches('.tree') ? TREE_FOOT : 0);
  });
  boxes.forEach((box, i) => {
    const most = several && full[i] ? `${full[i]}px` : '', least = most ? `${Math.min(full[i], leastOf(parts.get(box.dataset.host)))}px` : '';
    if (box.style.maxHeight !== most) box.style.maxHeight = most;
    if (box.style.minHeight !== least) box.style.minHeight = least;
  });
}

/// How much of a part is out of sight, scrolled away: none of one that
/// is as high as what is in it, which gets no higher.
const partHidden = box => Math.max(...[...box.querySelectorAll('.partbody, .tree')].map(x => x.scrollHeight - x.clientHeight));

/// The line between two unfolded parts, which drags: the two share their
/// height anew, neither getting more than what is in it takes. One let go
/// at little more than its head is folded.
function partDivider(key, above, below) {
  const boxOf = o => [...sideBody.children].find(b => b.dataset.host === o.host);
  // The pixels a size of one comes to, which a part shown whole falls
  // short of and one at its least height exceeds; none while every part
  // is shown whole, when there is nothing to share.
  const unit = () => Math.min(...partsOf(key).filter(o => !o.shut && partHidden(boxOf(o)) > 0).map(o => boxOf(o).offsetHeight / o.size));
  return el('div.partline', { onmouseenter: e => { e.target.style.cursor = unit() < Infinity ? '' : 'default'; }, onmousedown: e => {
    e.preventDefault();
    const px = unit();
    if (px === Infinity) return;
    const boxes = [above, below].map(boxOf);
    const [a, b] = boxes.map(x => x.offsetHeight), [moreA, moreB] = boxes.map(partHidden), from = e.clientY;
    const lo = Math.max(PART_HEAD, a - moreB), hi = Math.min(a + b - PART_HEAD, a + moreA);
    const was = [above, below].map(o => ({ size: o.size, least: o.least }));
    let heights = null;
    const move = m => {
      const top = Math.max(lo, Math.min(hi, a + m.clientY - from));
      heights = [top, a + b - top];
      [above, below].forEach((o, i) => {
        o.size = heights[i] / px;
        o.least = heights[i] < PART_LEAST ? Math.round(heights[i]) : undefined;
        boxes[i].style.flexGrow = grow(o);
        boxes[i].style.minHeight = `${Math.min(heights[i], PART_LEAST)}px`;
      });
    };
    const up = () => {
      window.removeEventListener('mousemove', move, true); window.removeEventListener('mouseup', up, true);
      const i = heights ? heights.findIndex(h => h < PART_HEAD * 2) : -1;
      // Unfolded again, it is as it was before.
      if (i >= 0) { Object.assign([above, below][i], was[i], { shut: true }); setParts(key, slots[key]); } else saveSlots();
    };
    window.addEventListener('mousemove', move, true);
    window.addEventListener('mouseup', up, true);
  }, ondblclick: () => { above.size = below.size = (above.size + below.size) / 2; above.least = below.least = undefined; setParts(key, slots[key]); } });
}

/// The tab of `h` that what depends on one is read from: the active one
/// when it runs there, else the one last looked at there.
const lastOn = new Map();
function tabOn(h) {
  const x = activeTab();
  if (x && x.host === h) return x;
  const y = lastOn.get(h);
  return y && y.host === h && terms.includes(y) ? y : terms.filter(z => z.host === h).pop() || null;
}

// MARK: the hosts' directories

/// The home directory of a host, once its Files model has said it.
const homes = new Map();
const homeOf = h => homes.get(h) || null;
const isHome = (h, p) => homeOf(h) ? p === homeOf(h) : /^(\/root|\/(home|Users)\/[^/]+)$/.test(p);
const shortDir = (h, p) => { const home = homeOf(h) || (/^(\/root|\/(home|Users)\/[^/]+)(?=\/|$)/.exec(p) || [])[0]; return !home ? p : p === home ? '~' : p.startsWith(home + '/') ? '~' + p.slice(home.length) : p; };

/// A task begun in a directory of `h`, with a shell in it. The keyboard
/// goes with it.
function shellTask(h, path = '', is = {}) {
  leaveLeft(false);
  openTask({ machine: h, dir: path, ...is });
  openTab('shell', path, null, false, { host: h });
}

/// *Open here* in the Files window: the directories the window was told
/// to open (windows.rs `open_dir`), each a task; how many there were.
/// The page takes them once it has started, and from then on when it
/// hears `open-dir`.
async function openDirs() {
  const dirs = await invoke('dirs_to_open').catch(() => null) || [];
  for (const d of dirs) shellTask(d.host, d.path);
  return dirs.length;
}

/// A task begun with a file: its preview.
function fileTask(h, path) {
  leaveLeft(false);
  openTask();
  openPreviewIn(task.focused, { path, name: lastPart(path), size: null }, true, true, h);
}

/// The keyboard back in the tab that had it, a popup put away with Esc.
function focusTab() {
  const x = activeTab();
  if (x && x.term) x.term.focus(); else if (x && x.preview) x.preview.focus();
}

/// What a new task on `h` begins with, picked in a tree of its files
/// at the button: a directory is a shell in it, a file its preview, and
/// the task is the directory's, the file's own for a file.
/// A path typed is asked about: what cannot be listed but is there is a
/// file.
async function pickTask(anchor, h) {
  const source = sourceOf(h);
  const list = path => invoke('files_entries', { host: h, pane: TAB, path, source });
  // (The row is drawn again while the host logs in: its place is kept.)
  const r = anchor.getBoundingClientRect();
  let home;
  try { home = await homeFor(h); } catch (e) { toast(String(e), true); return; }
  folderPicker(anchor.isConnected ? anchor : pointAnchor(r.left, r.bottom + 4), { where: hostName(h), root: home, home, files: { dir: t('Shell'), file: t('Preview') },
    list: async path => (await list(path)).map(i => ({ title: i.name, path: i.path, dir: i.isDir })),
    pick: async (path, dir) => {
      if (dir === null) {
        try { await list(path); dir = true; }
        catch (e) {
          if (!await invoke('files_exists', { source, path }).catch(() => false)) { toast(String(e), true); return; }
          dir = false;
        }
      }
      if (dir) shellTask(h, path); else fileTask(h, path);
    },
    leave: focusTab });
}

// MARK: the Files panel

// A host's Files panel: its tree (the model's `tab` pane, the Console's
// own) under a head that says where it is. One a host, made when first
// asked for and kept, shown in the part of the right side bar's Files
// panel that is its host's; a preview's download goes through it whether
// or not it was ever shown.
const filesPanels = new Map();

function filesPanelOf(h) {
  let f = filesPanels.get(h);
  if (f) return f;
  const local = h === LOCAL;
  const head = el('div.phead'), box = el('div.filesbox'), copies = el('div.copies');
  const view = createFilesView(box, { host: h, single: true, copiesIn: copies, transferHeight: 120,
    onUpload: local ? null : dir => upload(h, dir), onDownload: local ? null : paths => download(h, paths),
    onOpen: (r, keep) => openPreviewIn(task.focused, r, keep, true, h), onShell: path => openTabIn(task.focused, 'shell', path, null, false, { host: h }), dropOutside,
    onWindow: dir => filesWindow(h, dir) });
  f = { el: el('div.fpanel', head, box, copies), head, box, copies, view, ready: null, scroll: {}, root: null, home: null, back: false };
  filesPanels.set(h, f);
  const drawn = s => {
    const p = s.panes[TAB];
    if (p.home) homes.set(h, p.home);
    if (p.root !== f.root || (p.home || null) !== f.home || p.canGoBack !== f.back) { f.root = p.root; f.home = p.home || null; f.back = p.canGoBack; panelHead(h, f); }
    view.render(s);
    if (f.el.isConnected) fitParts();
  };
  listen(`files:${hostKey(h)}`, drawn);
  f.ready = invoke('files_open', { host: h, tab: true }).then(s => { drawn(s); view.nativeDrops(); });
  f.ready.catch(e => toast(String(e), true));
  panelHead(h, f);
  return f;
}

/// A panel's head: the folder shown (a click picks another, in a tree
/// under it), back, up, home and the Files window.
function panelHead(h, f) {
  const said = e => toast(String(e), true);
  const nav = action => invoke('files_nav', { host: h, pane: TAB, action }).catch(said);
  const go = path => invoke('files_set_root', { host: h, pane: TAB, path }).catch(said);
  const ask = e => folderPicker(e.currentTarget, { where: hostName(h), root: f.root, home: f.home || '/', files: { dir: t('Open') },
    list: path => invoke('files_subdirectories', { host: h, pane: TAB, path, source: sourceOf(h) }), pick: go, leave: focusTab });
  f.head.replaceChildren(
    el('button.path', { title: f.root || '', disabled: !f.root, onclick: ask }, el('span.label', f.root ? shortDir(h, f.root) : '…')),
    el('button.rowbtn', { title: t('Back'), 'aria-label': t('Back'), disabled: !f.back, onclick: () => nav('back') }, icon('arrowleft')),
    el('button.rowbtn', { title: t('Up one directory'), 'aria-label': t('Up one directory'), disabled: !f.root || f.root === '/', onclick: () => nav('up') }, icon('arrowup')),
    el('button.rowbtn', { title: t('Home'), 'aria-label': t('Home'), disabled: !f.home || f.root === f.home, onclick: () => go(f.home) }, icon('home')),
    el('button.rowbtn', { title: t('Directory of the tab'), 'aria-label': t('Directory of the tab'), onclick: () => { const d = tabDir(h); if (d) go(d); else toast(t('No directory')); } }, icon('terminal')),
    el('button.rowbtn', { title: t('Files window'), 'aria-label': t('Files window'), onclick: () => filesWindow(h, f.root || null) }, icon('link')));
}

/// Where a panel's tree is scrolled to, kept before it leaves the page
/// and put back when it is there again.
function putPanelScroll(f) {
  for (const tree of f.box.querySelectorAll('.pane .tree')) { const k = tree.closest('.pane').dataset.pane; if (f.scroll[k]) tree.scrollTop = f.scroll[k]; }
}
function keepPanelScroll(f) {
  if (!f.el.isConnected) return;
  f.scroll = {};
  for (const tree of f.box.querySelectorAll('.pane .tree')) f.scroll[tree.closest('.pane').dataset.pane] = tree.scrollTop;
}

/// The panel of `h` in `into`, its part of the side bar.
function mountFiles(h, into) {
  const f = filesPanelOf(h);
  if (f.el.parentElement !== into) {
    for (const o of filesPanels.values()) if (o === f || o.el.parentElement === into) keepPanelScroll(o);
    into.replaceChildren(f.el);
    putPanelScroll(f);
  }
  return f;
}

const picker = () => window.__TAURI__.dialog;

/// The Files window of `h`, on the directory given: the window has
/// panes of its own, and the one on the host is sent there first.
async function filesWindow(h, dir) {
  try {
    if (dir) await invoke('files_show_in_window', { host: h, path: dir });
    await invoke('open_window', { which: 'files', host: h });
  } catch (e) { toast(String(e), true); }
}

/// Files picked on this machine go into `dir` on `h` (the host whose
/// tab asked, and the folder it named, whatever the tab shows once they
/// are picked).
async function upload(h, dir) {
  const paths = await picker().open({ multiple: true, title: t('Upload to {host}:{dir}', { host: hostName(h), dir }) });
  if (!paths || !paths.length) return;
  await invoke('files_upload', { host: h, paths, folder: dir }).catch(e => toast(String(e), true));
}

/// `paths` on `h` go to a folder picked on this machine, copied there
/// as they are named: no pane is pointed at the folder for it, the
/// Files window's stay where they are. A path the tree does not list (a
/// preview's file, opened from a terminal or the tree gone elsewhere
/// since) goes too. The copy is listed at the foot of the panel for `h`, made
/// out of the column when it has none; a preview's download (`name`)
/// says so when that tab is not in sight.
async function download(h, paths, name = null) {
  if (!paths.length) return;
  const f = filesPanelOf(h);
  try { await f.ready; } catch { return; }
  const folder = await picker().open({ directory: true, title: t('Download to') });
  if (!folder) return;
  try {
    await invoke('files_download', { host: h, paths, folder });
    if (name && !watched('files', h)) toast(t('Downloading {name} to {folder}', { name, folder }));
  } catch (e) { toast(String(e), true); }
}

// MARK: the host

/// The Targets panel is on screen.
function targetsOn() { return leftOn() && leftTab === 'targets'; }

/// The tab whose host was last followed (`renderTerms`): its uid and host.
let followedTab = null;

/// The host is up: this machine always, a host while its master is.
function rowUp(s, alias) {
  if (alias === LOCAL) return true;
  const st = s && s.statuses[alias];
  return !!(st && isUp(st.state));
}

// What the summary shows of the host whose card is open, when it is not
// the one selected (whose readings are the right side bar's too), every
// ten seconds while the panel is on screen, through the host's master. By
// alias: {snap, cpu, ticks, error, busy}.
const ROW_EVERY = 10000;
const rowReads = new Map();

async function readRow(alias) {
  let r = rowReads.get(alias);
  if (!r) { r = { snap: null, cpu: null, ticks: null, error: null, busy: false }; rowReads.set(alias, r); }
  if (r.busy) return;
  r.busy = true;
  try {
    const s = await invoke('console_snapshot', { host: alias, parts: COMPACT_PARTS });
    r.error = null;
    const dt = s.cpuTicks && r.ticks ? s.cpuTicks.total - r.ticks.total : 0;
    if (dt > 0) r.cpu = (s.cpuTicks.busy - r.ticks.busy) / dt * 100; else if (s.cpuPercent !== null) r.cpu = s.cpuPercent;
    r.ticks = s.cpuTicks || null;
    r.snap = s;
  } catch (e) { r.error = String(e); }
  r.busy = false;
  renderLeft();
}

/// The open card's host read (`fresh`: only when it has not been yet, a
/// host that just came up); one that went down forgotten.
function readCard(fresh = false) {
  if (quick || document.hidden || !targetsOn() || !cardOpen || (watches.has(cardOpen) && watchOf(cardOpen).running)) return;
  if (!rowUp(currentState(), cardOpen)) { rowReads.delete(cardOpen); return; }
  if (!(fresh && rowReads.has(cardOpen))) readRow(cardOpen);
}

/// The Targets panel came on screen: its host and its open card's read now.
function targetsShown() {
  if (!targetsOn()) return;
  for (const w of live()) if (!w.underway) w.poll();
  readCard(true);
}

/// A row of the Targets panel: this machine, or a host of the ssh config
/// as the Host Settings window's list has it, its dot and its name, its
/// state in words in the tooltip and under the name when it is in
/// trouble; then try again now, or take over an
/// external master, when that is what it needs; the lock, where ssh has
/// ControlMaster (the lock keeps a master up, which elsewhere hardly
/// matters); and the +, a new task there in the directory picked. A click on
/// the row opens its card, or shuts it.
/// Its menu has the rest: reconnect, disconnect, its page in the Host
/// Settings window.
function targetRow(s, alias) {
  const stay = f => e => { e.stopPropagation(); f(e); };
  const open = e => pickTask(e.currentTarget, alias);
  const pick = () => toggleCard(alias);
  const shown = alias === cardOpen;
  const plus = el('button.rowbtn.add', { title: t('New task'), 'aria-label': t('New task'), onclick: stay(open) }, icon('plus'));
  const lockable = !!(s && s.platform && s.platform.controlMaster && !s.platform.embedded);
  if (alias === LOCAL) return el('div.trow', { class: shown ? 'current' : '', 'aria-expanded': String(shown), title: t('This machine'), onclick: pick },
    icon('laptop'), el('div.text', el('div.name', t('Local'))), plus);
  const st = s.statuses[alias], locked = s.locked.includes(alias), on = s.enabled.includes(alias);
  const color = hostColor(st, locked);
  const bad = hostTrouble(s, alias);
  const sub = failed(st) ? `${t('Failed')}: ${st.lastError}` : statusSummary(st);
  const kind = st ? st.state.kind : 'off';
  const act = a => stay(() => invoke('host_action', { host: alias, action: a }));
  const running = st && isRunning(st.state);
  const menuOf = e => {
    e.preventDefault();
    menuAt(e.clientX, e.clientY, [
      { title: t('New task'), icon: 'plus', run: () => pickTask(plus, alias) },
      { title: t('Add to the side bar'), icon: 'server', run: () => showPart(openSide(), alias) },
      { sep: true },
      running ? { title: t('Reconnect'), icon: 'refresh', run: () => invoke('host_action', { host: alias, action: 'reconnect' }) } : null,
      running || on ? { title: t('Disconnect'), icon: 'stop', run: () => invoke('host_action', { host: alias, action: 'disconnect' }) } : null,
      running || on ? { sep: true } : null,
      { title: t('Host Settings'), icon: 'gear', run: () => invoke('open_window', { which: 'main', host: alias }) }].filter(Boolean));
  };
  return el('div.trow', { class: shown ? 'current' : '', 'aria-expanded': String(shown), title: `${alias}\n${sub}`, onclick: pick, oncontextmenu: menuOf },
    el('span.dot', { class: color }),
    el('div.text',
      el('div.name', alias),
      bad ? el('div.sub', { class: bad === 'red' ? 'bad' : '' }, sub) : null),
    kind === 'foreign' ? el('button.rowbtn', { title: t('Take over: close the external master and start one owned by shellder.'), 'aria-label': t('Take over'), onclick: act('takeover') }, icon('hand'))
      : on && (kind === 'waiting' || kind === 'error') ? el('button.rowbtn', { title: t('Retry now'), 'aria-label': t('Retry now'), onclick: act('retry') }, icon('refresh')) : null,
    lockable ? el('button.rowbtn.lock', { class: locked ? 'on' : '', 'aria-label': locked ? t('Unlock') : t('Lock'),
      title: locked ? t('Locked: shellder reconnects this host after a drop and connects it again when it starts. Disconnecting it, or a failed attempt, unlocks it.')
                    : t('Lock: connect the host if it is not connected, then keep it connected. A drop is reconnected with back-off and the host comes back at the next launch. Disconnecting it, or a failed attempt, unlocks it.'),
      onclick: stay(() => invoke('set_locked', { host: alias, on: !locked })) }, icon(locked ? 'lock' : 'unlock')) : null,
    plus);
}

/// What a card's summary is drawn from: the host's readings while they
/// are taken (the host selected, one a panel shows), a row's own
/// otherwise.
const cardReading = h => {
  const w = watches.get(h);
  if (w && (w.running || h === host)) return { snap: w.snap, cpu: w.cpu, error: w.error };
  return rowReads.get(h) || { snap: w ? w.snap : null, cpu: w ? w.cpu : null, error: null };
};

/// A host in short, in its card: a line with its address (IPv4 first),
/// cores and memory, and a row of meters, the CPU, the memory, the GPUs
/// and the root disk. As high whatever the host has, and before its first
/// reading. The tooltips have the system and every GPU, disk and address,
/// the right side bar's Status the rest.
function compactStatus(h) {
  const { snap: s, cpu, error: bad } = cardReading(h);
  if (bad) return [el('div.note.bad', { title: bad }, bad)];
  if (!s && h !== host && !rowUp(currentState(), h)) return [];
  const known = x => x !== null && x !== undefined;
  const meter = (name, p, title) => el('div.meter', { title }, el('span.k', name), el('span.v', known(p) ? `${p.toFixed(0)}%` : '—'), bar((p || 0) / 100));
  const of = g => g && g.total ? 100 * g.used / g.total : null;
  if (!s) return [el('div.about', t('Reading…')), el('div.meters', meter(t('CPU')), meter(t('Mem')), meter(t('Disk')))];
  const mem = s.memory && s.memory.total ? s.memory : null;
  const disk = s.disks.find(d => d.mount === '/') || s.disks[0];
  const loads = (s.gpus || []).map(g => g.utilization).filter(known);
  const all = s.network.flatMap(i => i.addresses.map(a => ({ name: i.name, a: a.replace(/\/\d+$/, '') })));
  const ip = all.find(x => !x.a.includes(':')) || all[0];
  const cores = s.cpus === null ? null : t('{n} cores', { n: s.cpus });
  const about = [ip && ip.a, cores, mem && fmtBytes(mem.total, true)].filter(Boolean).join(' · ');
  const more = [s.os, s.uptime !== null ? t('up {d}', { d: fmtDuration(s.uptime) }) : null, ...all.map(x => `${x.name}  ${x.a}`)].filter(Boolean).join('\n');
  return [
    el('div.about.selectable', { title: more }, about || s.os || '—'),
    el('div.meters',
      meter(t('CPU'), cpu, [cores, s.load ? t('load {a} {b} {c}', { a: s.load[0].toFixed(2), b: s.load[1].toFixed(2), c: s.load[2].toFixed(2) }) : null].filter(Boolean).join('\n')),
      meter(t('Mem'), of(mem), mem ? ofTotal(mem, true) : ''),
      s.gpus && s.gpus.length ? meter(t('GPU'), loads.length ? loads.reduce((a, b) => a + b, 0) / loads.length : null, s.gpus.map(g => `${g.name}: ${known(g.utilization) ? `${g.utilization.toFixed(0)}%` : '—'}`).join('\n')) : null,
      meter(t('Disk'), of(disk), s.disks.map(d => `${d.mount}: ${ofTotal(d)}`).join('\n')))];
}

/// The host whose card is open, one at a time, or none. Opening it
/// selects the host (the right side bar shows it until a tab of another
/// host is brought up); the card stays as it was left whatever tab is up.
let cardOpen = host;
function setCard(h) { cardOpen = h; }
function toggleCard(h) {
  setCard(cardOpen === h ? null : h);
  if (cardOpen) { follow(h); readTasks(h, true); }
  renderLeft();
  targetsShown();
}

/// The Targets panel: its head, with the Host Settings window's button
/// at its right, and the list: this machine, then the hosts, each a card,
/// its row and, open, under it its summary and the tasks it keeps.
let tgt = null;
const cards = new Map();   // by alias: {el, body: {el, stat, dirs} or null}
function cardBody(h) {
  const stat = el('div.tstat'), dirs = el('div.tdirs');
  return { stat, dirs, el: el('div.tbody', stat, el('div.thead', el('span.k', t('Tasks'))), dirs) };
}

function targetsPanel() {
  if (!tgt) tgt = { head: el('div.lhead'), list: el('div.tlist'), top: 0 };
  const back = tgt.list.parentElement !== leftBody;
  if (back) {
    clear(leftBody);
    leftBody.append(tgt.head, tgt.list);
  }
  const s = currentState();
  const hosts = ownHosts(s);
  const reload = t('Reload ~/.ssh/config'), edit = t('Edit ~/.ssh/config');
  tgt.head.replaceChildren(el('span', t('Targets')),
    el('button.rowbtn', { title: reload, 'aria-label': reload, disabled: !s || s.reloading, onclick: () => invoke('reload_config') }, icon('refresh')),
    el('button.rowbtn', { title: edit, 'aria-label': edit, disabled: !s, onclick: () => invoke('open_path', { path: s.paths.sshConfig, editor: true }) }, icon('doc')),
    el('button.rowbtn', { title: `${t('Host Settings')} (${keyName('host-settings')})`, 'aria-label': t('Host Settings'), onclick: hostSettings }, icon('servercog')));
  const all = [LOCAL, ...hosts.map(h => h.alias)].map(a => {
    let c = cards.get(a);
    if (!c) cards.set(a, c = { el: el('div.tcard'), body: null });
    const row = targetRow(s, a);
    if (c.el.firstChild) c.el.firstChild.replaceWith(row); else c.el.append(row);
    const open = cardOpen === a;
    c.el.classList.toggle('open', open);
    if (open) {
      if (!c.body) c.body = cardBody(a);
      const put = c.body.el.parentElement !== c.el;
      if (put) c.el.append(c.body.el);
      c.body.stat.replaceChildren(...compactStatus(a));
      const dirs = keptRows(a).map(r => taskRow(a, r));
      c.body.dirs.replaceChildren(...dirs.length ? dirs : [el('div.note', t('None'))]);
    } else if (c.body) c.body.el.remove();
    return c.el;
  });
  if (!hosts.length) all.push(el('div.note', t('No Host entries in ~/.ssh/config')));
  if (all.length !== tgt.list.children.length || all.some((e, i) => e !== tgt.list.children[i])) tgt.list.replaceChildren(...all);
  if (back) { leftBody.scrollTop = tgt.top; }
}

/// The Host Settings window, on the page of the host shown.
const hostSettings = () => invoke('open_window', { which: 'main', host: host === LOCAL ? null : host });

/// What is wrong with a host that was switched on: 'red' for an attempt
/// that failed or a master in error, 'yellow' for a locked host that
/// dropped and is being brought back; null for one that is well, or off.
function hostTrouble(s, alias) {
  const st = s.statuses[alias];
  if (!st) return null;
  if (failed(st) || st.state.kind === 'error') return 'red';
  if (st.state.kind === 'waiting' && s.locked.includes(alias)) return 'yellow';
  return null;
}

/// The hosts in trouble, each with a key that tells one trouble from the
/// next of the same host.
function troubles(s) {
  if (!s) return [];
  return ownHosts(s).map(h => ({ alias: h.alias, color: hostTrouble(s, h.alias), st: s.statuses[h.alias] }))
    .filter(x => x.color)
    .map(x => ({ ...x, key: `${x.alias}\n${x.color}\n${x.st.lastError || (x.st.state.kind === 'error' ? x.st.state.message : '')}` }));
}

/// The dot on the Targets panel's button: a host in trouble that the
/// panel has not shown yet. Red before yellow.
let troubleSeen = new Set();
function hostTroubleMark() {
  const all = troubles(currentState());
  // A trouble that is over is forgotten: the next one of that host shows.
  troubleSeen = new Set(all.filter(x => troubleSeen.has(x.key)).map(x => x.key));
  if (leftOn() && leftTab === 'targets') for (const x of all) troubleSeen.add(x.key);
  const unseen = all.filter(x => !troubleSeen.has(x.key));
  return { color: !unseen.length ? null : unseen.some(x => x.color === 'red') ? 'red' : 'yellow',
    title: unseen.map(x => `${x.alias}: ${failed(x.st) ? x.st.lastError : statusSummary(x.st)}`).join('\n') };
}

/// The hosts' states changed: the Targets panel and its button's dot, and
/// a host that came up is read for its row.
function watchHosts() { syncWatches(); renderLeft(); renderSide(); readCard(true); tasksDue(); }

/// The host selected is `h` from now on: the tab with the keyboard runs
/// there, or its card was opened. Its readings start; the host left is
/// read on only where a part of the right side bar shows it.
function follow(h) {
  if (quick || !h || h === host) return;
  host = h;
  setTitle(hostTitle());
  syncWatches();
  renderSide();
  renderLeft();
}

/// The quick terminal on `h` (a host picked in its palette): its shells
/// are hung up and start again there.
function switchQuick(h) {
  if (h === host) return;
  host = h;
  for (const x of terms) {
    if (!x.term) continue;
    if (!x.ended && x.id !== null) invoke('term_close', { id: x.id }).catch(() => {});
    x.id = null;
    x.host = h;
    x.name = '';
    x.command = null;
    x.again = null;
    connect(x);
  }
  renderTerms();
}

// MARK: the host wheel

const WHEEL_SLOTS = 8;         // the most slices the wheel has: this machine, six hosts, one for the rest
const MORE = Symbol('more');   // the slice of the hosts that have none of their own
const LIST_ROOM = 230;         // pixels kept under the "more" slice for its list, where the window has them
const LIST_WIDTH = 232;
const PINS_KEY = 'wheel-pins';

/// The hosts pinned to the wheel, in the order they were pinned: one
/// list on this machine, every window's.
function wheelPins() {
  try {
    const v = JSON.parse(localStorage.getItem(PINS_KEY) || '[]');
    return Array.isArray(v) ? v.filter(a => typeof a === 'string') : [];
  } catch { return []; }
}

function pinToWheel(alias, on) {
  const pins = wheelPins().filter(a => a !== alias);
  if (on) pins.push(alias);
  try { localStorage.setItem(PINS_KEY, JSON.stringify(pins)); } catch {}
}

/// What the wheel shows. `slices`, clockwise from the top: this machine
/// and the hosts of the list while they fit in `WHEEL_SLOTS`; with more
/// hosts than that, this machine at the top, `MORE` at the bottom and
/// six hosts between them, the pinned ones first in the order they were
/// pinned, then the list's from its top. `rest` is the hosts that got no
/// slice, the list beside the "more" slice; `room` how many can be
/// pinned.
function wheelLayout() {
  const s = currentState();
  const all = ownHosts(s).map(h => h.alias);
  if (all.length < WHEEL_SLOTS) return { all, slices: [LOCAL, ...all], rest: [], pinned: [], room: 0 };
  const room = WHEEL_SLOTS - 2;
  const pinned = wheelPins().filter(a => all.includes(a)).slice(0, room);
  const on = [...pinned, ...all.filter(a => !pinned.includes(a))].slice(0, room);
  return { all, slices: [LOCAL, ...on.slice(0, room / 2), MORE, ...on.slice(room / 2)], rest: all.filter(a => !on.includes(a)), pinned, room };
}

let wheel = null;        // the wheel on screen: {move(dx, dy)}, or null
let chordTimer = null;   // the hold of the wheel's modifiers under way

const MOD_FLAGS = { Ctrl: 'ctrlKey', Alt: 'altKey', Shift: 'shiftKey', Meta: 'metaKey' };
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta']);
const ARROWS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
const WHEEL_HOLD = 160;   // ms the modifiers are held before the wheel shows: a quick ⌘⇧T does not flash it
const PRESS_GAP = 400;    // ms between the mouse's two buttons going down that still open the wheel
const MENU_HOLD = 220;    // ms a right press's menu waits for the left button, the right one still held
const PRESS_SLACK = 4;    // pixels the pointer moves under two buttons pressed before it chooses

/// The modifiers of the wheel's keys (⌘⇧ by default: host-prev's first
/// key, or host-next's), as the event's flags; none for a key without.
function wheelChord() {
  const k = keys.keysOf('host-prev')[0] || keys.keysOf('host-next')[0] || '';
  return k.split('+').slice(0, -1).map(m => MOD_FLAGS[m]).filter(Boolean);
}

/// Whether the event holds these modifiers and no other.
const holdsExactly = (e, mods) => Object.values(MOD_FLAGS).every(f => !!e[f] === mods.includes(f));

/// The host wheel, a game's weapon wheel for the hosts: a shell on
/// another host without the window leaving the one it shows (the host
/// menu switches the window). Holding the modifiers of its keys (⌘⇧)
/// for a moment draws a ring of this machine and the hosts over the
/// terminals, this machine at the top, and nothing marked: the middle
/// is a ✕, red while the mark is there, and letting go there opens
/// nothing. An arrow marks the
/// host that lies its way from the middle, then moves the mark to the
/// next host along the circle the way the arrow points on screen (at
/// the top → walks clockwise and ← back, on the right side ↓ walks
/// clockwise and ↑ back), one host a press, staying at the far side that
/// way; the pointer over a slice marks it too, over the middle nothing.
/// Letting the modifiers go opens a shell on the host marked
/// (`wheelShell`); Esc or a click outside or in the middle puts the
/// wheel away; any other key with the modifiers held (⌘⇧T) closes it
/// and does what it always did. ⌘⇧↑ and ⌘⇧↓ (host-prev, host-next) open
/// it at once, the mark at the top or at the bottom.
///
/// With more hosts than slices (`wheelLayout`) the bottom slice is the
/// rest's: marked, it has their list under it, a search field and the
/// hosts, and a key that brings the mark there marks the list's first
/// host with it, so that ↓ and ↑ walk the list from the start. Nothing
/// has to be held over the list: the modifiers let go there (or the
/// mouse's buttons) leave the wheel up, ↩ or a click opens the shell on
/// the row marked, and with no modifier held what is typed filters
/// every host by name. A row's pin gives the host a slice of its own
/// (Space on the row marked).
function watchWheelChord() {
  const stop = () => { clearTimeout(chordTimer); chordTimer = null; };
  window.addEventListener('keydown', e => {
    if (wheel || asking()) return;
    const mods = wheelChord();
    if (mods.length && MODIFIER_KEYS.has(e.key) && holdsExactly(e, mods)) {
      if (!chordTimer) chordTimer = setTimeout(() => { chordTimer = null; if (!wheel && !asking()) openWheel(mods); }, WHEEL_HOLD);
    } else stop();
  }, true);
  window.addEventListener('keyup', e => { if (!holdsExactly(e, wheelChord())) stop(); }, true);
  window.addEventListener('blur', stop);
}

/// The mouse's way to the wheel: its left and right buttons pressed
/// together, one down within `PRESS_GAP` of the other and still held,
/// anywhere in the window. The wheel is drawn round the pointer and is
/// the mouse's while a button is held (`openWheel`'s `press`). The
/// second press is the wheel's alone: the page under it sees neither
/// that press, its release nor its menu. The first button's press was
/// the page's before anything said it began the two, and its release is
/// too, so that what took the press (a terminal's selection, a program
/// that reads the mouse) sees it end.
///
/// The right button pressed first: its menu comes with the press on
/// macOS, and the system's own (a preview's text, anywhere the page has
/// no menu) then keeps every event of the mouse to itself, the left
/// button's press too, until it is put away. So the menu of a right
/// press waits for the button to be let go, or `MENU_HOLD`, and is the
/// page's then, the event sent again to what was under the pointer; the
/// left button coming first takes its place with the wheel. Where the
/// page has no menu there is none but *Copy* for a selection
/// (`selectionMenu`): the system's is not to be had after the press. A
/// text field keeps the system's menu, at the press, and with it no
/// wheel from a right press on it.
function watchWheelPress() {
  const went = {};         // the buttons down, and when each went
  let second = null;       // the button whose press drew the wheel, until it is let go
  let due = null;          // a right press's menu, waiting: what was under the pointer, where, and its timer
  let again = false;       // the event going out is that menu's, sent again
  const swallow = e => { e.preventDefault(); e.stopPropagation(); };
  const drop = () => { if (due) clearTimeout(due.timer); due = null; };
  const show = () => {
    const m = due;
    if (!m) return;
    drop();
    if (wheel || asking()) return;
    const target = m.target.isConnected ? m.target : document.elementFromPoint(m.x, m.y);
    if (!target) return;
    again = true;
    let taken = false;
    try { taken = !target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, composed: true, view: window, button: 2, clientX: m.x, clientY: m.y, screenX: m.sx, screenY: m.sy })); } finally { again = false; }
    if (!taken) selectionMenu(m.x, m.y);
  };
  window.addEventListener('mousedown', e => {
    if (e.button !== 0 && e.button !== 2) return;
    const now = performance.now();
    went[e.button] = now;
    if (!(now - went[2 - e.button] <= PRESS_GAP) || wheel || asking()) return;
    swallow(e);
    second = e.button;
    drop();
    closeMenu();
    openWheel([], { x: e.clientX, y: e.clientY });
  }, true);
  window.addEventListener('mouseup', e => {
    delete went[e.button];
    if (e.button === second) { second = null; swallow(e); }
    else if (e.button === 2) show();
  }, true);
  window.addEventListener('contextmenu', e => {
    if (again) return;
    if (second !== null || wheel) { swallow(e); return; }
    // Not a right press's: the keyboard's, a Control-click's, or one
    // that comes when the button is let go, as some systems have it.
    if (went[2] === undefined) return;
    const field = e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]');
    if (field && !field.classList.contains('xterm-helper-textarea')) return;
    swallow(e);
    drop();
    due = { target: e.target, x: e.clientX, y: e.clientY, sx: e.screenX, sy: e.screenY, timer: setTimeout(show, MENU_HOLD) };
  }, true);
  window.addEventListener('blur', () => { delete went[0]; delete went[2]; second = null; drop(); });
}

/// The menu of a right press where the page has none: *Copy* for what
/// is selected (WebKit selects the word under a right press), through
/// the page's own copy, so that a PDF's text goes the way ⌘C takes it.
function selectionMenu(x, y) {
  const sel = document.getSelection();
  if (!sel || sel.isCollapsed) return;
  const ranges = Array.from({ length: sel.rangeCount }, (_, i) => sel.getRangeAt(i).cloneRange());
  menuAt(x, y, [{ title: t('Copy'), run: () => {
    const now = document.getSelection();
    now.removeAllRanges();
    for (const r of ranges) now.addRange(r);
    document.execCommand('copy');
  } }]);
}

/// The wheel's pick: a shell on `h` in the group with the keyboard, the
/// window staying on the host it shows. The shell is for the moment:
/// the window does not bring it back when it opens again (`restore`),
/// and the host picked once more gets the shell the wheel opened there
/// while it runs, so that picking back and forth piles up no tabs.
function wheelShell(h) {
  const x = terms.find(x => x.wheel && x.host === h && !x.ended);
  if (x) select(x); else openTab('shell', '', null, false, { restore: false, host: h }).wheel = true;
}

/// A dialog is up: the wheel waits until it is answered.
const asking = () => !!document.querySelector('.backdrop');

/// host-prev, host-next: the wheel, opened if need be, its mark moved
/// up or down: from the middle to the top (this machine) or the bottom.
function wheelMove(dx, dy, e) {
  clearTimeout(chordTimer);
  chordTimer = null;
  if (!wheel && asking()) return;
  if (!wheel) openWheel(Object.values(MOD_FLAGS).filter(f => e && e[f]));
  wheel.move(dx, dy);
}

/// `mods`: the modifiers that hold the wheel up, letting go of which
/// picks; none for a wheel that stays until a click or a key.
/// `press`: where the mouse's two buttons went down, for a wheel they
/// opened (`watchWheelPress`). It is drawn round that point, as far as
/// the window has the room, and while a button is held the pointer
/// chooses by the way it lies from the centre, at any distance past the
/// middle, or by the row of the list it is over: back in the middle
/// nothing is marked, so letting go there opens nothing. Letting a
/// button go picks once the pointer has chosen a host of the wheel; let
/// go where they were pressed, or with the list up, the wheel stays up
/// for a click on a host, the keys, or a click in the middle or outside
/// to put it away.
function openWheel(mods, press) {
  const s = currentState();
  let { all, slices: hosts, rest, pinned, room } = wheelLayout();
  const n = hosts.length;
  const more = hosts.indexOf(MORE);
  let index = -1;          // the slice marked; -1: the middle, nothing chosen
  let row = -1;            // the row marked in the list; -1 with none (the mark on the wheel, the mouse on the slice)
  let rows = [];           // the list's hosts as drawn
  let rowEls = [];
  let filter = '';         // what was typed over the list
  let keyboard = null;     // what had the keyboard before the list took the typing
  // Big enough for the names, within the window.
  const R = Math.min(Math.max(190, 70 + n * 15), Math.min(innerWidth, innerHeight) / 2 - 28);
  const lr = R * 0.72, hub = Math.max(28, R * 0.16), size = 2 * R + 16;
  const NS = 'http://www.w3.org/2000/svg';
  const sv = (tag, attrs) => { const x = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) x.setAttribute(k, v); return x; };
  const svg = sv('svg', { class: 'ring', viewBox: `${-R - 8} ${-R - 8} ${size} ${size}`, width: size, height: size });
  // The mark: a beam of the accent from the centre, fading out towards
  // the rim, over the slice marked.
  const grad = sv('radialGradient', { id: 'wheelglow', cx: 0, cy: 0, r: R, gradientUnits: 'userSpaceOnUse' });
  for (const [at, alpha, light] of [['0%', 0, 70], ['16%', 0.85, 55], ['45%', 0.55, 20], ['100%', 0, 0]]) grad.append(sv('stop', { offset: at, style: `stop-color: color-mix(in srgb, var(--accent), white ${light}%); stop-opacity: ${alpha}` }));
  // The halo under everything: the middle a little darker, fading out past the rim.
  const halo = sv('radialGradient', { id: 'wheelhalo', cx: 0, cy: 0, r: R * 1.5, gradientUnits: 'userSpaceOnUse' });
  for (const [at, alpha] of [['0%', 0.4], ['35%', 0.3], ['100%', 0]]) halo.append(sv('stop', { offset: at, style: `stop-color: black; stop-opacity: ${alpha}` }));
  // The beam's edges softened.
  const soft = sv('filter', { id: 'wheelsoft', x: '-20%', y: '-20%', width: '140%', height: '140%' });
  soft.append(sv('feGaussianBlur', { stdDeviation: Math.max(4, R / 30) }));
  // The middle with nothing marked: the beam's light in red, round the
  // ✕ and with no edge, lighter at its heart and fading out.
  const ember = sv('radialGradient', { id: 'wheelember' });
  for (const [at, alpha, light] of [['0%', 0.8, 30], ['30%', 0.6, 12], ['62%', 0.22, 0], ['100%', 0, 0]]) ember.append(sv('stop', { offset: at, style: `stop-color: color-mix(in srgb, var(--red), white ${light}%); stop-opacity: ${alpha}` }));
  const defs = sv('defs', {});
  defs.append(grad, halo, soft, ember);
  svg.append(defs, sv('circle', { class: 'halo', cx: 0, cy: 0, r: R * 1.5 }));
  const angle = i => i / n * 2 * Math.PI - Math.PI / 2;
  const P = (rad, a) => `${(rad * Math.cos(a)).toFixed(2)} ${(rad * Math.sin(a)).toFixed(2)}`;
  const nameOf = h => h === LOCAL ? t('Local') : h === MORE ? t('{n} more', { n: rest.length }) : h;
  const statusOf = h => statusSummary(s && s.statuses[h]);
  const colourOf = h => h === LOCAL ? 'local' : hostColor(s && s.statuses[h], s && s.locked.includes(h));
  const box = el('div.wheel', { style: `width:${size}px;height:${size}px` });
  const slices = [], labels = [];
  hosts.forEach((h, i) => {
    const a0 = angle(i - 0.5), a1 = angle(i + 0.5), am = angle(i);
    // A wedge from the centre to the rim (one host: the whole disc).
    const d = n === 1
      ? `M ${-R} 0 A ${R} ${R} 0 1 1 ${R} 0 A ${R} ${R} 0 1 1 ${-R} 0 Z`
      : `M 0 0 L ${P(R, a0)} A ${R} ${R} 0 0 1 ${P(R, a1)} Z`;
    const g = sv('g', { class: 'slice' });
    g.append(sv('path', { d }));
    g.addEventListener('mouseenter', () => { if (!held) mark(i); });
    g.addEventListener('click', () => { mark(i); pick(); });
    svg.append(g);
    slices.push(g);
    // The label over the slice's middle, no wider than the slice.
    const wide = Math.max(60, 2 * Math.PI * lr / n - 8);
    const label = el('div.wlabel', { style: `max-width:${wide.toFixed(0)}px` });
    label.at = [size / 2 + lr * Math.cos(am), size / 2 + lr * Math.sin(am)];
    labels.push(label);
  });
  // The middle, over the slices' points: nothing is chosen there. A
  // ✕, its glow, and the room the pointer has to be in it.
  const hubEl = sv('g', { class: 'hub' });
  hubEl.append(sv('circle', { class: 'glow', cx: 0, cy: 0, r: (hub * 1.9).toFixed(1) }), sv('circle', { class: 'room', cx: 0, cy: 0, r: hub.toFixed(1) }));
  hubEl.addEventListener('mouseenter', () => { if (!held) mark(-1); });
  hubEl.addEventListener('click', () => close());
  svg.append(hubEl);
  const centre = el('div.centre', icon('close'));
  // The list's search field: what is typed, and a caret while typing
  // reaches it (no modifier holding the wheel up).
  const fieldEl = el('div.wheelfield', icon('search'), el('span.typed'), el('span.caret'));
  const rowsEl = el('div.rows');
  const list = el('div.wheellist', { style: `width:${LIST_WIDTH}px` }, fieldEl, rowsEl);
  box.append(svg, ...labels, centre, list);
  const back = el('div.wheelback', { onmousedown: ev => { if (ev.target === back) close(); } }, box);
  // A slice's label: a dot in the host's colour (a laptop for this
  // machine, a list for the rest) and the name, centred on its spot at
  // whole pixels (a half pixel either way, and the text blurs); under a
  // host's name its state, shown while it is the one marked.
  const fill = () => labels.forEach((l, i) => {
    const h = hosts[i];
    l.replaceChildren(h === LOCAL ? icon('laptop') : h === MORE ? icon('list') : el('span.dot', { class: colourOf(h) }), el('span.name', nameOf(h)));
    if (h !== LOCAL && h !== MORE) l.append(el('span.state', statusOf(h)));
    l.style.left = `${Math.round(l.at[0] - l.offsetWidth / 2)}px`;
    l.style.top = `${Math.round(l.at[1] - l.offsetHeight / 2)}px`;
  });
  // The list of the rest, and under a line the hosts pinned, which have
  // their slices: that is where a pin is taken off. With something
  // typed, every host whose name has it.
  const listed = () => more >= 0 && index === more;
  const drawList = () => {
    const f = filter.toLowerCase();
    rows = f ? all.filter(a => a.toLowerCase().includes(f)) : [...rest, ...pinned];
    rowsEl.replaceChildren();
    rowEls = rows.map((a, j) => {
      const on = pinned.includes(a);
      const pin = on || pinned.length < room
        ? el('span.pin', { class: on ? 'on' : '', title: on ? t('Take off the wheel (Space)') : t('Pin to the wheel (Space)') }, icon('pin'))
        : null;
      const e = el('div.wheelrow', { onclick: ev => { if (ev.target.closest('.pin')) togglePin(a); else { mark(more, j); pick(); } } },
        el('span.dot', { class: colourOf(a) }), el('span.name', a), pin);
      if (!f && j === rest.length) rowsEl.append(el('div.wheelsep'));
      rowsEl.append(e);
      return e;
    });
    if (!rows.length) rowsEl.append(el('div.none', t('No such host')));
    fieldEl.children[1].textContent = filter;
    fieldEl.classList.toggle('live', !mods.length);
  };
  const mark = (i, r = -1) => {
    index = i;
    row = listed() ? r : -1;
    // The beam starts again from the centre for the slice newly marked.
    slices.forEach((g, j) => { if (j === index && !g.classList.contains('marked')) { g.classList.remove('marked'); void g.getBoundingClientRect(); } g.classList.toggle('marked', j === index); });
    labels.forEach((l, j) => l.classList.toggle('marked', j === index));
    hubEl.classList.toggle('marked', index < 0);
    centre.classList.toggle('marked', index < 0);
    if (listed() !== list.classList.contains('shown')) {
      list.classList.toggle('shown', listed());
      filter = '';
      if (listed()) { drawList(); if (!mods.length) typeHere(); }
    }
    rowEls.forEach((e, j) => e.classList.toggle('marked', j === row));
    const e = rowEls[row];
    if (e && e.offsetTop < rowsEl.scrollTop) rowsEl.scrollTop = e.offsetTop;
    else if (e && e.offsetTop + e.offsetHeight > rowsEl.scrollTop + rowsEl.clientHeight) rowsEl.scrollTop = e.offsetTop + e.offsetHeight - rowsEl.clientHeight;
  };
  // The keyboard taken from the terminal while the list is typed over:
  // with an input method on, a letter typed at a terminal starts a
  // composition there instead of reaching the list. `close` gives it
  // back.
  const typeHere = () => {
    const a = document.activeElement;
    if (!a || a === document.body) return;
    keyboard = a;
    a.blur();
  };
  // The mark out of the middle to the slice that lies the arrow's way;
  // then to the neighbour that lies the way the arrow points: of the
  // two hosts beside it on the circle, the one the step to which goes
  // the arrow's way (at the top, → is the clockwise one; on the right
  // side, ↓ is; from a host at the upper right, ↑ is the one at the
  // top). At the far side that way (↑ at the top, → at the rightmost
  // host) neither does, and the mark stays: the circle is traced with
  // →, ↓, ←, ↑ in turn, the way it is drawn. A key that brings the
  // mark to the "more" slice marks the first host of its list too: ↓
  // and ↑ walk the list and stay at its ends, ← and → are back on the
  // wheel.
  const first = () => rows.length ? 0 : -1;
  const to = i => mark(i, i === more ? 0 : -1);
  const move = (dx, dy) => {
    if (listed() && dy) {
      mark(more, row < 0 ? first() : Math.max(0, Math.min(row + dy, rows.length - 1)));
      return;
    }
    if (index < 0) {
      let best = 0, most = -Infinity;
      for (let i = 0; i < n; i++) { const d = Math.cos(angle(i)) * dx + Math.sin(angle(i)) * dy; if (d > most + 1e-9) { most = d; best = i; } }
      to(best);
      return;
    }
    if (n < 2) return;
    const a = angle(index), px = Math.cos(a), py = Math.sin(a);
    const cosTo = i => { const b = angle(i), vx = Math.cos(b) - px, vy = Math.sin(b) - py; return (vx * dx + vy * dy) / Math.hypot(vx, vy); };
    const cw = cosTo(index + 1), ccw = cosTo(index - 1);
    if (Math.max(cw, ccw) < 0.1) return;
    to((index + (cw >= ccw ? 1 : n - 1)) % n);
  };
  const close = () => {
    back.remove();
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', onUp, true);
    window.removeEventListener('mousemove', onDrag, true);
    window.removeEventListener('mouseup', onRelease, true);
    window.removeEventListener('mousemove', track, true);
    window.removeEventListener('blur', close);
    wheel = null;
    if (keyboard && keyboard.isConnected && (!document.activeElement || document.activeElement === document.body)) keyboard.focus();
  };
  // The wheel stays up without its modifiers: the keys are plain from
  // here on, and over the list letters filter.
  const stay = () => {
    mods = [];
    if (listed()) typeHere();
    fieldEl.classList.add('live');
  };
  // The modifiers, or the mouse's buttons, let go: the pick, but over
  // the list nothing, which is walked with nothing held.
  const letGo = () => { if (listed()) stay(); else pick(); };
  const pick = () => {
    if (index < 0) { close(); return; }
    if (hosts[index] === MORE && row < 0) { stay(); return; }
    const h = row >= 0 ? rows[row] : hosts[index];
    close();
    // The quick terminal has no host menu: there the wheel is what
    // switches, its shells starting again on the host picked.
    if (quick) switchQuick(h); else wheelShell(h);
  };
  // A host gets a slice of its own, or gives it back: the slices are
  // drawn again, the list with them.
  const togglePin = a => {
    pinToWheel(a, !pinned.includes(a));
    const next = wheelLayout();
    if (next.slices.length !== n || next.slices.indexOf(MORE) !== more) { close(); return; }
    ({ all, slices: hosts, rest, pinned, room } = next);
    fill();
    drawList();
    mark(more, row < 0 ? row : Math.min(row, rows.length - 1));
  };
  const refilter = text => {
    filter = text;
    drawList();
    mark(more, first());
  };
  // The keys are the wheel's while it is up: the arrows, ↩ and Esc, and
  // over the list Space (the pin of the row marked) and, with no
  // modifier holding the wheel up, what is typed. A key that is none of those, with the
  // modifiers still held, is a shortcut of the window's (⌘⇧T): the
  // wheel goes and the key goes on to what it always did. The modifiers
  // are let go (`letGo`) on their own key-up, or on the first key
  // pressed or let go without them, for a web view that does not report
  // a modifier's own up: over the list that key is then the list's.
  const onKey = ev => {
    if (mods.some(k => !ev[k])) {
      if (!listed()) { ev.preventDefault(); ev.stopPropagation(); pick(); return; }
      stay();
    }
    const dir = ARROWS[ev.key];
    const pins = listed() && ev.key === ' ';
    const types = listed() && !mods.length && !ev.metaKey && !ev.ctrlKey && !ev.altKey && (ev.key === 'Backspace' || ev.key.length === 1 && ev.key !== ' ');
    if (!dir && !pins && !types && ev.key !== 'Enter' && ev.key !== 'Escape' && !MODIFIER_KEYS.has(ev.key) && mods.every(k => ev[k])) { close(); return; }
    ev.preventDefault();
    ev.stopPropagation();
    if (dir) move(dir[0], dir[1]);
    else if (ev.key === 'Enter') pick();
    else if (ev.key === 'Escape') { if (filter) refilter(''); else close(); }
    else if (pins) { if (row >= 0) togglePin(rows[row]); }
    else if (types) refilter(ev.key === 'Backspace' ? filter.slice(0, -1) : filter + ev.key);
  };
  const onUp = ev => { if (mods.some(k => !ev[k])) letGo(); };
  // The mouse's buttons held (`press`): the pointer's moves are the
  // wheel's, none reaching the page under it, where the first button's
  // press may have begun a selection that would follow them.
  let held = !!press;      // a button of the two is still down
  let moved = false;       // the pointer left the spot they were pressed at
  let chose = false;       // and has been out of the middle since
  let cx = 0, cy = 0;      // the wheel's centre in the window
  const over = (ev, what) => ev.target instanceof Element ? ev.target.closest(what) : null;
  const onDrag = ev => {
    ev.stopPropagation();
    if (!held) return;
    if (!moved && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) < PRESS_SLACK) return;
    moved = true;
    if (over(ev, '.wheellist')) {
      chose = true;
      const j = rowEls.indexOf(over(ev, '.wheelrow'));
      if (j >= 0 && j !== row) mark(more, j);
      return;
    }
    const dx = ev.clientX - cx, dy = ev.clientY - cy;
    const out = Math.hypot(dx, dy) > hub;
    if (out) chose = true;
    const i = out ? (Math.round((Math.atan2(dy, dx) + Math.PI / 2) / (2 * Math.PI) * n) + n) % n : -1;
    if (i !== index || row !== -1) mark(i);
  };
  // A button let go over a row of the list is a click on it, on its pin
  // or on its host: no click comes of a press that began before the
  // wheel was there.
  const onRelease = ev => {
    if (!held) return;
    held = false;
    if (!chose) return;
    const j = rowEls.indexOf(over(ev, '.wheelrow'));
    if (j < 0) letGo();
    else if (over(ev, '.pin')) togglePin(rows[j]);
    else { mark(more, j); pick(); }
  };
  // The pointer over a row marks it once the pointer itself has moved:
  // a list scrolled by the keys brings other rows under a pointer at
  // rest, and the web view tells of that as of a move.
  let px = NaN, py = NaN;
  const track = ev => { px = ev.screenX; py = ev.screenY; };
  list.addEventListener('mouseover', ev => {
    if (held || !(ev.screenX !== px || ev.screenY !== py) || px !== px) return;
    const j = rowEls.indexOf(over(ev, '.wheelrow'));
    if (j >= 0 && j !== row) mark(more, j);
  });
  fieldEl.addEventListener('click', stay);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', onUp, true);
  if (press) {
    window.addEventListener('mousemove', onDrag, true);
    window.addEventListener('mouseup', onRelease, true);
  }
  window.addEventListener('mousemove', track, true);
  window.addEventListener('blur', close);
  document.body.append(back);
  // Round the pointer for the mouse's wheel, moved off the window's
  // middle by whole pixels and no further than leaves the ring inside
  // the window; and with a "more" slice no lower than leaves its list
  // `LIST_ROOM` under it, where the window is that high.
  const most = room => Math.max(0, (room - size) / 2);
  const off = (at, room) => Math.round(Math.max(-most(room), Math.min(most(room), at - room / 2)));
  const listTop = Math.round(size / 2 + lr + 20);
  let top = press ? off(press.y, innerHeight) : 0;
  if (more >= 0) top = Math.round(Math.max(-most(innerHeight), Math.min(top, innerHeight - 12 - LIST_ROOM - listTop - (innerHeight - size) / 2)));
  box.style.left = `${press ? off(press.x, innerWidth) : 0}px`;
  box.style.top = `${top}px`;
  const r = box.getBoundingClientRect();
  cx = r.left + r.width / 2;
  cy = r.top + r.height / 2;
  list.style.left = `${Math.round((size - LIST_WIDTH) / 2)}px`;
  list.style.top = `${listTop}px`;
  rowsEl.style.maxHeight = `${Math.round(Math.max(84, innerHeight - r.top - listTop - 52))}px`;
  fill();
  mark(-1);
  wheel = { move };
}

// MARK: immersive mode

let immersive = false;   // the terminals alone (⌘⇧I): no bar, column or tab rows

/// The quick terminal's look for a Console window: the top bar, the
/// column and the groups' tab rows go, and on macOS the title bar with
/// its buttons, so the terminals have the whole window; the same key
/// brings everything back. Not kept: a window opens with its bars,
/// whatever it was closed in. The window is then moved by the keys
/// that put it in a half or a quarter of the screen (snap-*), there
/// being no bar to drag it by.
function setImmersive(on) {
  if (quick) return;
  immersive = on;
  document.body.classList.toggle('immersive', on);
  if (!on && sideVisit) { sideVisit = false; document.body.classList.remove('sidevisit'); }
  if (!on && leftVisit) { leftVisit = false; document.body.classList.remove('leftvisit'); }
  if (!on) fitWindow(true);
  shownNow();
  // The terminals padded afresh (`fitTerm`: none in immersive mode), once
  // the bars have gone or come back.
  requestAnimationFrame(() => { for (const x of terms) if (x.fit && !x.box.classList.contains('hidden')) x.fit.fit(); });
  invoke('console_immersive', { on }).catch(() => {});
  // The title bar's coming and going takes the keyboard from the web
  // view (the window's first responder changes with its style, and a
  // focus the page already has does not ask for it back): the terminal
  // lets go and takes it again once that has settled.
  const back = () => { const x = activeTab(); if (x && x.term) { x.term.blur(); x.term.focus(); } };
  setTimeout(back, 120);
  setTimeout(back, 500);
  saveLayout();
}

/// The window in a half of the screen (`h` 'left' or 'right', `v` 'top'
/// or 'bottom'), a quarter when both, the whole work area with 'full';
/// an axis not given keeps the half the window is in now.
function snapWindow(h, v) {
  if (quick) return;
  invoke('window_snap', { h: h || null, v: v || null }).catch(err => toast(String(err), true));
}

// MARK: the click that brings the window forward

/// On macOS the click that brings the window to the front reaches the
/// page (`accept_first_mouse`, windows.rs): AppKit kept it to itself,
/// and WebKit gave the keyboard back to whatever had it, the column or
/// a field, so a click on a terminal took two. It does nothing more than
/// before: on a terminal or a preview it gives the tab the keyboard, a
/// text field takes it as from any click, and anywhere else it is
/// swallowed whole, its mouseup and click too: no button pressed, no row
/// opened, nothing sent to a program through the terminal (a tmux pane
/// picked, vim's cursor moved) and the selection kept. That click is one
/// while the page does not have the keyboard or just after it came back
/// from another window or application: WebKit says the window is active
/// before the click or after it, depending on how it came forward.
function watchFirstClick() {
  let away = false;        // the keyboard went to another window or application
  let back = -Infinity;    // when it came back (performance.now())
  let swallow = false;     // the rest of a swallowed click
  window.addEventListener('blur', () => { if (!document.hasFocus()) away = true; });
  window.addEventListener('focus', () => { if (away) { away = false; back = performance.now(); } });
  window.addEventListener('mousedown', e => {
    swallow = false;
    if (e.button !== 0 || !(away || !document.hasFocus() || performance.now() - back < 100)) return;
    away = false;
    back = -Infinity;
    if (e.target.closest('input.text')) return;
    e.preventDefault();
    e.stopPropagation();
    swallow = true;
    const x = terms.find(y => y.box.contains(e.target));
    if (x) select(x);
  }, true);
  const rest = e => { if (swallow) { e.preventDefault(); e.stopPropagation(); } };
  window.addEventListener('mouseup', e => { rest(e); setTimeout(() => { swallow = false; }); }, true);
  window.addEventListener('click', rest, true);
}

// MARK: the column

// The right side bar's panel open, the same whichever host it shows,
// kept on this machine.
const sideKey = () => 'console-side';
const savedSide = () => { try { return localStorage.getItem(sideKey()) || 'status'; } catch { return 'status'; } };
let side = savedSide();

// The order of the panels' buttons, which a drag of one changes; kept on
// this machine for every window. Jobs and Containers, which not every
// host has, come last until then, so that the others keep their places.
const ORDER_KEY = 'console-side-order';
let panelOrder = [];
function readOrder() {
  let kept = null;
  try { kept = JSON.parse(localStorage.getItem(ORDER_KEY)); } catch {}
  panelOrder = [...new Set([...(Array.isArray(kept) ? kept.filter(k => PANELS.includes(k)) : []), ...PANELS])];
}
readOrder();

/// A panel's button pressed: a drag up or down the strip moves it among
/// the others, and is no click then. (Mouse events: an HTML drag lands
/// nowhere on macOS.)
function dragPanel(e, key) {
  if (e.button !== 0) return;
  const tab = e.currentTarget, from = e.clientY;
  let moved = false;
  const move = m => {
    if (!moved && Math.abs(m.clientY - from) < 5) return;
    if (!moved) { moved = true; tab.classList.add('dragged'); }
    const others = [...tabsBox.children].filter(x => x !== tab);
    const next = others.find(x => { const r = x.getBoundingClientRect(); return m.clientY < r.top + r.height / 2; }) || null;
    if (tab.nextElementSibling !== next) tabsBox.insertBefore(tab, next);
  };
  const up = () => {
    window.removeEventListener('mousemove', move, true); window.removeEventListener('mouseup', up, true);
    tab.classList.remove('dragged');
    if (!moved) return;
    const still = c => { c.stopPropagation(); c.preventDefault(); };
    window.addEventListener('click', still, true);
    setTimeout(() => window.removeEventListener('click', still, true));
    // The panels without a button now keep their places among the rest.
    const next = tab.nextElementSibling, rest = panelOrder.filter(k => k !== key);
    const before = tab.previousElementSibling;
    rest.splice(before ? rest.indexOf(before.dataset.key) + 1 : next ? rest.indexOf(next.dataset.key) : 0, 0, key);
    panelOrder = rest;
    try { localStorage.setItem(ORDER_KEY, JSON.stringify(panelOrder)); } catch {}
    renderSide(true);
  };
  window.addEventListener('mousemove', move, true);
  window.addEventListener('mouseup', up, true);
}

/// The panels of the right side bar in their order: Jobs and Containers
/// while a host of theirs or the one selected has any, or they are open.
function sideTabs() {
  const has = (key, at) => openSide() === key || [host, ...shownIn(key)].some(h => { const w = watches.get(h), v = w && w.has; return !!(v && v[at]); });
  return [
    { key: 'status', title: t('Status'), icon: 'gauge' },
    { key: 'sessions', title: t('Sessions'), icon: 'terminal' },
    { key: 'ports', title: t('Ports'), icon: 'network' },
    { key: 'diff', title: t('Diff'), icon: 'gitcompare' },
    { key: 'files', title: t('Files'), icon: 'folder' },
    has('jobs', 0) ? { key: 'jobs', title: t('Jobs'), icon: 'clock' } : null,
    has('containers', 1) ? { key: 'containers', title: t('Containers'), icon: 'box' } : null].filter(Boolean).sort((a, b) => panelOrder.indexOf(a.key) - panelOrder.indexOf(b.key));
}

// The column folds away to its strip of tabs and the terminals take the
// window, the way an editor's side bar does: a click on the tab that is
// open, a drag of its edge well under its minimum width, or ⌘⇧S; a
// click on a tab, or a drag back out, brings it back. The choice is
// kept on this machine.
function setSideHidden(hidden, remember = true, fitted = false) {
  sideHidden = hidden;
  if (!fitted) fitBeside('side', hidden);
  if (remember) { try { localStorage.setItem('console-side-hidden', sideHidden ? '1' : '0'); } catch {} }
  // Folded or unfolded at once, a drag of its edge under way included,
  // which holds the drawing of what is in it.
  sideEl.classList.toggle('collapsed', sideHidden);
  renderSide();
  renderTerms();
}
function toggleSide() {
  // Immersive: the column out for a look, or back (the keyboard with it
  // leaves first); folding and unfolding are for the window with bars.
  if (immersive) { if (sideVisit) leaveSide(); else enterSide(); return; }
  setSideHidden(!sideHidden);
}

// MARK: the room for the side bars

// A window without room for both side bars beside the terminals (half a
// small screen) first squeezes them (app.css), then folds one away and at
// last both, the right one first; they come back with the room. One
// opened by hand there stays, and the other folds until it is shut. None
// of this is kept: `cramped` says why one is folded, for want of room in
// the window ('window') or beside the other one, by that one's name.
const STRIP = 39, LEFT_LEAST = 180, SIDE_LEAST = 300, TERM_LEAST = 300;
const cramped = { left: null, side: null };
let windowWidth = innerWidth;
const roomFor = (left, side) => STRIP + (left ? LEFT_LEAST : 0) + (side ? SIDE_LEAST : STRIP) + TERM_LEAST <= innerWidth;

function foldFor(which, why) {
  cramped[which] = why;
  if (which === 'left') setLeftHidden(!!why, false, true); else setSideHidden(!!why, false, true);
}

/// The window has another width, or (`anew`) its bars again.
function fitWindow(anew = false) {
  const wider = anew || innerWidth > windowWidth, narrower = anew || innerWidth < windowWidth;
  windowWidth = innerWidth;
  if (quick || immersive) return;
  if (narrower) {
    if (!sideHidden && !roomFor(!leftHidden, true)) foldFor('side', 'window');
    if (!leftHidden && !roomFor(true, !sideHidden)) foldFor('left', 'window');
  }
  if (!wider) return;
  if (cramped.left && roomFor(true, !sideHidden)) foldFor('left', null);
  if (cramped.side && roomFor(!leftHidden, true)) foldFor('side', null);
}

/// `which` was opened or shut by hand (or for the keyboard's visit).
function fitBeside(which, hidden) {
  const other = which === 'left' ? 'side' : 'left', otherHidden = other === 'left' ? leftHidden : sideHidden;
  cramped[which] = null;
  if (quick || immersive) return;
  if (!hidden) { if (!otherHidden && !roomFor(true, true)) foldFor(other, which); }
  else if (cramped[other] === which) foldFor(other, null);
}

// MARK: the keyboard in the column

// The column is one more place the keyboard goes, left of the leftmost
// group: ⌘⌥← from there (or ⌘⇧L from anywhere) takes it in, ⌘⌥→, Esc or
// ⌘⇧L again bring it back to the terminal. A column folded away is
// unfolded for the keyboard's visit and folds again when it leaves,
// whether by those keys or because what it did opened a tab (a session
// attached, a file previewed, a shell in a directory), whose terminal
// takes the keyboard: the column is browsed and gets out of the way.
// Inside, Tab and ⇧Tab go from tab to tab; the Files tree has its own
// keys (arrows, ↩); the lists of sessions, jobs, containers and ports
// are walked with ↑ ↓ and ↩ does what a click does (⇧↩ a double click:
// a session's tab kept).
let sideKbd = false;    // the keyboard is in the column
let sidePeek = false;   // the column was unfolded for it, and folds when it leaves
let sideVisit = false;  // an immersive window's column is out for the visit (body.sidevisit)
const kbdRows = {};     // the row marked in each tab, by the tab's key

const SIDE_ROWS = '.session:not(.inert), .arow, .drow';
const sideRows = () => sideKbd && side !== 'status' ? [...sideBody.querySelectorAll(SIDE_ROWS)] : [];

/// The marked row drawn (after every render of the column).
function applyKbdRow() {
  const rows = sideRows();
  for (const r of rows) r.classList.remove('kbd');
  if (!rows.length) return;
  const i = Math.max(0, Math.min(rows.length - 1, kbdRows[side] || 0));
  kbdRows[side] = i;
  rows[i].classList.add('kbd');
  rows[i].scrollIntoView({ block: 'nearest' });
}

/// Where the keyboard goes in the column: the body (its lists walked by
/// the keys below, the Status tab scrolled).
function focusSideContent() {
  // The part of the host selected, or the first.
  const all = [...sideBody.querySelectorAll('.partbody')];
  const at = all.find(b => b.dataset.host === host) || all[0] || sideBody;
  const tree = openSide() === 'files' ? at.querySelector('.pane .tree') : null;
  (tree || at).focus({ preventScroll: true });
  if (tree) return;
  applyKbdRow();
}

function enterSide() {
  if (quick || sideKbd) return;
  if (sideHidden) { sidePeek = true; setSideHidden(false, false); }
  // An immersive window has no column on screen: it comes out for the
  // visit and goes back with the keyboard.
  if (immersive && !sideVisit) { sideVisit = true; document.body.classList.add('sidevisit'); renderSide(); }
  sideKbd = true;
  sideEl.classList.add('kbd');
  renderSideNow();
  refreshPorts();
  focusSideContent();
}

/// Back to the terminal (`focus`), or merely noting that the keyboard
/// has gone elsewhere; a column unfolded for the visit folds again.
function leaveSide(focus = true) {
  if (!sideKbd) return;
  sideKbd = false;
  sideEl.classList.remove('kbd');
  for (const r of sideBody.querySelectorAll('.kbd')) r.classList.remove('kbd');
  if (sidePeek) { sidePeek = false; setSideHidden(true, false); }
  if (sideVisit) { sideVisit = false; document.body.classList.remove('sidevisit'); shownNow(); }
  if (focus) { const x = activeTab(); if (x && x.term) x.term.focus(); else if (x && x.preview) x.preview.focus(); }
}

/// The next or the previous tab of the column (Tab, ⇧Tab).
function stepSideTab(step) {
  const all = sideTabs();
  const i = Math.max(0, all.findIndex(x => x.key === side));
  side = all[(i + step + all.length) % all.length].key;
  try { localStorage.setItem(sideKey(), side); } catch {}
  renderSideNow();
  refreshPorts();
  focusSideContent();
}

/// The column's keys while the keyboard is in it.
function sideKeys(e) {
  if (!sideKbd) return;
  if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); stepSideTab(e.shiftKey ? -1 : 1); return; }
  if (e.key === 'Escape') { e.preventDefault(); leaveSide(); return; }
  const rows = sideRows();
  if (!rows.length) return;
  const i = kbdRows[side] || 0;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); kbdRows[side] = i + (e.key === 'ArrowDown' ? 1 : -1); applyKbdRow(); }
  else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); kbdRows[side] = e.key === 'Home' ? 0 : rows.length - 1; applyKbdRow(); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    const r = rows[Math.min(i, rows.length - 1)];
    if (e.shiftKey && r.ondblclick) r.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); else r.click();
  }
}

// The column is drawn once a frame at most, however many changes ask
// for it in between, and not at all when what it would show is what it
// shows (`sideInputs`). Nor while the pointer is busy in it: a column
// drawn anew between a button's mousedown and mouseup takes the click
// with it (the interval's menu, open over a `<select>` drawn anew,
// lands on nothing), and a text selected in it (an address, an error)
// would go; it is drawn once that is over.
let sideFrame = 0;      // a drawing asked for, at the next frame
let sideDrawn = null;   // what the column was last drawn from
let sideHeld = false;   // a drawing waits for the pointer or the selection
let sideMouse = false;  // a mouse button went down in the column or its strip of tabs
let lastShown = null;   // the tab on screen at the last drawing asked for (`shownNow`)

/// The column drawn at the next frame; `force` even when its inputs look
/// the same (the Ports tab's forwards, which it does not see).
function renderSide(force = false) {
  if (force) sideDrawn = null;
  shownNow();
  if (!sideFrame) sideFrame = requestAnimationFrame(() => { sideFrame = 0; drawSide(); });
}

/// The column drawn now, for what goes on in it right after (the
/// keyboard's visit, the Files tab shown).
function renderSideNow() {
  cancelAnimationFrame(sideFrame);
  sideFrame = 0;
  shownNow();
  drawSide(true);
}

/// The tab on screen changed (another tab, the column back out): it is
/// read now, not at the next tick, while the readings are on.
function shownNow() {
  const k = columnOn() ? openSide() : null;
  if (k === lastShown) return;
  lastShown = k;
  syncWatches();
  if (k === 'diff') readDiffs(); else if (k) for (const w of live()) w.poll();
}

/// The Ports panel's forwards asked for again, of every host it shows.
function refreshPorts() {
  if (openSide() === 'ports') for (const h of hostsOf('ports')) watchOf(h).ports.refresh();
}

function sideBusy() {
  if (sideMouse) return true;
  const a = document.activeElement;
  if (a && a.tagName === 'SELECT' && sideEl.contains(a)) return true;
  const sel = document.getSelection();
  return !!(sel && !sel.isCollapsed && (sideBody.contains(sel.anchorNode) || sideBody.contains(sel.focusNode)));
}

/// What the column shows, as a string: the panel open and what its parts
/// draw from, so that a reading that changed nothing there (the Sessions
/// panel while only the load moved) draws nothing.
function sideInputs() {
  const key = openSide();
  const s = currentState();
  const parts = partsOf(key), all = parts.length;
  const shown = sideHidden ? null : parts.map(o => {
    const shut = all > 1 && o.shut, may = mayRead(o.host), w = shut && key !== 'status' ? null : watches.get(o.host);
    return [o, may, s && s.statuses[o.host], s && s.locked.includes(o.host),
      key === 'files' || !may ? null : key === 'diff' ? (shut ? null : diffInputs(o.host)) : w ? (shut ? w.brief()?.textContent : w.inputs(key)) : null];
  });
  return JSON.stringify([host, key, sideHidden, sideTabs().map(x => x.key), s && s.hosts.map(h => h.alias), shown, procTree, procSort, interval]);
}

/// Watch for the end of what holds the column's drawing back.
function watchSideHold() {
  const flush = () => { if (sideHeld && !sideBusy()) renderSide(); };
  const down = () => { sideMouse = true; };
  // After the click that follows the mouseup: the element it lands on
  // must still be there.
  const up = () => { if (!sideMouse) return; sideMouse = false; setTimeout(flush); };
  sideEl.addEventListener('mousedown', down, true);
  tabsBox.addEventListener('mousedown', down, true);
  window.addEventListener('mouseup', up, true);
  window.addEventListener('blur', up);
  // A `<select>`'s menu is the system's, which may keep the mouseup to
  // itself: its choice, or the pointer moving with no button down, ends
  // the press as well.
  sideEl.addEventListener('change', up, true);
  document.addEventListener('mousemove', e => { if (sideMouse && !e.buttons) up(); }, true);
  sideEl.addEventListener('focusout', () => setTimeout(flush));
  document.addEventListener('selectionchange', flush);
}

/// The panel's head: its name, what is of all its parts (how often a
/// host is read, a reading now), and the + for another host.
function drawSideHead(key, title) {
  const again = t('Read it again now ({key})', { key: keyName('refresh') });
  sideHead.replaceChildren(
    el('span.label', { 'data-tauri-drag-region': true }, title),
    key !== 'status' ? '' : el('select', { title: t('How often the readings are taken'), onchange: e => {
      interval = Number(e.target.value);
      try { localStorage.setItem('console-interval', String(interval)); } catch {}
      for (const w of live()) w.start();
    } }, INTERVALS.map(n => el('option', { value: n, selected: n === interval }, t('every {n}s', { n })))),
    el('button.rowbtn', { title: again, 'aria-label': again, onclick: () => runAction('refresh') }, icon('refresh')),
    el('button.addhost', { title: t('Add a host'), onclick: e => hostMenu(e.currentTarget, key) }, icon('plus'), t('Host')));
}

function drawSide(now = false) {
  if (quick) return;
  if (!now && sideBusy()) { sideHeld = true; return; }
  sideHeld = false;
  const inputs = sideInputs();
  if (inputs === sideDrawn) return;
  sideDrawn = inputs;
  sideEl.classList.toggle('collapsed', sideHidden);
  // The strip down the window's edge, a button per panel, as the left
  // side bar has: the open panel's folds the side bar away, and the strip
  // stays where it is.
  const key = openSide();
  const all = sideTabs();
  tabsBox.replaceChildren(...all.map(x => {
    const open = x.key === key && !sideHidden;
    return el('button.tab', { class: open ? 'active' : '', title: x.title, 'aria-label': x.title, 'data-key': x.key,
      onmousedown: e => dragPanel(e, x.key), onclick: () => { if (open) setSideHidden(true); else showSideTab(x.key); } }, icon(x.icon));
  }));
  if (sideHidden) return;
  drawSideHead(key, all.find(x => x.key === key).title);
  // A body scrolls by itself and is where it was after the drawing (a
  // Files tree taken out of the page and put back would start at the
  // top: `mountFiles`).
  const parts = partsOf(key), several = parts.length > 1;
  const top = sideBody.scrollTop;
  const tops = new Map([...sideBody.querySelectorAll('.partbody')].map(b => [b.dataset.host, b.scrollTop]));
  for (const f of filesPanels.values()) if (f.el.isConnected) keepPanelScroll(f);
  clear(sideBody);
  partSizes.disconnect();
  partsSeen = new Set();
  let above = null;
  for (const part of parts) {
    const h = part.host, shut = several && part.shut;
    const box = el('div.part', { class: shut ? 'shut' : '', 'data-host': h, style: shut ? '' : `flex-grow:${grow(part)}` });
    if (above && !shut) box.append(partDivider(key, above, part));
    box.append(partHead(key, part, parts.length));
    sideBody.append(box);
    if (shut) continue;
    above = part;
    const body = el('div.partbody', { tabindex: '-1', 'data-host': h });
    box.append(body);
    if (key === 'files' && mayRead(h)) { body.classList.add('fill'); mountFiles(h, body); continue; }
    const into = el('div.partin');
    body.append(into);
    if (!mayRead(h)) into.append(el('div.offer', el('button', { onclick: () => { asked.add(h); syncWatches(); renderSide(true); } }, t('Connect'))));
    else if (key === 'diff') append(into, diffPanel(h));
    else watchOf(h).draw(key, into);
  }
  // Where each was, once all of them have their heights.
  fitParts();
  sideBody.scrollTop = top;
  for (const b of sideBody.querySelectorAll('.partbody:not(.fill)')) if (tops.get(b.dataset.host)) b.scrollTop = tops.get(b.dataset.host);
  for (const f of filesPanels.values()) if (f.el.isConnected) putPanelScroll(f);
  applyKbdRow();
}

// MARK: the Diff panel

// The git tree the host's tab is in (`tabOn`: the one with the keyboard,
// or the last used there): a shell's directory (the shell integration
// says it), a preview's file's folder, a diff tab's tree. Read while the
// panel is up, every few seconds and
// when a command ends, through the host's master or session (git_status:
// no lock taken). Changes lists what the next commit takes (Staged) and
// what it does not (Changes), a file a row with its lines added and taken
// out; History, the commits. A click opens the diff in a tab, which the
// next one clicked takes over (italics); a double click keeps it.
const DIFF_EVERY = 4000;
let diffView = (() => { try { return localStorage.getItem('console-diff-view') === 'history' ? 'history' : 'changes'; } catch { return 'changes'; } })();
// What the panel has read of a host, by host: {state: {key, dir, status}
// or {key, dir, error}, the last reading; log: {root, commits} or {root,
// error}; reading, the key being read; due, another reading asked for
// while one is under way}.
const diffs = new Map();
function diffOf(h) {
  let d = diffs.get(h);
  if (!d) diffs.set(h, d = { state: null, log: null, reading: null, due: false });
  return d;
}

/// The directory of the tab of `h`.
function tabDir(h) {
  const x = tabOn(h);
  if (!x) return null;
  if (x.term) return x.cwd || null;
  if (x.kind === 'preview') return x.name.replace(/\/[^/]*$/, '') || '/';
  if (x.kind === 'diff') return x.root;
  return null;
}
const diffKey = h => `${h}\n${tabDir(h) || ''}`;

function diffInputs(h) {
  const key = diffKey(h), d = diffOf(h);
  if (!d.state || d.state.key !== key) setTimeout(() => readDiff(h));
  return [diffView, key, d.state, diffView === 'history' ? d.log : null];
}

/// The trees of every part on screen read again.
function readDiffs() { if (showing('diff')) for (const h of hostsOf('diff')) readDiff(h); }

/// The tree of `h` read again, and its history when that is shown: the
/// panel drawn with what came, and the diff tabs on screen of that tree
/// read again when anything changed.
async function readDiff(h) {
  if (!watched('diff', h) || !mayRead(h)) return;
  const d = diffOf(h), key = diffKey(h), dir = tabDir(h);
  if (d.reading === key) { d.due = true; return; }
  if (!dir) { d.state = { key, dir: null }; renderSide(); return; }
  d.reading = key;
  let next;
  try { next = { key, dir, status: await invoke('git_status', { host: h, dir }) }; } catch (e) { next = { key, dir, error: String(e) }; }
  if (d.reading === key) d.reading = null;
  if (diffKey(h) === key) {
    const changed = JSON.stringify(next) !== JSON.stringify(d.state);
    d.state = next;
    if (next.status && diffView === 'history' && (changed || !d.log || d.log.root !== next.status.root)) readLog(h, next.status.root);
    if (changed) {
      renderSide();
      if (next.status) for (const g of groups()) {
        const x = g.active;
        if (x && x.kind === 'diff' && x.host === h && x.root === next.status.root && !x.spec.commit) x.preview.refresh();
      }
    }
  }
  if (d.due) { d.due = false; readDiff(h); }
}

async function readLog(h, root) {
  let next;
  try { next = { root, commits: await invoke('git_log', { host: h, root }) }; } catch (e) { next = { root, error: String(e) }; }
  diffOf(h).log = next;
  renderSide();
}

function setDiffView(v) {
  diffView = v;
  try { localStorage.setItem('console-diff-view', v); } catch {}
  if (v === 'history') for (const h of hostsOf('diff')) { const st = diffOf(h).state; if (st && st.status) readLog(h, st.status.root); }
  renderSide();
}

/// A path's folder, faint, before its name.
function diffPath(path) {
  const i = path.lastIndexOf('/');
  return el('span.dpath', { title: path }, i < 0 ? null : el('span.ddir', path.slice(0, i + 1)), path.slice(i + 1));
}

const DIFF_CODE = () => ({ M: t('Modified'), A: t('Added'), D: t('Deleted'), R: t('Renamed'), C: t('Copied'), T: t('Type changed'), U: t('Conflict'), '?': t('Untracked') });

function changeRow(h, st, c, which) {
  const spec = { host: h, root: st.root, path: c.path, which: c.code === '?' ? 'untracked' : which, title: c.path.split('/').pop() };
  const full = `${st.root.replace(/\/$/, '')}/${c.path}`;
  const counts = c.added === null || c.added === undefined ? null : el('span.dcount', el('span.add', `+${c.added}`), ' ', el('span.del', `−${c.deleted}`));
  return el('div.drow', { title: `${DIFF_CODE()[c.code] || c.code}: ${c.orig ? `${c.orig} → ` : ''}${c.path}`,
    onclick: () => openDiff(spec, false), ondblclick: () => openDiff(spec, true),
    oncontextmenu: e => { e.preventDefault(); menuAt(e.clientX, e.clientY, [
      { title: t('Open the diff'), icon: 'gitcompare', run: () => openDiff(spec, true) },
      c.code === 'D' ? null : { title: t('Open the file'), icon: 'doc', run: () => openPreviewIn(task.focused, { path: full, name: spec.title, size: null }, true, true, h) },
      c.code === 'D' ? null : { title: t('Open in Files'), icon: 'folder', run: () => revealInFiles(full, h) },
      { title: t('Copy path'), icon: 'copy', run: () => clipboardWrite(full).catch(() => {}) }]); } },
    el('span.dcode', { class: `c${c.code === '?' ? 'q' : c.code}` }, c.code), diffPath(c.path), counts);
}

function commitRow(h, st, c) {
  const spec = { host: h, root: st.root, commit: c.hash, title: `${c.short} ${c.subject}` };
  return el('div.drow.commit', { title: `${c.short} ${c.subject}\n${c.author}`, onclick: () => openDiff(spec, false), ondblclick: () => openDiff(spec, true),
    oncontextmenu: e => { e.preventDefault(); menuAt(e.clientX, e.clientY, [
      { title: t('Open the diff'), icon: 'gitcompare', run: () => openDiff(spec, true) },
      { title: t('Copy hash'), icon: 'copy', run: () => clipboardWrite(c.hash).catch(() => {}) }]); } },
    el('div.what',
      el('div.subject', c.refs ? el('span.drefs', c.refs.replace(/^HEAD -> /, '')) : null, c.subject),
      el('div.where', `${c.short} · ${c.author} · ${t('{time} ago', { time: ageOf(c.time * 1000, Date.now()) })}`)));
}

function diffPanel(h) {
  const out = [];
  const { state: diffState, log: diffLog } = diffOf(h);
  if (!diffState || diffState.key !== diffKey(h)) return [el('div.dpanel', el('div.note', t('Reading…')))];
  if (!diffState.dir) return [el('div.dpanel', el('div.note', t('No directory')))];
  if (diffState.error) return [el('div.dpanel', el('div.dhead', icon('folder'), el('span.dpath.mono', { title: diffState.dir }, diffState.dir)), el('div.note', t(diffState.error)))];
  const st = diffState.status;
  const n = st.staged.length + st.changes.length;
  out.push(el('div.dhead',
    icon('gitbranch'),
    el('span.dbranch', st.branch || (st.head ? t('detached at {commit}', { commit: st.head }) : t('no commit yet'))),
    st.ahead ? el('span.dab', { title: t('{n} commits ahead of {upstream}', { n: st.ahead, upstream: st.upstream }) }, `↑${st.ahead}`) : null,
    st.behind ? el('span.dab', { title: t('{n} commits behind {upstream}', { n: st.behind, upstream: st.upstream }) }, `↓${st.behind}`) : null,
    el('span.spacer'),
    el('span.dpath.mono', { title: st.root }, st.root.split('/').filter(Boolean).pop() || '/')));
  out.push(el('div.seg',
    el('button', { class: diffView === 'changes' ? 'on' : '', onclick: () => setDiffView('changes') }, t('Changes'), n ? el('span.n', String(n)) : null),
    el('button', { class: diffView === 'history' ? 'on' : '', onclick: () => setDiffView('history') }, t('History'))));
  if (diffView === 'changes') {
    if (!n) out.push(el('div.note', t('No changes')));
    if (st.staged.length) {
      out.push(el('div.sect', t('Staged'), el('span.n', String(st.staged.length))));
      for (const c of st.staged) out.push(changeRow(h, st, c, 'staged'));
    }
    if (st.changes.length) {
      out.push(el('div.sect', t('Changes'), el('span.n', String(st.changes.length))));
      for (const c of st.changes) out.push(changeRow(h, st, c, 'unstaged'));
    }
    if (st.cut) out.push(el('div.note', t('Cut short')));
  } else {
    if (!diffLog || diffLog.root !== st.root) out.push(el('div.note', t('Reading…')));
    else if (diffLog.error) out.push(el('div.note', t(diffLog.error)));
    else if (!diffLog.commits.length) out.push(el('div.note', t('No commit yet')));
    else for (const c of diffLog.commits) out.push(commitRow(h, st, c));
  }
  return [el('div.dpanel', ...out)];
}

/// A diff in a tab of the group with the keyboard: a file's (`which`
/// staged, unstaged or untracked) or a commit's. One click shows it in
/// the group's temporary diff tab, `keep` gives it one of its own.
function openDiff(spec, keep) {
  const g = task.focused;
  const id = spec.commit ? `commit ${spec.commit}` : `${spec.which} ${spec.path}`;
  const same = y => y.kind === 'diff' && y.host === spec.host && y.root === spec.root && y.name === id;
  let x = g.tabs.find(same);
  if (!x && !keep) x = g.tabs.find(y => y.kind === 'diff' && y.temporary);
  if (x && !same(x)) {
    x.preview.dispose();
    clear(x.box);
    Object.assign(x, { host: spec.host, root: spec.root, name: id, title: spec.title, spec });
    x.preview = diffIn(x);
  } else if (!x) {
    const box = el('div.termbox.preview.diffview');
    x = { host: spec.host, kind: 'diff', name: id, title: spec.title, root: spec.root, spec, command: null, id: null, term: null, fit: null, box, ended: false, temporary: !keep, restore: false, uid: nextUid++ };
    x.preview = diffIn(x);
    terms.push(x);
    addTab(g, x);
  } else x.preview.refresh();
  if (keep) x.temporary = false;
  select(x, false);
}

const diffIn = x => createDiffView(x.box, { title: x.spec.commit ? x.title : x.spec.path,
  load: () => x.spec.commit ? invoke('git_show', { host: x.host, root: x.root, commit: x.spec.commit })
    : invoke('git_diff', { host: x.host, root: x.root, path: x.spec.path, which: x.spec.which }) });

// MARK: the left side bar

// Tasks ('activity' to the page) and Targets, one at a time, picked by the strip down the
// window's edge; the strip's foot opens Settings. Folded away by the
// open panel's button, a drag of its edge well under its minimum width
// or ⌘B, the strip staying; kept on this machine.
const LEFT_KEY = 'console-left';
let leftTab = (() => { try { return localStorage.getItem(LEFT_KEY) === 'activity' ? 'activity' : 'targets'; } catch { return 'targets'; } })();
let leftHidden = (() => { try { return localStorage.getItem('console-left-hidden') === '1'; } catch { return false; } })();
let leftKbd = false;    // the keyboard is in the left side bar
let leftPeek = false;   // it was unfolded for the visit, and folds when it leaves
let leftVisit = false;  // an immersive window's is out for the visit (body.leftvisit)
let leftBack = null;    // the panel it had before ⌘., which it gets back when the keyboard leaves
let leftRow = 0;        // the row the keyboard marks
let leftFrame = 0;
let leftDrawn = null;
let leftMouse = false;  // a button is down in it: a switch drawn anew would lose its slide

const leftOn = () => !quick && !leftHidden && (!immersive || leftVisit);

function setLeftHidden(hidden, remember = true, fitted = false) {
  leftHidden = hidden;
  if (!fitted) fitBeside('left', hidden);
  if (remember) { try { localStorage.setItem('console-left-hidden', hidden ? '1' : '0'); } catch {} }
  leftEl.classList.toggle('collapsed', hidden);
  renderLeft();
  renderTerms(false);
  targetsShown();
}

function toggleLeft() {
  if (immersive) { if (leftVisit) leaveLeft(); else enterLeft(); return; }
  setLeftHidden(!leftHidden);
}

function showLeftTab(key) {
  leftTab = key;
  try { localStorage.setItem(LEFT_KEY, key); } catch {}
  leftRow = 0;
  if (leftHidden && !leftKbd) setLeftHidden(false); else renderLeft();
  targetsShown();
}

function renderLeft() {
  if (!leftFrame) leftFrame = requestAnimationFrame(() => { leftFrame = 0; drawLeft(); });
}

/// What the open card would be drawn from.
function cardInputs(h) {
  const { snap: s, cpu, error: bad } = cardReading(h);
  return [s && [s.os, s.uptime === null ? null : fmtDuration(s.uptime), s.cpus, s.memory, s.gpus, s.disks, s.network], cpu === null ? null : Math.round(cpu), bad, rowsDrawn(h), reachable(h), homeOf(h)];
}

/// What the left side bar would be drawn from: nothing is drawn while
/// it is the same, nor while a button is down in it.
function leftInputs() {
  const s = currentState();
  const shown = !leftOn() ? null : leftTab === 'activity'
    ? [taskItems(Date.now()), activityAll.filter(i => i.window !== MY_WINDOW), detachedList(), rowsDrawn(LOCAL), Math.floor(Date.now() / 5000)]
    : [s && s.hosts, s && s.statuses, s && s.locked, s && s.enabled, s && s.platform, s && s.reloading, s && s.paths.sshConfig, cur().error,
       cardOpen, cardOpen && cardInputs(cardOpen)];
  return JSON.stringify([leftTab, leftHidden, host, shown, waitingCount(), hostTroubleMark(), leftKbd]);
}

function drawLeft() {
  if (quick) return;
  if (leftMouse || naming && naming.isConnected) return;
  const inputs = leftInputs();
  if (inputs === leftDrawn) return;
  leftDrawn = inputs;
  leftEl.classList.toggle('collapsed', leftHidden);
  clear(leftStrip);
  const waits = waitingCount();
  const trouble = hostTroubleMark();
  const button = (key, name, title, mark, markTitle) => {
    const open = leftTab === key && !leftHidden;
    return el('button.tab', { class: (open ? 'active' : '') + (mark ? ` marked ${mark}` : ''), title: mark && markTitle ? `${title}\n${markTitle}` : title, 'aria-label': title,
      onclick: () => { if (open) setLeftHidden(true); else showLeftTab(key); } }, icon(name), el('span.dot'));
  };
  leftStrip.append(
    button('activity', 'layers', `${t('Tasks')} (${keyName('activity')})`, waits ? 'waiting' : null, `${t('Waiting')}: ${waits}`),
    button('targets', 'server', t('Targets'), trouble.color, trouble.title),
    el('span.spacer'),
    el('button.tab', { title: `${t('Settings')} (${keyName('settings')})`, 'aria-label': t('Settings'), onclick: () => invoke('open_window', { which: 'settings' }) }, icon('gear')));
  if (!leftOn()) return;
  if (leftTab === 'activity') {
    const was = !!(tgt && tgt.list.parentElement === leftBody);
    if (was) tgt.top = leftBody.scrollTop;
    const top = was ? 0 : leftBody.scrollTop;
    clear(leftBody);
    leftBody.append(el('div.lhead', el('span', t('Tasks')), el('button.rowbtn', { title: `${t('New task')} (${keyName('new-task')})`, 'aria-label': t('New task'), onclick: () => runAction('new-task') }, icon('plus'))));
    append(leftBody, tasksPanel());
    leftBody.scrollTop = top;
  } else targetsPanel();
  applyLeftRow();
}

const leftRows = () => leftKbd ? [...leftBody.querySelectorAll('.krow, .arow, .trow, .wdir')] : [];
function applyLeftRow() {
  const rows = leftRows();
  for (const r of leftBody.querySelectorAll('.kbd')) r.classList.remove('kbd');
  if (!rows.length) return;
  leftRow = Math.max(0, Math.min(rows.length - 1, leftRow));
  rows[leftRow].classList.add('kbd');
  rows[leftRow].scrollIntoView({ block: 'nearest' });
}

/// The keyboard in the left side bar, as in the right one: ⌘⌥← from the
/// leftmost group or ⌘. (the Activity panel) take it there, ↑ ↓ mark a
/// row, ↩ does what a click does, Tab goes to the other panel, Esc and
/// ⌘⌥→ give it back to the terminal.
function enterLeft() {
  if (quick || leftKbd) return;
  if (sideKbd) leaveSide(false);
  if (leftHidden) { leftPeek = true; setLeftHidden(false, false); }
  if (immersive && !leftVisit) { leftVisit = true; document.body.classList.add('leftvisit'); }
  leftKbd = true;
  leftEl.classList.add('kbd');
  leftDrawn = null;
  drawLeft();
  leftBody.focus({ preventScroll: true });
}

function leaveLeft(focus = true) {
  if (!leftKbd) return;
  leftKbd = false;
  leftEl.classList.remove('kbd');
  if (leftBack !== null) { if (leftPeek || leftVisit) leftTab = leftBack; leftBack = null; }
  if (leftPeek) { leftPeek = false; setLeftHidden(true, false); }
  if (leftVisit) { leftVisit = false; document.body.classList.remove('leftvisit'); }
  leftDrawn = null;
  renderLeft();
  if (focus) { const x = activeTab(); if (x && x.term) x.term.focus(); else if (x && x.preview) x.preview.focus(); }
}

function leftKeys(e) {
  if (!leftKbd) return;
  if (e.target.closest && e.target.closest('input') && e.key !== 'Escape') return;
  if (e.key === 'Tab' && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); leftBack = null; showLeftTab(leftTab === 'activity' ? 'targets' : 'activity'); leftDrawn = null; drawLeft(); return; }
  if (e.key === 'Escape') { e.preventDefault(); leaveLeft(); return; }
  const rows = leftRows();
  if (!rows.length) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); leftRow += e.key === 'ArrowDown' ? 1 : -1; applyLeftRow(); }
  else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); leftRow = e.key === 'Home' ? 0 : rows.length - 1; applyLeftRow(); }
  else if (e.key === 'Enter') {
    // A host's row: ↩ is its +, a new task; ⇧↩ opens its card. A
    // task's: ⇧↩ edits it.
    e.preventDefault();
    const r = rows[Math.min(leftRow, rows.length - 1)];
    const add = r.querySelector('.rowbtn.add'), edit = r.querySelector('.rowbtn.edit');
    if (e.shiftKey ? edit : add) (e.shiftKey ? edit : add).click(); else r.click();
  }
}

function watchLeft() {
  leftEl.addEventListener('keydown', leftKeys);
  leftEl.addEventListener('mousedown', () => { leftMouse = true; if (leftKbd) { leftKbd = false; leftEl.classList.remove('kbd'); leftPeek = false; leftBack = null; } }, true);
  const up = () => { if (!leftMouse) return; leftMouse = false; setTimeout(renderLeft); };
  window.addEventListener('mouseup', up, true);
  window.addEventListener('blur', up);
  document.addEventListener('mousemove', e => { if (leftMouse && !e.buttons) up(); }, true);
  leftEl.addEventListener('focusout', e => { if (leftKbd && e.relatedTarget && !leftEl.contains(e.relatedTarget)) leaveLeft(false); });
}

/// A path as a word of the host's shell: quoted, a leading `~` left
/// for the shell to expand.
function shellPath(p) { return p === '~' ? '~' : p.startsWith('~/') ? '~/' + shellWord(p.slice(2)) : shellWord(p); }

/// The home directory of `h`, asked for when no pane that has found it
/// shows the host. No pane is opened for it.
async function homeFor(h) {
  const source = sourceOf(h);
  const s = await invoke('files_state', { host: h });
  const shown = Object.values(s.panes).find(p => p.source.kind === source.kind && p.source.host === source.host && p.root && p.home);
  return shown ? shown.home : invoke('files_home', { source });
}

// MARK: the terminal tabs

// A group's terminals' background, and its previews' apart from it:
// dark or light, chosen with the button in its tab row beside the split
// button (`g.theme` for the terminals, `g.previews` for the previews,
// 'dark' or 'light'; null until chosen: the system's look, since a
// prompt drawn for a dark terminal is hard to read on white). The button
// acts on the kind of tab shown: with a terminal up it turns the
// terminals, with a preview up the previews, so a dark shell can sit
// beside a light file. A group split off another starts with its
// choices, and they are kept with the layout. The tabs keep the
// window's colours.
const groupDark = g => g.theme ? g.theme === 'dark' : dark.matches;
const previewDark = g => g.previews ? g.previews === 'dark' : dark.matches;
const chosen = v => v === 'dark' || v === 'light' ? v : null;
// The terminals' background last chosen with a group's button, in any
// window: the quick terminal's, which has no tab row and keeps no
// layout, so that it looks the way the Consoles do (null: the system's
// look, as a group not chosen yet has). In localStorage, which every
// window shares: a choice made in a Console reaches the quick terminal
// at once (`followLastTheme`).
const LAST_THEME = 'console-term-theme';
const lastTheme = () => { try { return chosen(localStorage.getItem(LAST_THEME)); } catch { return null; } };

/// The quick terminal's groups in the background last chosen.
function followLastTheme() {
  const th = lastTheme();
  for (const g of groups()) if (g.theme !== th) { g.theme = th; applyGroupTheme(g); }
}

// The terminals' settings (Settings; `TerminalView` in app/model.rs
// spells out every default): the letters, the cursor, the scrollback,
// the colours for light and for dark terminals (themes.js), how
// see-through they are, and their manners. Read from the state and
// applied to every terminal as they change (`applyTerminalSettings`).
/// A kept shell (core/term/kept.rs): its tab's shell is a tmux session
/// of the app's own on the host, by this name, which the tab carries
/// (`x.keep`) and the saved layout with it, so that the tab that
/// connects again, in this run or the next, is the same shell. The
/// hosts found without a tmux for it are not asked again in this run.
const KEEP_NAME = /^[A-Za-z0-9_-]{1,40}$/;
const NO_TMUX = 69;
const TAKEN = 75;   // another client took the shell over
const noKeep = new Set();
function keepName() {
  const r = new Uint8Array(8);
  crypto.getRandomValues(r);
  return 's' + [...r].map(b => (b % 36).toString(36)).join('');
}

/// tmux is a kept shell's terminal and answers what its program asks
/// (where the cursor is, what the terminal is, its colours); xterm.js
/// sees the same question in the output and would answer too, typed
/// into the shell behind tmux's own answer. For a kept tab those
/// questions are taken here and not answered.
function keptQuiet(x) {
  const p = x.term.parser, quiet = () => !!x.keep;
  for (const id of [{ final: 'c' }, { prefix: '>', final: 'c' }, { final: 'n' }, { prefix: '?', final: 'n' }, { prefix: '>', final: 'q' },
    { intermediates: '$', final: 'p' }, { prefix: '?', intermediates: '$', final: 'p' }]) p.registerCsiHandler(id, quiet);
  for (const n of [10, 11, 12]) p.registerOscHandler(n, data => quiet() && data.split(';').every(q => q.trim() === '?'));
  p.registerDcsHandler({ intermediates: '$', final: 'q' }, quiet);
}

const TSET_DEFAULT = { font: '', lineHeight: 1.15, cursor: 'block', cursorBlink: true, scrollback: 10000, themeLight: 'default', themeDark: 'default', opacity: 1, blurStrength: 0, padding: 2, copyOnSelect: false, pasteProtection: true, confirmClose: true, bell: 'flash', bellSound: '', notifications: true, noticeSound: '', notify: {}, longCommand: 10, shellIntegration: true, keepShells: true, keepWhat: 'unfinished', keepLimit: 10, webgl: false };
const tset = () => (currentState() && currentState().settings && currentState().settings.terminal) || TSET_DEFAULT;
const FONT_STACK = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace';
const fontFamily = () => { const f = (tset().font || '').trim(); return f ? `${f}, ${FONT_STACK}` : FONT_STACK; };
// The window is built transparent (windows.rs): the page paints the
// bars and the column, and the terminals' background with the opacity
// Settings give it, so the setting reaches every window at once.
const alpha = () => tset().opacity;
/// The palette of a light or a dark terminal, as Settings have it.
const paletteId = isDark => isDark ? tset().themeDark : tset().themeLight;

function theme(isDark) {
  return xtermTheme(paletteId(isDark), isDark, alpha());
}

/// What the group's body paints under the terminals: the palette's
/// background at the terminals' opacity.
const bodyTint = isDark => withAlpha(paletteBackground(paletteId(isDark), isDark), alpha());

/// The group's body and its terminals in the terminals' colours (the
/// palette's background on the body too, so terminal and room are one;
/// the palette says whether what is drawn is dark, whatever side it
/// was chosen for), its previews in theirs, and its button for the tab
/// shown.
function applyGroupTheme(g) {
  const isDark = groupDark(g);
  const th = theme(isDark);
  const drawnDark = themeIsDark(paletteId(isDark), isDark);
  g.el.classList.toggle('dark', drawnDark);
  g.el.classList.toggle('light', !drawnDark);
  g.el.classList.toggle('preview-dark', previewDark(g));
  g.el.classList.toggle('preview-light', !previewDark(g));
  // The body paints the background, see-through or not; a see-through
  // terminal's own is wholly transparent (themes.js), whichever renderer.
  g.body.style.background = bodyTint(isDark);
  for (const x of g.tabs) if (x.term) { x.term.options.theme = th; onlyBodyPaints(x); }
  for (const x of g.tabs) if (x.themeBtn) drawThemeButton(x);
  applyToggle(g);
  syncToastLook();
}

/// The toasts (shellder.js) wear the offers' look of the group under
/// them, the one at the top right: dark or light as its palette is.
function syncToastLook() {
  const gs = groups().filter(g => g.el.isConnected);
  if (!gs.length) return;
  const at = g => g.el.getBoundingClientRect();
  const g = gs.reduce((a, b) => { const ra = at(a), rb = at(b); return rb.top < ra.top - 1 || (rb.top <= ra.top + 1 && rb.right > ra.right) ? b : a; });
  document.body.classList.toggle('toasts-dark', g.el.classList.contains('dark'));
}

/// xterm paints its theme's background on its scroll element, inline,
/// with every change of colours: with an alpha it would stack on the
/// group body's and the terminal would look opaque where the room round
/// it is see-through, so only the body paints (app.css says so too; this
/// holds when a web view still has an older app.css).
function onlyBodyPaints(x) {
  const e = x.box.querySelector('.xterm-scrollable-element');
  if (e) e.style.setProperty('background-color', 'transparent', 'important');
}

/// An input method's composition (the pinyin being typed, say) is
/// drawn by xterm at the cursor, as wide as it is, and the hidden
/// textarea that the system's candidate list follows is put there too:
/// from a cursor near the right edge both ran out of the terminal, past
/// the window and off the screen. Whenever xterm places them they are
/// moved back in, the composition no wider than the terminal and
/// scrolled to its end, where the typing is, the textarea under it.
function keepsCompositionIn(x) {
  const view = x.box.querySelector('.composition-view');
  const ta = x.term.textarea;
  if (!view || !ta) return;
  const obs = new MutationObserver(() => {
    if (view.classList.contains('active')) {
      const room = x.term.element.clientWidth;
      view.style.maxWidth = `${room}px`;
      view.style.overflow = 'hidden';
      const w = view.getBoundingClientRect().width;
      const left = Math.max(0, Math.min(parseFloat(view.style.left) || 0, room - w));
      view.style.left = `${left}px`;
      view.scrollLeft = view.scrollWidth;
      ta.style.left = `${left}px`;
      ta.style.width = `${Math.max(w, 1)}px`;
    }
    // The records of these writes, or the observer would run on them again.
    obs.takeRecords();
  });
  obs.observe(view, { attributes: true, attributeFilter: ['style', 'class'] });
}

let appliedKey = null;   // the settings last applied, as a string
let appliedTset = null;  // and as they were
/// The settings reached the terminals: what changed, and only that (a
/// slider dragged in the settings window sends a change every few
/// milliseconds): the options on every terminal, the colours when a
/// palette or the opacity changed (the theme files read again for a
/// palette, a file newly chosen; `themes-changed` tells of a file
/// written), the terminals fitted again when the letters' size or the
/// room round them did. The rest (the blur behind the window, the
/// manners read as they are needed) is nothing to this page.
function applyTerminalSettings(s) {
  const ts = s && s.settings && s.settings.terminal;
  if (!ts) return;
  const key = JSON.stringify(ts);
  if (key === appliedKey) return;
  const was = appliedTset;
  appliedKey = key;
  appliedTset = ts;
  const changed = (...ks) => !was || ks.some(k => JSON.stringify(was[k]) !== JSON.stringify(ts[k]));
  if (changed('padding')) document.documentElement.style.setProperty('--term-pad', `${ts.padding}px`);
  if (changed('opacity')) {
    document.body.classList.toggle('translucent', ts.opacity < 1);
    document.documentElement.style.setProperty('--alpha', String(ts.opacity));
  }
  const refit = changed('font', 'lineHeight', 'padding');
  for (const x of terms) {
    if (!x.term) continue;
    const o = x.term.options;
    if (changed('font')) o.fontFamily = fontFamily();
    if (changed('lineHeight')) o.lineHeight = ts.lineHeight;
    if (changed('cursor')) o.cursorStyle = ts.cursor;
    if (changed('cursorBlink')) o.cursorBlink = ts.cursorBlink;
    if (changed('scrollback')) o.scrollback = ts.scrollback;
    // See-through or not is an option the WebGL renderer bakes into its
    // colours (opaque backgrounds without it, for crisp letters): a
    // change of it gets a fresh renderer, which the DOM one needs not.
    const wantT = ts.opacity < 1;
    const crossed = o.allowTransparency !== wantT;
    o.allowTransparency = wantT;
    let renderer = false;
    if (!ts.webgl && x.gl) { dropWebgl(x); renderer = true; }
    else if (ts.webgl && x.gl && crossed) { dropWebgl(x); tryWebgl(x); renderer = true; }
    else if (ts.webgl && !x.gl && changed('webgl')) { tryWebgl(x); renderer = true; }
    if (crossed) x.term.refresh(0, x.term.rows - 1);
    // A new renderer measures its cells anew.
    if ((refit || renderer) && x.fit && !x.box.classList.contains('hidden')) x.fit.fit();
  }
  if (changed('themeLight', 'themeDark')) {
    invoke('terminal_themes').then(setThemeFiles, () => {}).then(() => { for (const g of everyGroup()) applyGroupTheme(g); });
  } else if (changed('opacity')) for (const g of everyGroup()) applyGroupTheme(g);
}

/// The button says what it would do to the kind of tab shown: a preview's
/// background with a preview up, the terminals' otherwise.
function applyToggle(g) {
  const preview = g.active && !g.active.term;
  const isDark = preview ? previewDark(g) : groupDark(g);
  g.toggle.title = preview
    ? (isDark ? t('A light background for the previews') : t('A dark background for the previews'))
    : (isDark ? t('A light background for the terminals') : t('A dark background for the terminals'));
  g.toggle.replaceChildren(icon(isDark ? 'sun' : 'moon'));
}

function toggleGroupTheme(g) {
  if (g.active && !g.active.term) g.previews = previewDark(g) ? 'light' : 'dark';
  else {
    g.theme = groupDark(g) ? 'light' : 'dark';
    try { localStorage.setItem(LAST_THEME, g.theme); } catch {}
  }
  applyGroupTheme(g);
  saveLayout();
}

/// The bytes of a base64 string, as ssh wrote them.
function decode(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// The tabs are in groups, laid out the way an editor lays out its
// editors: a group is a row of tabs over the one shown; a split puts a
// second group beside it or under it, and so on, a tree of rows and
// columns whose dividers drag. A tab dragged to another group's tab row
// moves there; dragged to an edge of a group's body it splits the group
// there. New tabs open in the group with the keyboard (`focused`).
//
// A tab: a terminal is {host, kind, name, command, again, id, term, fit, box,
// ended, temporary, restore, group}; a preview {kind: 'preview', name:
// the path, title: the file's name, size, preview, box, temporary,
// restore, group} with no term. A group: {tabs, active, parent, el, row,
// body, toggle}. A split: {dir: 'row' | 'col', children, sizes, parent,
// el}; `sizes` are the children's shares of it.
const terms = [];        // every tab, in the order opened
// For a probe script (AGENTS.md, SHELLDER_PROBE): the tabs and their
// terminals, which the page otherwise keeps to itself, a tab opened on
// a command of the script's (never saved with the layout) and closed.
window.__shellder = {
  terms,
  run: (name, command) => openTab('probe', name, command, false, { restore: false }),
  close: x => closeTab(x, true),
  task: () => task,
};
// A task is what the window is used for at one time: a container of tabs
// with a layout of its own, on one host or several, listed in the left
// side bar's Tasks panel. The window shows one; the others keep running
// out of sight, their elements in the page and hidden. {id, name (the
// user's, or null: `taskName`), root (the layout: a group or a split),
// focused (the group with the keyboard), zoomed (the group shown alone,
// ⌘⇧↩, or null), el (the box its layout is in), at (when it was last
// shown, counted)}, and what it is on the machine that keeps it
// (`identity`). "Session" is only what runs on a host by itself: a
// tmux or screen session, which a tab of a task attaches.
const tasks = [];        // the newest first
let task = null;         // the one shown
let nextTask = 1;
let shownTasks = 0;
const closed = [];       // terminal tabs closed, last first reopened (⌘⇧T, ⌘Z), the last `CLOSED_KEPT`
const CLOSED_KEPT = 50;
let restoring = false;   // the saved layout is being put back: not saved over meanwhile
const activeTab = () => task ? task.focused.active : null;
let nextUid = 1;

// A shell's tab is named by the shell (OSC 0 or 2, when it sets a
// title), else after its directory: the one it is in, when it says
// (OSC 7, the shell integration), else the one it was started in.
const titleOf = x => {
  if (x.kind === 'preview' || x.kind === 'diff') return x.title;
  if (x.kind !== 'shell') return `${x.kind}: ${x.name}`;
  if (x.osc) return x.osc;
  const dir = x.cwd || x.name;
  return dir ? `${t('Shell')}: ${dir.split('/').filter(Boolean).pop() || '/'}` : t('Shell');
};

/// The groups, left to right and top to bottom.
function groupsOf(node) { return node.tabs ? [node] : node.children.flatMap(groupsOf); }
/// The groups of the task shown, and every task's.
const groups = () => task ? groupsOf(task.root) : [];
const everyGroup = () => tasks.flatMap(k => groupsOf(k.root));
const tabsOf = k => groupsOf(k.root).flatMap(g => g.tabs);

/// What a task is on the machine that keeps it (*the tasks the machines
/// keep*, below), for one just begun: `key`, its file's name there;
/// `machine` and `dir`, where it was begun, null until its first tab says
/// (`bindTask`); `tag`, the name it got (tasks.js); `known`, the machine
/// has it; `sum`, what it said there last (`digest`); `lost`, the tabs of
/// it that cannot be opened here; `entered`, shown since the window
/// opened, so that it is this window's; `due`, still to be taken, its
/// machine not having been up; `taken`, another client has it now;
/// `touched`, when it was last written or taken.
const identity = () => ({ key: taskKey(), name: null, machine: null, dir: '', tag: null, known: false, sum: null, lost: null,
  entered: true, due: false, taken: false, away: false, ending: false, missing: 0, touched: 0, claiming: null, syncing: null });

/// A task with one empty group, in neither the list nor the page yet.
function newTask(name = null, theme = null, previews = null) {
  const g = newGroup(theme, previews);
  const k = { id: nextTask++, ...identity(), name, root: g, focused: g, zoomed: null, el: el('div.taskbox'), at: 0 };
  g.task = k;
  return k;
}

/// The task's layout in the window, the others' hidden: a terminal keeps
/// its screen and a preview its place, since nothing is taken out.
function raise(k) {
  task = k;
  k.at = ++shownTasks;
  if (k.el.parentElement !== termBox) termBox.append(k.el);
  for (const o of termBox.children) o.classList.toggle('hidden', o !== k.el);
}

/// Another task shown: what its tabs said meanwhile has been seen, and
/// the terminals not started since the window opened (`asleep`) are.
function showTask(k) {
  if (k === task) return;
  raise(k);
  followedTab = null;
  // Laid out once: put in anew, a preview's frame would load again.
  if (!k.el.firstChild) renderLayout(k);
  else {
    renderTerms();
    syncToastLook();
    for (const g of groups()) if (g.active && g.active.fit) requestAnimationFrame(() => g.active && g.active.fit && g.active.fit.fit());
  }
  for (const g of groups()) {
    if (g.active) { g.active.activity = g.active.bell = g.active.done = null; lookedAt(g.active); }
  }
  enter(k);
}

/// A task shown, the keyboard in the tab that had it there.
function goTask(k) {
  const x = k.focused.active;
  if (x) { select(x); return; }
  showTask(k);
  renderTerms();
  renderSide();
}

/// A new task in front, for what is opened next to go into; the one
/// shown while it has no tab. `is` is where it is begun, and more of its
/// `identity` for one that comes back.
function openTask(is = {}) {
  let k = task;
  if (!tabsOf(k).length) Object.assign(k, identity());
  else {
    k = newTask(null, task.focused.theme, task.focused.previews);
    tasks.unshift(k);
    showTask(k);
  }
  Object.assign(k, is);
  if (k.machine && !k.tag && !quick) k.tag = newTag(tagsOn(k.machine));
  return k;
}

/// A task without a machine is its first tab's: that tab's directory and
/// the machine it is on; for a host reached through another machine that
/// other one, which is what this machine's ssh config knows.
function bindTask(k, x) {
  if (quick || k.machine) return;
  k.machine = rootOf(x.host);
  const dir = x.kind === 'shell' ? x.cwd || x.name : x.kind === 'preview' ? x.name.replace(/\/[^/]*$/, '') || '/' : x.kind === 'diff' ? x.root : '';
  k.dir = x.host === k.machine && dir || '';
  if (!k.tag) k.tag = newTag(tagsOn(k.machine));
}

/// A task without a tab goes, the one shown before it taking its place;
/// the last one stays, empty.
function removeTask(k) {
  const i = tasks.indexOf(k);
  if (i < 0 || tasks.length < 2) return;
  tasks.splice(i, 1);
  for (const g of groupsOf(k.root)) for (const o of g.observers) o.disconnect();
  k.el.remove();
  if (k === task) goTask(tasks.reduce((a, b) => b.at > a.at ? b : a)); else renderTerms();
}

/// Whether what runs in these tabs may go: asked about once, when a
/// command runs in one of them.
async function mayStop(tabs, title, action) {
  const at = tabs.filter(x => x.term && !x.ended && x.running);
  if (!at.length || !tset().confirmClose) return true;
  const r = await dialog({ title,
    message: at.length === 1 ? t('{cmd} is still running in a tab.', { cmd: at[0].running.cmd || t('A command') }) : t('{n} commands are still running in its tabs.', { n: at.length }),
    action, destructive: true });
  return r.ok;
}

/// *Close*: the task leaves this window and stays on its machine, its
/// temporary sessions with it, to be opened again from there. What runs
/// in a tab that is no such session ends with the tab.
async function closeTask(k) {
  if (!await mayStop(tabsOf(k).filter(x => !x.keep), t('Close this task?'), t('Close'))) return;
  if (!tasks.includes(k)) return;
  await putAway(k);
  letGo(k);
}

/// *End*: the task goes from its machine, and its shells end.
async function endTask(k) {
  if (!await mayStop(tabsOf(k), t('End this task?'), t('End')) || !tasks.includes(k)) return;
  k.ending = true;
  // A tab whose terminal is gone, or that was never connected here, still
  // has its shell on the host.
  for (const x of tabsOf(k)) if (x.keep && (x.ended || x.id === null)) endShell(x.host, x.keep);
  for (const x of tabsOf(k)) closeTab(x, true);
}
const endShell = (h, name) => hopReady(h).then(() => invoke('kept_end', { host: h, name })).catch(() => {});

/// The task's tabs closed with nothing ended: hung up on, their shells
/// left where they are.
function letGo(k) {
  k.away = true;
  for (const x of tabsOf(k)) closeTab(x, true, true);
}

/// A task's directory as it was typed, on `h`: whole, '' for home. Throws
/// what is wrong with it; a machine that is not up is not asked, and for
/// a new task (`login`) is logged in to.
async function dirTyped(h, text, login = false) {
  if (!text || text === '~' || text === '~/') return '';
  const up = login || reachable(h);
  const home = up ? await homeFor(h) : homeOf(h);
  if (!home && !text.startsWith('/')) throw t('Not connected');
  const path = typedPath(text, home, home);
  if (up) await invoke('files_subdirectories', { host: h, pane: TAB, path, source: sourceOf(h) });
  return path === home ? '' : path;
}

const nameGiven = (name, tag) => name && name !== nameOf({ tag }, t) ? name : null;
/// Where the composer's folders come from.
const folders = {
  up: h => h === LOCAL || reachable(h),
  home: h => homeFor(h),
  list: (h, path) => invoke('files_subdirectories', { host: h, pane: TAB, path, source: sourceOf(h) }),
};

/// The machines a task can be on, `also` among them: this one, then the
/// ones that are up, then the rest.
function taskHosts(...also) {
  const s = currentState(), own = ownHosts(s).map(o => o.alias);
  const hosts = [LOCAL, ...own.filter(h => rowUp(s, h)), ...own.filter(h => !rowUp(s, h))];
  for (const h of also) if (h && !hosts.includes(h)) hosts.push(h);
  return hosts.map(hostFace);
}
function hostFace(h) {
  const s = currentState();
  return { value: h, title: h === LOCAL ? t('Local') : hostName(h), colour: h === LOCAL ? null : hostColor(s && s.statuses[h], !!s && s.locked.includes(h)) };
}

/// A new task asked about: the machine that keeps it, its directory, the
/// one of the tab with the keyboard until another is given, and its name.
async function askTask() {
  const at = hostForNew(), host = rootOf(at);
  const offered = at === host ? cwdForNew() : task.machine === host ? task.dir : '';
  const typed = offered ? shortDir(host, offered) : '~';
  let tag = newTag(tagsOn(host));
  const r = await composer({ title: t('New task'), action: t('Create'), focus: 'dir',
    mark: () => taskMark(tag), reroll: () => { tag = newTag([...tagsOn(host), tag]); }, name: { value: '', hint: () => nameOf({ tag }, t) },
    hosts: taskHosts(host), host, dir: typed, folders,
    // The one offered is a tab's, and is there.
    check: async v => ({ ...v, dir: v.host === host && bareDir(v.dir) === bareDir(typed) ? offered : await dirTyped(v.host, v.dir, true) }) });
  if (!r) { focusTab(); return; }
  shellTask(r.host, r.dir, { name: nameGiven(r.name, tag), tag: tagsOn(r.host).includes(tag) ? null : tag });
}
const bareDir = p => p.replace(/(.)\/+$/, '$1');

/// A task's machine, directory and name changed; `is` has the last two,
/// `h` is the machine now. Null when nothing was; `focus` is the field to
/// begin in.
async function askChange(h, is, focus = 'name') {
  const said = is.dir && h ? shortDir(h, is.dir) : '~';
  const r = await composer({ title: t('Edit task'), action: t('Save'), focus,
    mark: () => taskMark(is.tag), name: { value: nameOf(is, t), hint: () => nameOf({ tag: is.tag }, t) },
    hosts: h ? taskHosts(h) : null, host: h, dir: h ? said : null, folders,
    check: async v => ({ name: nameGiven(v.name, is.tag),
      // (The one it has may be gone, or its machine not up.)
      ...(h ? { machine: v.host, dir: v.host === h && bareDir(v.dir) === bareDir(said) ? is.dir || '' : await dirTyped(v.host, v.dir, v.host !== h) } : {}) }) });
  if (!r) focusTab();
  return r;
}

async function changeTask(k, to = null, focus) {
  const is = to || await askChange(k.machine, k, focus);
  if (!is) return;
  // (Its machine's copy may have come in its place meanwhile.)
  k = tasks.includes(k) ? k : tasks.find(o => o.key === k.key);
  if (!k || k.taken) return;
  const { machine = k.machine, ...rest } = is, moves = machine !== k.machine;
  if (!moves) { Object.assign(k, rest); renderTerms(); }
  // One not shown yet is taken first, and one just shown is being taken:
  // what its machine has may be newer, and gets the change too.
  const taking = k.entered ? k.claiming : claim(k);
  k.entered = true;
  const n = taking ? await taking : k;
  if (!n || !tasks.includes(n)) return;
  if (moves) moveTask(n, machine, rest);
  else if (n !== k) { Object.assign(n, rest); renderTerms(); }
}

/// A task given to another machine: written there first, under a key of
/// its own, and only then taken off the one that had it. Its tabs stay
/// where they run.
async function moveTask(k, machine, is) {
  await k.syncing;
  const was = { machine: k.machine, key: k.key, known: k.known };
  const { name = k.name, dir = '' } = is;
  const body = JSON.parse(JSON.stringify({ ...taskBody(k), id: taskKey(), name: name || undefined, dir: dir || undefined }));
  try {
    const said = await invoke('task_write', { host: machine, by: me, new: true, task: body });
    if (said !== 'ok') throw said;
  } catch (e) { toast(String(e), true); return; }
  // (Closed or ended meanwhile: it stays where it was.)
  if (!tasks.includes(k) || k.key !== was.key) { invoke('task_end', { host: machine, id: body.id }).catch(() => {}); return; }
  Object.assign(k, { machine, key: body.id, name, dir, known: true, sum: digest(body), due: false, missing: 0 });
  endFile(was);
  readTasks(machine, true);
  renderTerms();
  saveLayout();
}

/// The directory a task's shell went to, on whichever machine, when it is
/// not the task's: one click makes it that. (A host behind another keeps
/// no task.)
function wentTo(k) {
  const x = k.focused.active;
  const dir = !k.taken && k.machine && x && x.kind === 'shell' && !isHop(x.host) && (x.cwd || x.was);
  if (!dir) return null;
  const machine = x.host, at = isHome(machine, dir) ? '' : dir;
  if (machine === k.machine && at === (k.dir || '')) return null;
  return { title: t('Set to {dir}', { dir: whereOf({ machine, dir: at }) }), icon: 'folder', run: () => changeTask(k, { machine, dir: at }) };
}

const lastPart = p => p.split('/').filter(Boolean).pop() || '/';

const taskName = k => nameOf(k, t);

/// A task's directory as its rows say it, with the machine for one that
/// is not this one.
const dirWords = (h, dir) => dir ? shortDir(h, dir) : '~';
const whereOf = k => !k.machine ? null : k.machine === LOCAL ? dirWords(LOCAL, k.dir) : `${hostName(k.machine)}:${dirWords(k.machine, k.dir)}`;

/// A group, with `theme` as its terminals' background and `previews` as
/// its previews' (null: the system's).
function newGroup(theme = null, previews = null) {
  const g = { task: null, tabs: [], active: null, parent: null, theme, previews };
  // The row: the tabs, which scroll sideways when more than fit, the
  // blank after them (the window's handle, like the top bar's) and at
  // the right the buttons that stay in sight whatever the tabs do. Only
  // the blank moves the window: a tab or the gap beside it never does,
  // so a drag that starts on a tab is the tab's.
  g.tabsEl = el('div.tabs');
  g.ends = el('div.ends');
  g.row = el('div.termtabs', g.tabsEl, el('div.spacer', { 'data-tauri-drag-region': true }), g.ends);
  // A row with more tabs than fit scrolls sideways: a mouse's wheel (up
  // and down) as well as a trackpad's sideways swipe, which the browser
  // does by itself.
  g.tabsEl.addEventListener('wheel', e => {
    if (e.ctrlKey || e.metaKey || g.tabsEl.scrollWidth <= g.tabsEl.clientWidth) return;
    const d = Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (!d) return;
    e.preventDefault();
    g.tabsEl.scrollLeft += e.deltaMode === 1 ? d * 16 : d;
  }, { passive: false });
  // The + follows the last tab while they fit, and goes to the right
  // beside the other buttons when they do not (`addOut`), so that it is
  // never scrolled out of reach; decided again whenever the row's room
  // changes.
  g.addOut = false;
  g.observers = [new ResizeObserver(() => placeAdd(g))];
  g.observers[0].observe(g.tabsEl);
  g.toggle = el('button.theme-toggle', { onclick: () => toggleGroupTheme(g) });
  g.bell = false;
  g.bellBtn = el('button.group-bell', { onclick: () => groupBell(g, !g.bell) }, icon('bell'));
  applyGroupBell(g);
  g.body = el('div.body');
  // A mousedown anywhere in the group gives it the keyboard. The rows are
  // not drawn again here: the click that follows wants the element it
  // started on.
  g.el = el('div.group', { onmousedown: () => setFocused(g) }, g.row, g.body);
  // A click in a web page's preview, whose frame keeps the mouse to itself.
  g.el.addEventListener('framepress', () => setFocused(g));
  applyGroupTheme(g);
  takesTabs(g);
  // Not while the group is hidden behind a zoomed one: fitted to no
  // room, the terminal would tell the host it is two columns wide.
  g.observers.push(new ResizeObserver(() => { if (g.active && g.active.fit && g.body.offsetHeight) g.active.fit.fit(); }));
  g.observers[1].observe(g.body);
  return g;
}

/// The + of a group's row: after the tabs when they fit the row, first
/// of the buttons at its right when they overflow. With the + out the
/// tabs have exactly its room less, so the test reads the same either
/// way and the + does not hop back and forth.
function placeAdd(g) {
  if (!g.add || !g.tabsEl.clientWidth) return;
  const out = g.tabsEl.scrollWidth > g.tabsEl.clientWidth;
  if (out === g.addOut) return;
  g.addOut = out;
  g.row.classList.toggle('scrolling', out);
  if (out) g.ends.prepend(g.add); else g.tabsEl.append(g.add);
}

function setFocused(g) {
  task.focused = g;
  noteSoon();
  bellSeen(g.active);
  if (task.zoomed && task.zoomed !== g) setZoom(null);
  for (const h of groups()) h.el.classList.toggle('focused', h === g);
}

/// A group's tabs and body on screen: the active tab shown, the others
/// hidden, a word where there is no tab.
function showActive(g) {
  for (const y of g.tabs) y.box.classList.toggle('hidden', y !== g.active);
  let empty = g.body.querySelector('.empty');
  if (!g.tabs.length) {
    if (!empty) g.body.append(empty = el('div.empty'));
    clear(empty).append(icon('terminal'), el('div', t('No tab is open: press + for a shell, or pick a session in the list.')));
  } else if (empty) empty.remove();
}

/// The layout's elements, built again from the tree (the groups' own
/// elements are kept, moved where they go now: a terminal survives that).
function layoutEl(node) {
  if (node.tabs) return node.el;
  node.el = el('div.split', { class: 'dir-' + node.dir });
  node.children.forEach((c, i) => {
    if (i) node.el.append(divider(node, i - 1));
    const ce = layoutEl(c);
    ce.style.flex = `${node.sizes[i]} 1 0`;
    node.el.append(ce);
  });
  return node.el;
}

function renderLayout(k = task) {
  if (k.zoomed) setZoom(null, k);
  clear(k.el);
  const e = layoutEl(k.root);
  e.style.flex = '1 1 0';
  k.el.append(e);
  if (k !== task) { renderTerms(); return; }
  renderTerms();
  syncToastLook();
  for (const g of groups()) if (g.active && g.active.fit) requestAnimationFrame(() => g.active.fit.fit());
}

/// The line between two children of a split: dragged, it moves their
/// shares; the terminals follow their bodies' sizes by themselves.
function divider(node, i) {
  const d = el('div.divider', { class: 'dir-' + node.dir });
  d.onmousedown = e => {
    if (e.button !== 0) return;
    e.preventDefault();
    const horizontal = node.dir === 'row';
    const ra = node.children[i].el.getBoundingClientRect();
    const start = horizontal ? e.clientX : e.clientY;
    const startA = horizontal ? ra.width : ra.height;
    d.classList.add('dragging');
    document.body.style.cursor = horizontal ? 'col-resize' : 'row-resize';
    const move = ev => setShares(node, i, startA + (horizontal ? ev.clientX : ev.clientY) - start);
    const up = () => {
      document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
      d.classList.remove('dragging');
      document.body.style.cursor = '';
      saveLayout();
    };
    document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
  };
  return d;
}

/// Child `i` of the split `px` wide (or high) and the child after it the
/// rest of what the two have: the divider between them moved there,
/// neither side under 80 pixels. Their shares and flex follow.
function setShares(node, i, px) {
  const a = node.children[i].el, b = node.children[i + 1].el;
  const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
  const total = node.dir === 'row' ? ra.width + rb.width : ra.height + rb.height;
  const sum = node.sizes[i] + node.sizes[i + 1];
  px = Math.min(total - 80, Math.max(80, px));
  node.sizes[i] = sum * px / total;
  node.sizes[i + 1] = sum - node.sizes[i];
  a.style.flex = `${node.sizes[i]} 1 0`;
  b.style.flex = `${node.sizes[i + 1]} 1 0`;
}

/// The divider of the group with the keyboard moved `px` that way (⌘⌃
/// and an arrow): the one on that side of it, in the nearest row or
/// column around it that runs that way, or the one on its other side
/// when it is the last there.
function resizeFocused(dx, dy, px = 10) {
  if (task.zoomed) return;
  const dir = dx ? 'row' : 'col';
  let n = task.focused, p = task.focused.parent;
  while (p && p.dir !== dir) { n = p; p = p.parent; }
  if (!p) return;
  const forward = dx > 0 || dy > 0;
  const i = p.children.indexOf(n);
  const d = Math.min(p.children.length - 2, Math.max(0, forward ? i : i - 1));
  const r = p.children[d].el.getBoundingClientRect();
  setShares(p, d, (dir === 'row' ? r.width : r.height) + (forward ? px : -px));
  saveLayout();
}

/// Every split's children the same size (⌘⌃=).
function equalizeSplits() {
  const walk = node => { if (node.tabs) return; node.sizes = node.children.map(() => 1); node.children.forEach(walk); };
  walk(task.root);
  renderLayout();
}

/// A new group beside `g` (`dir` 'row': to its right, or its left with
/// `before`) or under it ('col'; above with `before`): a sibling in a
/// split of that direction, which is made when `g` is not in one. It
/// starts with `g`'s background.
function splitGroup(g, dir, before = false) {
  const g2 = newGroup(g.theme, g.previews);
  const k = g.task;
  g2.task = k;
  const p = g.parent;
  if (p && p.dir === dir) {
    const i = p.children.indexOf(g);
    const half = p.sizes[i] / 2;
    p.sizes.splice(i, 1, half, half);
    p.children.splice(before ? i : i + 1, 0, g2);
    g2.parent = p;
  } else {
    const node = { dir, children: before ? [g2, g] : [g, g2], sizes: [1, 1], parent: p };
    if (p) p.children[p.children.indexOf(g)] = node; else k.root = node;
    g.parent = node;
    g2.parent = node;
  }
  renderLayout(k);
  return g2;
}

/// A group with no tab left goes, its share to its neighbours; a split
/// with one child left is that child, folded into a split of the same
/// direction above it. The only group stays, empty.
function removeGroup(g) {
  const p = g.parent, k = g.task;
  if (!p) return;
  const i = p.children.indexOf(g);
  p.children.splice(i, 1);
  p.sizes.splice(i, 1);
  g.el.remove();
  for (const o of g.observers) o.disconnect();
  const neighbour = p.children[Math.min(i, p.children.length - 1)];
  if (p.children.length === 1) {
    const only = p.children[0];
    const gp = p.parent;
    only.parent = gp;
    if (!gp) k.root = only;
    else {
      const j = gp.children.indexOf(p);
      if (!only.tabs && only.dir === gp.dir) {
        const share = gp.sizes[j];
        const total = only.sizes.reduce((a, b) => a + b, 0);
        gp.children.splice(j, 1, ...only.children);
        gp.sizes.splice(j, 1, ...only.sizes.map(s => s / total * share));
        for (const c of only.children) c.parent = gp;
      } else gp.children[j] = only;
    }
  }
  if (k.focused === g) k.focused = groupsOf(neighbour)[0];
  renderLayout(k);
}

/// A tab into the group; a terminal takes the group's colours.
function addTab(g, x, at = g.tabs.length) {
  x.group = g;
  g.tabs.splice(at, 0, x);
  g.body.append(x.box);
  if (x.term) x.term.options.theme = theme(groupDark(g));
  if (x.themeBtn) drawThemeButton(x);
  if (g.bell && x.bellBtn && !x.armed) armBell(x, true);
  if (g.task) bindTask(g.task, x);
}

/// Take a tab out of its group; the group's active tab becomes the one
/// beside it. Returns the group.
function detachTab(x) {
  const g = x.group;
  const i = g.tabs.indexOf(x);
  g.tabs.splice(i, 1);
  x.box.remove();
  if (g.active === x) g.active = g.tabs[Math.min(i, g.tabs.length - 1)] || null;
  return g;
}

/// A tab into another group, at `at` among its tabs (the end without).
function moveTab(x, g, at) {
  const from = detachTab(x);
  if (from === g && at !== undefined && at > g.tabs.length) at = g.tabs.length;
  addTab(g, x, at);
  showActive(from);
  if (!from.tabs.length && from !== g) { if (from.parent) removeGroup(from); else { endFile(from.task); removeTask(from.task); } }
  select(x);
}

/// A tab dragged (its own kind of drag, not the Files tab's rows): a
/// group's tab row takes it in, between the tabs where it is dropped;
/// the middle of a group's body takes it in at the end, an edge of the
/// body splits the group there and puts the tab in the new one. The
/// page gets the drop as an HTML event where the webview gives one
/// (Linux), as the webview's own drag-drop event with a position on
/// macOS (see filesview.js): both come to `markDrop` and `dropTab`.
const TABDRAG = 'application/x-shellder-tab';
let dragged = null;   // the tab under way, this page's
let dragForgets = null;

/// The tab under way, once: whichever of the two drops comes first.
function takeDragged() { const x = dragged; dragged = null; return x; }

function clearDropMarks() {
  for (const d of termBox.querySelectorAll('.dropzone')) d.remove();
  for (const r of termBox.querySelectorAll('.termtabs.droptarget')) r.classList.remove('droptarget');
  for (const r of leftBody.querySelectorAll('.ktask.droptarget')) r.classList.remove('droptarget');
}

/// A tab dropped on a task of the Tasks panel goes into that task, the
/// group with the keyboard there.
function markTask(row) { clearDropMarks(); row.classList.add('droptarget'); }
function dropOnTask(x, row, node) {
  clearDropMarks();
  const k = tasks.find(o => String(o.id) === row.dataset.task);
  if (!k) return;
  // On a tab's row of the task: into that tab's group, right after it.
  const onto = node && node.closest && node.closest('[data-tab]');
  const y = onto && terms.find(o => String(o.uid) === onto.dataset.tab);
  if (y && y !== x && y.group.task === k) { moveTab(x, y.group, y.group.tabs.filter(o => o !== x).indexOf(y) + 1); return; }
  if (k !== x.group.task) moveTab(x, k.focused);
}

/// A tab's row of the Tasks panel is dragged as its tab is: onto another
/// task, or onto a tab's row there.
function dragsTab(row, x) {
  row.draggable = true;
  row.dataset.tab = String(x.uid);
  row.ondragstart = e => { clearTimeout(dragForgets); dragged = x; e.dataTransfer.setData(TABDRAG, String(x.uid)); e.dataTransfer.effectAllowed = 'move'; };
  row.ondragend = () => { clearDropMarks(); clearTimeout(dragForgets); dragForgets = setTimeout(() => { dragged = null; }, 1000); };
  return row;
}

/// Where a drop at (px, py) in `g` would go: {at} among the row's tabs,
/// or {zone} of the body.
function dropPlace(g, node, px, py) {
  if (g.row.contains(node)) {
    const tabs = [...g.row.querySelectorAll('.ttab')];
    let at = tabs.length;
    for (let i = 0; i < tabs.length; i++) { const r = tabs[i].getBoundingClientRect(); if (px < r.left + r.width / 2) { at = i; break; } }
    return { at };
  }
  const r = g.body.getBoundingClientRect();
  const fx = (px - r.left) / r.width, fy = (py - r.top) / r.height;
  return { zone: fx < 0.25 ? 'left' : fx > 0.75 ? 'right' : fy < 0.25 ? 'top' : fy > 0.75 ? 'bottom' : 'middle' };
}

function markDrop(g, node, px, py) {
  clearDropMarks();
  const place = dropPlace(g, node, px, py);
  if (place.at !== undefined) { g.row.classList.add('droptarget'); return; }
  g.body.append(el('div.dropzone', { class: place.zone }));
}

function dropTab(x, g, node, px, py) {
  clearDropMarks();
  const place = dropPlace(g, node, px, py);
  if (place.at !== undefined) {
    let at = place.at;
    if (x.group === g && g.tabs.indexOf(x) < at) at--;
    moveTab(x, g, at);
    return;
  }
  const z = place.zone;
  if (z === 'middle') { if (x.group !== g) moveTab(x, g); return; }
  if (x.group === g && g.tabs.length === 1) return;
  const g2 = splitGroup(g, z === 'left' || z === 'right' ? 'row' : 'col', z === 'left' || z === 'top');
  moveTab(x, g2);
}

/// The HTML drag events of a group, where the page gets them.
function takesTabs(g) {
  const over = e => { if (!dragged) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; markDrop(g, e.target, e.clientX, e.clientY); };
  const drop = e => { if (!dragged) { clearDropMarks(); return; } e.preventDefault(); const x = takeDragged(); if (x) dropTab(x, g, e.target, e.clientX, e.clientY); };
  g.row.addEventListener('dragover', over);
  g.row.addEventListener('drop', drop);
  g.body.addEventListener('dragover', over);
  g.body.addEventListener('drop', drop);
  g.el.addEventListener('dragleave', e => { if (!g.el.contains(e.relatedTarget)) clearDropMarks(); });
}

/// The webview's own drag-drop events: a tab's drag ends on the group
/// under the pointer (macOS, where the page gets no HTML drop of its
/// own drag). Files dragged in from the desktop are not ours here.
function nativeTabDrops() {
  const w = window.__TAURI__.webview.getCurrentWebview();
  w.onDragDropEvent(e => {
    const p = e.payload;
    if (!dragged) return;
    if (p.type !== 'over' && p.type !== 'drop') { clearDropMarks(); return; }
    if (p.type === 'drop' && p.paths && p.paths.length) return;
    const { x: px, y: py } = dropPoint(p.position);
    const node = document.elementFromPoint(px, py);
    const row = node && node.closest('.ktask');
    if (row) { if (p.type === 'over') markTask(row); else { const x = takeDragged(); if (x) dropOnTask(x, row, node); } return; }
    const g = node && groups().find(h => h.el.contains(node));
    if (!g) { clearDropMarks(); return; }
    if (p.type === 'over') markDrop(g, node, px, py);
    else { const x = takeDragged(); if (x) dropTab(x, g, node, px, py); }
  });
}

/// A file of the Files tab in a tab of the group with the keyboard, the
/// way an editor does it: one click shows it in that group's temporary
/// tab (italics), which the next click's file takes over, and the tree
/// keeps the keyboard; `keep` (a double click, Return, the menu) gives
/// it a tab of its own, or keeps the one it is in. A file already in a
/// tab of the group is brought up; one shown in another group gets a
/// tab here as well (so a split can show it twice).
function openPreview(r, keep = true) {
  openPreviewIn(task.focused, r, keep, true);
}

/// The preview of `r` on `h` in `box`. A file on a host has a download
/// button, except in the quick terminal, which a folder picker would
/// put away: the picker is not a window of ours.
const previewIn = (box, h, r) => createPreview(box, { source: sourceOf(h), path: r.path, name: r.name, size: r.size,
  onDownload: h === LOCAL || quick ? null : () => download(h, [r.path], r.name) });

/// What stands for the preview of a tab whose task has not been opened.
const NOT_READ = { focus() {}, find() {}, reload() {}, dispose() {} };

/// An entry of `source` got another name (`files-renamed`, from the Files
/// tab or the Files window): a preview of it, or of a file in the folder
/// it is, goes on under the new path, read again as what its new name
/// says it is.
function previewsRenamed(source, from, to) {
  const where = JSON.stringify(source);
  trail.each(p => {
    if (p.kind !== 'preview' || JSON.stringify(sourceOf(p.host)) !== where || (p.name !== from && !p.name.startsWith(from + '/'))) return;
    p.name = to + p.name.slice(from.length);
    p.title = p.name.split('/').pop();
  });
  let any = false;
  for (const x of terms) {
    if (x.kind !== 'preview' || JSON.stringify(sourceOf(x.host)) !== where) continue;
    if (x.name !== from && !x.name.startsWith(from + '/')) continue;
    if (!x.asleep) x.preview.dispose();
    clear(x.box);
    x.name = to + x.name.slice(from.length);
    x.title = x.name.split('/').pop();
    if (!x.asleep) x.preview = previewIn(x.box, x.host, { path: x.name, name: x.title, size: x.size });
    any = true;
  }
  if (any) renderTerms();
}

function openPreviewIn(g, r, keep, sel, h = host, asleep = false) {
  let x = g.tabs.find(y => y.kind === 'preview' && y.name === r.path && y.host === h);
  if (!x && !keep) x = g.tabs.find(y => y.kind === 'preview' && y.temporary);
  if (x && (x.name !== r.path || x.host !== h)) {
    x.preview.dispose();
    clear(x.box);
    x.host = h;
    x.name = r.path;
    x.title = r.name;
    x.size = r.size;
    x.preview = previewIn(x.box, h, r);
  } else if (!x) {
    const box = el('div.termbox.preview');
    x = { host: h, kind: 'preview', name: r.path, title: r.name, size: r.size, command: null, id: null, term: null, fit: null, box, ended: false, temporary: !keep, restore: true, uid: nextUid++ };
    // Asleep: read when its task is opened (`showTask`).
    if (asleep) { x.asleep = true; x.preview = NOT_READ; } else x.preview = previewIn(box, h, r);
    terms.push(x);
    addTab(g, x);
  }
  if (keep) x.temporary = false;
  if (sel) select(x, keep); else { if (!g.active) g.active = x; showActive(g); renderTerms(); }
  return x;
}

/// A session of the Sessions tab in a terminal tab, the same way: one
/// click attaches it in the temporary tab (italics) of the group with
/// the keyboard, which the next session clicked takes over (that client
/// detaches, the session lives on); `keep` (a double click) gives it a
/// tab of its own, or keeps the one it is in. A session already in a
/// tab is brought up wherever it is.
function openSession(kind, id, command, keep, h = host) {
  let x = tabOf(kind, id, h);
  if (!x && !keep) x = task.focused.tabs.find(y => y.temporary && y.term);
  if (x && (x.kind !== kind || x.name !== id || x.host !== h)) {
    // The temporary tab, attached to another session (on any host): hang
    // up on that one and attach this one in the same tab. Its id is
    // dropped first, so the old ssh's last bytes and its exit are nobody's.
    if (!x.ended && x.id !== null) invoke('term_close', { id: x.id }).catch(() => {});
    x.id = null;
    x.host = h;
    x.kind = kind;
    x.name = id;
    x.command = command;
    x.again = null;
    x.restore = true;
    connect(x);
    setTimeout(() => watchOf(h).poll(), 500);
  } else if (!x) x = openTab(kind, id, command, !keep, { host: h });
  if (keep) x.temporary = false;
  select(x);
}

/// The temporary tab is kept: a double click on it.
function keepTab(x) {
  if (!x.temporary) return;
  x.temporary = false;
  renderTerms();
}

/// A path as typed on a command line: as it is when every character is
/// plain, in single quotes otherwise.
const typed = path => /^[\w\/.,+=:@%~-]+$/.test(path) ? path : shellWord(path);

/// Rows of the Files tab dropped on a terminal: their paths, quoted and
/// a space after each, are typed into it, as Terminal does. Only rows of
/// the terminal's own host mean anything there: this machine's for a
/// terminal on it.
function typePaths(x, rows) {
  const mine = r => x.host === LOCAL ? r.source.kind === 'local' : r.source.kind === 'host' && r.source.host === x.host;
  const paths = rows.filter(mine).map(r => r.path);
  if (!paths.length || x.ended) return;
  invoke('term_write', { id: x.id, data: paths.map(p => typed(p) + ' ').join('') }).catch(() => {});
  x.term.focus();
}

/// A drag of the Files tab's rows may end on a terminal (the webview's
/// native drop event is how it gets there on macOS, see `nativeDrops`).
function dropOutside(node) {
  if (dragged) return null;   // a tab's drag, not rows
  const box = node.closest('.termbox');
  const x = box && terms.find(y => y.box === box);
  if (!x || !x.term || x.ended) return null;
  return { node: box, drop: rows => typePaths(x, rows) };
}

/// The same drop as an HTML event, where the page gets one.
function dropsPaths(box, x) {
  box.ondragover = e => {
    if (!e.dataTransfer.types.includes(DRAG) || x.ended) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    box.classList.add('droptarget');
  };
  box.ondragleave = () => box.classList.remove('droptarget');
  box.ondrop = e => {
    box.classList.remove('droptarget');
    const rows = dropRows(e);
    if (!rows) return;
    e.preventDefault();
    typePaths(x, rows);
  };
}

/// A new tab running `command` on the host (the login shell without one)
/// in the group with the keyboard; `temporary` makes it the tab the next
/// session clicked takes over. `restore` false: a tab the window does not
/// bring back when it opens again (a one-off action, a job submitted);
/// `again` is the command that brings a tab back when it is not the one
/// that opened it (a session made here is attached, not made again);
/// `host` the host it runs on, the one shown unless said otherwise (a
/// tab brought back, a split's copy of a tab from before a switch).
function openTab(kind, name, command, temporary = false, opts = {}) {
  return openTabIn(task.focused, kind, name, command, temporary, opts);
}

// MARK: the terminals' letters

/// The size of the terminals' letters, one for the window's terminals
/// (the ones opened later included) and kept for the next window: ⌘ and
/// the wheel, ⌘+ and ⌘− scale them a point at a time, ⌘0 puts them back.
const FONT_DEFAULT = 13;
const FONT_MIN = 6;
const FONT_MAX = 48;
let fontSize = (() => { try { return Number(localStorage.getItem('console-term-font')) || FONT_DEFAULT; } catch { return FONT_DEFAULT; } })();
fontSize = Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(fontSize)));

function setFontSize(n) {
  n = Math.min(FONT_MAX, Math.max(FONT_MIN, Math.round(n)));
  if (n === fontSize) return;
  fontSize = n;
  try { localStorage.setItem('console-term-font', String(n)); } catch {}
  for (const x of terms) {
    if (!x.term) continue;
    x.term.options.fontSize = n;
    // A hidden tab has no size to fit to; `select` fits it when it shows.
    if (!x.box.classList.contains('hidden')) x.fit.fit();
  }
}

/// ⌘ and the wheel over a terminal: a trackpad's turn comes as many small
/// events, a mouse's notch as one larger one; they add up, and every so
/// much of the way is a point. Taken before xterm's own wheel handler on
/// the viewport (the capture phase), which would scroll the buffer too.
const WHEEL_POINT = 6;   // pixels of wheel per point of letter: about a mouse's notch
function zoomsOnWheel(box) {
  let acc = 0;
  box.addEventListener('wheel', e => {
    if (!(e.metaKey || e.ctrlKey)) { acc = 0; return; }
    e.preventDefault();
    e.stopPropagation();
    acc += e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? e.deltaY : e.deltaY * WHEEL_POINT;
    const steps = Math.trunc(acc / WHEEL_POINT);
    if (!steps) return;
    acc -= steps * WHEEL_POINT;
    setFontSize(fontSize - steps);
  }, { capture: true, passive: false });
}

/// The terminal sized to its box (`x.fit.fit()`, what the fit addon
/// did): the columns and rows the box's inner room holds at the cell
/// size the renderer measured, without the width the addon kept for a
/// scrollbar, the scrollbar here being an overlay shown while
/// scrolling; and what an integer grid leaves over split between the
/// sides, so that no side has more than half a cell of it, where before
/// all of it lay at the bottom and the right. The pad from Settings is
/// added at the sides only: above and below, the tab row's edge and the
/// window's need no more than the leftover gives. An immersive window
/// has no pad at all (its corners are drawn small, `IMMERSIVE_RADIUS` in
/// windows.rs, so the cells sit well beside them). The pad is set first,
/// so the measure is of the box as it is, not as the last fit padded it.
function fitTerm(x) {
  const term = x.term, box = x.box;
  if (!term.element || !box.isConnected) return;
  const cell = term._core._renderService.dimensions.css.cell;
  if (!cell.width || !cell.height) return;
  const pad = immersive ? 0 : tset().padding ?? 6;
  box.style.padding = `0 ${pad}px`;
  const w = box.clientWidth - 2 * pad, h = box.clientHeight;
  if (w <= 0 || h <= 0) return;
  const cols = Math.max(2, Math.floor(w / cell.width)), rows = Math.max(1, Math.floor(h / cell.height));
  const lx = Math.max(0, w - cols * cell.width), ly = Math.max(0, h - rows * cell.height);
  box.style.padding = `${ly / 2}px ${pad + lx / 2}px`;
  if (cols !== term.cols || rows !== term.rows) term.resize(cols, rows);
}

function openTabIn(g, kind, name, command, temporary = false, { restore = true, again = null, select: sel = true, host: h = host, keep = null, asleep = false } = {}) {
  // A shell tab saved by an earlier version carried its directory as a
  // `cd` command: the directory is its name, and the command goes, so
  // that the shell gets the integration.
  if (kind === 'shell' && command && /^cd /.test(command)) command = null;
  const ts = tset();
  const term = new Terminal({
    fontFamily: fontFamily(),
    fontSize,
    lineHeight: ts.lineHeight,
    cursorStyle: ts.cursor,
    cursorBlink: ts.cursorBlink,
    scrollback: ts.scrollback,
    macOptionIsMeta: true,
    // Only while the terminals are see-through: with it on, the WebGL
    // renderer's glyph atlas is a canvas with alpha, which macOS draws
    // with grey antialiasing only, and the letters come out thin.
    allowTransparency: ts.opacity < 1,
    allowProposedApi: true,
    theme: theme(groupDark(g)),
    // A link the program marked (OSC 8) opens like one found in the text.
    linkHandler: { activate: (e, uri) => openLink(e, uri), allowNonHttpProtocols: false },
    // The scrollbar's width (xterm sizes it by its overview ruler).
    overviewRuler: { width: 9, showTopBorder: false, showBottomBorder: false },
  });
  // The width of emoji and East Asian characters as Unicode 11 has them.
  term.loadAddon(new Unicode11Addon.Unicode11Addon());
  term.unicode.activeVersion = '11';
  // OSC 52: a program on the host (tmux with `set-clipboard on`, a vim
  // with its clipboard) writes this machine's clipboard. Never reads it:
  // anything printed on the host could ask, and get what was last copied.
  // Whatever selection it names: tmux names none (`52;;`), and this
  // machine has the one clipboard.
  term.loadAddon(new ClipboardAddon.ClipboardAddon(undefined, {
    readText: () => Promise.resolve(''),
    writeText: (_selection, text) => clipboardWrite(text).catch(() => {}),
  }));
  // Web addresses in the text are links: a ⌘-click opens one (`openLink`).
  term.loadAddon(new WebLinksAddon.WebLinksAddon((e, uri) => openLink(e, uri)));
  const search = new SearchAddon.SearchAddon();
  term.loadAddon(search);
  const box = el('div.termbox');
  const x = { host: h, kind, name, command, again, id: null, term, fit: null, search, box, ended: true, temporary, restore, uid: nextUid++, marks: [], running: null, cwd: null, osc: null, records: new Map() };
  // A plain shell is a kept one (`keepName`) when Settings say so, or
  // when it is one come back to.
  x.keep = kind === 'shell' && !command && !quick ? keep || (ts.keepShells && !noKeep.has(h) ? keepName() : null) : null;
  x.fit = { fit: () => fitTerm(x) };
  terms.push(x);
  if (quick) themeButton(x); else bellButton(x);
  addTab(g, x);
  // Opened and measured while the box is on screen (it is, until the
  // group's active tab hides it): a terminal opened out of sight has no
  // size to go by.
  term.open(box);
  term.textarea.addEventListener('focus', () => wake(x));
  keepImeInput(term);
  x.fit.fit();
  // Drawn with WebGL where the view gives a context, which keeps a
  // screenful of `cat` or a `htop` smooth; the DOM renderer when it is
  // lost, or when Settings say so. Loaded after the first fit, and fitted
  // again once the new renderer has measured its cells and the page has
  // had a frame: a fit on cells not yet measured makes a two-column
  // terminal.
  if (ts.webgl) tryWebgl(x);
  x.fit.fit();
  requestAnimationFrame(() => { if (!box.classList.contains('hidden')) x.fit.fit(); });
  onlyBodyPaints(x);
  keepsCompositionIn(x);
  dropsPaths(box, x);
  zoomsOnWheel(box);
  linksPaths(x);
  shellMarks(x);
  programWords(x);
  pasteGuard(x);
  // The shell names the tab (OSC 0, 2); a bell marks it and may tell;
  // a selection goes to the clipboard when Settings say so; the right
  // button has a menu.
  term.onTitleChange(title => { const o = (title || '').trim() || null; if (o !== x.osc) { x.osc = o; renderTabsSoon(); } });
  // The scrollbar shows while the terminal scrolls (app.css, `scrolling`).
  term.onScroll(() => {
    const sc = box.querySelector('.xterm-scrollable-element');
    if (!sc) return;
    sc.classList.add('scrolling');
    clearTimeout(x.scrollTimer);
    x.scrollTimer = setTimeout(() => sc.classList.remove('scrolling'), 900);
  });
  term.onBell(() => rang(x));
  term.onSelectionChange(() => { if (tset().copyOnSelect && term.hasSelection()) clipboardWrite(term.getSelection()).catch(() => {}); });
  box.oncontextmenu = e => termMenu(e, x);
  term.onData(data => { if (x.offer) hideOffer(x); typedInto(x, data); if (!x.ended) invoke('term_write', { id: x.id, data }).catch(() => {}); else if (data === '\r') connect(x); });
  // Binary input (a paste that is not text): bytes as a latin1 string.
  term.onBinary(data => { if (!x.ended) invoke('term_write', { id: x.id, data }).catch(() => {}); });
  term.onResize(({ cols, rows }) => { if (!x.ended && x.id !== null) invoke('term_resize', { id: x.id, cols, rows }).catch(() => {}); });
  // The keys are `keys.js`'s (the defaults, or the user's own): what the
  // terminal does itself (a copy of its selection, otherwise ⌘C is the
  // interrupt it always was; clearing, selecting all, the letters'
  // size, scrolling; ^A ^E ^U, ESC b and ESC f to the shell, as
  // Terminal.app sends them for ⌘← ⌘→ ⌘⌫ ⌥← ⌥→) is done
  // here and goes no further; the window's go past the terminal to
  // the page, xterm leaving them alone (⌃Tab would type a tab). A ⌘ key
  // bound to nothing does nothing. ⌘V is not taken here: the WebView
  // pastes on its own (xterm takes the paste event) and reading the
  // clipboard as well pasted everything twice. ⌘↩ with a password
  // offered types it, whatever ⌘↩ is otherwise.
  term.attachCustomKeyEventHandler(e => {
    if (e.type !== 'keydown') return true;
    // Taken whole: the key goes no further, or the page would run what
    // ⌘↩ is otherwise (full screen) on top.
    const taken = () => { e.preventDefault(); e.stopPropagation(); return false; };
    if (x.offer && e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) { typePassword(x); return taken(); }
    if (x.pasteAsk && e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) { x.pasteAsk.paste(); return taken(); }
    if (x.pasteAsk && e.key === 'Escape') { hidePasteAsk(x); return taken(); }
    // The quick terminal goes away on Esc at the prompt (the shell
    // integration says when no command is running; in a program, Esc is
    // the program's).
    if (quick && e.key === 'Escape' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && x.marks.length && !x.running) { invoke('quick_hide'); return false; }
    const a = keys.actionFor(e);
    if (!a) return !e.metaKey;
    const did = terminalAction(x, a);
    if (did === 'pass') return true;
    if (!did) return false;
    e.preventDefault();
    e.stopPropagation();
    return false;
  });
  if (sel) select(x); else { if (!g.active) g.active = x; showActive(g); }
  if (asleep) x.asleep = true; else connect(x);
  return x;
}

// MARK: the shell asking for a password

/// A password prompt of the shell's own (sudo's, su's), read off the
/// screen: the cursor's line, once the output has been still for a
/// moment, ends in one and the cursor sits after it. Not ssh's own
/// prompts, which carry a user@host (a login from the shell to another
/// host: not this host's password), nor a key's passphrase.
const PASSWORD_LINE = /(password|passwd|密码)[^@]*:\s*$/i;
const OFFER_MS = 60000;   // how long the offer stays, the bar under it running down
function passwordAsked(x) {
  const b = x.term.buffer.active;
  const row = b.baseY + b.cursorY;
  let line = b.getLine(row);
  if (!line) return null;
  const last = line.translateToString(true).trimEnd();
  if (b.cursorX < last.length) return null;
  // The prompt's line as the shell wrote it: a narrow terminal wraps it
  // over several rows, which xterm marks.
  let text = last;
  for (let r = row; line.isWrapped && r > 0; ) { line = b.getLine(--r); text = line.translateToString(true) + text; }
  if (!PASSWORD_LINE.test(text) || text.includes('@') || /passphrase/i.test(text)) return null;
  return `${row}|${text}`;
}

/// Output arrived: once it has been still for a moment, see whether the
/// shell is waiting for a password that is stored for the host, and
/// offer to type it, over the terminal's top right corner. The offer
/// goes when the user types instead, after a minute, or when the line
/// moves on; a prompt once offered (or declined) is not offered again
/// until a new one shows.
function watchPrompt(x) {
  clearTimeout(x.watch);
  x.watch = setTimeout(() => {
    if (x.ended) return hideOffer(x);
    clearTimeout(x.waitTimer);
    x.waitTimer = setTimeout(() => { if (!x.ended) inputWanted(x); }, INPUT_QUIET_MS - 500);
    const key = passwordAsked(x);
    // A password asked where no command is known to run (a tmux pane, a
    // shell without the integration) is a question all the same.
    if (key && !x.running && !x.question) { x.question = { line: clip(key.slice(key.indexOf('|') + 1).trim(), 160), at: Date.now() }; activitySoon(); }
    if (!key) { hideOffer(x); x.offered = null; return; }
    // None stored: nothing to offer, and one on show is taken back (the
    // password was removed meanwhile), so that this same prompt is
    // offered when one is stored.
    const stored = (currentState().secrets || {})[x.host] || [];
    if (!stored.includes('password')) { if (x.offer) { hideOffer(x); x.offered = null; } return; }
    if (key === x.offered) return;
    showOffer(x, key);
  }, 500);
}

/// A password stored while a shell is already asking for it (the Host Settings
/// window's Credentials, `shellder add-secret`), or removed while it is
/// offered: no output comes for the prompt to be looked at again, so
/// the state saying what is stored has every terminal look.
let storedSeen = null;
function watchStored(s) {
  const now = JSON.stringify(s.secrets || {});
  const before = storedSeen;
  storedSeen = now;
  if (before === null || before === now) return;
  for (const x of terms) if (x.term && !x.ended) watchPrompt(x);
}

function showOffer(x, key) {
  hideOffer(x);
  x.offered = key;
  // Whose password it is (the account the host is logged into as), then
  // the one thing to do about it; the keyboard stays with the terminal.
  const r = (currentState().resolved || {})[x.host];
  const who = r && r.user ? `${r.user}@${x.host}` : hostName(x.host);
  x.offer = el('div.offer', { onmousedown: e => e.preventDefault() },
    icon('key'), el('span.what', t("{who}'s password", { who })),
    el('button.act', { onclick: () => typePassword(x) }, t('Type'), el('kbd', '⌘↩')),
    el('button.borderless', { title: t('Not now'), onclick: () => hideOffer(x) }, icon('close')),
    el('div.countdown', { style: `animation-duration: ${OFFER_MS}ms` }));
  x.box.append(x.offer);
  x.offerTimer = setTimeout(() => hideOffer(x), OFFER_MS);
}

function hideOffer(x) {
  clearTimeout(x.offerTimer);
  if (x.offer) x.offer.remove();
  x.offer = null;
}

/// The stored password goes in on the app's side, Return included; the
/// page never has it.
function typePassword(x) {
  hideOffer(x);
  if (x.ended) return;
  invoke('term_type_password', { id: x.id }).catch(e => toast(String(e), true));
  x.term.focus();
}

// MARK: links, search, the shell's marks, pasting, notifications

/// A ⌘-click (Ctrl elsewhere) on a web address, found in the text or
/// marked by the program (OSC 8), opens it in the browser; a plain
/// click is a click, so that nothing opens while the pointer is put
/// somewhere.
function openLink(e, uri) {
  if (!(e.metaKey || e.ctrlKey)) return;
  invoke('open_url', { url: uri }).catch(err => toast(String(err), true));
}

/// Paths in the text are links too: absolute ones, and ones under the
/// shell's directory when it says where it is (the integration). A
/// ⌘-click shows the file in the column's Files tab, selected in its
/// directory (a directory is entered); a tab on another host than the
/// one shown switches the window to that host first, as the host menu
/// does (when another window already shows it, that window comes up
/// and the file is shown in this one's Files window instead); ⌥⌘
/// shows the file in a preview tab of the group.
const PATH_RE = /(?:^|[\s"'`(\[<=:,])((?:\.{1,2})?\/[\w.@%+=,~#$!-]+(?:\/[\w.@%+=,~#$!-]*)*)/g;
function linksPaths(x) {
  x.term.registerLinkProvider({
    provideLinks(row, cb) {
      const line = x.term.buffer.active.getLine(row - 1);
      if (!line) return cb(undefined);
      // The text, and for each of its characters the column it is in
      // (a wide character takes two cells).
      let text = '';
      const col = [];
      for (let c = 0; c < line.length; c++) {
        const cell = line.getCell(c);
        if (!cell) break;
        const chars = cell.getChars();
        if (cell.getWidth() === 0) continue;
        for (let k = 0; k < (chars || ' ').length; k++) col.push(c);
        text += chars || ' ';
      }
      const links = [];
      for (const m of text.matchAll(PATH_RE)) {
        const start = m.index + m[0].length - m[1].length;
        const p = m[1].replace(/[.,:;'"]+$/, '');
        if (p.length < 2 || (p.startsWith('.') && !x.cwd)) continue;
        const from = col[start], to = col[start + p.length - 1];
        if (from === undefined || to === undefined) continue;
        links.push({ text: p, range: { start: { x: from + 1, y: row }, end: { x: to + 1, y: row } }, activate: e => openPathLink(e, x, p) });
      }
      cb(links.length ? links : undefined);
    },
  });
}

function openPathLink(e, x, p) {
  if (!(e.metaKey || e.ctrlKey)) return;
  let path = p.startsWith('.') ? joinPath(x.cwd, p) : p;
  try { path = decodeURIComponent(path); } catch {}
  if (e.altKey && !p.endsWith('/')) { openPreviewIn(x.group, { path, name: path.split('/').pop(), size: null }, true, true, x.host); return; }
  revealOnHost(x.host, path, p.endsWith('/'));
}

/// `path` on `h` in the Files panel, whose part for `h` is added when it
/// has none (this machine's, for a path of ssh's own).
async function revealOnHost(h, path, isDir) {
  // Not on the host: ssh's own words name this machine's files (its
  // ControlSocket, its config), so the path is looked for here next.
  const there = async on => { try { return await invoke('files_exists', { source: sourceOf(on), path }); } catch { return false; } };
  if (!(await there(h))) {
    if (h !== LOCAL && await there(LOCAL)) { toast(t('Not on {host}: {path} is on this machine', { host: hostName(h), path })); h = LOCAL; }
    else { toast(t('{path} is not on {host}', { path, host: hostName(h) }), true); return; }
  }
  if (isDir) { showInFiles(path.replace(/\/+$/, '') || '/', h); return; }
  revealInFiles(path, h);
}

/// The file's directory open in the Files panel, the file selected.
async function revealInFiles(path, h = host) {
  const dir = path.replace(/\/[^/]*$/, '') || '/';
  try {
    if (await showInFiles(dir, h)) await invoke('files_select', { host: h, pane: TAB, paths: [path] });
  } catch (e) { toast(String(e), true); }
}

/// `rel` (`./x`, `../y/z`) under `dir`, the dots resolved; no URL
/// parsing, so a `#` or a `?` in a directory's name is a character.
function joinPath(dir, rel) {
  const parts = (dir.replace(/\/+$/, '') + '/' + rel).split('/');
  const out = [];
  for (const seg of parts) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop(); else out.push(seg);
  }
  return '/' + out.join('/') + (rel.endsWith('/') ? '/' : '');
}

// xterm's WebGL renderer blends with SRC_ALPHA / ONE_MINUS_SRC_ALPHA for
// the alpha channel too, so a glyph's antialiased edge leaves the canvas
// pixel short of opaque (0.5 over an opaque cell gives 0.75), and what
// is behind the canvas, the page's light background, shows through round
// every letter as a pale fringe on a coloured cell. The contexts asked
// for while the addon loads get a blendFunc that keeps the alpha whole
// (ONE / ONE_MINUS_SRC_ALPHA for alpha), and are kept for the tab
// (`glMade`), to be let go of with the renderer (`dropWebgl`).
let loadingWebgl = false;
let glMade = [];
(() => {
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, attrs) {
    const gl = orig.call(this, kind, attrs);
    if (loadingWebgl && gl && (kind === 'webgl2' || kind === 'webgl') && !gl.__shellderBlend) {
      gl.__shellderBlend = true;
      glMade.push(gl);
      const sep = gl.blendFuncSeparate.bind(gl), plain = gl.blendFunc.bind(gl);
      gl.blendFunc = (src, dst) => src === gl.SRC_ALPHA && dst === gl.ONE_MINUS_SRC_ALPHA ? sep(src, dst, gl.ONE, gl.ONE_MINUS_SRC_ALPHA) : plain(src, dst);
    }
    return gl;
  };
})();

// The WebGL addon is a quarter of a megabyte that WebGL left off (the
// default) never needs: it is loaded the first time a terminal wants it.
let webglScript = null;
function loadWebgl() {
  if (window.WebglAddon) return Promise.resolve();
  if (!webglScript) webglScript = new Promise((resolve, reject) => {
    const tag = el('script', { src: 'vendor/addon-webgl.js', onload: resolve, onerror: () => { webglScript = null; reject(new Error('vendor/addon-webgl.js did not load')); } });
    document.head.append(tag);
  });
  return webglScript;
}

/// WebGL for the terminal, where the view gives a context; back to the
/// DOM renderer when it is lost. With the addon still to load, once it
/// is in (and fitted again, the cells measured anew), if the terminal
/// and the setting are still there.
function tryWebgl(x) {
  if (x.gl) return;
  if (!window.WebglAddon) {
    loadWebgl().then(() => {
      if (!terms.includes(x) || x.gl || !tset().webgl) return;
      tryWebgl(x);
      if (!x.box.classList.contains('hidden')) x.fit.fit();
    }).catch(e => console.warn('WebGL renderer not available', e));
    return;
  }
  try {
    loadingWebgl = true;
    glMade = [];
    const gl = new WebglAddon.WebglAddon();
    gl.onContextLoss(() => { if (x.gl === gl) dropWebgl(x); else gl.dispose(); });
    x.term.loadAddon(gl);
    loadingWebgl = false;
    x.gl = gl;
    x.glContexts = glMade;
    // Measured again once the fonts are in: a glyph atlas built on a
    // fallback font would draw the wrong cells until the next resize.
    if (document.fonts && document.fonts.status !== 'loaded') document.fonts.ready.then(() => { if (x.term && !x.box.classList.contains('hidden')) { x.fit.fit(); x.term.refresh(0, x.term.rows - 1); } });
  } catch (e) {
    loadingWebgl = false;
    for (const c of glMade) c.getExtension('WEBGL_lose_context')?.loseContext();
    console.warn('WebGL renderer not available', e);
  }
  glMade = [];
}

/// The terminal's WebGL renderer gone, and its context with it: the
/// addon leaves that to the garbage collector, and WebKit keeps only so
/// many contexts alive (some sixteen), so that zombies piling up (tabs
/// reopened, the opacity crossing 1 and back) took the live terminals'.
/// Before every disposal of the addon or of a terminal that has it.
function dropWebgl(x) {
  for (const c of x.glContexts || []) c.getExtension('WEBGL_lose_context')?.loseContext();
  x.glContexts = null;
  if (x.gl) { x.gl.dispose(); x.gl = null; }
}

/// The search strip over the terminal's top right (⌘F): the text, the
/// count, the previous and the next match (⇧↩ and ↩), Esc closes it and
/// the keyboard goes back to the terminal. Every match is marked, the
/// one reached brighter; a capital in the text makes the search mind
/// the case.
function openSearch(x) {
  if (!x || !x.term) return;
  if (x.searchEl) { const i = x.searchEl.querySelector('input'); i.focus(); i.select(); return; }
  const input = el('input.text', { type: 'text', placeholder: t('Find'), spellcheck: false, autocomplete: 'off' });
  const count = el('span.count');
  const decorations = { matchBackground: '#ffcc0066', matchOverviewRuler: '#ffcc00', activeMatchBackground: '#ff9f0acc', activeMatchColorOverviewRuler: '#ff9f0a' };
  const find = (dir = 1, incremental = false) => {
    const q = input.value;
    if (!q) { x.search.clearDecorations(); count.textContent = ''; return; }
    const o = { caseSensitive: /[A-Z]/.test(q), incremental, decorations };
    if (dir < 0) x.search.findPrevious(q, o); else x.search.findNext(q, o);
  };
  input.oninput = () => find(1, true);
  input.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); find(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSearch(x); }
  };
  const strip = el('div.search', { onmousedown: e => { if (e.target !== input) e.preventDefault(); } },
    icon('search'), input, count,
    el('button.borderless', { title: t('The previous match (⇧↩)'), onclick: () => find(-1) }, icon('chevronup')),
    el('button.borderless', { title: t('The next match (↩)'), onclick: () => find(1) }, icon('chevrondown')),
    el('button.borderless', { title: t('Close (Esc)'), onclick: () => closeSearch(x) }, icon('close')));
  x.searchEl = strip;
  x.searchResults = x.search.onDidChangeResults(r => {
    count.textContent = r.resultCount > 0 ? `${r.resultIndex + 1}/${r.resultCount}` : r.resultCount < 0 ? `${r.resultIndex + 1}/1000+` : input.value ? t('No match') : '';
  });
  x.box.append(strip);
  input.focus();
}

function closeSearch(x) {
  if (!x.searchEl) return;
  x.search.clearDecorations();
  x.searchResults.dispose();
  x.searchEl.remove();
  x.searchEl = null;
  x.term.focus();
}

/// What the shell says about itself when it runs with the shell
/// integration (core/shellint.rs; or one of its own, iTerm2's, VS Code's,
/// Ghostty's, which speak the same OSC 133): A before the prompt, B
/// after it, C as the command starts, D with its exit status as it ends;
/// OSC 7 its directory. Every A is a marker on its line (`x.marks`,
/// moved by xterm as the buffer scrolls, gone with the line), which ⌘↑
/// and ⌘↓ jump between; the command is what C says it is (ours, fish's
/// and kitty's do), else read off the screen between B and C, for the
/// Tasks panel, the question before closing the tab and the word when it
/// is done. A prompt also ends what a program said of its progress.
function shellMarks(x) {
  const term = x.term;
  const current = () => { const m = x.marks[x.marks.length - 1]; return m && !m.marker.isDisposed ? m : null; };
  term.parser.registerOscHandler(133, data => {
    const [kind, ...rest] = data.split(';');
    switch (kind) {
      case 'A': {
        // `back`: a kept shell come back to says where it is. What it
        // shows is for the user to deal with: a key typed says they did.
        x.atPrompt = true;
        if (rest.includes('back=1')) x.due = true;
        activitySoon();
        if (x.progress) setProgress(x, '0');
        if (x.records.size) { dropLive(x.records); activitySoon(); }
        const marker = term.registerMarker(0);
        if (!marker) break;
        const last = current();
        // Two A's on one line (a theme's integration beside ours) are one.
        if (last && last.marker.line === marker.line) { marker.dispose(); break; }
        const m = { marker, b: null, c: null, cmd: null, start: null, exit: null };
        marker.onDispose(() => { const i = x.marks.indexOf(m); if (i >= 0) x.marks.splice(i, 1); });
        x.marks.push(m);
        while (x.marks.length > 1000) dropMark(x.marks[0]);
        break;
      }
      // (A prompt drawn anew says it again, where it ends now.)
      case 'B': { const m = current(); if (m && !m.c) { if (m.b) m.b.dispose(); m.b = term.registerMarker(0); m.bCol = term.buffer.active.cursorX; } break; }
      case 'C': { const m = current(); if (m) { m.cmd = commandSaid(rest) || commandText(x, m); if (m.b) { m.b.dispose(); m.b = null; } m.c = term.registerMarker(0); m.start = startSaid(rest) || Date.now(); m.typedAt = null; x.running = m; activitySoon();
        // Kept with the shell, for whoever finds it on its host.
        if (x.keep && x.id !== null && m.cmd && !startSaid(rest)) invoke('kept_note', { id: x.id, cmd: m.cmd }).catch(() => {}); } break; }
      case 'D': {
        const m = x.running;
        x.running = null;
        x.question = null;
        activitySoon();
        if (!m) break;
        m.exit = rest[0] === undefined || rest[0] === '' || Number.isNaN(Number(rest[0])) ? null : Number(rest[0]);
        commandDone(x, m, bellReady(x, null));
        break;
      }
    }
    return true;
  });
  term.parser.registerOscHandler(7, url => {
    const was = x.cwd;
    try { const u = new URL(url); if (u.protocol === 'file:') x.cwd = decodeURIComponent(u.pathname) || '/'; } catch {}
    renderLeft();
    if (x.cwd !== was) saveLayout();
    if (x.kind === 'shell' && !x.osc) renderTabsSoon();
    return true;
  });
}

/// What a program says to the terminal for the user, whatever shell it
/// runs under: a notification (OSC 9, iTerm2's; OSC 777, rxvt's and
/// Ghostty's; OSC 99, kitty's), its progress (OSC 9;4, ConEmu's) and a
/// wish for attention (OSC 1337, iTerm2's). A program in a tmux pane is
/// heard only when it wraps them in tmux's passthrough, which a tmux the
/// Console starts lets through (core/term.rs).
function programWords(x) {
  const parser = x.term.parser;
  keptQuiet(x);
  parser.registerOscHandler(9, text => { osc9(x, text); return true; });
  parser.registerOscHandler(777, data => { const p = data.split(';'); if (p[0] === 'notify') said(x, p[1] || hostName(x.host), p.slice(2).join(';')); return true; });
  parser.registerOscHandler(99, data => { osc99(x, data); return true; });
  parser.registerOscHandler(1337, data => osc1337(x, data));
  parser.registerOscHandler(7501, data => { programStatus(x, data); return true; });
}

/// OSC 9: iTerm2's notification, its text; or one of ConEmu's commands,
/// a number from 1 to 12 and its arguments after a semicolon: `9;4` the
/// progress, which the tab shows; the others (a pause, a message box, the
/// tab's name, the directory, …) are not words to tell.
function osc9(x, text) {
  const m = /^(\d{1,2})(?:;([^]*))?$/.exec(text);
  if (m && +m[1] >= 1 && +m[1] <= 12) { if (m[1] === '4') setProgress(x, m[2] || ''); return; }
  said(x, hostName(x.host), text);
}

/// OSC 99, kitty's notification: `metadata;payload`, the metadata
/// `key=value` pairs between colons. `p` says what the payload is (the
/// title, by default, or the body; `?` asks what this terminal takes,
/// and is answered), `e=1` that it is base64, `d=0` that more comes for
/// the same `i`, `o` when it is shown: `always`, `unfocused` (the window
/// not in front), `invisible` (the tab not in sight). Its buttons, icons,
/// sounds, closing and reports back are not taken; a click on it brings
/// the tab up, as on any of ours.
const KITTY_MAX = 2000;   // letters kept of a title or a body
function osc99(x, data) {
  const at = data.indexOf(';');
  if (at < 0) return;
  const meta = {};
  for (const kv of data.slice(0, at).split(':')) { const e = kv.indexOf('='); if (e > 0) meta[kv.slice(0, e)] = kv.slice(e + 1); }
  const id = /^[\w+.-]{1,64}$/.test(meta.i || '') ? meta.i : '';
  const what = meta.p || 'title';
  if (what === '?') {
    if (!x.ended && x.id !== null) invoke('term_write', { id: x.id, data: `\x1b]99;i=${id}:p=?;a=focus:o=always,unfocused,invisible:p=title,body,?\x1b\\` }).catch(() => {});
    return;
  }
  if (what !== 'title' && what !== 'body') return;
  let text = data.slice(at + 1);
  if (meta.e === '1') {
    try { text = new TextDecoder().decode(Uint8Array.from(atob(text), c => c.charCodeAt(0))); } catch { return; }
  }
  if (!x.kitty || x.kitty.id !== id) x.kitty = { id, title: '', body: '', o: 'always' };
  const n = x.kitty;
  n[what] = (n[what] + text).slice(0, KITTY_MAX);
  if (meta.o) n.o = meta.o;
  if (meta.d === '0') return;
  x.kitty = null;
  const title = n.title.trim(), body = n.body.trim();
  if (!title && !body) return;
  const front = document.hasFocus() && !document.hidden;
  if (n.o === 'unfocused' && front) return;
  if (n.o === 'invisible' && !document.hidden && inSight(x)) return;
  if (body) said(x, title || hostName(x.host), body); else said(x, hostName(x.host), title);
}

/// OSC 1337, iTerm2's: `RequestAttention=yes` has the Dock ask for
/// attention until the app is active, `once` (or `fireworks`) once, `no`
/// stops it; the tab is marked as by the bell. Its other words (pictures,
/// variables, …) are not taken.
function osc1337(x, data) {
  const m = /^RequestAttention=(yes|true|once|fireworks|no|false)$/i.exec(data);
  if (!m) return false;
  const v = m[1].toLowerCase();
  const stop = v === 'no' || v === 'false';
  if (!stop && !onTop(x)) { x.bell = true; renderTerms(); }
  if (!stop) wantsAttention(x, null);
  if (!stop && document.hasFocus() && !document.hidden) return true;
  try { window.__TAURI__.window.getCurrentWindow().requestUserAttention(stop ? null : v === 'yes' || v === 'true' ? 1 : 2).catch(() => {}); } catch {}
  return true;
}

/// A program's progress (OSC 9;4;state;percent): 0 takes it away, 1 is
/// the percent, 2 an error, 3 busy without a percent, 4 paused; an error
/// or a pause without a percent keeps the last one. Shown as a thin bar
/// along the tab's foot (in the quick terminal, which has no tabs, along
/// the terminal's top edge), gone at the next prompt, when the terminal
/// ends, or after a while without a word: a program that stopped short
/// leaves no bar behind.
const PROGRESS_STALE_MS = 15000;
function setProgress(x, arg) {
  const [st, pr] = arg.split(';');
  const state = { 1: 'normal', 2: 'error', 3: 'busy', 4: 'paused' }[st] || null;
  const n = Number.parseInt(pr, 10);
  const given = Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : null;
  const last = x.progress ? x.progress.value : null;
  clearTimeout(x.progressTimer);
  x.progress = !state ? null : { state, value: state === 'busy' ? null : given ?? (state === 'normal' ? 0 : last), since: (x.progress && x.progress.since) || Date.now() };
  if (x.progress) x.progressTimer = setTimeout(() => { x.progress = null; drawProgress(x); activitySoon(); }, PROGRESS_STALE_MS);
  drawProgress(x);
  activitySoon();
}

/// The bar drawn in place, the tab row left as it is: a program may say
/// its progress many times a second.
function drawProgress(x) {
  for (const holder of [x.tabEl, quick ? x.box : null]) {
    if (!holder) continue;
    let bar = holder.querySelector(':scope > .progress');
    if (!x.progress) { if (bar) bar.remove(); continue; }
    if (!bar) bar = holder.appendChild(el('span.progress'));
    const { state, value } = x.progress;
    bar.className = `progress ${state}`;
    bar.style.setProperty('--progress', state === 'busy' ? '' : `${value ?? 100}%`);
  }
}

/// A prompt's markers let go (the A's disposal takes it out of `x.marks`).
function dropMark(m) {
  if (m.b) m.b.dispose();
  if (m.c) m.c.dispose();
  m.marker.dispose();
}

/// When a command began that was running before the tab came back to its
/// shell (tmuxcc.rs `word`), else 0.
const startSaid = params => { const s = params.find(p => /^start=\d{1,12}$/.test(p)); return s ? Number(s.slice(6)) * 1000 : 0; };

/// The command typed at the prompt `m`, read off the screen as it
/// starts: from the prompt's end (B) to the line before the cursor, the
/// wrapped lines joined; without a B (a theme that draws its prompt
/// anew), the prompt's line after what looks like the prompt.
function commandText(x, m) {
  const b = x.term.buffer.active;
  let last = b.baseY + b.cursorY;
  if (b.cursorX === 0) last--;
  const from = m.b && !m.b.isDisposed ? m.b : null;
  const first = (from || m.marker).line;
  if (first < 0) return null;
  let text = '';
  for (let r = first; r <= Math.max(first, last); r++) {
    const line = b.getLine(r);
    if (!line) continue;
    const str = line.translateToString(true);
    text += r === first && from ? str.slice(m.bCol) : str;
  }
  if (!from) text = afterPrompt(text);
  text = text.trim();
  return text || null;
}

/// The seconds after which a command's end is told and listed as ended
/// unseen (Settings, ten without).
const longCommand = () => tset().longCommand || 10;

/// A command is done: the tab marked when it is not up, and a word when
/// it took a while and nobody was watching (the window behind another,
/// or the tab behind another); not when the bell told already (`told`).
function commandDone(x, m, told = false) {
  const secs = m.start ? (Date.now() - m.start) / 1000 : 0;
  const failed = m.exit !== null && m.exit !== 0;
  const up = onTop(x);
  const inFront = up && document.hasFocus() && !document.hidden;
  if (secs >= longCommand()) x.due = true;
  // A command may have changed the tree the Diff panel shows.
  if (watched('diff', x.host)) setTimeout(() => readDiff(x.host), 300);
  // For the Activity list: a failure, or the end of a command that took
  // a while, in a tab nobody was looking at.
  if (!seen(x) && (failed || secs >= longCommand())) { x.finished = { ok: !failed, exit: m.exit, cmd: m.cmd, at: Date.now() }; activitySoon(); }
  if (inFront) return;
  if (!up) { x.done = failed ? 'fail' : 'ok'; renderTerms(); }
  if (told) return;
  // A failure is always told, a success when it took a while.
  if (!failed && secs < longCommand()) return;
  const cmd = m.cmd ? (m.cmd.length > 60 ? m.cmd.slice(0, 60) + '…' : m.cmd) : t('A command');
  const time = fmtDuration(Math.round(secs));
  notify(x, failed ? 'failed' : 'finished', hostName(x.host), failed ? t('{cmd} failed (exit status {code}) after {time}', { cmd, code: m.exit, time }) : t('{cmd} finished in {time}', { cmd, time }));
}

/// A command that stopped writing with a question on its last line, the
/// cursor after it (a `[y/N]`, a `Password:`, a `name?`): it waits for
/// input, which is told when nobody is watching, once per such line.
const WAITING_LINE = /(?:[?？]|\[[^\]]*[/|][^\]]*\]|\((?:y(?:es)?\/no?|[yn]\/[yn]|ynq?)\)|\b(?:password|passphrase|passcode|pin|otp|token|verification code|username|login|user name|continue|proceed|confirm|answer|choice|select(?:ion)?|input|enter)\b[^:：]{0,40}[:：])\s*$/i;
const INPUT_QUIET_MS = 3000;   // how long the output must have rested
function inputWanted(x) {
  if (!x.running) return;
  const b = x.term.buffer.active;
  const row = b.baseY + b.cursorY;
  const line = b.getLine(row);
  if (!line) return;
  const text = line.translateToString(true).trimEnd();
  if (!text || b.cursorX < text.length || !WAITING_LINE.test(text)) return;
  if (!x.question) { x.question = { line: clip(text, 160), at: Date.now() }; activitySoon(); }
  const key = `${row}|${text}`;
  if (x.askedInput === key) return;
  x.askedInput = key;
  const told = bellReady(x, text.length > 60 ? text.slice(0, 60) + '…' : text);
  const watched = onTop(x) && document.hasFocus() && !document.hidden;
  if (watched) return;
  if (!onTop(x) && !x.done) { x.activity = true; renderTerms(); }
  if (told) return;
  const cmd = x.running.cmd ? (x.running.cmd.length > 40 ? x.running.cmd.slice(0, 40) + '…' : x.running.cmd) : t('A command');
  notify(x, 'input', hostName(x.host), t('{cmd} waits for input: {line}', { cmd, line: text.length > 60 ? text.slice(0, 60) + '…' : text }));
}

/// The bell at a terminal's top right corner. Switched on by a click, it
/// tells every time the terminal is ready for input again (its command
/// done, with the shell integration, or a question waited on) until
/// switched off or the terminal ends; kept with the layout. The group's bell, beside the sun
/// and moon, switches every tab's on, the ones opened later included,
/// and off again.
/// A window behind another gets a notification of the system's,
/// whatever the Notifications switch says: this one was asked for. The
/// tab's group is lit (its frame, `rung`) when the tab is not up or the
/// keyboard is in another group, until the terminal gets the keyboard;
/// a terminal being watched gets a toast. `bellReady` says whether the
/// bell told, so that the general word (commandDone, inputWanted) about
/// the same event is not given twice.
function bellButton(x) {
  x.bellBtn = el('button.bellbtn', { onmousedown: e => e.preventDefault(), onclick: () => armBell(x, !x.armed) }, icon('bell'));
  armBell(x, false);
  x.box.append(x.bellBtn);
}

/// The quick terminal's corner has no bell (a glance at a shell, put
/// away with the keyboard, is nothing to be rung for) and it has no tab
/// row: the button there is the group's sun and moon instead, the
/// terminals' background (`drawThemeButton`).
function themeButton(x) {
  x.themeBtn = el('button.themebtn', { onmousedown: e => e.preventDefault(), onclick: () => toggleGroupTheme(x.group) });
  x.box.append(x.themeBtn);
}

function drawThemeButton(x) {
  const isDark = groupDark(x.group);
  x.themeBtn.title = isDark ? t('A light background for the terminals') : t('A dark background for the terminals');
  x.themeBtn.replaceChildren(icon(isDark ? 'sun' : 'moon'));
}

function armBell(x, on) {
  x.armed = on;
  x.bellBtn.classList.toggle('armed', on);
  // A tab whose bell is on is one the user watches: the Activity panel
  // lists it before all others.
  activitySoon();
  x.bellBtn.title = on ? t('Ringing whenever this terminal is ready for input again. Click to stop.')
    : t('Ring whenever this terminal is ready for input again: a notification when the window is behind another, the group lit when the tab is not up or the keyboard is elsewhere');
  if (!restoring) saveLayout();
}

/// The group's bell: on, every tab of the group rings, those opened in
/// it later too; off, none does. A tab's own bell can still be switched
/// either way afterwards.
function groupBell(g, on) {
  g.bell = on;
  for (const x of g.tabs) if (x.bellBtn && x.armed !== on) armBell(x, on);
  applyGroupBell(g);
  saveLayout();
}

function applyGroupBell(g) {
  g.bellBtn.classList.toggle('armed', g.bell);
  g.bellBtn.title = g.bell ? t('Every tab of this group rings when ready for input, new ones too. Click to switch them all off.')
    : t('Ring in every tab of this group when it is ready for input, new ones too');
}

function bellReady(x, line) {
  if (!x.armed) return false;
  const g = x.group;
  const up = onTop(x);
  const infront = document.hasFocus() && !document.hidden;
  const body = line ? t('{name} waits for input: {line}', { name: titleOf(x), line }) : t('{name} is ready for input', { name: titleOf(x) });
  if (infront && up && task.focused === g) { toast(`${hostName(x.host)}: ${body}`); return true; }
  if (!up) { x.bell = true; renderTerms(); }
  x.rung = true;
  lightGroups();
  if (infront) return true;
  tell(x, hostName(x.host), body);
  return true;
}

/// The light goes out when the terminal gets the keyboard: the tab
/// selected, its group clicked, or the window coming back to front; and
/// the notifications the tab gave leave the notification centre.
function bellSeen(x) {
  if (!x) return;
  if (seen(x)) lookedAt(x);
  if (document.hasFocus() && !document.hidden) noticesSeen(x);
  if (!x.rung) return;
  x.rung = null;
  lightGroups();
}

/// A group is lit while a tab of it has a bell unseen, whichever group
/// the tab is in now and whether it is still open: the class alone is
/// set, since this runs from the group's mousedown (`setFocused`) and a
/// redraw of the tab row there would take the clicked tab from under
/// the pointer, the click never landing.
function lightGroups() {
  for (const g of everyGroup()) g.el.classList.toggle('rung', g.tabs.some(x => x.rung));
}

/// The bell: the tab marked when it is not up, a word when the window is
/// not in front, and what Settings say (`bell`): the terminal flashed
/// when it is in sight, the system's alert sound, both or neither; not
/// more than once a second per tab.
function rang(x) {
  const now = Date.now();
  if (x.rangAt && now - x.rangAt < 1000) return;
  x.rangAt = now;
  const ts = tset(), how = ts.bell;
  const away = !document.hasFocus() || document.hidden;
  if ((how === 'flash' || how === 'both') && inSight(x)) flash(x);
  // Not twice: a notification of the bell that comes with a sound of
  // its own plays that one.
  if ((how === 'sound' || how === 'both') && !(away && ts.notifications && ts.noticeSound && notifyHow('bell') === 'on')) invoke('play_sound', { sound: ts.bellSound || null }).catch(() => {});
  if (!onTop(x)) { x.bell = true; renderTerms(); }
  wantsAttention(x, null);
  if (away) notify(x, 'bell', hostName(x.host), t('The bell rang in {name}', { name: titleOf(x) }));
}

/// The tab up in its group, in the task shown; and on screen: the group
/// not hidden by another shown alone, the window not put away.
const onTop = x => x.group.active === x && x.group.task === task;
const inSight = x => onTop(x) && (!task.zoomed || task.zoomed === x.group) && !document.hidden;

/// The visible bell: the terminal's edge lit for a moment.
function flash(x) {
  x.box.classList.remove('flash');
  void x.box.offsetWidth;   // the animation starts again
  x.box.classList.add('flash');
  clearTimeout(x.flashTimer);
  x.flashTimer = setTimeout(() => x.box.classList.remove('flash'), 600);
}

/// How Settings have a kind of news told: 'on', 'quiet' (without the
/// notifications' sound) or 'off'. The kinds: 'input' (a command that
/// waits for input), 'failed', 'finished' (after a while), 'bell',
/// 'program' (a program's own notification).
const notifyHow = kind => (tset().notify || {})[kind] || 'on';

/// A word to the user about the tab, of one `kind` of news: a toast
/// when the tab is up in the window in front, a notification of the
/// system's (and the Dock's attention) otherwise; nothing when Settings
/// say so, for all of them or for this kind.
const NOTIFY_BURST = 3, NOTIFY_WINDOW_MS = 10000;
function notify(x, kind, title, body) {
  if (!tset().notifications) return;
  const how = notifyHow(kind);
  if (how === 'off') return;
  if (document.hasFocus() && !document.hidden && onTop(x)) { toast(`${title}: ${body}`); return; }
  // A program's own (OSC 9, OSC 777, OSC 99) could come by the hundred:
  // a few in ten seconds per tab, the rest dropped.
  const now = Date.now();
  x.notified = (x.notified || []).filter(at => now - at < NOTIFY_WINDOW_MS);
  if (x.notified.length >= NOTIFY_BURST) return;
  x.notified.push(now);
  tell(x, title, body, how === 'quiet');
}

/// A notification of the system's for the tab, and the Dock's attention.
/// A click on it brings the tab up (`notice-clicked`); the tab looked at
/// takes it away (`noticesSeen`).
function tell(x, title, body, quiet = false) {
  x.noticed = true;
  invoke('notify', { title, body: body || '', tab: x.uid, quiet }).catch(() => {});
  try { window.__TAURI__.window.getCurrentWindow().requestUserAttention(2).catch(() => {}); } catch {}
}

function noticesSeen(x) {
  if (!x.noticed) return;
  x.noticed = false;
  invoke('notices_seen', { tab: x.uid }).catch(() => {});
}

// MARK: activity

// What every tab is doing, for the Activity panel (the column's first
// tab: every terminal tab of every window, the ones at rest too), the
// Activity list (the same rows without the ones at rest, in the quick
// terminal, which has no column), the tabs' marks, the
// menu bar item and the Dock: ui/activity.js works a tab's state out
// of what is known of it here. This window's tabs are said to the app
// whenever they changed (`activity_report`), and the app sends back
// the tabs of every window (`activity`), so the panel and the list
// show the other windows' too and a row brings its tab up wherever it
// is, whatever host this window shows.

const clip = (text, n) => text.length > n ? text.slice(0, n) + '…' : text;

/// The tab is being looked at: up in a group in sight, the window in
/// front. What happens in it then is no news.
const seen = x => inSight(x) && document.hasFocus();

/// The tab has the user's eyes: what asked for them, and what ended in
/// it, has been seen.
function lookedAt(x) {
  if (!x || !x.term) return;
  if (!x.attention && !x.finished && ![...x.records.values()].some(r => r.state === 'done' || r.state === 'error')) return;
  x.attention = x.finished = null;
  dropSeen(x.records);
  activitySoon();
}

/// The bell, a program's notification, its wish for attention: the tab
/// waits for the user until it is looked at. `text` is the program's
/// word, none for the bell; the first of several says since when.
function wantsAttention(x, text) {
  if (seen(x)) return;
  x.attention = { text: text ? clip(text, 160) : (x.attention && x.attention.text) || null, at: (x.attention && x.attention.at) || Date.now() };
  activitySoon();
}

/// A program's own notification (OSC 9, 777, 99): what it says is why
/// the tab waits, and it is told like any other word about the tab.
function said(x, title, body) {
  wantsAttention(x, body || title);
  notify(x, 'program', title, body);
}

/// A key typed into a running command: it reads the keyboard (a remote
/// shell, a REPL, an agent), so it is at work only while it writes.
/// One typed at the prompt says the user is done with what is above it
/// (`due`); the focus coming and going, which a program may have the
/// terminal say, is no key.
function typedInto(x, data) {
  if (x.running && !x.ended) x.running.typedAt = Date.now();
  else if (x.due && data !== '\x1b[I' && data !== '\x1b[O') { x.due = false; activitySoon(); }
}

/// OSC 7501, a program's own word on its state (ui/activity.js).
function programStatus(x, data) {
  const r = parseReport(data);
  if (r === 'query') { if (!x.ended && x.id !== null) invoke('term_write', { id: x.id, data: REPORT_ANSWER }).catch(() => {}); return; }
  if (!r) return;
  // Done or failed in a tab being looked at has been seen as it came.
  if ((r.state === 'done' || r.state === 'error') && seen(x)) r.state = 'idle';
  const before = x.records.get(r.id);
  applyReport(x.records, r, Date.now());
  activitySoon();
  // Told like the same news of a command: a program that now waits for
  // the user, is done or failed, once for each time it gets there.
  const kind = { blocked: 'input', done: 'finished', error: 'failed' }[r.state];
  if (!kind || seen(x) || (before && before.state === r.state)) return;
  const who = r.title || (x.running && x.running.cmd && clip(x.running.cmd, 40)) || titleOf(x);
  const asks = { permission: t('asks for your permission'), question: t('asks you a question'), auth: t('asks you to sign in') };
  const what = r.state === 'blocked' ? asks[r.kind] || t('waits for you') : r.state === 'done' ? t('is done') : t('failed');
  notify(x, kind, hostName(x.host), r.msg ? `${who} ${what}: ${clip(r.msg, 80)}` : `${who} ${what}`);
}

const factsOf = x => ({
  question: x.question, attention: x.attention, records: x.records, progress: x.progress,
  running: x.ended ? null : x.running, full: x.term.buffer.active.type === 'alternate',
  lastOut: x.lastOut ?? null, ended: x.finished, prompt: x.atPrompt, due: x.due,
});

/// The tab as a row of the list: 'idle' for one with nothing to say.
function activityOf(x, now) {
  // The terminal is gone and the tab still there (the connection
  // dropped, the login failed): listed as such, to be connected again.
  if (x.ended && !x.asleep) return quick ? null : { tab: x.uid, state: 'lost', title: clip(titleOf(x), 120), host: x.host, place: null, message: x.exit === TAKEN ? t('Open elsewhere') : x.exit != null ? t('Exit status {code}', { code: x.exit }) : null, since: x.endedAt || 0, progress: null, watched: !!(x.armed || x.rearm), kept: !!x.keep };
  const s = statusOf(factsOf(x), now);
  const cmd = (x.running && x.running.cmd) || (x.finished && x.finished.cmd) || null;
  // At rest: a shell at its prompt, a full-screen program. Listed by
  // the Activity panel, which is every tab there is; the quick
  // terminal's own shell is no tab to go to.
  if (!s) return quick ? null : { tab: x.uid, state: 'idle', title: clip(cmd || titleOf(x), 120), host: x.host, place: x.cwd || null, message: null, since: 0, progress: null, watched: !!x.armed, kept: !!x.keep };
  const asks = { permission: t('Asks for your permission'), question: t('Asks you a question'), auth: t('Asks you to sign in') };
  const message = s.text ? s.text
    : s.why === 'bell' ? t('The bell rang')
    : s.why === 'report' && s.state === 'waiting' ? asks[s.kind] || t('Waits for you')
    : s.why === 'quiet' ? t('Stopped writing')
    : s.why === 'kept' ? t('Unread')
    : s.why === 'exit' && s.state === 'failed' ? t('Exit status {code}', { code: s.exit })
    : null;
  // A program's own name for what it does (OSC 7501) before the command.
  return { tab: x.uid, state: s.state, title: clip(s.title || cmd || titleOf(x), 120), host: x.host, place: x.cwd || null, message: message ? clip(message, 160) : null, since: Math.round(s.since), progress: s.progress ?? null, watched: !!x.armed, kept: !!x.keep };
}

/// This window's tabs said to the app, when they are not as last said;
/// run on every change (`activitySoon`) and once a second, for what
/// only time changes: a command that has now run for a while, a
/// program gone quiet.
let activitySaid = '[]';
let activityTimer = null;
function activitySoon() {
  if (!activityTimer) activityTimer = setTimeout(reportActivity, 250);
}

function reportActivity() {
  clearTimeout(activityTimer);
  activityTimer = null;
  const now = Date.now();
  const entries = [];
  let marks = false;
  sayKept();
  // In the order of the tabs, group by group: the order the panel keeps
  // the ones at rest in.
  for (const x of new Set([...everyGroup().flatMap(g => g.tabs), ...terms])) {
    if (!x.term) continue;
    if (x.keep && !x.ended && x.id !== null) {
      const done = handled(factsOf(x));
      if (done !== !!x.saidDone) { x.saidDone = done; invoke('term_handled', { id: x.id, on: done }).catch(() => {}); }
    }
    // A program typed into that was at work and writes no more is back
    // at a prompt of its own: listed as ended when nobody saw it, once
    // for each time it stops.
    if (quieted(factsOf(x), now) && x.quietAt !== x.lastOut) {
      x.quietAt = x.lastOut;
      if (!seen(x)) x.finished = { ok: true, quiet: true, cmd: x.running.cmd, at: x.lastOut };
    }
    const a = activityOf(x, now);
    const waits = !!a && a.state === 'waiting';
    if (waits !== !!x.waits) { x.waits = waits; marks = true; }
    if (a) entries.push(quick ? a : { ...a, task: x.group.task.id, within: clip(taskName(x.group.task), 120) });
  }
  if (marks) renderTerms(false);
  const saying = JSON.stringify(entries);
  if (saying === activitySaid) return;
  activitySaid = saying;
  renderLeft();
  invoke('activity_report', { entries }).catch(() => {});
}

/// The kept shells this window's tabs are on, said to the app: what a
/// host has besides is what no tab shows (`kept_shells`).
let heldSaid = '[]';
function sayKept() {
  const names = terms.filter(x => x.keep).map(x => x.keep).sort();
  const saying = JSON.stringify(names);
  if (saying === heldSaid) return Promise.resolve();
  heldSaid = saying;
  return invoke('kept_holds', { names }).catch(() => {});
}

let activityAll = [];      // the tabs of every window, as the app last sent them
let activityOpen = null;   // the list while it is open: what closes it, what draws it again
const MY_WINDOW = (() => { try { return window.__TAURI__.window.getCurrentWindow().label || ''; } catch { return ''; } })();

const waitingCount = () => activityAll.filter(i => i.state === 'waiting').length;

/// The dot on the panel's tab, the panel when it is up, and the quick
/// terminal's list when it is open.
function drawActivity() {
  renderLeft();
  if (activityOpen) activityOpen.draw();
}

/// How long ago, in one unit: a list read at a glance.
const ACTIVITY_ICON = { waiting: 'bell', working: 'spinner', failed: 'xcircle', done: 'circlecheck', lost: 'unplug', detached: 'eject', idle: 'terminal' };
const activityNames = () => ({ waiting: t('Waiting'), working: t('Running'), ended: t('Ended'), lost: t('Connection lost'), detached: t('Detached'), idle: t('Idle') });

/// A tab as a row: what runs in it, where (this window, with the host
/// when it is not the one the window shows; the host for a tab of
/// another window), what it waits for or how it ended, and since when;
/// one at rest says no more than what and where.
function activityRow(i, marked, run, menu = null) {
  const mine = i.window === MY_WINDOW;
  const on = mine && i.host === homeHost ? null : i.host === LOCAL ? t('Local') : i.host;
  const where = [mine ? t('This window') : null, on, i.place].filter(Boolean).join(' · ');
  const age = i.state === 'idle' ? '' : ageOf(i.since, Date.now());
  return el('div.arow', { class: i.state + (marked ? ' at' : ''), onclick: run, oncontextmenu: menu },
    icon(ACTIVITY_ICON[i.state]),
    el('div.what',
      el('div.title', i.title),
      el('div.where', where),
      i.message ? el('div.msg', i.message) : null,
      i.state === 'working' && i.progress !== null && i.progress !== undefined ? el('div.bar', el('div', { style: `width:${i.progress}%` })) : null),
    i.state === 'idle' || !i.since ? null : el('span.age', i.state === 'working' && i.progress !== null && i.progress !== undefined ? `${i.progress}% · ${age}` : i.state === 'failed' || i.state === 'done' || i.state === 'lost' ? t('{time} ago', { time: age }) : age));
}

/// The kept shells whose tab went and left them (`closeTab`), for the
/// Tasks panel's *Detached*: `{host, name, title, at}` in localStorage,
/// which every window shares. One found gone when its host's are read
/// (`readKept`) is taken off.
const DETACHED_KEY = 'kept-detached';
function detachedList() {
  try { const l = JSON.parse(localStorage.getItem(DETACHED_KEY)); return Array.isArray(l) ? l.filter(d => d && typeof d.host === 'string' && KEEP_NAME.test(d.name || '')) : []; } catch { return []; }
}
function detachedSave(list) {
  const text = JSON.stringify(list.slice(-100));
  try { if (localStorage.getItem(DETACHED_KEY) === text) return; localStorage.setItem(DETACHED_KEY, text); } catch {}
  drawActivity();
}

/// The kept shells a host has that no tab of this app shows, whichever
/// Shellder began them, by host, for its Sessions panel: read there with
/// the panel's reading, no more than once in `KEPT_EVERY` unless
/// something has just changed (`now`). The reading also ends the idle
/// ones over the limit (`kept_shells`).
const KEPT_EVERY = 10000;
const keptRead = new Map(), keptOn = new Map();
async function readKept(h, now = false) {
  if (quick || (!now && Date.now() - (keptRead.get(h) || 0) < KEPT_EVERY)) return;
  keptRead.set(h, Date.now());
  await sayKept();
  // (Not one detached while the reading is under way.)
  const were = new Set(detachedList().filter(d => d.host === h).map(d => d.name));
  let rows;
  try { rows = await invoke('kept_shells', { host: h }); } catch { return; }
  if (!Array.isArray(rows)) return;
  keptOn.set(h, rows.map(({ ago, ...r }) => ({ ...r, at: Math.round(Date.now() / 1000 - ago) })));
  for (const r of rows) were.delete(r.name);
  if (were.size) detachedSave(detachedList().filter(d => d.host !== h || !were.has(d.name)));
  if (watched('sessions', h)) renderSide();
}
const detachedAdd = d => detachedSave([...detachedList().filter(o => o.host !== d.host || o.name !== d.name), d]);
const detachedDrop = d => detachedSave(detachedList().filter(o => o.host !== d.host || o.name !== d.name));

/// A detached shell in a tab again, in a task of its own.
function attachKept(d) {
  detachedDrop(d);
  leaveLeft(false);
  openTask(isHop(d.host) ? {} : { machine: d.host, dir: d.dir || '' });
  openTabIn(task.focused, 'shell', '', null, false, { host: d.host, keep: d.name });
}

function detachedMenu(e, d) {
  e.preventDefault();
  menuAt(e.clientX, e.clientY, [
    { title: t('Attach'), run: () => attachKept(d) },
    { sep: true },
    { title: t('End'), run: () => invoke('kept_end', { host: d.host, name: d.name }).then(() => { detachedDrop(d); readKept(d.host, true); }).catch(err => dialog({ title: t('Cannot end this shell'), message: String(err) })) },
  ]);
}

/// The row's tab brought up, in this window or its own.
function activityGo(i) {
  if (i.window !== MY_WINDOW) { invoke('activity_go', { target: i.window, tab: i.tab }).catch(() => {}); return; }
  const x = terms.find(y => y.uid === i.tab);
  if (!x) return;
  // The keyboard goes with it, out of the side bar when it was there.
  leaveLeft(false);
  select(x);
}

/// A tab of this window as the Tasks panel lists it: what it is doing as
/// the app is told (`activityOf`), a file's or a diff's no more than its
/// name.
function tabItem(x, now) {
  const a = x.term ? activityOf(x, now) : { tab: x.uid, state: 'idle', title: x.title, since: 0, message: null, progress: null, watched: false, kept: false };
  // At rest a shell is its directory, the title it gives itself left
  // aside: most say who and where, which the task's row does.
  if (a.state === 'idle' && x.kind === 'shell' && !x.running) {
    const dir = x.cwd || x.was || (x.osc ? null : x.name);
    a.title = dir ? isHome(x.host, dir) ? '~' : lastPart(dir) : x.osc || t('Shell');
  }
  return { ...a, window: MY_WINDOW, on: x.group.task.machine && x.host !== x.group.task.machine ? hostName(x.host) : null, icon: x.kind === 'shell' ? 'terminal' : x.kind === 'preview' ? 'doc' : x.kind === 'diff' ? 'gitcompare' : 'play', shown: x === activeTab() };
}
const taskItems = now => tasks.map(k => {
  const all = tabsOf(k), items = all.map(x => tabItem(x, now)), x = all[0];
  // A shell at rest in the task's directory says no more than the task.
  const only = all.length === 1 && x.kind === 'shell' && x.host === k.machine && items[0].state === 'idle' && !x.running && !items[0].message && dirWords(x.host, x.cwd || x.was || x.name) === dirWords(k.machine, k.dir);
  return { id: k.id, name: taskName(k), where: whereOf(k), taken: k.taken, current: k === task, only, items };
});

function taskTab(i) {
  const x = i.window === MY_WINDOW ? terms.find(y => y.uid === i.tab) : null;
  const progress = i.state === 'working' && i.progress !== null && i.progress !== undefined;
  const age = i.state === 'idle' || !i.since ? null : ageOf(i.since, Date.now());
  const row = el('div.arow', { class: i.state + (i.shown ? ' at' : ''), title: i.title, onclick: () => activityGo(i), oncontextmenu: e => x && !x.term ? tabMenu(e, x) : activityMenu(e, i) },
    icon(i.state === 'idle' ? i.icon || 'terminal' : ACTIVITY_ICON[i.state]),
    el('div.what', el('div.title', i.title, i.on ? el('span.on', i.on) : null), i.message ? el('div.msg', i.message) : null,
      progress ? el('div.bar', el('div', { style: `width:${i.progress}%` })) : null),
    i.watched ? icon('bell', 'watched') : null,
    age ? el('span.age', progress ? `${i.progress}% · ${age}` : age) : null);
  return x ? dragsTab(row, x) : row;
}

/// The tag of a task of another window, whose page says only its name.
const tagNamed = name => { for (const m of machines.values()) for (const r of m.rows) if (nameOf(r.task, t) === name) return r.task.tag; return null; };

/// Where a task is. What there is no room for goes from the middle: two
/// directories mostly differ in their last name.
function whereText(text) {
  const at = text.lastIndexOf('/');
  return el('span.where', { title: text }, at > 0 ? el('span.head', text.slice(0, at)) : null, el('span.tail', at > 0 ? text.slice(at) : text));
}

/// A task's name changed where it stands, the row's name a field for the
/// while: Return or a click elsewhere keeps what was typed, Esc what it
/// was, and nothing typed is the name it was drawn with. The side bar is
/// not drawn again under it (`drawLeft`).
let naming = null;
function renameHere(row, is, save) {
  const name = row && row.querySelector('.name');
  if (!name || naming) return;
  const was = nameOf(is, t);
  const field = naming = el('input.text.naming', { value: was, placeholder: nameOf({ tag: is.tag }, t), 'aria-label': t('Name'), spellcheck: false, autocomplete: 'off',
    onclick: e => e.stopPropagation(), ondblclick: e => e.stopPropagation(), oncontextmenu: e => e.stopPropagation() });
  const done = (keep, back) => {
    if (naming !== field) return;
    naming = null;
    const v = field.value.trim();
    if (keep && v !== was) save(nameGiven(v, is.tag));
    leftDrawn = null;
    drawLeft();
    if (back) { if (leftKbd) leftBody.focus({ preventScroll: true }); else focusTab(); }
  };
  field.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') { e.preventDefault(); done(true, true); } else if (e.key === 'Escape') { e.preventDefault(); done(false, true); }
  });
  // (Not when the whole window loses the keyboard: it comes back to it.)
  field.addEventListener('blur', () => { if (document.hasFocus()) done(true, false); });
  row.classList.add('renaming');
  // (A row that can be dragged has no text to select.)
  row.draggable = false;
  name.replaceWith(field);
  field.focus();
  field.select();
}
/// A row's button under the pointer: the machine, the directory and the
/// name in one dialog.
const editButton = run => el('button.rowbtn.over.edit', { title: t('Edit…'), 'aria-label': t('Edit…'), onclick: e => { e.stopPropagation(); run(); } }, icon('pencil'));

/// The Tasks panel, the left side bar's first: the window's tasks, the
/// newest first, each its name, its directory and its tabs with what they
/// are doing; the tasks of the other windows; the ones this machine keeps
/// that no window has open; the kept shells no tab shows. A
/// click on a task shows it as it was left, one on a tab brings that up. A
/// task that is one shell at rest in its directory is the one line.
function tasksPanel() {
  const box = el('div.alist.apanel');
  for (const k of taskItems(Date.now())) {
    const real = tasks.find(o => o.id === k.id);
    const only = k.only ? k.items[0] : null;
    const waits = k.items.some(i => i.state === 'waiting');
    const rename = row => renameHere(row, real, name => changeTask(real, { name }));
    const menuOf = e => { e.preventDefault(); menuAt(e.clientX, e.clientY, [
      k.taken ? null : { title: t('Edit…'), icon: 'pencil', run: () => changeTask(real) },
      wentTo(real),
      { sep: true },
      { title: t('Close'), icon: 'close', run: () => closeTask(real) },
      { title: t('End'), icon: 'trash', run: () => endTask(real) }]); };
    const card = el('div.ktask', { class: (k.current ? 'current' : '') + (k.taken ? ' taken' : ''), dataset: { task: String(k.id) },
      ondragover: e => { if (!dragged) return; e.preventDefault(); markTask(card); }, ondragleave: () => card.classList.remove('droptarget'),
      ondrop: e => { if (!dragged) return; e.preventDefault(); const x = takeDragged(); if (x) dropOnTask(x, card, e.target); } },
      el('div.krow', { title: k.name, onclick: e => { if (e.detail > 1) return; leaveLeft(false); goTask(real); if (real.taken) takeBack(real); }, oncontextmenu: menuOf,
        ondblclick: e => { if (k.taken || e.target.closest('button')) return; if (e.target.closest('.where')) changeTask(real, null, 'dir'); else rename(e.currentTarget); } },
        taskMark(real.tag),
        el('div.ktext', el('span.name', k.name), k.taken ? el('span.where', t('Open elsewhere')) : k.where ? whereText(k.where) : null),
        waits ? el('span.dot') : null, k.taken ? null : editButton(() => changeTask(real)),
        el('button.rowbtn.over', { title: t('Close'), 'aria-label': t('Close'), onclick: e => { e.stopPropagation(); closeTask(real); } }, icon('close'))),
      only ? null : k.items.map(taskTab));
    // A task of one line is its tab's row too.
    const one = only && terms.find(y => y.uid === only.tab);
    if (one) dragsTab(card.firstChild, one);
    box.append(card);
  }
  const others = new Map();
  for (const i of activityAll) {
    if (i.window === MY_WINDOW) continue;
    const key = `${i.window}|${i.task || 0}`;
    if (!others.has(key)) others.set(key, { name: i.within || hostName(i.host), hosts: new Set(), items: [] });
    const o = others.get(key);
    o.hosts.add(i.host);
    o.items.push(i);
  }
  if (others.size) box.append(el('div.asect', t('Other windows')));
  for (const o of others.values()) {
    const where = [...o.hosts].map(hostName).join(', ');
    box.append(el('div.ktask', el('div.krow', { title: o.name, onclick: () => activityGo(o.items[0]) }, taskMark(tagNamed(o.name)),
      el('div.ktext', el('span.name', o.name), where !== o.name ? el('span.where', where) : null), o.items.some(i => i.state === 'waiting') ? el('span.dot') : null), o.items.map(taskTab)));
  }
  const open = new Set([...others.values()].map(o => o.name));
  const kept = keptRows(LOCAL).filter(r => !tasks.some(k => k.key === r.id) && !open.has(nameOf(r.task, t)));
  if (kept.length) box.append(el('div.asect', t('This machine'), el('span.n', String(kept.length))));
  for (const r of kept) box.append(taskRow(LOCAL, r));
  const gone = detachedList();
  if (gone.length) box.append(el('div.asect', t('Detached'), el('span.n', String(gone.length))));
  for (const d of gone.sort((a, b) => b.at - a.at)) box.append(activityRow({ window: null, tab: null, state: 'detached', title: d.title, host: d.host, place: null, message: null, since: d.at, progress: null }, false, () => attachKept(d), e => detachedMenu(e, d)));
  return [box];
}

/// What a row's right click offers, for its tab wherever it is: the
/// ready bell, which is what makes a tab a watched one; the tab marked
/// unread, to come back to (listed as ended until it is looked at), or
/// what ended in it marked seen without going there; the tab closed.
function activityMenu(e, i) {
  e.preventDefault();
  const act = action => {
    if (i.window !== MY_WINDOW) { invoke('activity_act', { target: i.window, tab: i.tab, action }).catch(() => {}); return; }
    const x = terms.find(y => y.uid === i.tab);
    if (x) activityAct(x, action, false);
  };
  menuAt(e.clientX, e.clientY, [
    { title: i.watched ? t('Stop the ready bell') : t('Ring when ready'), run: () => act('bell') },
    i.state === 'lost' ? { title: t('Connect again'), run: () => act('connect') } : null,
    i.kept && i.state !== 'lost' ? { title: t('Detach'), run: () => act('detach') } : null,
    i.state === 'idle' ? { title: t('Mark as unread'), run: () => act('unread') } : null,
    i.state === 'failed' || i.state === 'done' ? { title: t('Mark as seen'), run: () => act('seen') } : null,
    { sep: true },
    { title: t('Close'), run: () => act('close') }]);
}

/// A row's action done to the tab `x` of this window; `remote`, asked
/// for from another window's panel (`activity-act`).
function activityAct(x, action, remote) {
  if (!x.term) return;
  switch (action) {
    case 'bell': if (x.ended) { x.rearm = !x.rearm; saveLayout(); activitySoon(); } else if (x.bellBtn) armBell(x, !x.armed); break;
    case 'connect': if (x.ended) connect(x); break;
    case 'detach': if (x.keep) closeTab(x, true, true); break;
    case 'unread': x.finished = { ok: true, kept: true, cmd: (x.running && x.running.cmd) || null, at: Date.now() }; activitySoon(); break;
    case 'seen': x.due = false; lookedAt(x); if (x.done) { x.done = null; renderTerms(); } break;
    case 'close':
      // The question about a running command is asked where it can be
      // answered: this window comes up with the tab first.
      if (remote && !x.ended && x.running && tset().confirmClose) invoke('activity_go', { target: MY_WINDOW, tab: x.uid }).catch(() => {});
      closeTab(x);
      break;
  }
}

/// ⌘.: the Activity panel with the keyboard in it, and again, the
/// keyboard back in the terminal. A side bar folded away, or an
/// immersive window's, comes out for it as for any visit of the
/// keyboard's and goes again with the panel it had (`leftBack`). The
/// quick terminal has no side bar: the Activity list there.
function toggleActivity() {
  if (activityOpen) { activityOpen.close(); return; }
  if (quick) { activityList(); return; }
  if (leftKbd && leftTab === 'activity') { leaveLeft(); return; }
  if (!leftKbd && !leftOn()) leftBack = leftTab;
  else { try { localStorage.setItem(LEFT_KEY, 'activity'); } catch {} }
  leftTab = 'activity';
  leftRow = 0;
  if (leftKbd) { leftDrawn = null; drawLeft(); } else enterLeft();
}

/// The Activity list, the quick terminal's, at its window's top right:
/// the tabs that wait, the ones at work, the ones that
/// ended unseen, of every window. A click on a row, or Return on the one
/// marked (the arrows move the mark), brings its tab up, in this window
/// or its own; Esc, the key again or a click elsewhere closes the list.
function activityList() {
  const list = el('div.list.alist');
  const m = el('div.menu.activity', { tabIndex: -1 },
    el('div.ahead', el('h3', t('Activity'))),
    list,
    el('div.afoot', el('span', el('kbd', keys.MAC ? '↩' : 'Enter'), t('Open')), el('span', el('kbd', keyName('next-waiting')), t('Next waiting'))));
  const names = activityNames();
  const keyOf = i => `${i.window}|${i.tab}`;
  const rows = () => grouped(busy(activityAll)).flatMap(g => g.items);
  let at = null;
  const go = i => { close(); activityGo(i); };
  const draw = () => {
    clear(list);
    const groups = grouped(busy(activityAll));
    if (!groups.length) { list.append(el('div.anone', t('No activity'))); return; }
    const all = groups.flatMap(g => g.items);
    if (!all.some(i => keyOf(i) === at)) at = keyOf(all[0]);
    for (const g of groups) {
      list.append(el('div.asect', names[g.state], el('span.n', String(g.items.length))));
      for (const i of g.items) list.append(activityRow(i, keyOf(i) === at, () => go(i)));
    }
    const marked = list.querySelector('.arow.at');
    if (marked) marked.scrollIntoView({ block: 'nearest' });
  };
  m.addEventListener('keydown', e => {
    const all = rows();
    const n = all.findIndex(i => keyOf(i) === at);
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && all.length) { at = keyOf(all[(Math.max(n, 0) + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]); draw(); }
    else if (e.key === 'Enter') { if (all[n]) go(all[n]); }
    else if (e.key === 'Escape') { close(); back(); }
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  // The keyboard back where it was: the terminal's.
  const back = () => { const x = activeTab(); if (x && x.term) x.term.focus(); };
  draw();
  const shut = popup(pointAnchor(window.innerWidth - 12, 8), m);
  // The ages move on while the list is open.
  const tick = setInterval(draw, 5000);
  const gone = () => { if (!activityOpen) return; activityOpen = null; clearInterval(tick); watch.disconnect(); };
  // Closed by a click elsewhere (`popup`), the list is gone from the page.
  const watch = new MutationObserver(() => { if (!document.body.contains(m)) gone(); });
  watch.observe(document.body, { childList: true });
  const close = () => { if (shut) shut(); gone(); };
  activityOpen = { close: () => { close(); back(); }, draw };
  m.focus();
}

// MARK: command palette

// The command palette (⌘⇧P): a field and, under it, what the Console
// can do: this window's other tabs, the hosts (the window switched to
// one, a shell on one), the column's panels, and every action of
// keys.js with its key. What is typed narrows the list (ui/palette.js
// says what matches and in which order), ↑ and ↓ move the mark, ↩ or a
// click runs the row, Esc or the key again puts the palette away. The
// rows run last lead the list while nothing is typed, kept on this
// machine for every Console.
const PALETTE_RECENT = 'console-palette-recent';
let paletteOpen = null;
/// Actions that are a key and nothing else: what goes to the shell at
/// the cursor, a tab by its number, the wheel's turns.
const PALETTE_SKIP = new Set(['palette', 'copy', 'line-start', 'line-end', 'line-delete', 'word-back', 'word-forward', 'newline', 'host-prev', 'host-next']);
/// Actions of the terminal that a preview tab has too.
const PALETTE_ANY_TAB = new Set(['search', 'font-bigger', 'font-smaller', 'font-reset']);

function showSideTab(key) {
  side = key;
  try { localStorage.setItem(sideKey(), side); } catch {}
  if (sideHidden) setSideHidden(false); else renderSide();
  refreshPorts();
}

/// What the palette offers now, in the order it lists them untyped.
function paletteItems() {
  const out = [];
  const cur = activeTab();
  for (const g of everyGroup()) for (const x of g.tabs) {
    if (x === cur) continue;
    out.push({ id: `tab:${x.uid}`, kind: t('Tab'), icon: x.kind === 'diff' ? 'gitcompare' : x.preview ? 'doc' : 'terminal', title: titleOf(x), more: `${hostName(x.host)} ${x.cwd || ''}`,
      sub: g.task !== task ? taskName(g.task) : x.host !== host ? hostName(x.host) : null, run: () => select(x) });
  }
  if (!quick) {
    for (const k of tasks) if (k !== task) out.push({ id: `task:${k.id}`, kind: t('Task'), icon: 'layers', title: taskName(k), more: tabsOf(k).map(titleOf).join(' '), run: () => goTask(k) });
    out.push({ id: 'left:activity', kind: t('Panel'), icon: 'layers', title: t('Tasks'), more: 'tasks activity', run: () => showLeftTab('activity') });
    out.push({ id: 'left:targets', kind: t('Panel'), icon: 'server', title: t('Targets'), more: 'targets hosts', run: () => showLeftTab('targets') });
    for (const tab of sideTabs()) out.push({ id: `side:${tab.key}`, kind: t('Panel'), icon: tab.icon, title: tab.title, more: tab.key, run: () => showSideTab(tab.key) });
  }
  for (const a of keys.list()) {
    if (PALETTE_SKIP.has(a.id) || /^tab-\d$/.test(a.id)) continue;
    const terminal = cur && cur.term && !cur.ended;
    if (a.terminal && !terminal && !(cur && PALETTE_ANY_TAB.has(a.id))) continue;
    // Found by its name in keys.js too, whatever language the titles are in.
    out.push({ id: `act:${a.id}`, kind: null, icon: 'chevron', title: a.title, more: a.id.replace(/-/g, ' '), key: keyName(a.id),
      run: () => { if (!(a.terminal && terminal && terminalAction(cur, a.id) === true)) runAction(a.id); } });
  }
  // The hosts last: there may be many, and a name typed finds one.
  const s = currentState();
  for (const h of [LOCAL, ...ownHosts(s).map(h => h.alias)]) {
    const name = hostName(h), icon = h === LOCAL ? 'laptop' : 'server';
    // The quick terminal has one shell, which a host picked takes over.
    if (quick) { if (h !== host) out.push({ id: `host:${h}`, kind: t('Host'), icon, title: t('The quick terminal on {host}', { host: name }), more: h, run: () => switchQuick(h) }); continue; }
    out.push({ id: `shell:${h}`, kind: t('Host'), icon: 'terminal', title: t('A shell on {host}', { host: name }), more: h, run: () => wheelShell(h) });
  }
  return out;
}

function togglePalette() {
  if (paletteOpen) { paletteOpen(); return; }
  if (activityOpen) activityOpen.close();
  let recent = [];
  try { recent = JSON.parse(localStorage.getItem(PALETTE_RECENT)) || []; } catch {}
  if (!Array.isArray(recent)) recent = [];
  const items = paletteItems();
  const input = el('input.text', { type: 'text', spellcheck: false, autocomplete: 'off', placeholder: t('What to do, a tab, a host…') });
  const list = el('div.list');
  const m = el('div.menu.palette', el('div.pfield', icon('search'), input), list);
  let rows = [], at = 0;
  const run = item => {
    // The keyboard goes back to the terminal first: a row that takes it
    // elsewhere (a tab, the search field) then does, and one that does
    // not leaves it where typing goes on.
    close();
    back();
    try { localStorage.setItem(PALETTE_RECENT, JSON.stringify(used(recent, item.id))); } catch {}
    item.run();
  };
  const draw = () => {
    rows = ranked(items, input.value, recent);
    at = Math.max(0, Math.min(at, rows.length - 1));
    clear(list);
    if (!rows.length) { list.append(el('div.none', t('Nothing of that name.'))); return; }
    rows.forEach((item, n) => list.append(el('div.prow', { class: n === at ? 'at' : '', onclick: () => run(item), onmousemove: () => { if (at !== n) { at = n; mark(); } } },
      icon(item.icon || 'chevron'),
      el('span.title', item.title),
      item.sub ? el('span.sub', item.sub) : null,
      el('span.spacer'),
      item.key ? el('span.keyhint', item.key) : item.kind ? el('span.kind', item.kind) : null)));
    mark();
  };
  const mark = () => {
    [...list.children].forEach((r, n) => r.classList.toggle('at', n === at));
    const marked = list.children[at];
    if (marked && marked.scrollIntoView) marked.scrollIntoView({ block: 'nearest' });
  };
  input.oninput = () => { at = 0; draw(); };
  m.addEventListener('keydown', e => {
    if (e.isComposing) return;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && rows.length) { at = (at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length; mark(); }
    else if (e.key === 'Enter') { if (rows[at]) run(rows[at]); }
    else if (e.key === 'Escape') { close(); back(); }
    else if (keys.actionFor(e) === 'palette') { close(); back(); }
    else { e.stopPropagation(); return; }
    e.preventDefault();
    e.stopPropagation();
  });
  // The keyboard back where it was: the terminal's.
  const back = () => { const x = activeTab(); if (x && x.term) x.term.focus(); else if (x && x.preview) x.preview.focus(); };
  draw();
  // In the window's middle, a little down from its top.
  const width = Math.min(560, window.innerWidth - 24);
  m.style.width = `${width}px`;
  const shut = popup(pointAnchor(Math.round((window.innerWidth - width) / 2), Math.min(72, Math.round(window.innerHeight * 0.12))), m);
  const gone = () => { if (!paletteOpen) return; paletteOpen = null; watch.disconnect(); };
  // Closed by a click elsewhere (`popup`), the palette is gone from the page.
  const watch = new MutationObserver(() => { if (!document.body.contains(m)) gone(); });
  watch.observe(document.body, { childList: true });
  const close = () => { if (shut) shut(); gone(); };
  paletteOpen = () => { close(); back(); };
  input.focus();
}

/// To the next tab that waits for the user, in any window, from the one
/// that is up here.
async function nextWaiting() {
  reportActivity();
  const x = activeTab();
  const went = await invoke('activity_next', { tab: x ? x.uid : null }).catch(() => false);
  if (!went) toast(t('No other tab waits for you'));
}

/// The lines of the prompts, for the jumps and the output.
const markLines = x => x.marks.map(m => m.marker.line).filter(l => l >= 0).sort((a, b) => a - b);

/// ⌘↑, ⌘↓: the terminal scrolled so that the previous (next) prompt is
/// at its top; past the last, to the bottom; with no prompt marked, to
/// the top or the bottom.
function jumpPrompt(x, dir) {
  const top = x.term.buffer.active.viewportY;
  const lines = markLines(x);
  let target = null;
  if (dir < 0) {
    const before = lines.filter(l => l < top);
    if (before.length) target = before[before.length - 1]; else x.term.scrollToTop();
  } else {
    const after = lines.filter(l => l > top);
    if (after.length) target = after[0]; else x.term.scrollToBottom();
  }
  if (target === null) return;
  x.term.scrollToLine(target);
  frameCommand(x, target);
}

/// The command reached by a jump, framed for a moment: its prompt line
/// down to the line before the next prompt (or the cursor), as a
/// decoration of xterm's that fades.
function frameCommand(x, line) {
  const i = x.marks.findIndex(m => m.marker.line === line);
  if (i < 0) return;
  const b = x.term.buffer.active;
  const next = x.marks[i + 1];
  const end = next && next.marker.line >= 0 ? next.marker.line - 1 : b.baseY + b.cursorY;
  const height = Math.max(1, Math.min(end - line + 1, x.term.rows));
  if (x.frame) x.frame.dispose();
  const d = x.term.registerDecoration({ marker: x.marks[i].marker, width: x.term.cols, height, layer: 'top' });
  if (!d) return;
  d.onRender(e => e.classList.add('jumpframe'));
  x.frame = d;
  setTimeout(() => { if (x.frame === d) { d.dispose(); x.frame = null; } }, 1800);
}

/// The last command whose output is on screen: its first line of output
/// (C) and the line before the prompt after it.
function lastOutput(x) {
  for (let i = x.marks.length - 1; i >= 0; i--) {
    const m = x.marks[i];
    if (!m.c || m.c.isDisposed || m.c.line < 0) continue;
    const next = x.marks[i + 1];
    const b = x.term.buffer.active;
    const to = (next && next.marker.line >= 0 ? next.marker.line : b.baseY + b.cursorY) - 1;
    if (to < m.c.line) return null;
    return { from: m.c.line, to };
  }
  return null;
}

/// The last command's output selected (⌘⇧A, the menu), ready to copy.
function selectOutput(x) {
  const o = lastOutput(x);
  if (!o) { toast(t('No command output is marked: the shell integration tells where a command\'s output starts and ends.')); return; }
  x.term.selectLines(o.from, o.to);
  x.term.scrollToLine(o.from);
}

/// The right button over a terminal: words only, no icons. The Files tab
/// is the column's, which the quick terminal has not.
function termMenu(e, x) {
  e.preventDefault();
  const term = x.term;
  const sel = term.hasSelection();
  menuAt(e.clientX, e.clientY, [
    { title: t('Copy'), disabled: !sel, run: () => { if (sel) clipboardWrite(term.getSelection()).catch(() => {}); } },
    { title: t('Paste'), run: () => pasteFromClipboard(x) },
    { title: t('Select all'), run: () => term.selectAll() },
    { title: t('Select last'), disabled: !lastOutput(x), run: () => { if (lastOutput(x)) selectOutput(x); } },
    { sep: true },
    { title: t('Find…'), run: () => openSearch(x) },
    { title: t('Clear'), run: () => term.clear() },
    { sep: true },
    !quick && (x.kind === 'shell' || x.cwd) ? { title: t('Open in Files'), run: () => openInFiles(x) } : null,
    // The quick terminal has no tab row, and so no button for it.
    quick ? { title: groupDark(x.group) ? t('A light background for the terminals') : t('A dark background for the terminals'), run: () => toggleGroupTheme(x.group) } : null,
  ]);
}

/// The directory a terminal's shell is in (OSC 7, the shell
/// integration), else the one it was started in, else the host's home,
/// in the column's Files tab.
async function openInFiles(x) {
  let dir = x.cwd || (x.kind === 'shell' ? x.name : '');
  if (!dir) {
    try { dir = await invoke('files_home', { source: sourceOf(x.host) }); } catch (err) { toast(String(err), true); return; }
  }
  revealOnHost(x.host, dir, true);
}

/// What a terminal does itself, by its name in keys.js (the actions
/// marked `terminal`), for a key and for the command palette: true when
/// done, false for an action that is not the terminal's, 'pass' for a
/// key that is the shell's after all (a copy with nothing selected).
function terminalAction(x, a) {
  const term = x.term;
  const send = seq => { if (!x.ended) term.input(seq); };
  switch (a) {
    case 'copy': if (!term.hasSelection()) return 'pass'; clipboardWrite(term.getSelection()).catch(() => {}); break;
    case 'select-all': term.selectAll(); break;
    case 'clear': term.clear(); break;
    case 'font-bigger': setFontSize(fontSize + 1); break;
    case 'font-smaller': setFontSize(fontSize - 1); break;
    case 'font-reset': setFontSize(FONT_DEFAULT); break;
    case 'scroll-top': term.scrollToTop(); break;
    case 'scroll-bottom': term.scrollToBottom(); break;
    case 'page-up': term.scrollPages(-1); break;
    case 'page-down': term.scrollPages(1); break;
    case 'line-start': send('\x01'); break;
    case 'line-end': send('\x05'); break;
    case 'line-delete': send('\x15'); break;
    case 'word-back': send('\x1bb'); break;
    case 'word-forward': send('\x1bf'); break;
    // xterm sends ⇧↩ as a plain ↩, and knows none of the ways a
    // program asks to tell them apart (the kitty keyboard, CSI u):
    // ESC ↩ is what a program that takes a new line (an agent's
    // prompt, zsh's line editor) reads as one, through tmux as well.
    case 'newline': send('\x1b\r'); break;
    case 'search': openSearch(x); break;
    case 'prompt-prev': jumpPrompt(x, -1); break;
    case 'prompt-next': jumpPrompt(x, 1); break;
    case 'select-output': selectOutput(x); break;
    default: return false;
  }
  return true;
}

/// A picture on the clipboard pasted into a terminal: a terminal takes
/// text, so the picture becomes a file where the terminal's programs
/// can read it (on its host, copied there, or on this machine) and its
/// path is what is pasted, a space after it: a program that takes
/// pictures by their path reads it from there. False when the
/// clipboard holds no picture.
async function pasteImage(x) {
  if (x.ended || x.pastingImage) return false;
  x.pastingImage = true;
  // Said only when the copy takes a moment: a screenshot is there at once.
  const slow = setTimeout(() => toast(x.host === LOCAL ? t('Saving the picture…') : t('Copying the picture to {host}…', { host: hostName(x.host) })), 700);
  try {
    const path = await invoke('paste_image', { host: x.host });
    if (!path) return false;
    if (!x.ended) x.term.paste(typed(path) + ' ');
    return true;
  } catch (err) {
    toast(t('The picture was not pasted: {error}', { error: String(err) }), true);
    return true;
  } finally {
    clearTimeout(slow);
    x.pastingImage = false;
  }
}

async function pasteFromClipboard(x) {
  if (x.ended) return;
  try {
    const text = await clipboardRead().catch(() => '');
    if (!text) { await pasteImage(x); x.term.focus(); return; }
    if (tset().pasteProtection && /[\r\n]/.test(text) && !x.term.modes.bracketedPasteMode) askPaste(x, text); else x.term.paste(text);
  } catch (err) { toast(String(err), true); }
  x.term.focus();
}

/// Several lines pasted into a shell that is not reading a bracketed
/// paste would run, every line but the last, as they land: the strip
/// asks first (Settings). A program reading a bracketed paste (a shell
/// of today, an editor) gets the lines as one paste and runs nothing,
/// so it is not asked for.
function pasteGuard(x) {
  x.box.addEventListener('paste', e => {
    if (x.ended) return;
    const text = e.clipboardData && e.clipboardData.getData('text/plain');
    // No text to paste: a picture, perhaps (`pasteImage` asks the app,
    // which reads the clipboard itself: the event names no picture in
    // every web view).
    if (!text) { if (e.target.closest && e.target.closest('.xterm')) { e.preventDefault(); e.stopPropagation(); pasteImage(x); } return; }
    if (!tset().pasteProtection || !/[\r\n]/.test(text) || x.term.modes.bracketedPasteMode) return;
    e.preventDefault();
    e.stopPropagation();
    askPaste(x, text);
  }, true);
}

function askPaste(x, text) {
  hidePasteAsk(x);
  const lines = text.split(/\r\n|\r|\n/).filter((l, i, a) => i < a.length - 1 || l !== '');
  const first = lines.find(l => l.trim()) || '';
  const paste = () => { hidePasteAsk(x); if (!x.ended) x.term.paste(text); x.term.focus(); };
  const strip = el('div.offer.paste', { onmousedown: e => e.preventDefault() },
    icon('clipboard'),
    el('span.what', { title: text.length > 2000 ? text.slice(0, 2000) + '…' : text }, lines.length > 1 ? t('Paste {n} lines?', { n: lines.length }) : t('Paste a line ending in a line break? It would run.'), ' ', el('span.line', first.length > 50 ? first.slice(0, 50) + '…' : first)),
    el('button.act', { onclick: paste }, t('Paste'), el('kbd', keys.MAC ? '⌘↩' : 'Ctrl+↩')),
    el('button.borderless', { title: t('Not now (Esc)'), onclick: () => hidePasteAsk(x) }, icon('close')));
  strip.paste = paste;
  x.pasteAsk = strip;
  x.box.append(strip);
}

function hidePasteAsk(x) {
  if (x.pasteAsk) x.pasteAsk.remove();
  x.pasteAsk = null;
}

/// The same thing again in another group: what a split shows there. A
/// terminal's command run once more (a shell in the same directory, the
/// session attached a second time), a preview's file; a plain shell for
/// a tab that is not brought back, or when there is none (the wheel's
/// shell is not brought back either, but is a shell like any other: one
/// more on its host).
function duplicateInto(x, g) {
  if (!x || (x.term && !x.restore && !x.wheel)) return openTabIn(g, 'shell', '', null);
  if (x.term) return openTabIn(g, x.kind, x.kind === 'shell' && x.cwd ? x.cwd : x.name, x.again || x.command, false, { again: x.again, host: x.host });
  if (x.kind === 'diff') { const f = task.focused; task.focused = g; openDiff(x.spec, true); task.focused = f; return g.active; }
  // A host has one Files panel: it moves into the new group, or stays
  // with a shell of its host beside it when it is all its group has.
  return openPreviewIn(g, { path: x.name, name: x.title, size: x.size }, true, true, x.host);
}

/// A second group beside (`dir` 'row') or under ('col') the group with
/// the keyboard, showing what its tab shows (⌘D, ⌘⇧D).
function splitFocused(dir) {
  const x = activeTab();
  const g2 = splitGroup(task.focused, dir);
  duplicateInto(x, g2);
}

/// Give the group the keyboard, its tab brought up.
function focusGroup(g) { if (g.active) select(g.active); else setFocused(g); }

/// The group after (`step` 1) or before (-1) the one with the keyboard,
/// left to right and top to bottom, round the ends (⌘] and ⌘[).
function focusNeighbourGroup(step) {
  if (task.zoomed) setZoom(null);
  const all = groups();
  if (all.length < 2) return;
  focusGroup(all[(all.indexOf(task.focused) + step + all.length) % all.length]);
}

/// The group in that direction from the one with the keyboard (⌘⌥ and
/// an arrow): the nearest of those facing it across that edge, the one
/// sharing the most of the edge when several are as near.
function focusTowards(dx, dy) {
  if (sideKbd) { if (dx < 0) leaveSide(); return; }
  if (leftKbd) { if (dx > 0) leaveLeft(); return; }
  if (task.zoomed) setZoom(null);
  const r = task.focused.el.getBoundingClientRect();
  let best = null, bestGap = 0, bestOverlap = 0;
  for (const g of groups()) {
    if (g === task.focused) continue;
    const s = g.el.getBoundingClientRect();
    const gap = dx > 0 ? s.left - r.right : dx < 0 ? r.left - s.right : dy > 0 ? s.top - r.bottom : r.top - s.bottom;
    const overlap = dx ? Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top) : Math.min(r.right, s.right) - Math.max(r.left, s.left);
    if (gap < -1 || overlap <= 0) continue;
    if (!best || gap < bestGap - 1 || (gap <= bestGap + 1 && overlap > bestOverlap)) { best = g; bestGap = gap; bestOverlap = overlap; }
  }
  if (best) focusGroup(best);
  else if (dx < 0) enterLeft();
  else if (dx > 0) enterSide();
}

/// The group shown alone in the window, the others hidden (⌘⇧↩), or
/// null: every group again. The keyboard moving to another group, and
/// any change of the layout, bring them back.
function setZoom(g, k = task) {
  k.zoomed = g;
  k.el.classList.toggle('zoomed', !!g);
  // The group and the splits down to it are shown, the rest hidden.
  for (const e of k.el.querySelectorAll('.zoom')) e.classList.remove('zoom');
  for (let n = g; n; n = n.parent) n.el.classList.add('zoom');
  renderTerms();
}

function toggleZoom() { setZoom(task.zoomed || groups().length < 2 ? null : task.focused); }

/// A tab whose connection was lost (ssh's exit status 255) connects
/// again as soon as it is shown or takes the keyboard: no Return needed.
/// Any other end (a command that failed, a login refused) stays on
/// screen until Return, so what it said can be read.
const LOST = 255;
function wake(x) {
  if (x && x.term && x.ended && !x.group.task.claiming && (x.asleep || x.exit === LOST) && terms.includes(x)) connect(x);
}

async function connect(x) {
  // A task another client has by now is taken back whole.
  if (x.group.task.taken) { takeBack(x.group.task); return; }
  // One whose connection was lost: it may have been taken meanwhile.
  if (x.exit === LOST && x.group.task.known) x.group.task.due = true;
  x.ended = x.asleep = x.leaving = false;
  x.term.reset();
  for (const m of [...x.marks]) dropMark(m);
  x.marks = [];
  x.running = null;
  // Where it was, for the task's name until the shell says where it is.
  x.was = x.cwd || x.was || null;
  x.cwd = null;
  x.osc = null;
  x.kitty = null;
  x.question = x.attention = x.finished = null;
  x.atPrompt = x.due = x.saidDone = false;
  x.records.clear();
  activitySoon();
  if (x.progress) setProgress(x, '0');
  if (x.bellBtn && !x.armed && (x.rearm || (x.group && x.group.bell))) armBell(x, true);
  x.rearm = false;
  x.exit = null;
  if (!x.box.classList.contains('hidden')) x.fit.fit();
  x.term.write(`\x1b[2m${x.host === LOCAL ? t('Starting a shell on this machine…') : t('Connecting to {host}…', { host: hostName(x.host) })}\x1b[0m\r\n`);
  renderTerms();
  // The temporary tab may be given to another session while this login
  // is under way: the ssh that comes back then is not the tab's any more
  // and is hung up on.
  const gen = x.gen = (x.gen || 0) + 1;
  // The size the pty is opened with; a resize while the login is under
  // way has no id to send it to and is lost (a window restored settles
  // its layout, immersive mode and the splits, while its hosts are still
  // connecting), so the size as it is once the id is here is sent again.
  const sent = { cols: x.term.cols, rows: x.term.rows };
  try {
    if (isHop(x.host)) { await hopReady(x.host); if (x.gen !== gen) return; }
    const id = await invoke('term_open', { host: x.host, command: x.command, dir: x.kind === 'shell' && !x.command ? (x.keep && x.was) || x.name || null : null, keep: x.keep || null, ...sent });
    if (x.gen !== gen) { early.delete(id); invoke('term_close', { id, leave: !!x.leaving }).catch(() => {}); return; }
    x.id = id;
    tasksDue();
    takeHeldBack(x);
    if (x.keep) setTimeout(() => readKept(x.host, true), 3000);
    if (x.term.cols !== sent.cols || x.term.rows !== sent.rows) invoke('term_resize', { id, cols: x.term.cols, rows: x.term.rows }).catch(() => {});
    if (x === activeTab() && !paletteOpen && !naming) x.term.focus();
  } catch (e) {
    if (x.gen !== gen) return;
    x.ended = true;
    x.endedAt = Date.now();
    activitySoon();
    x.term.write(`\r\n\x1b[31m${String(e)}\x1b[0m\r\n`);
    renderTerms();
  }
  renderSide();
}

/// What a terminal said, and its end, that came before `term_open` gave
/// its id to the tab: a shell on this machine can print its prompt
/// before the answer to the call is in. Kept a few seconds for the tab
/// to take, then dropped (the output of a tab closed meanwhile).
const early = new Map();
function heldBack(id) {
  const now = Date.now();
  for (const [k, v] of early) if (now - v.at > 5000) early.delete(k);
  if (!early.has(id)) early.set(id, { at: now, data: [], exit: null });
  return early.get(id);
}

/// The tab has its id: what came for it before is its own now.
function takeHeldBack(x) {
  const held = early.get(x.id);
  if (!held) return;
  early.delete(x.id);
  for (const data of held.data) termData(x, data);
  if (held.exit !== null) termExit(x, held.exit);
}

// What a terminal has parsed is said to the app in steps of this many
// bytes (`term_ack`): its reader hands on no more while a megabyte is
// out (terminals.rs `Flow`), so a flood comes at the pace xterm takes
// it instead of queueing up here until xterm throws it away.
const ACK_STEP = 262144;
function parsed(x, bytes) {
  x.unsaid = (x.unsaid || 0) + bytes;
  if (x.unsaid < ACK_STEP || x.id === null || x.ended) return;
  invoke('term_ack', { id: x.id, bytes: x.unsaid }).catch(() => {});
  x.unsaid = 0;
}

function termData(x, data) {
  const bytes = decode(data);
  x.lastOut = Date.now();
  // It writes again: whatever it asked has been answered, or was none.
  if (x.question) { x.question = null; activitySoon(); }
  x.term.write(bytes, () => { parsed(x, bytes.length); watchPrompt(x); });
  // Output in a tab that is not up marks it, once.
  if (!x.activity && !x.done && !x.bell && !onTop(x)) { x.activity = true; renderTerms(); }
}

function termExit(x, code) {
  // The host has no tmux to keep the shell with (`NO_TMUX`): a plain
  // shell in the same tab, and no kept one asked of that host again.
  if (x.keep && code === NO_TMUX) { noKeep.add(x.host); x.keep = null; saveLayout(); connect(x); return; }
  x.ended = true;
  x.endedAt = Date.now();
  x.exit = code;
  x.running = null;
  x.question = null;
  dropLive(x.records);
  activitySoon();
  if (x.progress) setProgress(x, '0');
  hideOffer(x);
  hidePasteAsk(x);
  // A terminal gone has nothing to tell; the group's bell puts it
  // back when the tab connects again, and so does its own, which is
  // also what keeps a watched tab in its place in the Activity panel.
  if (x.armed) { armBell(x, false); x.rearm = true; }
  // A clean end (exit, a tmux or screen detach) closes the tab; any
  // other leaves its last words on screen, Return tries again.
  if (code === 0) { closeTab(x); return; }
  if (code === TAKEN) readTasks(x.group.task.machine, true);
  if (code === TAKEN) x.term.write(`\r\n\x1b[2m[${t('Open elsewhere. Return brings it back.')}]\x1b[0m\r\n`);
  else x.term.write(`\r\n\x1b[2m[${t('{name} is closed (exit status {code}). Return connects again.', { name: titleOf(x), code })}]\x1b[0m\r\n`);
  renderTerms();
  renderSide();
  pollSoon(x.host);
}

/// Bring the tab up, its group taking the keyboard; `focus` false leaves
/// the keyboard where it is.
function select(x, focus = true) {
  const g = x.group;
  g.active = x;
  if (g.task !== task) showTask(g.task);
  followedTab = null;
  x.activity = x.bell = x.done = null;
  task.focused = g;
  lookedAt(x);
  bellSeen(x);
  wake(x);
  if (task.zoomed && task.zoomed !== g) setZoom(null);
  showActive(g);
  note();
  renderTerms();
  // The keyboard a frame later, unless the command palette has opened
  // meanwhile, or a task is being renamed: the field keeps it, and gives
  // it back when it closes.
  if (focus) requestAnimationFrame(() => { const free = !paletteOpen && !naming; if (x.term) { x.fit.fit(); if (free) x.term.focus(); } else if (free) x.preview.focus(); });
  else if (x.fit) requestAnimationFrame(() => x.fit.fit());
  renderSide();
  // The process tree follows the active tab.
  if (procTree && showing('status')) for (const w of live()) if (w.shows('processes')) w.poll();
}

// MARK: back and forward

/// The tabs in the order they were looked at (⌃⌘[ and ⌃⌘], a mouse's
/// back and forward buttons). A file or a diff is a place of its own,
/// whichever tab shows it: the temporary tab goes back to the diff it
/// had, and one whose tab is closed is opened again. A terminal is its
/// tab, and is passed over once that is closed.
const placeOf = x => ({ uid: x.uid, kind: x.kind, host: x.host, name: x.name, title: x.title, size: x.size, root: x.root, spec: x.spec, group: x.group, temporary: x.temporary });
const paper = p => p.kind === 'preview' || p.kind === 'diff';
const showsPlace = (x, p) => x.kind === p.kind && x.host === p.host && x.name === p.name && x.root === p.root;
const trail = createTrail({
  same: (a, b) => a.uid === b.uid && (!paper(a) || showsPlace(a, b)),
  alive: p => paper(p) || terms.some(x => x.uid === p.uid),
});
let noteTimer = null, going = false;
/// The tab with the keyboard is where the reader is.
function note() {
  clearTimeout(noteTimer);
  noteTimer = null;
  const x = activeTab();
  if (x && !going) trail.visit(placeOf(x));
}
/// A press gives a group the keyboard before its click picks a tab of
/// it: the tab it had meanwhile was not gone to.
function noteSoon() { clearTimeout(noteTimer); noteTimer = setTimeout(note, 300); }

function goTrail(step) {
  if (noteTimer) note();
  const p = trail.go(step);
  if (!p) return;
  going = true;
  try {
    let x = terms.find(y => y.uid === p.uid && (!paper(p) || showsPlace(y, p)))
      || terms.find(y => y.group === p.group && showsPlace(y, p)) || terms.find(y => showsPlace(y, p));
    if (!x) {
      // In the group it was in, or in a task of its own once that went.
      const g = everyGroup().includes(p.group) ? p.group : openTask().focused;
      if (g.task !== task) showTask(g.task);
      if (p.kind === 'preview') x = openPreviewIn(g, { path: p.name, name: p.title, size: p.size }, !p.temporary, false, p.host);
      else { task.focused = g; openDiff(p.spec, !p.temporary); x = g.active; }
    }
    select(x);
    trail.here(placeOf(x));
  } finally { going = false; }
}

/// A mouse's back and forward buttons (wry makes these events, and goes
/// through the page's own history unless they are taken): within the
/// preview under the pointer while it has somewhere to go, else the tabs.
function watchTrailButtons() {
  const take = e => {
    if (e.button !== 3 && e.button !== 4) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.type !== 'mouseup' || asking()) return;
    const step = e.button === 3 ? -1 : 1;
    const x = terms.find(y => y.box.contains(e.target));
    if (!(x && x.preview && x.preview.go && x.preview.go(step))) goTrail(step);
  };
  window.addEventListener('mousedown', take, true);
  window.addEventListener('mouseup', take, true);
}

/// Close the tab: hang up (a tmux client detaches, the session lives on);
/// a preview lets its file go. A group left without a tab goes, and a
/// task left without one, which ends it on its machine too, unless it is
/// the window's only one, which stays, empty and nobody's. A kept shell ends with its tab, unless it is to
/// be left on its host (`leave`: *Detach*), or cannot be told to end
/// (its terminal is gone): it is then listed as detached, to come back
/// to or to end from there, and never left where nothing shows it.
async function closeTab(x, force = false, leave = false) {
  if (!terms.includes(x)) return;
  if (!force && x.term && !x.ended && x.running && tset().confirmClose) {
    const r = await dialog({ title: t('Close this tab?'), message: t('{cmd} is still running in it.', { cmd: x.running.cmd || t('A command') }), action: t('Close'), destructive: true });
    if (!r.ok) return;
    if (x.ended || !terms.includes(x)) return;
  }
  const k = x.group.task;
  x.leaving = leave;
  if (x.keep && !k.away && !k.ending && (leave || (x.ended && x.exit !== 0))) detachedAdd({ host: x.host, name: x.keep, title: clip(titleOf(x), 120), at: Date.now() });
  if (!x.ended && x.id !== null) invoke('term_close', { id: x.id, leave }).catch(() => {});
  // A login still under way is the tab's no more: the terminal it comes
  // back with is hung up on (`connect`), not left running on the host,
  // holding a session on its master, until the window closes.
  x.gen = (x.gen || 0) + 1;
  // The quick terminal's last tab closing: a fresh shell for the next
  // time, and the window away.
  if (quick && !terms.some(y => y !== x && y.term)) {
    // The old process's exit is nobody's: its id is dropped first.
    x.id = null;
    x.ended = true;
    connect(x);
    invoke('quick_hide');
    return;
  }
  // Nothing more comes for the tab: no password offered, no word that it
  // waits for input, no scroll bar fading.
  x.ended = true;
  for (const k of ['watch', 'waitTimer', 'offerTimer', 'scrollTimer', 'progressTimer', 'flashTimer']) clearTimeout(x[k]);
  noticesSeen(x);
  if (x.term && x.restore && !k.away && !k.ending) {
    closed.push({ group: x.group, alone: tabsOf(k).length === 1 ? { name: k.name, tag: k.tag, machine: k.machine, dir: k.dir } : null, kind: x.kind, name: x.name, command: x.again || x.command, again: x.again, host: x.host });
    if (closed.length > CLOSED_KEPT) closed.shift();
  }
  const g = detachTab(x);
  terms.splice(terms.indexOf(x), 1);
  activitySoon();
  if (x.term) { dropWebgl(x); x.term.dispose(); } else x.preview.dispose();
  // A task ends with its last tab, unless it was only put away.
  if (!tabsOf(k).length) { if (!k.away) endFile(k); if (tasks.length < 2) Object.assign(k, identity()); }
  if (!g.tabs.length && g.parent) removeGroup(g);
  else if (!g.tabs.length && tasks.length > 1) removeTask(g.task);
  else if (g.active && g.task === task && task.focused === g) select(g.active);
  else { showActive(g); renderTerms(); renderSide(); }
  if (x.term) pollSoon(x.host);
  if (x.keep) setTimeout(() => readKept(x.host, true), 1500);
}

/// ⌘W: the tab with the keyboard goes; with no tab open, the window.
function closeFocusedTab() {
  const x = activeTab();
  if (x) closeTab(x); else if (quick) invoke('quick_hide'); else closeWindow();
}

/// ⌘⌥W: the group with the keyboard goes, every tab of it (the last
/// group stays, empty).
async function closeFocusedGroup() {
  for (const y of [...task.focused.tabs]) await closeTab(y);
}

/// ⌘⇧T, ⌘Z: the terminal tab closed last comes back, its command run
/// again (a session attached again), in its group when that is still
/// there, in a task of its own when it was one, else in the group with
/// the keyboard.
function reopenClosed() {
  const c = closed.pop();
  if (!c) return;
  let g = c.group;
  if (!everyGroup().includes(g)) {
    // It was all its task had: the task comes back with it.
    if (c.alone) openTask(c.alone);
    g = task.focused;
  }
  openTabIn(g, c.kind, c.name, c.command, false, { again: c.again, host: c.host });
}

/// The tab after (`step` 1) or before (-1) the one with the keyboard, in
/// its group's row, round the ends.
function selectNeighbour(step) {
  const g = task.focused;
  if (!g || g.tabs.length < 2) return;
  const n = g.tabs.length;
  select(g.tabs[(g.tabs.indexOf(g.active) + step + n) % n]);
}

/// What a right click on a tab offers.
function tabMenu(e, x) {
  e.preventDefault();
  const items = [
    { title: t('Split right'), icon: 'splitright', run: () => duplicateInto(x, splitGroup(x.group, 'row')) },
    { title: t('Split down'), icon: 'splitdown', run: () => duplicateInto(x, splitGroup(x.group, 'col')) }];
  if (x.temporary) items.push({ sep: true }, { title: t('Keep this tab'), run: () => keepTab(x) });
  if (!quick && tabsOf(x.group.task).length > 1) items.push({ sep: true }, { title: t('Move to a new task'), icon: 'layers', run: () => { const k = newTask(null, x.group.theme, x.group.previews); tasks.unshift(k); moveTab(x, k.root); } });
  if (x.keep) items.push({ sep: true }, { title: t('Detach'), run: () => closeTab(x, true, true) });
  // A preview's file: its folder in the column's Files tab with the
  // file selected, as a path clicked in a terminal is shown, and its
  // path on the machine it is on.
  if (x.kind === 'preview') items.push({ sep: true },
    { title: t('Open in Files'), icon: 'folder', run: () => revealOnHost(x.host, x.name, false) },
    { title: t('Copy path'), icon: 'copy', run: () => clipboardWrite(x.name).catch(() => {}) });
  items.push({ sep: true }, { title: t('Close'), run: () => closeTab(x) });
  if (x.group.tabs.length > 1) items.push({ title: t('Close the others in this group'), run: async () => { for (const y of [...x.group.tabs]) if (y !== x) await closeTab(y); } });
  menuAt(e.clientX, e.clientY, items);
}

/// The first key of the action as it is written, for a tooltip.
const keyName = id => keys.keysOf(id).map(keys.describe)[0] || '';

function splitMenu(anchor, g) {
  menu(anchor, [
    { title: `${t('Split right')} (${keyName('split-right')})`, icon: 'splitright', run: () => duplicateInto(g.active, splitGroup(g, 'row')) },
    { title: `${t('Split down')} (${keyName('split-down')})`, icon: 'splitdown', run: () => duplicateInto(g.active, splitGroup(g, 'col')) }]);
}


/// A tab's tooltip.
const tabTip = x => x.kind === 'diff' ? (x.temporary ? t('{path} — shown for a look: the next diff clicked takes this tab. A double click keeps it.', { path: x.spec.commit ? x.title : x.spec.path }) : x.spec.commit ? x.title : x.spec.path)
  : x.kind === 'preview' ? (x.temporary ? t('{path} — shown for a look: the next file clicked takes this tab. A double click keeps it.', { path: x.name }) : x.name)
  : x.ended ? t('{name} is closed. Return in it connects again.', { name: titleOf(x) })
  : x.temporary ? t('{name} — attached for a look: the next session clicked takes this tab (this one detaches). A double click keeps it.', { name: titleOf(x) }) : x.command || (x.host === LOCAL ? t('A shell on this machine') : `ssh ${x.host}`);

function tabEl(x, g) {
  const tip = tabTip(x);
  // A tab of another host than the one the window opened on says which
  // on the tab.
  const where = x.host === homeHost ? null : el('span.where', { title: t('On {host}', { host: hostName(x.host) }) }, x.host === LOCAL ? t('Local') : hostName(x.host));
  // What happened in the tab while it was not up: the bell, a command
  // done (green) or failed (red), new output; gone when it is selected.
  const mark = x.bell ? el('span.mark.bell', { title: t('The bell rang here') })
    : x.waits && x !== g.active ? el('span.mark.bell', { title: t('Waiting for you here') })
    : x.done ? el('span.mark', { class: x.done, title: x.done === 'ok' ? t('A command finished here') : t('A command failed here') })
    : x.activity ? el('span.mark.activity', { title: t('New output here') }) : null;
  const label = el('span.label', titleOf(x));
  const tab = el('div.ttab', { class: (x === g.active ? 'active' : '') + (x.ended ? ' ended' : '') + (x.temporary ? ' temporary' : ''), title: tip, draggable: true,
    onclick: () => select(x), ondblclick: () => keepTab(x), oncontextmenu: e => tabMenu(e, x) },
    icon(x.kind === 'shell' ? 'terminal' : x.kind === 'preview' ? 'doc' : x.kind === 'diff' ? 'gitcompare' : 'play'), where, label, mark,
    el('button.close', { title: x.ended || !x.term ? `${t('Close')} (${keyName('close-tab')})` : t('Close this tab ({key}): hang up on it (a session lives on)', { key: keyName('close-tab') }), onclick: e => { e.stopPropagation(); closeTab(x); } }, icon('close')));
  tab.ondragstart = e => { clearTimeout(dragForgets); dragged = x; e.dataTransfer.setData(TABDRAG, String(x.uid)); e.dataTransfer.effectAllowed = 'move'; };
  // The native drop can come after the source's dragend: the tab is
  // forgotten a moment later.
  tab.ondragend = () => { clearDropMarks(); clearTimeout(dragForgets); dragForgets = setTimeout(() => { dragged = null; }, 1000); };
  x.tabEl = tab;
  x.tabLabel = label;
  if (x.progress) drawProgress(x);
  return tab;
}

/// The tabs' words changed (a title, a directory; htop and ninja set
/// theirs many times a second): written into the tabs once a frame, the
/// tabs' elements kept, since a row drawn anew takes the tab, its ×, the
/// + or the bell from under a click; and the layout not saved, since it
/// holds neither.
let tabsFrame = 0;
function renderTabsSoon() {
  if (tabsFrame) return;
  tabsFrame = requestAnimationFrame(() => { tabsFrame = 0; renameTabs(); });
}

function renameTabs() {
  for (const g of groups()) {
    for (const x of g.tabs) {
      if (!x.tabEl || x.tabEl.parentElement !== g.tabsEl) { renderTerms(false); return; }
      const title = titleOf(x), tip = tabTip(x);
      if (x.tabLabel.textContent !== title) x.tabLabel.textContent = title;
      if (x.tabEl.title !== tip) x.tabEl.title = tip;
    }
    placeAdd(g);
  }
  renderLeft();
}

/// Every group's tab row: the tabs, +, and at the right the terminals'
/// light/dark switch and the split button. The layout is saved with
/// every change, since every change comes here (`save` false: the
/// change was the tabs' words only).
function renderTerms(save = true) {
  // The host selected follows the tab with the keyboard to its host when
  // that tab changes (another tab, or its host): a host picked in the
  // Targets panel stays until then.
  const cur = activeTab();
  const was = followedTab;
  if (cur) { followedTab = `${cur.uid}\n${cur.host}`; lastOn.set(cur.host, cur); }
  if (cur && followedTab !== was) follow(cur.host);
  settle();
  for (const g of groups()) {
    clear(g.tabsEl);
    clear(g.ends);
    g.el.classList.toggle('focused', g === task.focused);
    for (const x of g.tabs) g.tabsEl.append(tabEl(x, g));
    g.add = el('button.add', { title: t('A new shell on {host} ({key})', { host: hostName(hostForNew()), key: keyName('new-tab') }), onclick: () => { task.focused = g; newShell(); }, oncontextmenu: e => plusMenu(e, g) }, icon('plus'));
    (g.addOut ? g.ends : g.tabsEl).append(g.add);
    g.ends.append(g.bellBtn, g.toggle,
      task.zoomed === g ? el('button.splitbtn', { title: t('Shown alone: bring the other groups back ({key})', { key: keyName('zoom') }), onclick: () => setZoom(null) }, icon('unzoom'))
        : el('button.splitbtn', { title: t('A second group of tabs beside this one ({right}) or under it ({down}), showing what this tab shows', { right: keyName('split-right'), down: keyName('split-down') }), onclick: e => splitMenu(e.currentTarget, g) }, icon('splitright')));
    placeAdd(g);
    showActive(g);
    applyToggle(g);
    // The tab shown stays in sight when the row scrolls.
    const active = g.tabsEl.querySelector('.ttab.active');
    if (active && g.tabsEl.scrollWidth > g.tabsEl.clientWidth) active.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  lightGroups();
  clearLights();
  renderLeft();
  if (save) saveLayout();
}

/// On a Mac the traffic lights sit over the window's top left corner,
/// above the left side bar; folded away, its strip is narrower than
/// they are, and a tab bar that reaches the window's top under them
/// keeps clear of them.
function clearLights() {
  if (!document.documentElement.classList.contains('mac')) return;
  requestAnimationFrame(() => {
    for (const g of groups()) {
      const r = g.el.getBoundingClientRect();
      const pad = r.top < 2 && !immersive ? Math.max(0, LIGHTS_WIDTH - r.left) : 0;
      g.row.style.paddingLeft = pad ? `${pad + 6}px` : '';
    }
  });
}
const LIGHTS_WIDTH = 74;

// MARK: what the window brings back

// The groups and their tabs, kept on this machine with every change
// under the host the window shows, so that the host's window opens as
// it was closed: the terminals are connected again, each on its host,
// running its command (a shell in its directory, a session attached),
// the previews show their files. Tabs of one-off actions are not kept
// (`restore`), and of a group's plain shells only one comes back
// (`oneShell`).
const layoutKey = () => `console-layout-${homeHost}`;

function serialize(node) {
  if (node.tabs) {
    const kept = node.tabs.filter(x => x.restore);
    return { tabs: kept.map(x => x.term
      ? { host: x.host, kind: x.kind, name: x.name, cwd: x.cwd || x.was || undefined, command: x.again || x.command, temporary: x.temporary, bell: x.armed || x.rearm || undefined, keep: x.keep || undefined }
      : { host: x.host, kind: 'preview', path: x.name, name: x.title, size: x.size, temporary: x.temporary }),
      active: kept.indexOf(node.active), theme: node.theme, previews: node.previews, bell: node.bell || undefined };
  }
  return { dir: node.dir, sizes: node.sizes, children: node.children.map(serialize) };
}

/// Saved with every change: the tasks with a tab that comes back, each
/// its name, its layout and the group with the keyboard, that one's place
/// among the groups that come back (one with no tab to keep does not).
function saveLayout() {
  if (restoring || !task || quick) return;
  const stays = g => g.tabs.some(x => x.restore);
  const kept = tasks.filter(k => groupsOf(k.root).some(stays));
  const out = kept.map(k => ({ ...taskBody(k), machine: k.machine || undefined, known: k.known, sum: k.sum || undefined }));
  try { localStorage.setItem(layoutKey(), JSON.stringify({ tasks: out, current: kept.indexOf(task) })); } catch {}
  syncSoon();
}

// MARK: the tasks the machines keep

// A task is kept by the machine its directory is on (`core::tasks`): a
// file there, which every client that reaches the machine lists and
// opens. This window writes the ones it has open, a moment after they
// changed; one opened elsewhere since is the other client's, says so
// (`taken`) and is written no more until it is taken back. Nothing here
// logs in anywhere: a machine that is not up is caught up with once it
// is (`tasksDue`), and meanwhile its tasks are the ones read last.

let me = null;   // this window among the clients, `<Shellder>/<window>`
/// A machine is there to ask while its master is up, or, for one that has
/// none (no ControlPath), once a tab or a reading of it has logged in.
const reachable = h => !!h && (rowUp(currentState(), h) || terms.some(x => x.term && x.host === h && x.id !== null && !x.ended) || !!(watches.has(h) && watches.get(h).running && watches.get(h).snap));

/// The task as its machine keeps it, in this machine's names for hosts.
function taskBody(k) {
  const stays = g => g.tabs.some(x => x.restore);
  return { id: k.key, name: k.name || undefined, tag: k.tag || undefined, dir: k.dir || undefined, layout: serialize(k.root),
    focused: Math.max(0, groupsOf(k.root).filter(stays).indexOf(k.focused)), lost: k.lost || undefined };
}

let syncTimer = null;
function syncSoon() { clearTimeout(syncTimer); syncTimer = setTimeout(() => { for (const k of [...tasks]) syncTask(k); }, 1500); }

/// The task written on its machine when it says something new.
function syncTask(k) {
  if (k.syncing) return k.syncing;
  if (!me || quick || k.taken || k.due || k.claiming || k.away || k.ending || !(k.entered || !k.known) || !reachable(k.machine) || !tabsOf(k).some(x => x.restore)) return Promise.resolve();
  const body = JSON.parse(JSON.stringify(taskBody(k))), sum = digest(body);
  if (k.known && k.sum === sum) return Promise.resolve();
  k.touched = performance.now();
  return k.syncing = (async () => {
    let said = null;
    try { said = await invoke('task_write', { host: k.machine, by: me, new: !k.known, task: body }); } catch {}
    k.touched = performance.now();
    k.syncing = null;
    if (!said || !tasks.includes(k)) return;
    if (said === 'taken') { markTaken(k); return; }
    if (said === 'gone') { goneFrom(k); return; }
    const isNew = !k.known;
    k.known = true;
    k.sum = sum;
    if (isNew) readTasks(k.machine, true);
    // (Saves the layout, and comes back here if it changed meanwhile.)
    saveLayout();
  })();
}

/// The task is this window's from now on. What another client made of it
/// since comes in its place; the task to go on with, null when there is
/// none any more.
function claim(k) {
  if (k.claiming) return k.claiming;
  if (!me || !k.known) return Promise.resolve(k);
  if (!reachable(k.machine)) { k.due = true; return Promise.resolve(k); }
  k.touched = performance.now();
  return k.claiming = (async () => {
    let got;
    try { got = await invoke('task_take', { host: k.machine, by: me, id: k.key }); } catch { got = undefined; }
    k.touched = performance.now();
    k.claiming = null;
    if (!tasks.includes(k)) return null;
    k.due = got === undefined;
    if (k.due) return k;
    if (!got) return goneFrom(k);
    k.taken = false;
    k.missing = 0;
    if (got.by !== me && digest(got.task) !== k.sum) return rebuild(k, got.task);
    syncSoon();
    renderLeft();
    return k;
  })();
}

/// The task as its machine has it, in the place of `k`, whose tabs are
/// hung up on.
function rebuild(k, body) {
  const shown = k === task, was = task;
  const n = putBack({ ...body, machine: k.machine, known: true, sum: digest(body) });
  tasks.splice(tasks.indexOf(n), 1);
  tasks.splice(tasks.indexOf(k), 0, n);
  n.entered = k.entered;
  if (shown) { task = null; showTask(n); goTask(n); } else raise(was);
  letGo(k);
  saveLayout();
  return n;
}

/// `restoreTask` for a task that has to come whatever is left of it: with
/// no tab that opens here, a shell in its directory.
function putBack(saved) {
  restoring = true;
  try {
    return restoreTask(saved) || restoreTask({ ...saved, layout: { tabs: [{ host: saved.machine, kind: 'shell', name: saved.dir || '' }], active: 0 } });
  } finally { restoring = false; }
}

/// The task was ended elsewhere: it goes here too, unless something still
/// runs in it, which begins it anew.
function goneFrom(k) {
  if (tabsOf(k).some(x => x.term && !x.ended)) { Object.assign(k, { known: false, taken: false, due: false, missing: 0 }); syncSoon(); return k; }
  letGo(k);
  return null;
}

function markTaken(k) {
  k.taken = true;
  k.due = false;
  renderLeft();
}

/// A task another client has, this window's again, its terminals too.
async function takeBack(k) {
  k.taken = false;
  if (await claim(k) !== k) return;
  for (const x of tabsOf(k)) if (x.term && x.ended && !x.asleep) connect(x);
  wakeTabs(k);
}

/// The task's tabs that have not been started since the window opened.
function wakeTabs(k) {
  for (const x of tabsOf(k)) {
    if (!x.asleep) continue;
    if (x.term) { connect(x); continue; }
    x.asleep = false;
    const show = () => { if (terms.includes(x)) x.preview = previewIn(x.box, x.host, { path: x.name, name: x.title, size: x.size }); };
    if (isHop(x.host)) hopReady(x.host).then(show, show); else show();
  }
}

/// A task shown: taken first when its machine is there to ask, which
/// takes a moment and not longer, so that its tabs start once.
async function enter(k) {
  if (!k.entered) {
    k.entered = true;
    if (k.known && reachable(k.machine)) k = await Promise.race([claim(k), new Promise(r => setTimeout(r, 3000, k))]);
    else k.due = k.known;
    if (!k) { if (!quick && tasks.length === 1 && !tabsOf(task).length) openTab('shell', '', null); return; }
  }
  if (tasks.includes(k)) wakeTabs(k);
}

/// The tasks each machine keeps, as last read: {rows, at, busy, again}.
/// Kept in localStorage too, for a machine that is not up.
const machines = new Map();
const LISTED = 'tasks-of:', ENDED = 'tasks-ended', UNSENT = 'tasks-unsent';
const storedList = key => { try { const l = JSON.parse(localStorage.getItem(key)); return Array.isArray(l) ? l : []; } catch { return []; } };
const store = (key, l) => { try { if (l.length) localStorage.setItem(key, JSON.stringify(l)); else localStorage.removeItem(key); } catch {} };
function machineOf(h) {
  let m = machines.get(h);
  if (!m) machines.set(h, m = { rows: storedList(LISTED + h).filter(r => r && TASK_KEY.test(r.id || '') && r.task && r.task.layout), at: 0, busy: false, again: false });
  return m;
}

/// What a machine keeps, for its card: without the ones ended here that
/// it has not heard of yet, and with the ones put away here before it
/// ever had them; one open here is called what it is here.
function keptRows(h) {
  const ended = new Set(storedList(ENDED).filter(o => o.host === h).map(o => o.id));
  const unsent = storedList(UNSENT).filter(o => o.host === h).map(o => ({ id: o.id, by: me, task: o.task }));
  const rows = machineOf(h).rows.filter(r => !ended.has(r.id) && !unsent.some(o => o.id === r.id)).map(r => {
    const k = tasks.find(k => k.key === r.id && k.entered && !k.taken);
    return k ? { ...r, task: { ...r.task, name: k.name || undefined, tag: k.tag, dir: k.dir || undefined } } : r;
  });
  return [...rows, ...unsent].sort((a, b) => nameOf(a.task, t).localeCompare(nameOf(b.task, t)));
}
const rowsDrawn = h => keptRows(h).map(r => [r.id, r.task.tag, nameOf(r.task, t), r.task.dir, tasks.some(k => k.key === r.id)]);
/// The names a new task on `h` does not get: the machine's, and this
/// window's, which it is shown among.
const tagsOn = h => [...tasks.map(k => k.tag), ...machineOf(h).rows.map(r => r.task.tag)];

/// A machine's tasks read, ten seconds apart unless something has just
/// changed (`now`): for its card, and for the ones of them open here.
async function readTasks(h, now = false) {
  if (quick || !me || !reachable(h)) return;
  const m = machineOf(h);
  if (m.busy) { m.again = m.again || now; return; }
  if (!now && Date.now() - m.at < ROW_EVERY - 1000) return;
  m.busy = true;
  m.at = Date.now();
  const from = performance.now();
  let rows = null;
  try {
    await flush(h);
    rows = await invoke('tasks_list', { host: h });
  } catch {}
  m.busy = false;
  if (Array.isArray(rows)) {
    m.rows = rows;
    store(LISTED + h, rows);
    for (const k of tasks.filter(k => k.machine === h && k.known && !k.claiming && !k.syncing && k.touched < from)) heard(k, rows.find(r => r.id === k.key));
    renderLeft();
  }
  if (m.again) { m.again = false; readTasks(h, true); }
}

/// What its machine says of a task open here.
function heard(k, r) {
  // (Once is not enough: a file is moved into its place.)
  if (!r) { if (++k.missing > 1) goneFrom(k); return; }
  k.missing = 0;
  if (r.by === me || k.due) return;
  if (k.entered && !k.taken) markTaken(k);
  Object.assign(k, { name: r.task.name || null, tag: r.task.tag || k.tag, dir: r.task.dir || '' });
}

/// What a machine was not there to be told: tasks ended, and tasks put
/// away.
async function flush(h) {
  for (const o of storedList(ENDED).filter(o => o.host === h)) {
    await invoke('task_end', { host: h, id: o.id });
    store(ENDED, storedList(ENDED).filter(p => p.id !== o.id));
  }
  for (const o of storedList(UNSENT).filter(o => o.host === h)) {
    // (One another client has written since is that client's.)
    await invoke('task_write', { host: h, by: me, new: o.new, task: o.task });
    store(UNSENT, storedList(UNSENT).filter(p => p.id !== o.id));
  }
}

/// What waited for a machine to be up, or for another try; `tick`, the
/// readings of the tasks open here and of the card on screen as well.
function tasksDue(tick = false) {
  if (quick || !me || document.hidden) return;
  for (const k of [...tasks]) if (k.due && k.entered && reachable(k.machine)) claim(k);
  const asked = new Set(tasks.filter(k => k.known && k.machine).map(k => k.machine));
  if (targetsOn() && cardOpen) asked.add(cardOpen);
  if (leftOn() && leftTab === 'activity') asked.add(LOCAL);
  for (const h of asked) readTasks(h);
  if (tick) for (const k of [...tasks]) syncTask(k);
}

/// The task as it stands left on its machine, before its tabs go.
async function putAway(k) {
  if (!k.machine || k.taken || !me || !tabsOf(k).some(x => x.restore)) return;
  const settled = async () => { await k.syncing; await syncTask(k); };
  await Promise.race([settled(), new Promise(r => setTimeout(r, 3000))]);
  const task = JSON.parse(JSON.stringify(taskBody(k)));
  if (k.known && k.sum === digest(task)) {
    const m = machineOf(k.machine);
    m.rows = [...m.rows.filter(r => r.id !== k.key), { id: k.key, by: me, task }];
    store(LISTED + k.machine, m.rows);
  } else if (!k.taken) store(UNSENT, [...storedList(UNSENT).filter(o => o.id !== k.key), { host: k.machine, id: k.key, new: !k.known, task }]);
}

/// The task's file gone from its machine, now or once that is up. One
/// another client has is left to it, unless it was told to end.
async function endFile(k) {
  const { machine: h, key: id, taken, ending } = k;
  if (quick || !h || (taken && !ending)) return;
  const syncing = k.syncing;
  if (!k.known && !syncing) return;
  store(ENDED, [...storedList(ENDED).filter(o => o.id !== id), { host: h, id }]);
  const m = machineOf(h);
  m.rows = m.rows.filter(r => r.id !== id);
  store(LISTED + h, m.rows);
  await syncing;
  readTasks(h, true);
}

/// A task a machine keeps, in front: the one of this window when it is
/// open here.
function openKept(h, r) {
  leaveLeft(false);
  const have = tasks.find(k => k.key === r.id);
  if (have) { goTask(have); if (have.taken) takeBack(have); return; }
  const was = task, sent = storedList(UNSENT).find(o => o.id === r.id);
  store(UNSENT, storedList(UNSENT).filter(o => o.id !== r.id));
  const k = putBack({ ...r.task, id: r.id, machine: h, known: !(sent && sent.new), sum: sent ? null : digest(r.task) });
  if (!k) { raise(was); return; }
  tasks.splice(tasks.indexOf(k), 1);
  tasks.unshift(k);
  task = null;
  showTask(k);
  goTask(tasks.includes(k) ? k : task);
  if (!tabsOf(was).length) removeTask(was);
  saveLayout();
}

async function changeKept(h, r) {
  const is = await askChange(h, r.task);
  if (!is) return;
  const moves = is.machine !== h;
  try {
    const got = await invoke('task_take', { host: h, by: me, id: r.id });
    if (got) {
      const said = await invoke('task_write', { host: is.machine, by: me, new: moves, task: { ...got.task, id: moves ? taskKey() : r.id, name: is.name || undefined, dir: is.dir || undefined } });
      if (said !== 'ok') throw said;
      if (moves) await invoke('task_end', { host: h, id: r.id });
    }
  } catch (e) { toast(String(e), true); }
  readTasks(h, true);
  if (moves) readTasks(is.machine, true);
}

/// *End* for a task that is not open here: its shells, then its file.
async function endKept(h, r) {
  const name = nameOf(r.task, t);
  const d = await dialog({ title: t('End {name}?', { name }), message: t('Its shells end too.'), action: t('End'), destructive: true });
  if (!d.ok) return;
  for (const x of [...tabsIn(r.task.layout), ...(r.task.lost || [])]) if (KEEP_NAME.test(x.keep || '') && x.host && !x.far) endShell(x.host, x.keep);
  store(UNSENT, storedList(UNSENT).filter(o => o.id !== r.id));
  endFile({ machine: h, key: r.id, known: true, taken: false, ending: true, syncing: null });
  renderLeft();
}

/// A task a machine keeps as a row, in the machine's card and in the
/// Tasks panel: its name and its directory. A click opens it.
function taskRow(h, r) {
  const k = tasks.find(o => o.key === r.id), name = nameOf(r.task, t), up = reachable(h);
  const open = () => openKept(h, r);
  const edit = () => k ? changeTask(k) : changeKept(h, r);
  const menuOf = e => { e.preventDefault(); menuAt(e.clientX, e.clientY, [
    { title: t('Open'), icon: 'layers', run: open },
    k && k.taken ? null : { title: t('Edit…'), icon: 'pencil', disabled: !up && !k, run: edit },
    k ? wentTo(k) : null,
    { sep: true },
    k ? { title: t('Close'), icon: 'close', run: () => closeTask(k) } : null,
    { title: t('End'), icon: 'trash', run: () => k ? endTask(k) : endKept(h, r) }]); };
  return el('div.krow.kept', { class: (k ? 'here' : '') + (up ? '' : ' off'), title: `${name}\n${dirWords(h, r.task.dir)}`, onclick: e => { if (e.detail < 2) open(); }, oncontextmenu: menuOf },
    taskMark(r.task.tag), el('span.name', name), whereText(dirWords(h, r.task.dir)), (k ? !k.taken : up) ? editButton(edit) : null);
}

/// A group's saved tabs with its plain shells (a shell tab running no
/// command) down to one: the one that was shown, when a shell was,
/// else the first. Every shell brought back is a login of its own, and
/// what a shell held is gone with the window anyway, so the window
/// comes back with the groups laid out as they were and one shell in
/// each, in that shell's directory, beside the tabs worth bringing
/// back whole: the sessions (attached again) and the previews.
function oneShell(tabs, active) {
  // (A kept shell is brought back whole: it is still there.)
  const plain = x => x.kind === 'shell' && !x.keep && (!x.command || /^cd /.test(x.command));   // a `cd` is an old save's directory
  const shells = tabs.filter(plain);
  if (shells.length < 2) return tabs;
  const keep = plain(tabs[active] || {}) ? tabs[active] : shells[0];
  return tabs.filter(x => !plain(x) || x === keep);
}

/// The saved tasks, put back; false when there is none worth it (the
/// window then opens with a shell). Every task is laid out, but only the
/// one that was shown connects its terminals: another's wait for it to be
/// shown (`asleep`, `showTask`), so that a window with many tasks does
/// not log in everywhere at once.
function restoreLayout() {
  if (quick) return false;
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(layoutKey())); } catch {}
  if (!saved) return false;
  // (A layout saved before there were tasks is the one task.)
  const list = Array.isArray(saved.tasks) ? saved.tasks : [saved];
  const blank = task;
  restoring = true;
  let shown = null;
  list.forEach((one, i) => {
    const k = one && one.layout ? restoreTask(one) : null;
    if (k && (!shown || i === saved.current)) shown = k;
  });
  if (!shown) { restoring = false; raise(blank); return false; }
  tasks.splice(tasks.indexOf(blank), 1);
  for (const o of blank.root.observers) o.disconnect();
  blank.el.remove();
  task = null;
  showTask(shown);
  restoring = false;
  goTask(shown);
  return true;
}

/// One saved task, last in the list, its tabs asleep; null when nothing
/// of it comes back.
function restoreTask(saved) {
  const pending = [];
  // The tree first, with what each group is to hold. A group with no
  // tab to bring back (its tabs were all one-off actions) is not made,
  // the way a group whose last tab closes goes; a split with one child
  // left is that child, one with none is dropped.
  const build = node => {
    if (node.tabs) {
      const tabs = oneShell(node.tabs, node.active);
      if (!tabs.length) return null;
      const g = newGroup(chosen(node.theme), chosen(node.previews));
      if (node.bell) { g.bell = true; applyGroupBell(g); }
      pending.push([g, { ...node, tabs, active: tabs.indexOf(node.tabs[node.active]) }]);
      return g;
    }
    const made = (node.children || []).map((c, i) => [build(c), Math.max(0.05, Number(node.sizes && node.sizes[i]) || 1)]).filter(([c]) => c);
    if (!made.length) return null;
    if (made.length === 1) return made[0][0];
    const children = made.map(([c]) => c);
    const n = { dir: node.dir === 'col' ? 'col' : 'row', children, sizes: made.map(([, size]) => size) };
    for (const c of children) c.parent = n;
    return n;
  };
  let tree;
  try { tree = build(saved.layout); } catch { return null; }
  if (!tree) return null;
  const all = groupsOf(tree);
  const word = v => typeof v === 'string' && v ? v : null;
  const k = { id: nextTask++, ...identity(), key: TASK_KEY.test(saved.id || '') ? saved.id : taskKey(), name: word(saved.name), machine: word(saved.machine), dir: word(saved.dir) || '', tag: word(saved.tag),
    known: !!saved.known, sum: word(saved.sum), lost: Array.isArray(saved.lost) && saved.lost.length ? saved.lost : null, entered: false, root: tree, focused: all[saved.focused] || all[0], zoomed: null, el: el('div.taskbox'), at: 0 };
  for (const g of all) g.task = k;
  tasks.push(k);
  // In the window while its tabs are made: a terminal opened out of
  // sight has no size to go by.
  raise(k);
  renderLayout(k);
  for (const [g, node] of pending) {
    node.tabs.forEach((tab, i) => {
      const h = tab.host || host;   // a layout saved before tabs had hosts: the window's
      let x;
      if (tab.kind === 'preview') x = openPreviewIn(g, { path: tab.path, name: tab.name, size: tab.size }, !tab.temporary, false, h, true);
      // (A layout saved while a panel could be a tab: the side bar has it.)
      else if (tab.kind === 'panel') return;
      else x = openTabIn(g, tab.kind, tab.name, tab.command, !!tab.temporary, { select: false, host: h, keep: KEEP_NAME.test(tab.keep || '') ? tab.keep : null, asleep: true });
      if (x.term && typeof tab.cwd === 'string') x.was = tab.cwd;
      if (x.bellBtn && !!tab.bell !== x.armed) armBell(x, !!tab.bell);
      if (i === node.active) g.active = x;
    });
    if (!g.active) g.active = g.tabs[0] || null;
    showActive(g);
  }
  return k;
}

/// Where a new shell starts: the directory of the shell with the
/// keyboard, when it says where it is (the shell integration), else the
/// task's on its machine, home on any other host.
const cwdForNew = () => { const x = activeTab(); return x && x.term && x.kind === 'shell' && x.cwd ? x.cwd : task.machine === hostForNew() ? task.dir : ''; };
/// And on which host: the one of the tab with the keyboard, whatever
/// card was opened since.
const hostForNew = () => (activeTab() || { host: task && task.machine || host }).host;

/// A right click on a tab row's +: a shell somewhere else. The task's
/// directory, the hosts its machine's ssh config names, which are reached
/// through it, and this machine's own.
async function plusMenu(e, g) {
  e.preventDefault();
  const { clientX: x, clientY: y } = e;
  const k = g.task, m = k.machine || LOCAL;
  const on = (h, dir = '') => () => { if (tasks.includes(k)) openTabIn(everyGroup().includes(g) ? g : k.focused, 'shell', dir, null, false, { host: h }); };
  let names = [];
  if (!quick && m !== LOCAL && reachable(m)) names = await Promise.race([invoke('hop_names', { via: m }).catch(() => []), new Promise(r => setTimeout(r, 2000, []))]) || [];
  const own = ownHosts(currentState()).map(h => h.alias);
  menuAt(x, y, [
    { title: whereOf(k) || '~', icon: 'folder', run: on(m, k.dir) },
    { sep: true },
    ...names.map(n => ({ title: `${hostName(m)} › ${n}`, icon: 'server', run: on(`${m}~${n}`) })),
    { sep: true },
    { title: t('Local'), icon: 'laptop', run: on(LOCAL) },
    ...own.map(h => ({ title: h, icon: 'server', run: on(h) }))]);
}
const newShell = () => openTab('shell', cwdForNew(), null, false, { host: hostForNew() });

/// The window's actions by name (`keys.js` says which key is which);
/// false for one that is not the window's.
function runAction(a, e) {
  const tab = n => task.focused.tabs[n];
  switch (a) {
    case 'new-tab': newShell(); break;
    case 'new-task': if (!quick) askTask(); break;
    case 'search': { const x = activeTab(); if (x && x.term) openSearch(x); else if (x && x.preview) x.preview.find(); break; }
    case 'close-tab': closeFocusedTab(); break;
    case 'close-group': closeFocusedGroup(); break;
    case 'close-window': if (quick) invoke('quick_hide'); else closeWindow(); break;
    case 'reopen': reopenClosed(); break;
    case 'new-window': invoke('open_window', { which: 'console', host, fresh: true }); break;
    case 'next-tab': selectNeighbour(1); break;
    case 'prev-tab': selectNeighbour(-1); break;
    case 'go-back': goTrail(-1); break;
    case 'go-forward': goTrail(1); break;
    case 'tab-last': if (tab(task.focused.tabs.length - 1)) select(tab(task.focused.tabs.length - 1)); break;
    case 'split-right': splitFocused('row'); break;
    case 'split-down': splitFocused('col'); break;
    case 'next-group': focusNeighbourGroup(1); break;
    case 'prev-group': focusNeighbourGroup(-1); break;
    case 'group-up': focusTowards(0, -1); break;
    case 'group-down': focusTowards(0, 1); break;
    case 'group-left': focusTowards(-1, 0); break;
    case 'group-right': focusTowards(1, 0); break;
    case 'resize-up': resizeFocused(0, -1); break;
    case 'resize-down': resizeFocused(0, 1); break;
    case 'resize-left': resizeFocused(-1, 0); break;
    case 'resize-right': resizeFocused(1, 0); break;
    case 'equalize': equalizeSplits(); break;
    case 'zoom': toggleZoom(); break;
    case 'fullscreen': toggleFullscreen(); break;
    case 'host-prev': wheelMove(0, -1, e); break;
    case 'host-next': wheelMove(0, 1, e); break;
    case 'immersive': setImmersive(!immersive); break;
    case 'snap-left': snapWindow('left', null); break;
    case 'snap-right': snapWindow('right', null); break;
    case 'snap-up': snapWindow(null, 'top'); break;
    case 'snap-down': snapWindow(null, 'bottom'); break;
    case 'snap-fill': snapWindow('full', 'full'); break;
    case 'screen-prev': if (!quick) invoke('window_screen', { step: -1 }).catch(err => toast(String(err), true)); break;
    case 'screen-next': if (!quick) invoke('window_screen', { step: 1 }).catch(err => toast(String(err), true)); break;
    case 'refresh':
      syncWatches();
      for (const w of live()) w.poll();
      for (const h of new Set([host, ...shownIn(openSide())])) if (mayRead(h) && watchOf(h).error) watchOf(h).restart();
      refreshPorts();
      if (showing('files')) for (const h of hostsOf('files')) if (mayRead(h)) invoke('files_nav', { host: h, pane: TAB, action: 'reload' }).catch(err => toast(String(err), true));
      if (showing('diff')) { readDiffs(); if (diffView === 'history') setDiffView('history'); }
      break;
    case 'toggle-side': toggleSide(); break;
    case 'toggle-left': toggleLeft(); break;
    case 'side-focus': if (sideKbd) leaveSide(); else enterSide(); break;
    case 'settings': invoke('open_window', { which: 'settings' }); break;
    case 'host-settings': hostSettings(); break;
    case 'palette': togglePalette(); break;
    case 'activity': toggleActivity(); break;
    case 'next-waiting': nextWaiting(); break;
    case 'quit': invoke('quit'); break;
    case 'font-bigger': setFontSize(fontSize + 1); break;
    case 'font-smaller': setFontSize(fontSize - 1); break;
    case 'font-reset': setFontSize(FONT_DEFAULT); break;
    default: {
      const m = /^tab-(\d)$/.exec(a);
      if (!m) return false;
      if (tab(Number(m[1]) - 1)) select(tab(Number(m[1]) - 1));
    }
  }
  return true;
}

async function init() {
  await startPage();
  setTitle(hostTitle());
  if (quick) { document.body.classList.add('quick'); setTitle(t('Quick terminal')); }
  // The system's look changed: the groups that follow it do too.
  dark.addEventListener('change', () => { for (const g of everyGroup()) if (!g.theme || !g.previews) applyGroupTheme(g); });
  // A notification of a tab clicked: the window is up (windows.rs
  // `bring_up`), the tab comes up in it.
  await listen('notice-clicked', ({ tab }) => { const x = terms.find(y => y.uid === tab); if (x) select(x); });
  await listen('activity', items => { activityAll = items || []; drawActivity(); });
  await listen('activity-act', a => { const x = a && terms.find(y => y.uid === a.tab); if (x) activityAct(x, a.action, true); });
  invoke('activity_list').then(items => { activityAll = items || []; drawActivity(); }).catch(() => {});
  // The panel's ages move on with it.
  setInterval(() => { reportActivity(); if (leftOn() && leftTab === 'activity') renderLeft(); }, 1000);
  setInterval(() => { if (!document.hidden) readDiffs(); }, DIFF_EVERY);
  await listen('files-renamed', ({ source, from, to }) => previewsRenamed(source, from, to));
  // A theme file written or deleted (the settings window, an editor):
  // the colours read again, the terminals redrawn.
  await listen('themes-changed', () => invoke('terminal_themes').then(files => { setThemeFiles(files); for (const g of everyGroup()) applyGroupTheme(g); }).catch(() => {}));
  // A window that is not on screen parses late (its timers are): its
  // terminals are not held to that pace meanwhile.
  const sayHeld = () => invoke('term_hold', { held: !document.hidden }).catch(() => {});
  document.addEventListener('visibilitychange', sayHeld);
  if (document.hidden) sayHeld();
  await listen('term-data', ({ id, data }) => {
    const x = terms.find(y => y.id === id);
    if (x) termData(x, data); else heldBack(id).data.push(data);
  });
  // A shell detached or come back to in another window.
  window.addEventListener('storage', e => { if (e.key === DETACHED_KEY) drawActivity(); if (e.key === ORDER_KEY) { readOrder(); renderSide(); } });
  await listen('term-exit', ({ id, code }) => {
    const x = terms.find(y => y.id === id);
    if (x) termExit(x, code); else heldBack(id).exit = code;
  });
  // No narrower than a panel's head (the interval and the buttons) on
  // one line, the Files panel's buttons, and the processes' columns with
  // their last one's head, beside the strip.
  resizableWidth(sideEl, 'console-side-width', SIDE_LEAST, 640, { collapse: setSideHidden, collapsed: () => sideHidden, edge: 'left' });
  resizableWidth(leftCol, 'console-left-width', LEFT_LEAST, 420, { collapse: setLeftHidden, collapsed: () => leftHidden });
  window.addEventListener('resize', () => fitWindow());
  leftBody.tabIndex = -1;
  leftEl.classList.toggle('collapsed', leftHidden);
  watchLeft();
  setInterval(readCard, ROW_EVERY);
  setInterval(() => tasksDue(true), ROW_EVERY);
  // The window's keys (`keys.js`): what the terminal did not take.
  // The letters' size is the window's too, so it works from the column.
  document.addEventListener('keydown', e => {
    // ⌘↩ with a password offered on the active terminal types it, from
    // wherever the keyboard is (the terminal's own handler took it when
    // it was there).
    const x = activeTab();
    if (x && x.offer && e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) { typePassword(x); e.preventDefault(); return; }
    const a = keys.actionFor(e);
    if (!a || runAction(a, e) === false) return;
    e.preventDefault();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) for (const w of watches.values()) w.stop(); else syncWatches(); });
  // The window coming back to front: the terminal with the keyboard has
  // it again, so a light left for it goes out.
  window.addEventListener('focus', () => { for (const g of groups()) if (g !== task.focused) lookedAt(g.active); bellSeen(task.focused && task.focused.active); if (task.focused && task.focused.active && inSight(task.focused.active)) wake(task.focused.active); });
  if (keys.MAC) watchFirstClick();
  nativeTabDrops();
  watchWheelChord();
  watchWheelPress();
  watchTrailButtons();
  // The keyboard in the column: its keys, and its leaving noticed (a
  // tab opened from it takes the keyboard to its terminal).
  sideBody.tabIndex = -1;
  watchSideHold();
  sideEl.addEventListener('keydown', sideKeys);
  sideEl.addEventListener('focusout', e => { if (sideKbd && !(e.relatedTarget && sideEl.contains(e.relatedTarget)) && e.relatedTarget) leaveSide(false); });
  sideEl.addEventListener('mousedown', () => { if (sideKbd) { sideKbd = false; sideEl.classList.remove('kbd'); for (const r of sideBody.querySelectorAll('.kbd')) r.classList.remove('kbd'); sidePeek = false; } });
  watchState(applyTerminalSettings);
  watchState(watchStored);
  watchState(st => { for (const w of watches.values()) w.watchMaster(st); });
  watchState(watchHosts);
  // Closing the window with a command running in a tab asks first, the
  // way closing the tab does (Settings).
  let closing = false;
  window.__TAURI__.window.getCurrentWindow().onCloseRequested(async e => {
    if (closing || !tset().confirmClose) return;
    const busy = terms.filter(x => x.term && !x.ended && x.running);
    if (!busy.length) return;
    e.preventDefault();
    const r = await dialog({ title: t('Close this window?'),
      message: busy.length === 1 ? t('{cmd} is still running in a tab.', { cmd: busy[0].running.cmd || t('A command') }) : t('{n} commands are still running in its tabs.', { n: busy.length }),
      action: t('Close'), destructive: true });
    if (r.ok) { closing = true; closeWindow(); }
  });
  // (The page going away under the window, a reload, says nothing: the
  // next page's term_reset below hangs its terminals up. A window that
  // closes hides its page too, and what becomes of its kept shells is
  // the app's to decide then, terminals.rs `close_window`.)
  restoring = true;
  tasks.push(newTask(null, quick ? lastTheme() : null));
  raise(tasks[0]);
  // A choice made in a Console while the quick terminal is up, or while
  // it was away (its page hidden is not told of everything).
  if (quick) {
    window.addEventListener('storage', e => { if (e.key === LAST_THEME) followLastTheme(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) followLastTheme(); });
  }
  fitWindow(true);
  renderLayout();
  renderSide();
  renderLeft();
  pageReady();
  syncWatches();
  // Whatever a page before this one left in the window goes first, and
  // before a tab of this page opens: a reset after that would take it.
  await invoke('term_reset').catch(() => {});
  // As the window was closed, what it was opened for in front; or a shell.
  if (!quick) me = await invoke('tasks_client').then(c => `${c}/${MY_WINDOW.replace(/[^\w.-]/g, '_')}`, () => null);
  const restored = restoreLayout();
  restoring = false;
  await listen('open-dir', openDirs);
  if (!await openDirs() && !restored) openTab('shell', '', null);
  settle();
}

init();
