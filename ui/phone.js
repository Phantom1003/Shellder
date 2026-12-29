// The phone's page: one window, one view at a time. Three roots under a
// tab bar (the activity, the hosts, the settings) and views pushed over
// them with a back button: a tab full screen, a host's page with its
// panels (the Console's right side bar: Status, Files, Sessions, Jobs,
// Containers, Ports, Diff), a host's form, the keys. The tabs are in
// groups, as a Console's are: a session is a group, a sideways swipe goes
// through its tabs, and a tab is a terminal, a file's preview or a diff.
// A question ssh asks (`state.prompt`) comes up as a sheet from the bottom
// over whatever is shown. The terminals are the Console's, the same
// commands and events (`term_open`, `term-data`, …); a shell is kept in
// tmux on its host where the settings say so and tmux is there, so that
// one cut off when the phone put the app away comes back whole.

import { keepImeInput } from './imeinput.js';
import {
  invoke, listen, startPage, pageReady, watchState, currentState, t, el, clear, icon,
  hostColor, stateLabel, isUp, failed, fmtBytes, fmtDuration, fmtFileDate, clipboardWrite, LOCAL, hostName, ownHosts, rootOf, isHop, hopReady,
} from './shellder.js';
import { createPreview } from './preview.js';
import { createDiffView } from './diffview.js';
import { typedPath } from './filesview.js';
import { taskMark } from './taskmark.js';
import { newTag, nameOf, taskKey, digest, tabsIn, changed } from './tasks.js';

const app = document.getElementById('app');
const holder = document.getElementById('terms');
const NO_TMUX = 69;
const TAKEN = 75;   // another client took the shell over
const FONT_KEY = 'phone-font';
const KEEP_NAME = /^s[0-9a-z]{8}$/;

// MARK: views

/// The views on screen, the root first: `{kind, …}`. A root is
/// 'activity', 'hosts' or 'settings'; the others are pushed over it.
let stack = [{ kind: 'activity' }];
let leaving = null;  // what the view on screen lets go of when it goes
const top = () => stack[stack.length - 1];

function go(view) { stack.push(view); draw(); }
function back() { if (stack.length > 1) { stack.pop(); draw(); } }
function root(kind) { stack = [{ kind }]; draw(); }

function draw() {
  if (leaving) { const l = leaving; leaving = null; l(); }
  const v = top();
  document.body.classList.toggle('in-term', v.kind === 'tab');
  clear(app);
  const page = VIEWS[v.kind](v);
  app.append(page);
}

/// What a view lets go of when it goes, after what it had already.
function onLeave(fn) {
  const prev = leaving;
  leaving = prev ? () => { fn(); prev(); } : fn;
}

const bar = (...parts) => el('div.bar', ...parts);
const backButton = () => el('button.tap', { 'aria-label': t('Back'), onclick: back }, icon('arrowleft'));
const titled = (title, sub) => el('div.name', el('b', title), sub ? el('small', sub) : null);

function tabbar(on) {
  const b = (kind, label, name) => el('button', { class: kind === on ? 'on' : '', onclick: () => root(kind) }, icon(name), t(label));
  return el('div.tabbar', b('activity', 'Activity', 'terminal'), b('hosts', 'Hosts', 'server'), b('settings', 'Settings', 'gear'));
}

/// A field whose text goes as typed: no capital at the start, no word put
/// right, nothing offered. As attributes: `el` leaves out a `false`, and
/// WebKit's `autocorrect` property is a boolean that `'off'` turns on.
function asTyped(e) {
  for (const [k, v] of [['autocapitalize', 'off'], ['autocorrect', 'off'], ['autocomplete', 'off'], ['spellcheck', 'false']]) e.setAttribute(k, v);
  return e;
}

const row = (attrs, ...kids) => el('div.row', attrs, ...kids);
const main = (title, sub) => el('div.main', el('b', title), sub ? el('small', sub) : null);
const dot = cls => el('span.dot', { class: cls || '' });
const chevron = () => el('span.end', icon('chevron'));
/// A row's own button: its tap is not the row's.
const rowButton = (name, label, run) => el('button.tap.rb', { 'aria-label': label, onclick: e => { e.stopPropagation(); run(); } }, icon(name));

// MARK: sheets

/// A sheet from the bottom: `build(close)` gives its content. A tap on
/// the veil takes it away (`onCancel`), unless `sticky`.
function sheet(build, { sticky = false, onCancel = null } = {}) {
  const veil = el('div.veil');
  const close = () => veil.remove();
  // `drawer`, not `sheet`: a PDF in the preview is a `.sheet` of pages.
  const box = el('div.drawer', el('div.grab'));
  box.append(...[build(close)].flat().filter(Boolean));
  veil.append(box);
  veil.addEventListener('click', e => { if (e.target === veil && !sticky) { close(); if (onCancel) onCancel(); } });
  document.body.append(veil);
  return close;
}

/// The rows of a menu: `{title, run, danger}`, null left out.
const menuRows = (items, close) => el('div.list', items.filter(Boolean).map(i =>
  row({ class: i.danger ? 'danger' : 'action', onclick: () => { close(); i.run(); } }, el('div.main', el('b', i.title)))));

/// A menu in a sheet, under `title` when given.
function menuSheet(items, title = null) {
  sheet(close => [title ? el('h3.mtitle', title) : null, el('div.choices', menuRows(items, close))]);
}

function confirmSheet(title, action, run, message = null) {
  sheet(close => [
    el('h3', title),
    message ? el('div.note', message) : null,
    el('div.two', el('button', { onclick: close }, t('Cancel')),
      el('button.primary.destructive', { onclick: () => { close(); run(); } }, action)),
  ]);
}

/// A sheet with fields: `{name, label, value, placeholder, numeric}`;
/// `check(values)` names what is wrong, or null.
function formSheet({ title, message = null, fields, action, check = () => null, run }) {
  sheet(close => {
    const inputs = fields.map(f => f.options ? el('select', { onchange: e => { if (f.changed) f.changed(e.target.value, Object.fromEntries(fields.map((g, i) => [g.name, inputs[i]]))); } }, f.options.map(o => el('option', { value: o.value, selected: o.value === f.value }, o.title))) : asTyped(el('input', { type: 'text', value: f.value || '', placeholder: f.placeholder || '', inputMode: f.numeric ? 'decimal' : null })));
    const err = el('div.error');
    const values = () => Object.fromEntries(fields.map((f, i) => [f.name, inputs[i].value.trim()]));
    const ok = () => { const v = values(); const bad = check(v); if (bad) { err.textContent = bad; return; } close(); run(v); };
    const first = inputs.find(i => i.localName === 'input');
    setTimeout(() => first && first.focus(), 80);
    return [el('h3', title), message ? el('div.note', message) : null,
      el('div.fields', fields.map((f, i) => el('label.lf', el('span', f.label), inputs[i]))), err,
      el('div.two', el('button', { onclick: close }, t('Cancel')), el('button.primary', { onclick: ok }, action))];
  });
}

function say(text, bad = false) {
  const n = el('div.toast', { class: bad ? 'error' : '' }, text);
  n.style.cssText = 'position:fixed;bottom:calc(var(--bottom) + 80px);background:var(--bg-glass);padding:10px 16px;border-radius:12px;z-index:60;font-size:14px;max-width:85%;box-shadow:0 2px 10px rgba(0,0,0,.2)';
  if (bad) n.style.color = 'var(--red)';
  document.body.append(n);
  setTimeout(() => n.remove(), 2600);
}

// MARK: the question sheet

let asked = null;  // {id, close} of the question shown

function drawPrompt(s) {
  const p = s.prompt;
  if (asked && (!p || p.id !== asked.id)) { asked.close(); asked = null; }
  if (!p || asked) return;
  const confirm = p.kind === 'confirm';
  const titles = { password: t('Password needed'), passphrase: t('Key passphrase needed'), totp: t('Verification code needed'), confirm: t('Confirm host key'), other: t('ssh is asking') };
  const answer = (a, save) => { invoke('answer_prompt', { id: p.id, answer: a, save: !!save }).catch(() => {}); };
  asked = { id: p.id };
  asked.close = sheet(close => {
    const head = el('h3', `${hostName(p.host)} · ${titles[p.kind] || titles.other}`);
    const said = el('div.said', p.prompt.trim());
    if (confirm) {
      return [head, said, el('div.two',
        el('button', { onclick: () => answer('no') }, t("Don't connect")),
        el('button.primary', { onclick: () => answer('yes') }, t('Yes, connect')))];
    }
    const secret = p.kind === 'password' || p.kind === 'passphrase';
    const field = asTyped(el('input', { type: secret ? 'password' : 'text', inputMode: p.kind === 'totp' ? 'numeric' : null }));
    const save = p.allowSave ? el('input', { type: 'checkbox', checked: true }) : null;
    const ok = el('button.primary', { onclick: () => { if (field.value) answer(field.value, save && save.checked); } }, t('Continue'));
    field.addEventListener('keydown', e => { if (e.key === 'Enter') ok.click(); });
    setTimeout(() => field.focus(), 80);
    return [head, said, field, save ? el('label.check', save, t('Save in Keychain')) : null,
      el('div.two', el('button', { onclick: () => answer(null) }, t('Cancel')), ok)];
  }, { sticky: true });
}

const quote = s => `'${String(s).replace(/'/g, `'\\''`)}'`;

// MARK: tabs and groups

/// The tabs open on the phone, in the order they were opened: terminals
/// (`term`: `{uid, host, keep, id, term, box, title, cwd, lastOut,
/// lastKey, question, ended, exit, lost}`) and pages (`kind` 'preview',
/// a file's, or 'diff': `{uid, host, file | spec, box, face, title}`).
/// Each is in a group (`x.group`), the session it belongs to: a swipe
/// goes through a group's tabs, and Activity lists the groups.
const tabs = [];
const groups = [];   // `{gid, tabs}`, the newest first
let nextUid = 1, nextGid = 1;
let fontSize = Number(localStorage.getItem(FONT_KEY)) || 13;

/// A tab put into `group` (a new one when none, or one since emptied),
/// after the tab `after` or at its end.
function place(x, group = null, after = null) {
  let g = group && groups.includes(group) ? group : null;
  if (!g) { g = { gid: nextGid++, tabs: [] }; groups.unshift(g); }
  x.group = g;
  const i = after && g.tabs.includes(after) ? g.tabs.indexOf(after) + 1 : g.tabs.length;
  g.tabs.splice(i, 0, x);
  tasksSoon();
}

function unplace(x) {
  const g = x.group;
  g.tabs.splice(g.tabs.indexOf(x), 1);
  if (!g.tabs.length) { groups.splice(groups.indexOf(g), 1); if (g.task) taskEmptied(g); }
  tasksSoon();
}

/// A tab taken out of its group into a session of its own.
function moveToNew(x) {
  unplace(x);
  place(x);
  termHead();
}

function keepShells() {
  const s = currentState();
  return !(s && s.settings && s.settings.terminal && s.settings.terminal.keepShells === false);
}

function keepName() {
  const r = new Uint8Array(8);
  crypto.getRandomValues(r);
  return 's' + [...r].map(b => (b % 36).toString(36)).join('');
}

function decode(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const noKeep = new Set();

/// A new terminal on `host`: a kept shell (`keep`, a name to come back
/// to), a plain one, or `command` run in it; in `dir` when given. It goes
/// into `group` after `after`, or a session of its own.
function openTab(host, { keep = undefined, command = null, title = '', dir = null, group = null, after = null, from = null } = {}) {
  const x = {
    uid: nextUid++, kind: 'term', host, command, title, dir, id: null, gen: 0, cwd: null,
    keep: keep !== undefined ? keep : (!command && keepShells() && !noKeep.has(host) ? keepName() : null),
    from, lastOut: 0, lastKey: 0, question: null, ended: false, exit: null, lost: false, armed: { ctrl: false, alt: false },
  };
  x.box = el('div.xbox');
  holder.append(x.box);
  x.term = new Terminal({
    fontFamily: 'ui-monospace, Menlo, monospace', fontSize, lineHeight: 1.1, scrollback: 5000,
    cursorBlink: true, allowProposedApi: true, macOptionIsMeta: true,
    theme: { background: '#161616', foreground: '#dddddd', cursor: '#dddddd', selectionBackground: '#3a5f8f' },
  });
  x.term.loadAddon(new Unicode11Addon.Unicode11Addon());
  x.term.unicode.activeVersion = '11';
  x.term.open(x.box);
  // A terminal's keys go as typed: no capital at the start, no word
  // put right.
  const ta = x.term.textarea;
  if (ta) {
    asTyped(ta);
    watchKeyboard(x, ta);
    keepImeInput(x.term);
  }
  // tmux answers a kept shell's program for its terminal; xterm would
  // answer the same question a second time, typed into the shell.
  const quiet = () => !!x.keep;
  for (const id of [{ final: 'c' }, { prefix: '>', final: 'c' }, { final: 'n' }, { prefix: '?', final: 'n' }, { prefix: '>', final: 'q' }]) x.term.parser.registerCsiHandler(id, quiet);
  // The shell integration's word on the directory: the Diff panel's.
  x.term.parser.registerOscHandler(7, url => {
    try { const u = new URL(url); if (u.protocol === 'file:') { x.cwd = decodeURIComponent(u.pathname) || '/'; if (x.group && x.group.task) tasksSoon(); } } catch {}
    return true;
  });
  x.term.onTitleChange(s => { x.title = s; saveOpen(); });
  // Output that moves the history moves the bar while it shows.
  x.term.onScroll(() => barShow(x, true));
  x.term.onData(d => keys(x, d));
  x.term.onBinary(d => keys(x, d));
  tabs.push(x);
  place(x, group, after);
  saveOpen();
  connect(x);
  return x;
}

/// A page in a tab: a file's preview (`file`) or a diff (`spec`). Its box
/// is kept with the terminals' while another tab is shown, so that a
/// swipe back finds it as it was; its content is made the first time it
/// is on screen (`face`), where it can measure itself.
function openPage(host, { file = null, spec = null }, { group = null, after = null, from = null } = {}) {
  const x = { uid: nextUid++, from, kind: file ? 'preview' : 'diff', host, file, spec, title: file ? file.name : spec.title, face: null };
  x.box = el('div.xbox.pbox');
  x.inner = el('div.preview', { class: spec ? 'diffview' : '' });
  x.box.append(el('div.console', x.inner));
  holder.append(x.box);
  tabs.push(x);
  place(x, group, after);
  return x;
}

function pageFace(x) {
  if (x.kind === 'preview') return createPreview(x.inner, { source: { kind: 'host', host: x.host }, path: x.file.path, name: x.file.name, size: x.file.size });
  const s = x.spec;
  return createDiffView(x.inner, { title: s.commit ? s.title : s.path,
    load: () => s.commit ? invoke('git_show', { host: x.host, root: s.root, commit: s.commit })
      : invoke('git_diff', { host: x.host, root: s.root, path: s.path, which: s.which }) });
}

/// The folder a tab is in: a shell's (the shell integration says), a
/// file's, a diff's tree.
function tabDir(x) {
  if (!x) return null;
  if (x.term) return x.cwd || x.dir || null;
  if (x.kind === 'preview') return x.file.path.replace(/\/[^/]*$/, '') || '/';
  return x.spec.root;
}

async function connect(x) {
  // A task another client has by now is opened again whole.
  const k = x.group.task;
  if (k && k.taken) { openTask(k.host, k.id); return; }
  const gen = ++x.gen;
  x.ended = x.lost = false;
  x.exit = null;
  x.question = null;
  x.term.write(`\x1b[2m${t('Connecting to {host}…', { host: hostName(x.host) })}\x1b[0m\r\n`);
  fit(x);
  const sent = { cols: x.term.cols, rows: x.term.rows };
  try {
    if (isHop(x.host)) { await hopReady(x.host); if (gen !== x.gen) return; }
    const id = await invoke('term_open', { host: x.host, command: x.command, dir: x.dir || null, keep: x.keep || null, ...sent });
    if (gen !== x.gen) { invoke('term_close', { id, leave: true }).catch(() => {}); return; }
    x.id = id;
    const held = early.get(id);
    if (held) { early.delete(id); for (const d of held.data) data(x, d); if (held.exit !== null) exited(x, held.exit); }
    if (x.term.cols !== sent.cols || x.term.rows !== sent.rows) invoke('term_resize', { id, cols: x.term.cols, rows: x.term.rows }).catch(() => {});
  } catch (e) {
    if (gen !== x.gen) return;
    x.ended = true;
    x.exit = -1;
    x.term.write(`\r\n\x1b[31m${String(e)}\x1b[0m\r\n`);
  }
  redrawSoon();
}

/// Output and ends that came before `term_open` gave the tab its id.
const early = new Map();
const heldBack = id => { if (!early.has(id)) early.set(id, { data: [], exit: null }); return early.get(id); };

const QUESTION = /(\[y\/n\]|\(yes\/no[^)]*\)|password[^:]*:|passphrase[^:]*:|continue\?|\? *$)\s*$/i;
let acked = new Map();

function data(x, b64) {
  const bytes = decode(b64);
  x.lastOut = Date.now();
  x.question = null;
  x.term.write(bytes, () => {
    const n = (acked.get(x.id) || 0) + bytes.length;
    if (n >= 262144) { invoke('term_ack', { id: x.id, bytes: n }).catch(() => {}); acked.set(x.id, 0); } else acked.set(x.id, n);
    const buf = x.term.buffer.active;
    const line = buf.getLine(buf.cursorY + buf.viewportY);
    const text = line ? line.translateToString(true).trim() : '';
    if (text && QUESTION.test(text)) x.question = { line: text, at: Date.now() };
  });
  redrawSoon();
}

function exited(x, code) {
  if (x.keep && code === NO_TMUX) { noKeep.add(x.host); x.keep = null; saveOpen(); connect(x); return; }
  x.id = null;
  x.ended = true;
  x.exit = code;
  // A kept shell's client cut off (the phone put the app away, the
  // network went): the shell is still there, and the tab goes back to it
  // when it is looked at again.
  x.lost = !!x.keep && code !== 0;
  if (code === TAKEN && x.group.task) x.group.task.taken = true;
  if (code === TAKEN) x.term.write(`\r\n\x1b[2m${t('Open elsewhere')}\x1b[0m\r\n`);
  else if (x.lost) x.term.write(`\r\n\x1b[2m${t('Connection lost')}\x1b[0m\r\n`);
  else x.term.write(`\r\n\x1b[2m[${code}]\x1b[0m\r\n`);
  saveOpen();
  redrawSoon();
}

/// Keys typed, with the key bar's Ctrl or Alt held for this one.
function keys(x, d) {
  if (x.armed.ctrl && d.length === 1) {
    const c = d.toUpperCase().charCodeAt(0);
    if (c >= 64 && c <= 95) d = String.fromCharCode(c - 64);
    else if (d === '?') d = '\x7f';
    else if (d === ' ') d = '\x00';
    x.armed.ctrl = false;
  }
  if (x.armed.alt) { d = '\x1b' + d; x.armed.alt = false; }
  armedShown(x);
  send(x, d);
}

function send(x, d) {
  x.lastKey = Date.now();
  x.question = null;
  if (x.lost) { connect(x); return; }
  if (x.id === null) return;
  invoke('term_write', { id: x.id, data: d }).catch(() => {});
}

function fit(x) {
  const term = x.term, box = x.box;
  if (!term || !term.element || !box.isConnected || !box.clientWidth) return;
  const cell = term._core._renderService.dimensions.css.cell;
  if (!cell.width || !cell.height) return;
  const cols = Math.max(2, Math.floor(box.clientWidth / cell.width)), rows = Math.max(1, Math.floor(box.clientHeight / cell.height));
  if (cols === term.cols && rows === term.rows) return;
  term.resize(cols, rows);
  if (x.id !== null) invoke('term_resize', { id: x.id, cols, rows }).catch(() => {});
}

/// Close the tab: a terminal is hung up on, `leave` keeping its shell on
/// the host, listed under Detached, and without it a kept shell is ended
/// with it; a page lets go of what it shows.
function closeTab(x, leave) {
  if (x.term) {
    x.gen++;
    if (x.id !== null) invoke('term_close', { id: x.id, leave }).catch(() => {});
    else if (x.keep && !leave) invoke('kept_end', { host: x.host, name: x.keep }).catch(() => {});
    if (leave && x.keep && !(x.group.task && x.group.task.away)) detachedAdd({ host: x.host, name: x.keep, title: x.title || '', at: Date.now() });
    x.term.dispose();
  } else if (x.face && x.face.dispose) x.face.dispose();
  x.box.remove();
  tabs.splice(tabs.indexOf(x), 1);
  unplace(x);
  if (x.term) saveOpen();
}

/// The tab shown closed (or detached): the next one of its group comes
/// in its place, and with none left the view goes.
function closeShown(x, leave = false) {
  const g = x.group, i = g.tabs.indexOf(x);
  closeTab(x, leave);
  if (g.tabs.length) { slideIn = 0; showTab(g.tabs[Math.min(i, g.tabs.length - 1)], true); } else back();
}

// The kept shells no tab shows (Detached) and the ones the tabs are on,
// in the app's state directory (`kept_list`, `kept_save`): an app the
// phone ended while it was away comes back with all of them under
// Detached.
let detached = [];
let saving = Promise.resolve();
function saveOpen() {
  const open = tabs.filter(x => x.keep && !(x.ended && !x.lost)).map(x => ({ host: x.host, name: x.keep, title: x.title || '', at: Date.now() }));
  const list = [...detached.filter(d => !open.some(o => o.name === d.name)), ...open].slice(-100);
  saving = saving.then(() => invoke('kept_save', { list })).catch(() => {});
}

/// The kept shells a host has, whichever Shellder began them, for its
/// Sessions panel (`kept_shells`). One of ours found gone there is no
/// longer under *Detached*.
const keptOn = new Map();
async function readKept(h) {
  await invoke('kept_holds', { names: tabs.filter(x => x.keep).map(x => x.keep) }).catch(() => {});
  // (Not one detached while the reading is under way.)
  const were = new Set(detached.filter(d => d.host === h).map(d => d.name));
  const rows = await invoke('kept_shells', { host: h }).catch(() => null);
  if (!Array.isArray(rows)) return;
  keptOn.set(h, rows.map(r => ({ host: h, name: r.name, state: r.state, taken: r.attached, at: Date.now() - r.ago * 1000,
    title: r.state === 'run' || !r.dir ? r.cmd || t('Shell') : r.dir.split('/').filter(Boolean).pop() || '/' })));
  for (const r of rows) were.delete(r.name);
  if (were.size) detachedSave(detached.filter(d => d.host !== h || !were.has(d.name)));
}

const detachedList = () => detached;
function detachedSave(list) { detached = list.slice(-100); saveOpen(); }
const detachedAdd = d => detachedSave([...detached.filter(o => o.host !== d.host || o.name !== d.name), d]);
const detachedDrop = d => detachedSave(detached.filter(o => o.host !== d.host || o.name !== d.name));

function attach(d, where = {}) {
  detachedDrop(d);
  return openTab(d.host, { keep: d.name, title: d.title, ...where });
}

function showTab(x, replace = false) {
  if (replace && top().kind === 'tab') stack.pop();
  if (x.lost) connect(x);
  go({ kind: 'tab', uid: x.uid });
}

// MARK: what a tab is doing

/// Its state as the session list says it: 'waiting' (a question on its
/// last line, the program quiet since), 'working' (writing, not as the
/// echo of a key), 'lost', 'ended', or 'idle', which a page always is.
function stateOf(x, now) {
  if (!x.term) return 'idle';
  if (x.lost) return 'lost';
  if (x.ended) return 'ended';
  if (x.question && now - x.lastOut > 400) return 'waiting';
  if (now - x.lastOut < 2500 && x.lastOut - x.lastKey > 1500) return 'working';
  return 'idle';
}

let redrawTimer = null;
function redrawSoon() {
  if (redrawTimer) return;
  redrawTimer = setTimeout(() => {
    redrawTimer = null;
    const v = top();
    if (v.kind === 'activity' || (v.kind === 'host' && v.seg === 'sessions')) drawSoon();
    if (v.kind === 'tab') termHead();
  }, 300);
}
setInterval(() => { if (top().kind === 'activity') redrawSoon(); }, 2000);

function ago(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  return `${Math.floor(s / 3600)}h`;
}

const tabName = x => x.term ? (x.title || (x.command ? x.command : t('Shell'))) : x.title;
const PAGE_ICON = { preview: 'doc', diff: 'gitcompare' };

function tabRow(x, now, onclick = () => showTab(x)) {
  const st = stateOf(x, now);
  const sub = [hostName(x.host)];
  if (!x.term) sub.push(tabDir(x));
  else if (st === 'waiting') sub.push(x.question.line);
  else if (st === 'working') sub.push(t('Running'));
  else if (st === 'lost') sub.push(t('Connection lost'));
  else if (st === 'ended') sub.push(x.exit === 0 ? t('Ended') : `${t('Ended')} · ${x.exit}`);
  return row({ onclick }, x.term ? dot(st) : el('span.picon', icon(PAGE_ICON[x.kind])), main(tabName(x), sub.join(' · ')), chevron());
}

function detachedRow(d, onclick = () => showTab(attach(d))) {
  return row({ onclick }, dot(), main(d.title || t('Shell'), [hostName(d.host), d.state === 'run' ? t('Running') : null, d.taken ? t('Open elsewhere') : null, ago(Date.now() - (d.at || Date.now()))].filter(Boolean).join(' · ')), chevron());
}

/// A group's heading: its hosts, and how many tabs it has.
function groupTitle(g) {
  const hosts = [...new Set(g.tabs.map(x => hostName(x.host)))];
  return [g.task ? nameOf(g.task, t) : null, hosts.join(', '), g.tabs.length > 1 ? String(g.tabs.length) : null].filter(Boolean).join(' · ');
}

/// The groups as lists of their tabs, the ones that wait first in each;
/// `only(host)` keeps the tabs of the hosts it says yes to, and `open`
/// is what a row's tap does.
function groupLists(only = () => true, open = x => showTab(x)) {
  const now = Date.now();
  const out = [];
  for (const g of groups) {
    const xs = g.tabs.filter(x => only(x.host));
    if (xs.length) out.push(el('div.sec', groupTitle(g)), el('div.list', xs.map(x => tabRow(x, now, () => open(x)))));
  }
  return out;
}

function detachedLists(only = () => true, open = d => showTab(attach(d))) {
  return shellLists(detachedList().filter(d => only(d.host)).reverse(), t('Detached'), open);
}

/// Kept shells under a heading, without the ones a tab shows.
function shellLists(list, name, open) {
  const det = list.filter(d => !tabs.some(x => x.keep === d.name));
  return det.length ? [el('div.sec', `${name} · ${det.length}`), el('div.list', det.map(d => detachedRow(d, () => open(d))))] : [];
}

// MARK: the tasks

// The tasks a host keeps (`core::tasks`, the Console's Tasks panel's), in
// its page's Tasks panel: one opens as a group of its tabs, those a
// phone shows (a shell, a session, a file), without its splits. The
// group is the task's from then on (`g.task`): what is opened, closed
// and gone to in it is written back into the layout, whose other tabs
// and splits stay as they were (`changed`). `{id, host, name, tag, dir,
// base, sum, known, taken}`, `base` the layout as it was read, whose tabs
// the group's know (`x.from`), `shown` those of them that are here.
let me = null;
const kept = new Map();   // host → the rows last read

function layoutOf(g) {
  const k = g.task;
  const say = x => {
    const was = x.from || {};
    if (!x.term) return { ...was, host: x.host, kind: 'preview', path: x.file.path, name: x.file.name, size: x.file.size };
    if (x.from && x.from.kind !== 'shell') return { ...was, host: x.host };
    return { ...was, host: x.host, kind: 'shell', name: was.name || x.dir || '', cwd: x.cwd || was.cwd, keep: x.keep || undefined };
  };
  const mine = new Map(g.tabs.filter(x => x.from).map(x => [x.from, x]));
  // A diff is no tab of the Console's saved ones, and a session opened
  // here has the command it was opened with.
  const added = g.tabs.filter(x => !x.from && x.kind !== 'diff').map(x => x.command ? { host: x.host, kind: x.tmux ? 'tmux' : 'action', name: x.tmux || x.title, command: x.command } : say(x)).filter(x => x.kind !== 'action');
  return changed(k.base, y => !k.shown.has(y) || (mine.has(y) ? say(mine.get(y)) : false), added);
}

let taskTimer = null;
function tasksSoon() { clearTimeout(taskTimer); taskTimer = setTimeout(() => { for (const g of groups) if (g.task) writeTask(g); }, 1500); }

async function writeTask(g) {
  const k = g.task;
  if (!me || k.taken || k.away) return;
  // One write after another: the second says what the first did not.
  if (k.writing) { await k.writing; if (g.task !== k || k.away) return; }
  const layout = layoutOf(g);
  if (!layout) return;
  const body = JSON.parse(JSON.stringify({ id: k.id, name: k.name || undefined, tag: k.tag, dir: k.dir || undefined, layout, focused: k.focused || 0, lost: k.lost }));
  const sum = digest(body);
  if (k.known && sum === k.sum) return;
  k.writing = invoke('task_write', { host: k.host, by: me, new: !k.known, task: body }).then(said => {
    if (said === 'ok') { k.known = true; k.sum = sum; } else k.taken = true;
  }, () => {}).finally(() => { k.writing = null; });
  await k.writing;
}

/// The group's task when its last tab closed: over, or, with tabs of it
/// that only a Console shows, left as it now is.
async function taskEmptied(g) {
  const k = g.task;
  if (k.away || k.taken) return;
  if (k.writing) await k.writing;
  if (layoutOf(g)) await writeTask(g); else if (k.known) await invoke('task_end', { host: k.host, id: k.id }).catch(() => {});
}

/// *Close task*: its tabs go from the phone, the task and its shells stay
/// on the host.
async function putAway(g) {
  await writeTask(g);
  g.task.away = true;
  for (const x of [...g.tabs]) closeTab(x, true);
}

async function readTasks(h) {
  const rows = await invoke('tasks_list', { host: h });
  if (Array.isArray(rows)) kept.set(h, rows);
}

async function openTask(h, id) {
  const have = groups.find(g => g.task && g.task.id === id && !g.task.taken);
  if (have) { showTab(have.tabs[0]); return; }
  let got;
  try { got = await invoke('task_take', { host: h, by: me, id }); } catch (e) { say(String(e), true); return; }
  if (!got) { say(t('Ended')); return; }
  // One of it that another client took over meanwhile makes way.
  for (const g of groups.filter(g => g.task && g.task.id === id)) { g.task.away = true; for (const x of [...g.tabs]) closeTab(x, true); }
  const b = got.task;
  const k = { id, host: h, name: b.name || null, tag: b.tag, dir: b.dir || '', focused: b.focused, lost: b.lost, base: b.layout, shown: new Set(), sum: digest(b), known: true, taken: false };
  let group = null;
  for (const y of tabsIn(b.layout)) {
    const where = { group, from: y };
    let x = null;
    if (y.kind === 'shell') x = openTab(y.host, { dir: y.cwd || y.name || null, ...(KEEP_NAME.test(y.keep || '') ? { keep: y.keep } : {}), ...where });
    else if ((y.kind === 'tmux' || y.kind === 'screen') && y.command) { x = openTab(y.host, { command: y.command, keep: null, title: y.name, ...where }); if (y.kind === 'tmux') x.tmux = y.name; }
    else if (y.kind === 'preview') x = openPage(y.host, { file: { path: y.path, name: y.name, size: y.size } }, where);
    if (!x) continue;
    k.shown.add(y);
    group = x.group;
    group.task = k;
  }
  // Nothing in it that a phone shows: a shell where it is.
  if (!group) { group = openTab(h, { dir: k.dir || null }).group; group.task = k; }
  showTab(group.tabs[0]);
}

/// A task's directory and name asked for, `is` what they are now, and with
/// `hosts` the machine that keeps it, `h` until now; `run` gets them, the
/// directory whole and '' for home. One that is not there is asked about
/// again.
function askTask(h, title, action, is, run, hosts = null) {
  const placeholder = nameOf({ tag: is.tag }, t);
  const ask = (dir, name, host = h) => formSheet({
    title, action,
    fields: [...(hosts ? [{ name: 'host', label: t('Host'), value: host, options: hosts.map(o => ({ value: o, title: hostName(o) })), changed: (o, inputs) => { inputs.dir.value = o === h ? is.dir || '' : ''; } }] : []),
      { name: 'dir', label: t('Directory'), value: dir, placeholder: t('Home') }, { name: 'name', label: t('Name'), value: name, placeholder }],
    run: async v => {
      try {
        const at = v.host || h;
        let path = at === h && is.dir || '';
        if (v.dir !== path) {
          const source = { kind: 'host', host: at }, home = await invoke('files_home', { source });
          path = typedPath(v.dir || '~', home, home);
          if (path === home) path = ''; else await invoke('files_list', { source, path });
        }
        await run({ host: at, dir: path, name: v.name && v.name !== placeholder ? v.name : null });
      } catch (e) { say(String(e), true); ask(v.dir, v.name, v.host); }
    },
  });
  ask(is.dir || '', is.name || '');
}

function newTask(h) {
  const tag = newTag([...(kept.get(h) || []).map(r => r.task.tag), ...groups.filter(g => g.task).map(g => g.task.tag)]);
  askTask(h, t('New task'), t('Create'), { tag, dir: folders.get(h) || '' }, is => beginTask(h, { tag, ...is }));
}

const taskHosts = h => [...new Set([h, ...ownHosts(currentState()).map(o => o.alias)])];

/// *Edit…*: a task open here is written with its next change, one that is
/// not is taken for it. Given to another machine, it is written there
/// under a key of its own before it goes from this one.
function editTask(h, r, then) {
  askTask(h, t('Edit task'), t('Save'), r.task, async ({ host, ...is }) => {
    const g = groups.find(g => g.task && g.task.id === r.id && !g.task.taken);
    if (host !== h) {
      // (What the group says of itself goes with it.)
      if (g) await writeTask(g);
      const got = await invoke('task_take', { host: h, by: me, id: r.id });
      if (!got) throw t('Ended');
      const task = JSON.parse(JSON.stringify({ ...got.task, id: taskKey(), name: is.name || undefined, dir: is.dir || undefined }));
      const said = await invoke('task_write', { host, by: me, new: true, task });
      if (said !== 'ok') throw said;
      if (g) { Object.assign(g.task, is, { id: task.id, host, known: true, sum: null }); tasksSoon(); }
      await invoke('task_end', { host: h, id: r.id });
      readTasks(host).catch(() => {});
    } else if (g) { Object.assign(g.task, is); await writeTask(g); }
    else {
      const got = await invoke('task_take', { host: h, by: me, id: r.id });
      if (got) await invoke('task_write', { host: h, by: me, new: false, task: { ...got.task, name: is.name, dir: is.dir || undefined } });
    }
    await readTasks(h);
    then();
  }, taskHosts(h));
}

function beginTask(h, is) {
  const x = openTab(h, { dir: is.dir || null });
  x.group.task = { id: taskKey(), host: h, name: is.name, tag: is.tag, dir: is.dir, base: null, shown: new Set(), sum: null, known: false, taken: false };
  tasksSoon();
  showTab(x);
}

async function endTask(h, r) {
  const g = groups.find(g => g.task && g.task.id === r.id);
  for (const y of [...tabsIn(r.task.layout), ...(r.task.lost || [])]) {
    if (KEEP_NAME.test(y.keep || '') && y.host && !y.far) hopReady(y.host).then(() => invoke('kept_end', { host: y.host, name: y.keep })).catch(() => {});
  }
  if (g) { g.task.away = true; for (const x of [...g.tabs]) closeTab(x, false); }
  await invoke('task_end', { host: h, id: r.id });
  await readTasks(h);
}

const dirWords = dir => (dir || '~').replace(/^(\/root|\/(home|Users)\/[^/]+)(?=\/|$)/, '~');

function tasksPart(v, body) {
  const h = v.host;
  let bad = null;
  const drawIt = () => {
    if (top() !== v || v.seg !== 'tasks' || !body.isConnected) return;
    const rows = kept.get(h);
    const out = [];
    if (!rows) out.push(el('div.empty', bad || t('Reading…')));
    else out.push(el('div.list', [...rows].sort((a, b) => nameOf(a.task, t).localeCompare(nameOf(b.task, t))).map(r => row({ onclick: () => openTask(h, r.id) },
      taskMark(r.task.tag), main(nameOf(r.task, t), dirWords(r.task.dir)),
      groups.some(g => g.task && g.task.id === r.id && !g.task.taken) ? dot('green') : null,
      rowButton('list', t('More'), () => menuSheet([
        { title: t('Edit…'), run: () => editTask(h, r, drawIt) },
        { title: t('End'), danger: true, run: () => confirmSheet(t('End {name}?', { name: nameOf(r.task, t) }), t('End'), () => endTask(h, r).then(drawIt).catch(e => say(String(e), true)), t('Its shells end too.')) },
      ], nameOf(r.task, t))))),
      row({ class: 'action', onclick: () => newTask(h) }, icon('plus'), main(t('New task')))));
    clear(body).append(...out);
  };
  const read = () => readTasks(h).then(() => { bad = null; }, e => { bad = String(e); }).then(() => { if (!pressed) drawIt(); });
  drawIt();
  read();
  every(10000, read);
}

// MARK: the activity view

function activityView() {
  const list = [...groupLists(), ...detachedLists()];
  return el('div.view',
    bar(el('h1', t('Activity')), el('button.tap', { 'aria-label': t('New session'), onclick: () => pickHost() }, icon('plus'))),
    el('div.scroll', list.length ? list : el('div.empty', icon('terminal'), t('No activity'))),
    tabbar('activity'));
}

/// A terminal on a host chosen from a sheet: a session of its own, or a
/// tab of `group` after `after`.
function pickHost({ group = null, after = null, first = null } = {}) {
  const s = currentState();
  let hosts = ownHosts(s).map(h => h.alias);
  if (!hosts.length) { root('hosts'); return; }
  if (first && hosts.includes(first)) hosts = [first, ...hosts.filter(h => h !== first)];
  const via = first && rootOf(first);
  sheet(close => {
    const open = h => { close(); showTab(openTab(h, { group, after }), !!group); };
    // The hosts the ssh config of the tab's machine names, reached
    // through it, once it has said them.
    const through = el('div');
    if (via && via !== LOCAL) invoke('hop_names', { via }).then(names => {
      if (names.length) through.append(el('div.sec', t('Through {host}', { host: via })), el('div.list', names.map(n => row({ onclick: () => open(`${via}~${n}`) }, dot(hostColor(s.statuses[`${via}~${n}`])), main(n)))));
    }, () => {});
    return el('div.choices', el('div.list', hosts.map(h => {
      const st = s.statuses[h];
      return row({ onclick: () => open(h) }, dot(hostColor(st, s.locked.includes(h))), main(h, sub(s, h)));
    })), through);
  });
}

// MARK: the tab view

let termHead = () => {};

function tabView(v) {
  const x = tabs.find(y => y.uid === v.uid);
  if (!x) { setTimeout(back); return el('div.view'); }
  const name = el('div.name');
  const d = x.term ? dot() : el('span.picon', icon(PAGE_ICON[x.kind]));
  const add = el('button.tap', { 'aria-label': t('New tab'), onclick: () => showTab(openTab(x.host, { group: x.group, after: x }), true) }, icon('plus'));
  const head = bar(backButton(), d, name, add, el('button.tap', { 'aria-label': t('More'), onclick: () => tabMenu(x) }, icon('list')));
  const pages = el('div.pages');
  termHead = () => {
    clear(name).append(...[el('b', x.term ? (x.title || hostName(x.host)) : x.title), x.term && !x.title ? null : el('small', hostName(x.host))].filter(Boolean));
    if (x.term) d.className = 'dot ' + (x.lost || x.ended ? 'red' : x.id !== null ? 'green' : 'yellow');
    const all = x.group.tabs;
    clear(pages).append(...all.map(y => el('span', { class: y === x ? 'on' : '' })));
    pages.classList.toggle('hidden', all.length < 2);
  };
  termHead();
  const fill = el('div.fill');
  fill.append(x.box);
  x.box.classList.add('up');
  if (!x.term && !x.face) x.face = pageFace(x);
  // Come to by a swipe: slid in from the side it came from.
  if (slideIn) {
    const from = slideIn;
    slideIn = 0;
    fill.style.transform = `translateX(${from * 100}%)`;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      fill.style.transition = 'transform .22s ease-out';
      fill.style.transform = '';
      fill.addEventListener('transitionend', () => { fill.style.transition = ''; }, { once: true });
    }));
  }
  if (!x.term) {
    const view = el('div.view.pageview', head, fill, pages);
    swipeTabs(view, fill, x);
    leaving = () => { x.box.classList.remove('up'); holder.append(x.box); termHead = () => {}; };
    return view;
  }
  // The host's lists, for the panels its menu offers (Jobs, Containers).
  readLists(x.host);
  x.sbar = el('div.sbar');
  fill.append(x.sbar);
  const view = el('div.view.termview', head, fill, pages, keyBar(x), keyboard(x));
  x.view = view;
  swipeTabs(view, fill, x);
  // A pinch makes the letters bigger or smaller, for every tab.
  let pinch = null;
  fill.addEventListener('gesturestart', e => { e.preventDefault(); pinch = fontSize; });
  fill.addEventListener('gesturechange', e => {
    if (pinch === null) return;
    e.preventDefault();
    const size = Math.max(8, Math.min(28, Math.round(pinch * e.scale)));
    if (size !== fontSize) setFont(size);
  });
  fill.addEventListener('gestureend', () => { pinch = null; });
  leaving = () => {
    x.box.classList.remove('up'); holder.append(x.box); termHead = () => {};
    clearTimeout(x.sbarTimer);
    x.sbar = null;
    // Gone to the next tab by a swipe, the keyboard goes with it.
    letGo(x, !!slideIn);
  };
  kbdShown(x);
  if (kbd !== 'none') requestAnimationFrame(() => setKbd(x, kbd));
  requestAnimationFrame(() => { fit(x); x.term.scrollToBottom(); });
  const ro = new ResizeObserver(() => fit(x));
  ro.observe(fill);
  onLeave(() => ro.disconnect());
  return view;
}

/// The tab's menu, the More of its bar: the host's panels first, the
/// Console's right side bar, each opening the host's page there, then
/// what is done to the tab.
function tabMenu(x) {
  const items = [];
  if (x.term) {
    if (x.lost || x.ended) items.push({ title: t('Reconnect'), run: () => connect(x) });
    items.push({ title: t('Paste'), run: async () => { try { const text = await invoke('plugin:clipboard-manager|read_text'); if (text) send(x, text); } catch {} } });
  }
  items.push({ title: t('New tab…'), run: () => pickHost({ group: x.group, after: x, first: x.host }) });
  if (x.group.task && !x.group.task.taken) items.push({ title: t('Close task'), run: () => { putAway(x.group); back(); } });
  if (x.group.tabs.length > 1) items.push({ title: t('Move to new session'), run: () => moveToNew(x) });
  if (x.term && x.keep && !x.ended) items.push({ title: t('Detach'), run: () => closeShown(x, true) });
  items.push({ title: t('Close'), danger: true, run: () => closeShown(x) });
  sheet(close => [
    el('div.panels', panelsOf(x.host).map(p => el('button', { onclick: () => { close(); go({ kind: 'host', host: x.host, seg: p.key, from: x.uid }); } }, icon(p.icon), el('span', t(p.title))))),
    el('div.choices', menuRows(items, close)),
  ]);
}

/// A finger's way up or down a terminal, `px` (down, into what came
/// before, when more than nothing), as lines: the history when the
/// screen is the normal one; a full-screen program's own scrolling
/// otherwise, as the mouse's wheel (`wheel`); and a tmux session's window
/// through its copy mode where that tmux has the mouse off (`tmuxScroll`),
/// since the wheel would be arrow keys to the shell in it.
function scrollBy(x, px) {
  const screen = x.term.element && x.term.element.querySelector('.xterm-screen');
  const cell = screen && x.term.rows ? screen.clientHeight / x.term.rows : 16;
  const how = x.term.buffer.active.type === 'normal' ? 'history'
    : x.tmux && x.term.modes.mouseTrackingMode === 'none' ? 'tmux' : 'wheel';
  // A notch of the wheel is three lines to most programs, tmux's too.
  const step = how === 'wheel' ? cell * 3 : cell;
  x.scrollRest = (x.scrollRest || 0) + px;
  const n = Math.trunc(x.scrollRest / step);
  if (!n) return;
  x.scrollRest -= n * step;
  if (how === 'history') { x.term.scrollLines(-n); barShow(x); }
  else if (how === 'tmux') tmuxScroll(x, n);
  else wheel(x, screen, n);
}

/// The bar over a terminal's right edge that says where in the history
/// the screen is (xterm.js's own is hidden): shown while it scrolls and
/// for a moment after, and held by a finger put on that edge meanwhile.
const BAR_PAD = 4, BAR_MIN = 44, BAR_REACH = 36;
function barBox(x) {
  const b = x.sbar, buf = x.term.buffer.active;
  if (!b || buf.type !== 'normal' || buf.baseY <= 0) return null;
  const track = b.parentNode.clientHeight - 2 * BAR_PAD;
  const h = Math.min(track, Math.max(BAR_MIN, track * x.term.rows / buf.length));
  return { track, h, top: BAR_PAD + (track - h) * buf.viewportY / buf.baseY, base: buf.baseY };
}

function barShow(x, placeOnly = false) {
  const b = x.sbar, box = barBox(x);
  if (!b || (placeOnly && !b.classList.contains('on'))) return;
  if (box) {
    b.style.height = `${box.h}px`;
    b.style.transform = `translateY(${box.top}px)`;
  }
  if (placeOnly) return;
  clearTimeout(x.sbarTimer);
  if (!box) { b.classList.remove('on'); return; }
  b.classList.add('on');
  if (!b.classList.contains('held')) x.sbarTimer = setTimeout(() => b.classList.remove('on'), 1500);
}

/// A finger put down at `y` on the terminal's right edge while the bar
/// shows: on the bar it takes it where it holds it, beside it the bar
/// comes under the finger. Returns what moves it, or null.
function barHold(x, px, y) {
  const b = x.sbar, box = barBox(x);
  if (!b || !box || !b.classList.contains('on')) return null;
  const r = b.parentNode.getBoundingClientRect();
  if (px < r.right - BAR_REACH) return null;
  const at = y - r.top;
  const offset = at >= box.top - 10 && at <= box.top + box.h + 10 ? at - box.top : box.h / 2;
  b.classList.add('held');
  const move = y => {
    const now = barBox(x);
    if (!now) return;
    const k = Math.max(0, Math.min(1, (y - r.top - offset - BAR_PAD) / Math.max(1, now.track - now.h)));
    x.term.scrollToLine(Math.round(k * now.base));
    barShow(x);
  };
  move(y);
  return { move, end: () => { b.classList.remove('held'); barShow(x); } };
}

/// The wheel turned `lines` notches (up when more than nothing) where
/// the finger is: xterm.js tells the program as it would a mouse's.
function wheel(x, screen, lines) {
  if (!screen) return;
  const r = screen.getBoundingClientRect();
  const at = x.touchAt || { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  for (let i = 0; i < Math.abs(lines); i++) {
    screen.dispatchEvent(new WheelEvent('wheel', {
      deltaY: lines > 0 ? -1 : 1, deltaMode: WheelEvent.DOM_DELTA_LINE,
      clientX: at.x, clientY: at.y, bubbles: true, cancelable: true,
    }));
  }
}

/// A tmux session's window scrolled on its host, one command at a time,
/// the lines that come meanwhile sent together after it.
function tmuxScroll(x, lines) {
  x.tmuxLines = (x.tmuxLines || 0) + lines;
  if (x.tmuxBusy) return;
  const n = x.tmuxLines;
  x.tmuxLines = 0;
  x.tmuxBusy = true;
  invoke('console_scroll', { host: x.host, id: x.tmux, lines: n }).catch(() => {}).finally(() => {
    x.tmuxBusy = false;
    if (x.tmuxLines) tmuxScroll(x, 0);
  });
}

/// The scroll going on after the finger left at `speed` (pixels a
/// millisecond), slowing down until it stops or a finger comes again.
function fling(x, speed) {
  stopFling(x);
  if (Math.abs(speed) < 0.3) return;
  let v = Math.max(-6, Math.min(6, speed)), last = performance.now();
  const step = now => {
    const dt = now - last;
    last = now;
    scrollBy(x, v * dt);
    v *= Math.pow(0.995, dt);
    x.flinging = Math.abs(v) > 0.03 ? requestAnimationFrame(step) : null;
  };
  x.flinging = requestAnimationFrame(step);
}

function stopFling(x) {
  if (x.flinging) cancelAnimationFrame(x.flinging);
  x.flinging = null;
}

/// The side the next tab view slides in from: 1 the right, -1 the left,
/// 0 none.
let slideIn = 0;

/// What a sideways finger on a page would scroll first: the box under it
/// that can still go that way (a long line of code, a wide picture).
function scrollsSideways(target, stop, dx) {
  for (let e = target; e && e !== stop; e = e.parentElement) {
    if (e.scrollWidth <= e.clientWidth + 1) continue;
    const o = getComputedStyle(e).overflowX;
    if (o !== 'auto' && o !== 'scroll') continue;
    if (dx < 0 ? e.scrollLeft + e.clientWidth < e.scrollWidth - 1 : e.scrollLeft > 0) return true;
  }
  return false;
}

/// A finger on a tab (its bar or its content, not the keys), heard before
/// what is under it hears it, once it has gone further one way than the
/// other: drawn sideways it goes to the next tab of the group or the one
/// before, the content following the finger and springing back when it
/// went too short a way or the group has no other tab. Up or down, a
/// terminal's screen scrolls (`scrollBy`), and goes on scrolling for a
/// while when let go moving; a page scrolls as it does by itself, and so
/// does one that can still go sideways where the finger is.
function swipeTabs(view, fill, x) {
  let start = null, mode = null, lastY = 0, track = [], held = null;
  const SURE = 12, FAR = 0.22;
  const term = !!x.term;
  const onKeys = e => e.target.closest && e.target.closest('.keys, .kbd');
  const onScreen = e => e.target.closest && e.target.closest('.xbox, .sbar');
  const letBar = () => { if (held) held.end(); held = null; };
  view.addEventListener('touchstart', e => {
    if (term) { stopFling(x); letBar(); }
    if (e.touches.length !== 1 || onKeys(e)) { start = null; return; }
    const p = e.touches[0];
    start = { x: p.clientX, y: p.clientY, at: Date.now(), target: e.target };
    mode = null;
    // The scroll bar showing, a finger on the edge it is on holds it.
    if (term && onScreen(e) && (held = barHold(x, p.clientX, p.clientY))) {
      mode = 'bar';
      e.stopPropagation();
    }
  }, { capture: true, passive: true });
  view.addEventListener('touchmove', e => {
    if (!start) return;
    if (mode === 'bar') {
      e.preventDefault();
      e.stopPropagation();
      if (e.touches.length === 1) held.move(e.touches[0].clientY);
      return;
    }
    if (e.touches.length !== 1) { if (mode === 'side') springBack(); start = null; return; }
    const p = e.touches[0];
    const dx = p.clientX - start.x, dy = p.clientY - start.y;
    if (!mode) {
      if (Math.abs(dy) > SURE && Math.abs(dy) >= Math.abs(dx)) {
        if (!term || !onScreen(e)) { start = null; return; }
        mode = 'scroll';
        lastY = start.y;
        track = [];
      } else if (Math.abs(dx) < SURE) return;
      else if (!term && scrollsSideways(start.target, fill, dx)) { start = null; return; }
      else mode = 'side';
    }
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    if (mode === 'scroll') {
      x.touchAt = { x: p.clientX, y: p.clientY };
      scrollBy(x, p.clientY - lastY);
      lastY = p.clientY;
      const now = Date.now();
      track.push({ y: p.clientY, at: now });
      while (track.length > 2 && now - track[0].at > 100) track.shift();
      return;
    }
    // With no other tab the content moves a little and no further.
    const move = x.group.tabs.length < 2 ? dx / 4 : dx;
    fill.style.transition = '';
    fill.style.transform = `translateX(${move}px)`;
  }, { capture: true, passive: false });
  const end = e => {
    if (!start) return;
    const was = start;
    start = null;
    if (!mode) return;
    e.stopPropagation();
    if (mode === 'bar') {
      // No click after it: the keyboard stays as it was.
      e.preventDefault();
      letBar();
      return;
    }
    if (mode === 'scroll') {
      const a = track[0], b = track[track.length - 1];
      if (a && b && b.at > a.at && Date.now() - b.at < 80) fling(x, (b.y - a.y) / (b.at - a.at));
      return;
    }
    const all = x.group.tabs;
    const dx = e.changedTouches[0].clientX - was.x;
    const quick = Date.now() - was.at < 300 && Math.abs(dx) > 40;
    if (all.length < 2 || !(Math.abs(dx) > fill.clientWidth * FAR || quick)) { springBack(); return; }
    const dir = dx < 0 ? 1 : -1;
    const i = all.indexOf(x), j = (i + dir + all.length) % all.length;
    fill.style.transition = 'transform .15s ease-in';
    fill.style.transform = `translateX(${-dir * 100}%)`;
    setTimeout(() => { slideIn = dir; showTab(all[j], true); }, 150);
  };
  view.addEventListener('touchend', end, { capture: true });
  view.addEventListener('touchcancel', () => { if (start && mode === 'side') springBack(); letBar(); start = null; }, { capture: true });
  function springBack() {
    fill.style.transition = 'transform .2s ease-out';
    fill.style.transform = '';
  }
}

function setFont(size) {
  fontSize = size;
  try { localStorage.setItem(FONT_KEY, String(size)); } catch {}
  for (const x of tabs) if (x.term) { x.term.options.fontSize = size; fit(x); }
}

/// The keys a phone's keyboard lacks, over it: Esc, Tab, Ctrl and Alt for
/// the next key, the arrows (held, they repeat), and signs a shell wants
/// that a phone hides on a second page.
function keyBar(x) {
  const K = (label, run, { hold = false, cls = '', name = '' } = {}) => {
    const b = el('button', { class: cls }, label);
    if (name) b.setAttribute('aria-label', name);
    let rep = null, wait = null;
    const stop = () => { clearTimeout(wait); clearInterval(rep); wait = rep = null; };
    // On the press, without taking the keyboard from the terminal.
    b.addEventListener('pointerdown', e => {
      e.preventDefault();
      run();
      if (hold) wait = setTimeout(() => { rep = setInterval(run, 60); }, 380);
    });
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, stop);
    return b;
  };
  const ctrl = K('ctrl', () => { x.armed.ctrl = !x.armed.ctrl; armedShown(x); });
  const alt = K('alt', () => { x.armed.alt = !x.armed.alt; armedShown(x); });
  ctrl.dataset.mod = 'ctrl';
  alt.dataset.mod = 'alt';
  const k = s => () => send(x, s);
  const bar = el('div.keys',
    K('esc', k('\x1b')), K('tab', k('\t')), ctrl, alt, K('|', k('|')), K('~', k('~')), K('/', k('/')),
    K(icon('arrowleft'), k('\x1b[D'), { hold: true, name: '←' }), K(icon('arrowup'), k('\x1b[A'), { hold: true, name: '↑' }),
    K(icon('arrowdown'), k('\x1b[B'), { hold: true, name: '↓' }), K(icon('arrowright'), k('\x1b[C'), { hold: true, name: '→' }),
    K('-', k('-')), K('$', k('$')),
    K(el('span.kb'), () => setKbd(x, kbd === 'own' ? 'none' : 'own')));
  x.keyBar = bar;
  holdFocus(bar);
  armedShown(x);
  return bar;
}

// MARK: the keyboard

/// Keys that leave the focus where it is: a touch on them makes no mouse
/// events and no click, which would have the phone take the focus off
/// the terminal (a key whose press changes the keys, Shift, did).
function holdFocus(e) {
  e.addEventListener('touchstart', ev => { if (!ev.target.closest('.click')) ev.preventDefault(); }, { passive: false });
}

/// What a terminal is typed with: 'own', the page's English keys under
/// the key bar (`keyboard`), what a tap on the terminal brings; 'system',
/// the phone's, for another language, from the globe there; 'hard', a
/// keyboard attached to the phone, nothing on screen; 'none'. The
/// terminal's textarea has the focus in all but the last, with
/// `inputmode` none but for the phone's keyboard, so that the phone
/// shows none of its own.
let kbd = 'none';
let switching = false;

function watchKeyboard(x, ta) {
  ta.setAttribute('inputmode', 'none');
  ta.addEventListener('focus', () => { if (!switching && kbd === 'none') { kbd = 'own'; kbdShown(x); } });
  ta.addEventListener('blur', () => { if (!switching && kbd !== 'none') { kbd = 'none'; kbdShown(x); } });
  // A key of a keyboard attached: the page's keys go.
  ta.addEventListener('keydown', e => { if (e.isTrusted && kbd === 'own') { kbd = 'hard'; kbdShown(x); } });
}

function setKbd(x, mode) {
  const ta = x.term.textarea;
  if (!ta) return;
  kbd = mode;
  switching = true;
  // WebKit puts its keyboard up or away when the focused field's
  // `inputmode` changes; a field blurred and focused again by a script
  // gets none.
  if (mode === 'none') ta.blur();
  else {
    ta.setAttribute('inputmode', mode === 'system' ? 'text' : 'none');
    if (document.activeElement !== ta) ta.focus({ preventScroll: true });
  }
  switching = false;
  kbdShown(x);
}

/// The view going: its textarea lets go of the focus; the keyboard is
/// kept for the next view when `keep`.
function letGo(x, keep) {
  const ta = x.term.textarea;
  switching = true;
  if (ta && document.activeElement === ta) ta.blur();
  switching = false;
  if (!keep) kbd = 'none';
  x.view = null;
}

function kbdShown(x) {
  if (!x.view) return;
  x.view.classList.toggle('own', kbd === 'own');
  const b = x.keyBar && x.keyBar.querySelector('.kb');
  if (b) {
    clear(b).append(icon(kbd === 'own' ? 'chevrondown' : 'keyboard'));
    b.parentElement.setAttribute('aria-label', kbd === 'own' ? t('Hide keyboard') : t('Keyboard'));
  }
  requestAnimationFrame(() => x.term.scrollToBottom());
}

const LETTERS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const SIGNS = ['1234567890', '-/:;()$&@"', ".,?!'"];
const MORE = ['[]{}#%^*+=', '_\\|~<>`€£•', ".,?!'"];

/// The page's keyboard, laid out as the phone's English one: letters,
/// then digits and signs (123), then more signs (#+=). Shift is for the
/// next letter, twice quickly for all of them. A key types when pressed,
/// through the key bar's Ctrl and Alt; delete repeats when held.
function keyboard(x) {
  let shift = 'off', shiftAt = 0;
  const box = el('div.kbd');
  const letters = [];
  const key = (label, run, { cls = '', name = '', hold = false, grow = 1, show = '', click = false } = {}) => {
    const cap = el('span.cap', label);
    const b = el('div.k', { class: cls, role: 'button' }, cap);
    if (name) b.setAttribute('aria-label', name);
    b.style.flexGrow = grow;
    if (show) b.dataset.show = show;
    let rep = null, wait = null;
    const stop = () => {
      clearTimeout(wait); clearInterval(rep); wait = rep = null;
      setTimeout(() => b.classList.remove('down'), 60);
    };
    if (click) {
      b.classList.add('click');
      // Its mouse press would take the focus off the terminal first.
      b.addEventListener('mousedown', e => e.preventDefault());
      b.addEventListener('click', () => run(b));
    }
    b.addEventListener('pointerdown', e => {
      if (!click) e.preventDefault();
      b.classList.add('down');
      if (click) return;
      run(b);
      if (hold) wait = setTimeout(() => { rep = setInterval(() => run(b), 70); }, 400);
    });
    for (const ev of ['pointerup', 'pointercancel']) b.addEventListener(ev, stop);
    return b;
  };
  const type = d => keys(x, d);
  const typed = c => key(c, () => type(c), { cls: 'ch', show: c });
  const letter = c => {
    const b = key(c, () => {
      type(shift === 'off' ? c : c.toUpperCase());
      if (shift === 'once') setShift('off');
    }, { cls: 'ch', show: c });
    b.dataset.c = c;
    letters.push(b);
    return b;
  };
  const shiftKey = key('⇧', () => {
    const now = Date.now();
    if (shift === 'once' && now - shiftAt < 350) setShift('lock');
    else setShift(shift === 'off' ? 'once' : 'off');
    shiftAt = now;
  }, { cls: 'fn shift', name: t('Shift'), grow: 1.5 });
  function setShift(to) {
    shift = to;
    shiftKey.classList.toggle('on', to !== 'off');
    shiftKey.firstChild.textContent = to === 'lock' ? '⇪' : '⇧';
    for (const b of letters) {
      const c = to === 'off' ? b.dataset.c : b.dataset.c.toUpperCase();
      b.firstChild.textContent = c;
      b.dataset.show = c;
    }
  }
  const del = grow => key('⌫', () => type('\x7f'), { cls: 'fn', name: t('Delete'), hold: true, grow });
  const pages = {};
  const page = (name, ...rows) => { pages[name] = el('div.kpage', ...rows.map(r => el('div.krow', ...r))); return pages[name]; };
  const to = name => () => { for (const [n, p] of Object.entries(pages)) p.classList.toggle('hidden', n !== name); };
  const bottom = pageKey => [
    pageKey,
    // On its click: the phone brings its keyboard up for a focus given
    // by a click, not by a touch's start or end.
    key(icon('globe'), () => setKbd(x, 'system'), { cls: 'fn', name: t('System keyboard'), grow: 1.25, click: true }),
    key('space', () => type(' '), { cls: 'space', name: t('Space'), grow: 5 }),
    key('return', () => type('\r'), { cls: 'fn', name: t('Return'), grow: 2.5 }),
  ];
  box.append(
    page('abc',
      [...LETTERS[0]].map(letter),
      // The middle row half a key in at each end, the ends' keys reaching
      // out to the edge (padding, which a flex row adds to their share),
      // as on the phone's.
      [...LETTERS[1]].map((c, i, all) => {
        const b = letter(c);
        if (i === 0) b.classList.add('first');
        if (i === all.length - 1) b.classList.add('last');
        return b;
      }),
      [shiftKey, ...[...LETTERS[2]].map(letter), del(1.5)],
      bottom(key('123', to('123'), { cls: 'fn', grow: 1.25 }))),
    page('123',
      [...SIGNS[0]].map(typed), [...SIGNS[1]].map(typed),
      [key('#+=', to('more'), { cls: 'fn', grow: 1.5 }), ...[...SIGNS[2]].map(c => { const b = typed(c); b.style.flexGrow = 1.4; return b; }), del(1.5)],
      bottom(key('ABC', to('abc'), { cls: 'fn', grow: 1.25 }))),
    page('more',
      [...MORE[0]].map(typed), [...MORE[1]].map(typed),
      [key('123', to('123'), { cls: 'fn', grow: 1.5 }), ...[...MORE[2]].map(c => { const b = typed(c); b.style.flexGrow = 1.4; return b; }), del(1.5)],
      bottom(key('ABC', to('abc'), { cls: 'fn', grow: 1.25 }))));
  to('abc')();
  holdFocus(box);
  return box;
}

function armedShown(x) {
  if (!x.keyBar) return;
  for (const b of x.keyBar.querySelectorAll('[data-mod]')) b.classList.toggle('held', !!x.armed[b.dataset.mod]);
}

// MARK: the hosts

function sub(s, h) {
  const st = s.statuses[h];
  if (failed(st)) return st.lastError;
  if (st && st.state.kind !== 'off' && st.state.kind !== 'up') return stateLabel(st.state);
  const r = s.resolved[h];
  if (!r) return '';
  const jump = r.proxyJump && r.proxyJump.toLowerCase() !== 'none' ? ` · ${r.proxyJump}` : '';
  return `${r.user ? r.user + '@' : ''}${r.hostname}${r.port && r.port !== '22' ? ':' + r.port : ''}${jump}`;
}

function hostRow(s, h) {
  const locked = s.locked.includes(h);
  const lock = el('button.tap', {
    'aria-label': locked ? t('Unlock') : t('Lock'), style: locked ? '' : 'color:var(--secondary);opacity:.5',
    onclick: e => { e.stopPropagation(); invoke('set_locked', { host: h, on: !locked }).catch(err => say(String(err), true)); },
  }, icon(locked ? 'lock' : 'unlock'));
  return row({ onclick: () => go({ kind: 'host', host: h, seg: 'status' }) }, dot(hostColor(s.statuses[h], locked)), main(h, sub(s, h)), lock);
}

function hostsView() {
  const s = currentState();
  const hosts = ownHosts(s).map(h => h.alias);
  const on = hosts.filter(h => { const st = s.statuses[h]; return st && (isUp(st.state) || st.state.kind !== 'off' || failed(st)); });
  const off = hosts.filter(h => !on.includes(h));
  const body = [];
  if (on.length) body.push(el('div.sec', t('Online')), el('div.list', on.map(h => hostRow(s, h))));
  if (off.length) body.push(el('div.sec', t('Offline')), el('div.list', off.map(h => hostRow(s, h))));
  if (!hosts.length) body.push(el('div.empty', icon('server'), t('No hosts')));
  body.push(el('div.sec', ''), el('div.list',
    row({ class: 'action', onclick: () => go({ kind: 'edit' }) }, icon('plus'), main(t('Add host'))),
    row({ class: 'action', onclick: () => go({ kind: 'import' }) }, icon('download'), main(t('Import ssh config')))));
  return el('div.view',
    bar(el('h1', t('Hosts')), el('button.tap', { 'aria-label': t('Add host'), onclick: () => go({ kind: 'edit' }) }, icon('plus'))),
    el('div.scroll', body), tabbar('hosts'));
}

// MARK: a host's page

// The host's lists of the other panels (sessions, jobs, containers,
// listeners), read with the page and again once they are a minute old:
// Jobs and Containers are panels only where the host has them.
const lists = new Map();   // host → {at, snap} or {at, error}
const LISTS_EVERY = 60000;

function readLists(h, force = false) {
  const had = lists.get(h);
  if (had && had.reading) return had.reading;
  if (had && !force && Date.now() - had.at < LISTS_EVERY) return Promise.resolve(had);
  const reading = invoke('console_snapshot', { host: h, parts: ['sessions', 'jobs', 'containers', 'ports'] })
    .then(snap => ({ at: Date.now(), snap }), e => ({ at: Date.now(), error: String(e), snap: had && had.snap }))
    .then(got => { lists.set(h, got); return got; });
  lists.set(h, { ...(had || { at: 0 }), reading });
  return reading;
}

/// The panels of a host's page, as the Console's right side bar has them.
function panelsOf(h) {
  const l = lists.get(h);
  const snap = l && l.snap;
  const out = [{ key: 'status', title: 'Status', icon: 'gauge' }, { key: 'tasks', title: 'Tasks', icon: 'layers' }, { key: 'files', title: 'Files', icon: 'folder' }, { key: 'sessions', title: 'Sessions', icon: 'terminal' }];
  if (snap && (snap.slurm != null || snap.pbs != null)) out.push({ key: 'jobs', title: 'Jobs', icon: 'clock' });
  if (snap && snap.docker != null) out.push({ key: 'containers', title: 'Containers', icon: 'box' });
  out.push({ key: 'ports', title: 'Ports', icon: 'network' }, { key: 'diff', title: 'Diff', icon: 'gitcompare' });
  return out;
}

/// The tab the page was opened from (its menu), when it is still open.
const fromTab = v => (v.from ? tabs.find(x => x.uid === v.from) || null : null);

/// A tab made from a host's page (`make(where)`), shown: opened from a
/// tab's menu it goes into that tab's group, next to it, and takes its
/// place on screen; otherwise it is a session of its own.
function openFrom(v, make) {
  const f = fromTab(v);
  if (f) {
    const x = make({ group: f.group, after: f });
    stack.pop();
    showTab(x, true);
  } else showTab(make({}));
}

function hostView(v) {
  const s = currentState();
  const h = v.host;
  if (!s.hosts.some(e => e.alias === h) && h !== LOCAL) { setTimeout(back); return el('div.view'); }
  const locked = s.locked.includes(h);
  const st = s.statuses[h];
  const panels = panelsOf(h);
  if (!panels.some(p => p.key === v.seg)) v.seg = 'status';
  const seg = el('div.seg', panels.map(p => el('button', { class: v.seg === p.key ? 'on' : '', onclick: () => { v.seg = p.key; draw(); } }, t(p.title))));
  const body = el('div.scroll');
  const page = el('div.view',
    bar(backButton(), dot(hostColor(st, locked)), titled(hostName(h), failed(st) ? st.lastError : stateLabel(st && st.state)),
      el('button.tap', { 'aria-label': locked ? t('Unlock') : t('Lock'), onclick: () => invoke('set_locked', { host: h, on: !locked }) }, icon(locked ? 'lock' : 'unlock')),
      el('button.tap', { 'aria-label': t('More'), onclick: () => hostMenu(h) }, icon('list'))),
    seg, body);
  // The segment chosen in sight, when the bar scrolls sideways.
  requestAnimationFrame(() => { const on = seg.querySelector('.on'); if (on) on.scrollIntoView({ inline: 'nearest', block: 'nearest' }); });
  PANELS[v.seg](v, body);
  if (v.seg !== 'files' && v.seg !== 'tasks') {
    const f = fromTab(v);
    page.append(el('div.foot', el('button.primary.wide', { onclick: () => openFrom(v, where => openTab(h, where)) },
      icon('plus'), f ? t('New tab') : t('New session'))));
  }
  // A panel that appears with the lists (Jobs, Containers) is offered
  // once they are read.
  const had = panels.map(p => p.key).join();
  readLists(h).then(() => { if (top() === v && panelsOf(h).map(p => p.key).join() !== had && !pressed) draw(); });
  return page;
}

function hostMenu(h) {
  const s = currentState();
  const st = s.statuses[h];
  const running = st && st.state.kind !== 'off';
  menuSheet([
    running ? { title: t('Disconnect'), run: () => invoke('host_action', { host: h, action: 'disconnect' }) }
      : { title: t('Connect'), run: () => invoke('host_action', { host: h, action: 'connect' }) },
    { title: t('Edit'), run: () => go({ kind: 'edit', host: h }) },
    { title: t('Remove'), danger: true, run: () => confirmSheet(t('Remove {host}?', { host: h }), t('Remove'), () =>
      invoke('host_remove', { host: h }).then(back).catch(err => say(String(err), true))) },
  ]);
}

/// A panel's reading again every `ms` while it is on screen.
function every(ms, fn) {
  const timer = setInterval(fn, ms);
  onLeave(() => clearInterval(timer));
}

/// An action on the host whose answer is `{cancelled, said}`: the host's
/// first line said, or `done`; a question it asks (sudo's, polkit's)
/// comes as ssh's do.
async function hostAction(command, args, done, then) {
  try {
    const r = await invoke(command, args);
    if (!r.cancelled) say((r.said || '').split('\n')[0] || done);
  } catch (e) { say(String(e), true); }
  if (then) then();
}

// MARK: the Status panel

// What the host is doing, as the Console's Status panel says it: the
// head (name, system, up since, load, CPUs, logins), Usage (CPU, memory,
// swap with the swap files the app adds), GPUs, Disks (mount, unmount,
// eject), Network (each interface's rate), Processes (the busiest, or
// the tree of the tab the page came from; a tap sends a signal) and who
// is logged in. Which cards are read is kept per host, as the Console's
// eye button keeps it (`console-parts-HOST`).
const PARTS = [['cpu', 'CPU'], ['memory', 'Memory and swap'], ['gpu', 'GPUs'], ['disks', 'Disks'], ['network', 'Network'], ['processes', 'Processes'], ['logins', 'Logged in']];
const readings = new Map();   // host → {snap, cpu, rates, net, at} or {error, at}

function shownParts(h) {
  try { const v = localStorage.getItem(`console-parts-${h}`); if (v !== null) return new Set(JSON.parse(v)); } catch {}
  return new Set(PARTS.map(p => p[0]));
}

function togglePart(h, key) {
  const set = shownParts(h);
  if (set.has(key)) set.delete(key); else set.add(key);
  try { localStorage.setItem(`console-parts-${h}`, JSON.stringify([...set])); } catch {}
}

let procSort = (() => { try { return JSON.parse(localStorage.getItem('console-proc-sort')) || { key: 'cpu', up: false }; } catch { return { key: 'cpu', up: false }; } })();
let procTree = (() => { try { return localStorage.getItem('console-proc-tree') === '1'; } catch { return false; } })();

/// What the tree is rooted at: the tmux session the tab the page came
/// from shows, the ssh logins of this account otherwise.
function treeRoot(v) {
  const f = fromTab(v);
  return f && f.term && f.tmux && f.host === v.host ? { kind: 'tmux', name: f.tmux } : { kind: 'logins', name: '' };
}

async function readStatus(v) {
  const h = v.host;
  const parts = [...shownParts(h)].filter(p => !(procTree && p === 'processes'));
  const old = readings.get(h);
  try {
    const snap = await invoke('console_snapshot', { host: h, parts });
    const at = Date.now() / 1000;
    let cpu = snap.cpuPercent ?? null;
    if (old && old.snap && old.snap.cpuTicks && snap.cpuTicks) {
      const dt = snap.cpuTicks.total - old.snap.cpuTicks.total;
      if (dt > 0) cpu = (snap.cpuTicks.busy - old.snap.cpuTicks.busy) / dt * 100;
    } else if (cpu === null && old) cpu = old.cpu;
    // An interface's rate: the bytes since the reading before, over the
    // time between the two.
    const net = {}, rates = {};
    for (const i of snap.network || []) {
      if (i.received === null) continue;
      const p = old && old.net && old.net[i.name];
      if (p && at > p.at) rates[i.name] = { down: Math.max(0, (i.received - p.received) / (at - p.at)), up: Math.max(0, (i.sent - p.sent) / (at - p.at)) };
      net[i.name] = { received: i.received, sent: i.sent, at };
    }
    let tree = null;
    if (procTree && shownParts(h).has('processes')) {
      const w = treeRoot(v);
      try { tree = { ...w, rows: (await invoke('console_tree', { host: h, ...w })).rows }; } catch (e) { tree = { ...w, rows: [], error: String(e) }; }
    }
    readings.set(h, { snap, cpu, rates, net, tree, at: Date.now() });
  } catch (e) {
    readings.set(h, { error: String(e), at: Date.now() });
  }
}

function statusPart(v, body) {
  const h = v.host;
  const drawIt = () => { if (top() === v && v.seg === 'status' && body.isConnected) drawStatus(v, body); };
  const read = () => readStatus(v).then(drawIt);
  v.reread = read;
  v.body = body;
  drawStatus(v, body);
  const had = readings.get(h);
  if (!had || Date.now() - (had.at || 0) > 4000) read();
  every(5000, read);
}

const pct = f => Math.max(0, Math.min(100, f * 100));
const level = f => f >= 0.9 ? 'red' : f >= 0.7 ? 'orange' : '';
const gbar = f => el('div.gbar', el('div', { class: level(f), style: `width:${pct(f).toFixed(1)}%` }));
const gline = (k, v, ...acts) => el('div.gline', el('span.k', k), v === null ? null : el('span.v', v), ...acts);
const gauge = (label, f, text, ...acts) => el('div.gauge', gline(label, text, ...acts), gbar(f));
const ofTotal = (g, binary = false) => t('{used} of {total}', { used: fmtBytes(g.used, binary), total: fmtBytes(g.total, binary) });
const act = (name, label, run) => el('button.act', { 'aria-label': label, onclick: e => { e.stopPropagation(); run(); } }, icon(name));
const ctitle = (title, ...acts) => el('div.ctitle', el('span', title), el('span.spacer'), ...acts);
const card = (title, rows, ...acts) => el('div', ctitle(title, ...acts), el('div.card', rows.filter(Boolean).map(r => el('div.crow', r))));

function drawStatus(v, body) {
  const h = v.host;
  const r = readings.get(h);
  clear(body);
  if (!r) { body.append(el('div.empty', t('Reading…'))); return; }
  if (r.error) {
    body.append(el('div.empty', icon('warning'), r.error), el('div.center', el('button', { onclick: () => { readings.delete(h); draw(); } }, t('Try again'))));
    return;
  }
  const snap = r.snap, shows = k => shownParts(h).has(k);
  const again = () => v.reread && v.reread();
  const out = [];
  // The head: the host's name, its system, how long it has been up.
  const running = [];
  if (snap.uptime != null) running.push(t('up {d}', { d: fmtDuration(snap.uptime) }));
  if (snap.load) running.push(t('load {a} {b} {c}', { a: snap.load[0].toFixed(2), b: snap.load[1].toFixed(2), c: snap.load[2].toFixed(2) }));
  const who = [];
  if (snap.cpus != null) who.push(t('{n} cores', { n: snap.cpus }));
  if (snap.users != null) who.push(t('{n} logged in', { n: snap.users }));
  out.push(el('div.card.headc', el('b', snap.hostname || h),
    el('small', [snap.os, snap.kernel !== snap.os ? snap.kernel : null].filter(Boolean).join(' · ')),
    running.length ? el('small', running.join(' · ')) : null, who.length ? el('small', who.join(' · ')) : null));
  // Usage.
  const usage = [];
  if (shows('cpu')) usage.push(gauge(t('CPU'), r.cpu == null ? 0 : r.cpu / 100, r.cpu == null ? '—' : `${r.cpu.toFixed(0)}%`));
  if (shows('memory')) {
    if (snap.memory) usage.push(gauge(t('Memory'), snap.memory.used / snap.memory.total, ofTotal(snap.memory, true)));
    usage.push(...swapRows(v, snap, again));
  }
  out.push(el('div', ctitle(t('Usage'), act('eye', t('Cards'), () => partsSheet(v)), act('refresh', t('Read again'), again)),
    usage.length ? el('div.card', usage.map(x => el('div.crow', x))) : null));
  if (shows('gpu') && snap.gpus && snap.gpus.length) {
    out.push(card(t('GPUs'), snap.gpus.map(g => el('div.gauges', el('small', `${g.index} · ${g.name}`),
      gauge(t('Load'), (g.utilization ?? 0) / 100, g.utilization == null ? '—' : `${g.utilization.toFixed(0)}%`),
      g.memory ? gauge(t('Memory'), g.memory.used / g.memory.total, ofTotal(g.memory, true)) : null))));
  }
  if (shows('disks')) out.push(diskCard(v, snap, again));
  if (shows('network') && (snap.network || []).length) {
    const rate = n => fmtBytes(n) + '/s';
    out.push(card(t('Network'), snap.network.map(i => {
      const q = r.rates[i.name];
      return el('div.gauge', gline(i.name, i.received === null ? t('no counters') : q ? `↓ ${rate(q.down)} · ↑ ${rate(q.up)}` : '—'),
        i.addresses.length ? el('div.gline.sub', el('span.k.sel', i.addresses.join(' · '))) : null);
    })));
  }
  if (shows('processes')) out.push(processCard(v, r, again));
  if (shows('logins') && (snap.logins || []).length) {
    out.push(card(t('Logged in'), [el('table.procs.logins', snap.logins.map(l => el('tr',
      el('td', l.user), el('td', l.tty), el('td', l.since), el('td.from', l.from || ''))))]));
  }
  body.append(el('div.stats', out.filter(Boolean)));
}

/// Which cards are read, a switch each.
function partsSheet(v) {
  const h = v.host;
  sheet(close => [el('h3.mtitle', t('Cards')), el('div.list', PARTS.map(([key, title]) => {
    const box = el('input', { type: 'checkbox', checked: shownParts(h).has(key), onchange: () => togglePart(h, key) });
    return el('label.field', el('span.k', t(title)), box);
  }))], { onCancel: () => { readings.delete(h); if (top() === v) draw(); } });
}

const SWAP_MARK = 'shellder';

/// The Swap gauge, with a + that adds a swap file where the host takes
/// one (Linux), and the files the app added, each with a button that
/// removes it.
function swapRows(v, snap, again) {
  const h = v.host;
  const rows = [];
  const files = snap.swapFiles;
  const add = files != null ? act('plus', t('Add swap'), () => swapSheet(h, snap, again)) : null;
  if (snap.swap) rows.push(gauge(t('Swap'), snap.swap.used / snap.swap.total, ofTotal(snap.swap, true), add));
  else if (add) rows.push(el('div.gauge', gline(t('Swap'), t('none'), add)));
  for (const f of (files || []).filter(f => f.temporary)) {
    rows.push(el('div.gline.sub', el('span.k', f.path), el('span.v', t('{size}, until the next boot', { size: fmtBytes(f.size, true) })),
      act('trash', t('Remove'), () => confirmSheet(t('Remove the swap file {path}?', { path: f.path }), t('Remove'),
        () => hostAction('console_swap', { host: h, action: 'remove', path: f.path, size: 0 }, t('{path} removed', { path: f.path }), again),
        t('What is in it ({size}) goes back into memory, then the file is deleted.', { size: fmtBytes(f.size, true) })))));
  }
  return rows;
}

function swapSheet(h, snap, again) {
  const taken = new Set((snap.swapFiles || []).map(f => f.path));
  let free = `/${SWAP_MARK}.swap`;
  for (let n = 2; taken.has(free); n++) free = `/${SWAP_MARK}.swap${n}`;
  const gib = s => Number(String(s).replace(',', '.'));
  formSheet({
    title: t('Add swap on {host}', { host: hostName(h) }),
    message: t('A swap file, made and switched on now, gone at the next boot (nothing is written to fstab). Its name carries “{mark}”, which is how the Status tab tells it from the host\'s own swap and offers to remove it. The host wants root for it: through sudo, or a password it asks you for.', { mark: SWAP_MARK }),
    fields: [{ name: 'size', label: `${t('Size')} (GiB)`, value: '4', numeric: true }, { name: 'path', label: t('File'), value: free }],
    action: t('Add'),
    check: ({ size, path }) => {
      if (!(gib(size) > 0) || gib(size) > 1024) return t('The size is a number of GiB, up to 1024.');
      if (!path.startsWith('/') || !/^[A-Za-z0-9/_.+-]+$/.test(path) || path.includes('..') || !path.split('/').pop().includes(SWAP_MARK)) return t('An absolute path with plain characters, its name carrying “{mark}”.', { mark: SWAP_MARK });
      return null;
    },
    run: ({ size, path }) => hostAction('console_swap', { host: h, action: 'add', path, size: Math.round(gib(size) * 1024) }, t('{path} added as swap', { path }), again),
  });
}

/// The disks with what is free on each, and the volumes of removable
/// drives: mount, unmount, eject.
function diskCard(v, snap, again) {
  const h = v.host;
  const disk = (action, device, done) => hostAction('console_disk', { host: h, action, device }, done, again);
  const buttons = (device, drive, mounted) => [
    mounted ? act('unplug', t('Unmount {device}', { device }), () => disk('unmount', device, t('{device} unmounted', { device })))
      : act('plug', t('Mount {device}', { device }), () => disk('mount', device, t('{device} mounted', { device }))),
    drive ? act('eject', t('Eject {drive}', { drive }), () => confirmSheet(t('Eject {drive}', { drive }), t('Eject'), () => disk('eject', drive, t('{drive} ejected', { drive })))) : null,
  ];
  const seen = new Set();
  const disks = (snap.disks || []).filter(d => {
    // Not the files a container has bound in (`/etc/hosts`) nor the
    // system's own mounts.
    if (/^\/(etc|dev|proc|sys|run|snap)(\/|$)/.test(d.mount) || seen.has(d.filesystem + d.mount)) return false;
    seen.add(d.filesystem + d.mount);
    return true;
  });
  const rows = disks.map(d => el('div.gauge',
    gline(d.mount, t('{free} free', { free: fmtBytes(d.total - d.used) }), ...(d.removable ? buttons(d.filesystem, d.drive, true) : [])),
    gbar(d.total ? d.used / d.total : 0),
    el('div.gline.sub', el('span.k', d.filesystem), el('span.v', ofTotal(d)))));
  for (const vol of snap.volumes || []) rows.push(el('div.gauge',
    gline(vol.label || vol.device, t('not mounted'), ...buttons(vol.device, vol.drive, false)),
    el('div.gline.sub', el('span.k', [vol.device, vol.fstype].filter(Boolean).join(' · ')), el('span.v', fmtBytes(vol.size)))));
  return rows.length ? card(t('Disks'), rows) : null;
}

const SIGNALS = [
  { name: 'TERM', title: () => t('Terminate (SIGTERM)'), what: () => t('Asks it to end, with the chance to clean up.'), destructive: true },
  { name: 'KILL', title: () => t('Kill (SIGKILL)'), what: () => t('Ends it at once, with no chance to save anything.'), destructive: true },
  { name: 'INT', title: () => t('Interrupt (SIGINT)'), what: () => t('What ⌃C does in its terminal.') },
  { name: 'HUP', title: () => t('Hang up (SIGHUP)'), what: () => t('What closing its terminal does; a daemon reads its configuration again.') },
  { name: 'STOP', title: () => t('Stop (SIGSTOP)'), what: () => t('Pauses it until SIGCONT; it cannot refuse.') },
  { name: 'CONT', title: () => t('Continue (SIGCONT)'), what: () => t('Goes on after a SIGSTOP.') }];

/// A process tapped: its command line to copy, or a signal to send.
function processMenu(h, p, command, again) {
  menuSheet([
    { title: t('Copy'), run: () => clipboardWrite(command).then(() => say(t('Copied'))).catch(() => {}) },
    ...SIGNALS.map(s => ({ title: s.title(), danger: s.destructive, run: () => confirmSheet(
      t('Send {signal} to {command} ({pid})?', { signal: 'SIG' + s.name, command: p.command || command, pid: p.pid }), t('Send'),
      () => hostAction('console_signal', { host: h, pid: p.pid, signal: s.name }, t('{signal} sent to {command} ({pid})', { signal: 'SIG' + s.name, command: p.command || command, pid: p.pid }), () => setTimeout(again, 500)),
      s.what()) })),
  ], `${p.pid} · ${command}`);
}

function processCard(v, r, again) {
  const h = v.host, snap = r.snap;
  const toggle = act(procTree ? 'list' : 'tree', procTree ? t('Processes') : t('Process tree'), () => {
    procTree = !procTree;
    try { localStorage.setItem('console-proc-tree', procTree ? '1' : '0'); } catch {}
    again();
  });
  const sort = key => {
    procSort = procSort.key === key ? { key, up: !procSort.up } : { key, up: key === 'user' || key === 'command' || key === 'pid' };
    try { localStorage.setItem('console-proc-sort', JSON.stringify(procSort)); } catch {}
    if (v.body && v.body.isConnected) drawStatus(v, v.body);
  };
  const th = (key, label, cls) => procTree ? el('th', { class: cls }, label)
    : el('th', { class: cls + (procSort.key === key ? ' sorted' : ''), onclick: () => sort(key) }, label, procSort.key === key ? el('span.dir', procSort.up ? ' ▲' : ' ▼') : null);
  const head = el('tr', th('pid', t('PID'), 'pid'), procTree ? null : th('user', t('User'), 'user'), th('cpu', t('CPU %'), 'num'), th('memory', t('Mem %'), 'num'), th('command', t('Cmd'), 'cmd'));
  const num = n => n == null ? '—' : n.toFixed(1);
  if (!procTree) {
    const { key, up } = procSort;
    const cmp = (a, b) => typeof a[key] === 'number' ? a[key] - b[key] : String(a[key]).localeCompare(String(b[key]));
    const list = [...(snap.processes || [])].sort((a, b) => (up ? 1 : -1) * cmp(a, b) || a.pid - b.pid);
    const rows = list.map(p => el('tr.proc', { onclick: () => processMenu(h, p, p.command, again) },
      el('td.num', String(p.pid)), el('td', p.user), el('td.num', num(p.cpu)), el('td.num', num(p.memory)), el('td.cmd', p.command)));
    return card(t('Processes'), [list.length ? el('table.procs', head, rows) : el('small', t('Reading…'))], toggle);
  }
  const tree = r.tree;
  let content;
  if (!tree) content = el('small', t('Reading…'));
  else if (tree.error) content = el('small.red', tree.error);
  else if (!tree.rows.length) content = el('small', t('Nothing found'));
  else {
    const users = new Map(tree.rows.map(p => [p.pid, p.user]));
    content = el('table.procs', head, tree.rows.map(p => {
      const args = p.args.startsWith('/') ? p.args.replace(/^\S*\//, '') : p.args;
      const other = users.has(p.ppid) && users.get(p.ppid) !== p.user;
      return el('tr.proc', { onclick: () => processMenu(h, p, p.args, again) },
        el('td.num', String(p.pid)), el('td.num', num(p.cpu)), el('td.num', num(p.memory)),
        el('td.cmd', el('span.indent', { style: `margin-left:${p.depth * 8}px` }, p.depth ? '└ ' : ''), other ? el('span.who', p.user + ' ') : null, args));
    }));
  }
  const title = tree && tree.kind === 'tmux' ? `${t('Process tree')} · tmux ${tree.name}` : t('Process tree');
  return card(title, [content], toggle);
}

// MARK: the Files panel

// The files of the host, a folder at a time: the one shown is kept per
// host for as long as the app runs, and is the Diff panel's folder when
// the page came from no tab.
const folders = new Map();

function filesPart(v, body) {
  const h = v.host;
  const source = { kind: 'host', host: h };
  const list = async path => {
    clear(body).append(el('div.empty', t('Reading…')));
    try {
      const r = await invoke('files_list', { source, path: path || null });
      folders.set(h, r.path);
      if (top() !== v || v.seg !== 'files') return;
      clear(body);
      body.append(el('div.crumbs', el('bdi', r.path)));
      const rows = [];
      if (r.path !== '/') {
        const up = r.path.replace(/\/[^/]+\/?$/, '') || '/';
        rows.push(row({ onclick: () => list(up) }, icon('arrowup'), main('..')));
      }
      for (const f of r.items) {
        rows.push(row({ onclick: () => f.isDir ? list(f.path) : openFrom(v, where => openPage(h, { file: f }, where)) },
          icon(f.isDir ? 'folder' : 'doc'), main(f.name), f.isDir ? chevron() : el('span.end', fmtBytes(f.size))));
      }
      body.append(el('div.list', rows));
      if (!r.items.length) body.append(el('div.empty', t('Empty folder')));
      body.append(el('div.sec', ''), el('div.list',
        row({ class: 'action', onclick: () => openFrom(v, where => openTab(h, { dir: r.path, ...where })) }, icon('terminal'), main(t('Shell here')))));
    } catch (e) {
      clear(body).append(el('div.empty', icon('warning'), String(e)));
    }
  };
  list(v.dir || folders.get(h));
  v.dir = null;
}

// MARK: the Sessions, Jobs and Containers panels

// The host's sessions: its tabs here, by group, the kept shells no tab
// shows, then its tmux and screen sessions, as the Console's Sessions
// panel lists them, each opened in a terminal; a row's own button
// renames or ends it.
function sessionsPart(v, body) {
  const h = v.host;
  const only = x => x === h;
  const again = d => openFrom(v, where => attach(d, where));
  const drawIt = () => {
    if (top() !== v || v.seg !== 'sessions' || !body.isConnected) return;
    const out = [...groupLists(only), ...(keptOn.has(h) ? shellLists([...keptOn.get(h)].sort((a, b) => b.at - a.at), t('Detached'), again) : detachedLists(only, again))];
    const l = lists.get(h);
    const snap = l && l.snap;
    if (!snap) out.push(el('div.empty', l && l.error ? l.error : t('Reading…')));
    else {
      if (snap.tmux != null) {
        out.push(el('div.sec', 'tmux'), el('div.list', ...snap.tmux.map(s => sessionRow(v, 'tmux', s)),
          row({ class: 'action', onclick: () => newSession(v, 'tmux') }, icon('plus'), main(t('New {kind} session', { kind: 'tmux' })))));
      }
      if (snap.screen != null) {
        out.push(el('div.sec', 'screen'), el('div.list', ...snap.screen.map(s => sessionRow(v, 'screen', s)),
          row({ class: 'action', onclick: () => newSession(v, 'screen') }, icon('plus'), main(t('New {kind} session', { kind: 'screen' })))));
      }
      if (snap.tmux == null && snap.screen == null && !out.length) out.push(el('div.empty', icon('terminal'), t('No sessions')));
    }
    clear(body).append(...out);
  };
  drawIt();
  readLists(h, true).then(drawIt);
  readKept(h).then(drawIt);
  every(10000, () => { readLists(h, true).then(drawIt); readKept(h).then(drawIt); });
}

const windows = n => n === 1 ? t('1 window') : t('{n} windows', { n });

function sessionRow(v, kind, s) {
  const h = v.host;
  const tmux = kind === 'tmux';
  const id = tmux ? s.name : s.id;
  const command = tmux ? `tmux attach-session -t ${quote('=' + s.name)}` : `screen -x ${quote(s.id)}`;
  const facts = tmux ? [windows(s.windows.length), s.attached ? t('{n} attached', { n: s.attached }) : null, s.path]
    : [s.attached ? t('attached') : t('detached'), s.path];
  const open = () => openFrom(v, where => { const x = openTab(h, { command, keep: null, title: s.name, ...where }); if (tmux) x.tmux = s.name; return x; });
  const again = () => readLists(h, true).then(() => { if (top() === v) draw(); });
  const more = rowButton('list', t('More'), () => menuSheet([
    { title: t('Rename'), run: () => formSheet({ title: t('Rename session'), fields: [{ name: 'name', label: t('Name'), value: s.name }], action: t('Rename'),
      check: ({ name }) => (name ? null : t('Name')),
      run: ({ name }) => invoke('console_rename', { host: h, kind, id, name }).then(again).catch(e => say(String(e), true)) }) },
    { title: t('End'), danger: true, run: () => confirmSheet(t('End the {kind} session “{name}”?', { kind, name: s.name }), t('End'),
      () => invoke('console_kill', { host: h, kind, id }).then(again).catch(e => say(String(e), true)), t('Everything running in it ends with it.')) },
  ], s.name));
  return row({ onclick: open }, dot(s.attached ? 'green' : ''), main(s.name, facts.filter(Boolean).join(' · ')), more);
}

/// A new tmux or screen session: its name (or none, and the tool numbers
/// it) and the directory it starts in, the folder the page shows files
/// in, or the tab's.
function newSession(v, kind) {
  const h = v.host;
  const dir = tabDir(fromTab(v)) || '';
  formSheet({
    title: t('New {kind} session', { kind }),
    fields: [{ name: 'name', label: t('Name'), placeholder: t('Optional') }, { name: 'dir', label: t('Directory'), value: dir, placeholder: t('Home') }],
    action: t('Open'),
    run: ({ name, dir: d }) => {
      const path = d === '~' || d.startsWith('~/') ? d.replace(/^~(\/)?(.*)$/, (m, s, rest) => '~' + (s ? '/' + quote(rest) : '')) : d ? quote(d) : '';
      const command = kind === 'tmux'
        ? ['tmux new-session', name ? `-s ${quote(name)}` : '', path ? `-c ${path}` : ''].filter(Boolean).join(' ')
        : [path ? `cd ${path} &&` : '', 'screen', name ? `-S ${quote(name)}` : ''].filter(Boolean).join(' ');
      openFrom(v, where => { const x = openTab(h, { command, keep: null, title: name || kind, ...where }); if (kind === 'tmux' && name) x.tmux = name; return x; });
      setTimeout(() => readLists(h, true), 1500);
    },
  });
}

function jobsPart(v, body) {
  const h = v.host;
  const drawIt = () => {
    if (top() !== v || v.seg !== 'jobs' || !body.isConnected) return;
    const l = lists.get(h), snap = l && l.snap;
    if (!snap) { clear(body).append(el('div.empty', t('Reading…'))); return; }
    const open = (command, title) => openFrom(v, where => openTab(h, { command, keep: null, title, ...where }));
    const rows = [];
    for (const j of snap.slurm || []) {
      const facts = ['Slurm', j.state, j.time !== '0:00' ? j.time : null, j.reason, j.partition].filter(Boolean).join(' · ');
      rows.push(j.state === 'RUNNING' ? row({ onclick: () => open(`srun --jobid=${quote(j.id)} --overlap --pty bash`, `${j.id} ${j.name}`) }, dot('green'), main(`${j.id} ${j.name}`, facts), chevron())
        : row({}, el('span.picon', icon('clock')), main(`${j.id} ${j.name}`, facts)));
    }
    for (const j of snap.pbs || []) {
      const facts = ['PBS', j.state, j.time, j.node, j.queue].filter(Boolean).join(' · ');
      rows.push(j.state === 'R' && j.node ? row({ onclick: () => open(`ssh -t ${quote(j.node)}`, `${j.id} ${j.name}`) }, dot('green'), main(`${j.id} ${j.name}`, facts), chevron())
        : row({}, el('span.picon', icon('clock')), main(`${j.id} ${j.name}`, facts)));
    }
    const starts = [];
    if (snap.slurm != null) starts.push(row({ class: 'action', onclick: () => open('srun --pty bash -l', t('interactive')) }, icon('plus'), main('srun --pty bash')));
    if (snap.pbs != null) starts.push(row({ class: 'action', onclick: () => open('qsub -I', t('interactive')) }, icon('plus'), main('qsub -I')));
    clear(body).append(rows.length ? el('div.list', rows) : el('div.empty', icon('clock'), t('No jobs')), el('div.sec', ''), el('div.list', starts));
  };
  drawIt();
  readLists(h, true).then(drawIt);
  every(15000, () => readLists(h, true).then(drawIt));
}

function containersPart(v, body) {
  const h = v.host;
  const drawIt = () => {
    if (top() !== v || v.seg !== 'containers' || !body.isConnected) return;
    const l = lists.get(h), snap = l && l.snap;
    if (!snap || !snap.docker) { clear(body).append(el('div.empty', t('Reading…'))); return; }
    const tool = snap.docker.tool;
    const shell = quote('command -v bash >/dev/null 2>&1 && exec bash || exec sh');
    const rows = snap.docker.list.map(c => row({ onclick: () => openFrom(v, where => openTab(h, { command: `${tool} exec -it ${quote(c.name)} sh -c ${shell}`, keep: null, title: c.name, ...where })) },
      el('span.picon', icon('box')), main(c.name, [c.image, c.status].filter(Boolean).join(' · ')), chevron()));
    clear(body).append(rows.length ? el('div.list', rows) : el('div.empty', icon('box'), t('No containers')));
  };
  drawIt();
  readLists(h, true).then(drawIt);
  every(15000, () => readLists(h, true).then(drawIt));
}

// MARK: the Ports panel

// The forwards through the host's master, and what listens on the host,
// each a forward away.
function portsPart(v, body) {
  const h = v.host;
  const drawIt = async () => {
    let fw = [];
    try { fw = await invoke('console_forwards', { host: h }); } catch (e) { clear(body).append(el('div.empty', icon('warning'), String(e))); return; }
    await readLists(h);
    if (top() !== v || v.seg !== 'ports' || !body.isConnected) return;
    clear(body);
    if (fw.length) {
      body.append(el('div.sec', t('Forwards')), el('div.list', fw.map(f => row({
        onclick: () => menuSheet([{ title: t('Stop'), danger: true, run: () => invoke('console_cancel_forward', { host: h, forward: f }).then(again).catch(err => say(String(err), true)) }]),
      }, icon(f.direction === 'local' ? 'arrowright' : 'arrowleft'), main(f.direction === 'local' ? `localhost:${f.local} → ${h}:${f.remote}` : `${h}:${f.remote} → localhost:${f.local}`)))));
    } else body.append(el('div.empty', icon('network'), t('No forwards')));
    body.append(el('div.sec', ''), el('div.list', row({ class: 'action', onclick: () => addForward(h, again) }, icon('plus'), main(t('Add forward')))));
    const l = lists.get(h);
    const listening = ((l && l.snap && l.snap.listeners) || []).filter(x => x.port !== 22 && x.process !== 'sshd' && !fw.some(f => f.remote === x.port));
    if (listening.length) {
      body.append(el('div.sec', t('Listening')), el('div.list', listening.map(x => row({
        onclick: () => invoke('console_forward', { host: h, direction: 'local', local: null, remote: x.port }).then(again).catch(e => say(String(e), true)),
      }, icon('plug'), main(String(x.port), [x.process, x.address].filter(Boolean).join(' · ')), el('span.end', t('Forward'))))));
    }
  };
  // The page may have been drawn again (the host's state changed) while
  // a sheet was open: then the page on screen is the one to read again.
  const again = () => (body.isConnected ? drawIt() : top() === v && draw());
  clear(body);
  drawIt();
}

function addForward(h, done) {
  sheet(close => {
    const local = el('input', { type: 'text', inputMode: 'numeric', placeholder: t('Port here') });
    const remote = el('input', { type: 'text', inputMode: 'numeric', placeholder: t('Port on {host}', { host: h }) });
    const err = el('div.error');
    const add = () => {
      const l = Number(local.value) || null, r = Number(remote.value) || null;
      if (!r) { err.textContent = t('Port on {host}', { host: h }); return; }
      invoke('console_forward', { host: h, direction: 'local', local: l, remote: r }).then(() => { close(); done(); }).catch(e => { err.textContent = String(e); });
    };
    setTimeout(() => remote.focus(), 80);
    return [el('h3', t('Add forward')), el('div', { style: 'display:flex;flex-direction:column;gap:8px;margin-top:12px' }, remote, local), err,
      el('div.two', el('button', { onclick: close }, t('Cancel')), el('button.primary', { onclick: add }, t('Add')))];
  });
}

// MARK: the Diff panel

// The git tree of the folder the tab the page came from is in (a shell's
// directory, a file's folder), or of the folder the Files panel shows:
// what changed, staged and not, and the commits; a row opens its diff in
// a tab.
let diffView = (() => { try { return localStorage.getItem('console-diff-view') === 'history' ? 'history' : 'changes'; } catch { return 'changes'; } })();
const diffs = new Map();   // `host\ndir` → {status} or {error}, {log}

const DIFF_CODE = () => ({ M: t('Modified'), A: t('Added'), D: t('Deleted'), R: t('Renamed'), C: t('Copied'), T: t('Type changed'), U: t('Conflict'), '?': t('Untracked') });

function diffPart(v, body) {
  const h = v.host;
  const f = fromTab(v);
  const dir = (f && f.host === h ? tabDir(f) : null) || folders.get(h) || null;
  const key = `${h}\n${dir || ''}`;
  const drawIt = () => {
    if (top() !== v || v.seg !== 'diff' || !body.isConnected) return;
    const d = diffs.get(key);
    clear(body);
    if (!dir) { body.append(el('div.empty', icon('gitcompare'), t('No directory'))); return; }
    if (!d) { body.append(el('div.empty', t('Reading…'))); return; }
    if (d.error) { body.append(el('div.crumbs', el('bdi', dir)), el('div.empty', icon('gitcompare'), t(d.error))); return; }
    const st = d.status;
    const n = st.staged.length + st.changes.length;
    body.append(el('div.dhead', icon('gitbranch'),
      el('b', st.branch || (st.head ? t('detached at {commit}', { commit: st.head }) : t('no commit yet'))),
      st.ahead ? el('span.v', `↑${st.ahead}`) : null, st.behind ? el('span.v', `↓${st.behind}`) : null,
      el('span.spacer'), el('span.v', st.root.split('/').filter(Boolean).pop() || '/')));
    body.append(el('div.seg.sub',
      el('button', { class: diffView === 'changes' ? 'on' : '', onclick: () => setView('changes') }, n ? `${t('Changes')} · ${n}` : t('Changes')),
      el('button', { class: diffView === 'history' ? 'on' : '', onclick: () => setView('history') }, t('History'))));
    const open = spec => openFrom(v, where => openPage(h, { spec }, where));
    if (diffView === 'changes') {
      if (!n) body.append(el('div.empty', t('No changes')));
      const change = (c, which) => {
        const i = c.path.lastIndexOf('/');
        const counts = c.added == null ? null : el('span.end.dcount', el('span.add', `+${c.added}`), ' ', el('span.del', `−${c.deleted}`));
        return row({ onclick: () => open({ root: st.root, path: c.path, which: c.code === '?' ? 'untracked' : which, title: c.path.split('/').pop() }) },
          el('span.dcode', { class: `c${c.code === '?' ? 'q' : c.code}`, title: DIFF_CODE()[c.code] || c.code }, c.code),
          main(c.path.slice(i + 1), i < 0 ? null : c.path.slice(0, i)), counts);
      };
      if (st.staged.length) body.append(el('div.sec', `${t('Staged')} · ${st.staged.length}`), el('div.list', st.staged.map(c => change(c, 'staged'))));
      if (st.changes.length) body.append(el('div.sec', `${t('Changes')} · ${st.changes.length}`), el('div.list', st.changes.map(c => change(c, 'unstaged'))));
      if (st.cut) body.append(el('div.note', t('Cut short')));
    } else if (!d.log) body.append(el('div.empty', t('Reading…')));
    else if (d.log.error) body.append(el('div.empty', t(d.log.error)));
    else if (!d.log.commits.length) body.append(el('div.empty', t('No commit yet')));
    else {
      body.append(el('div.list', d.log.commits.map(c => row({ onclick: () => open({ root: st.root, commit: c.hash, title: `${c.short} ${c.subject}` }) },
        main(c.subject, `${c.short} · ${c.author} · ${fmtFileDate(c.time, true)}`), chevron()))));
    }
  };
  const read = async () => {
    if (!dir) return drawIt();
    let next;
    try { next = { status: await invoke('git_status', { host: h, dir }) }; } catch (e) { next = { error: String(e) }; }
    const had = diffs.get(key);
    if (next.status && diffView === 'history') {
      try { next.log = { commits: await invoke('git_log', { host: h, root: next.status.root }) }; } catch (e) { next.log = { error: String(e) }; }
    } else if (had && had.log) next.log = had.log;
    if (JSON.stringify(next) !== JSON.stringify(had)) { diffs.set(key, next); drawIt(); }
  };
  const setView = w => {
    diffView = w;
    try { localStorage.setItem('console-diff-view', w); } catch {}
    drawIt();
    read();
  };
  drawIt();
  read();
  every(5000, read);
}

const PANELS = { status: statusPart, tasks: tasksPart, files: filesPart, sessions: sessionsPart, jobs: jobsPart, containers: containersPart, ports: portsPart, diff: diffPart };

// MARK: a host's form

function editView(v) {
  const s = currentState();
  const old = v.host || null;
  const hosts = ownHosts(s).map(h => h.alias).filter(h => h !== old);
  const f = name => asTyped(el('input', { name }));
  const alias = f('alias'), hostname = f('hostname'), user = f('user'), port = f('port');
  port.inputMode = 'numeric';
  port.placeholder = '22';
  hostname.placeholder = 'host.example.com';
  const key = el('select', el('option', { value: '' }, t('Default')));
  const jump = el('select', el('option', { value: '' }, t('None')), hosts.map(h => el('option', { value: h }, h)));
  const password = el('input', { type: 'password', autocomplete: 'off', placeholder: old && (s.secrets[old] || []).includes('password') ? t('Saved') : '' });
  const err = el('div.error');
  const line = (label, input) => el('div.field', el('label', t(label)), input);
  invoke('keys_list').then(keys => { for (const k of keys) key.append(el('option', { value: k.path }, k.name)); if (v.spec) key.value = v.spec.identityFile || ''; }).catch(() => {});
  const fill = spec => {
    v.spec = spec;
    alias.value = spec.alias; hostname.value = spec.hostname; user.value = spec.user; port.value = spec.port;
    jump.value = spec.proxyJump || '';
    key.value = spec.identityFile || '';
    if (spec.identityFile && key.value !== spec.identityFile) key.append(el('option', { value: spec.identityFile, selected: true }, spec.identityFile));
  };
  if (old) {
    alias.value = old;
    invoke('host_spec', { host: old }).then(spec => {
      if (spec) fill(spec);
      else err.textContent = t('Set elsewhere in the config');
    }).catch(e => { err.textContent = String(e); });
  }
  const save = async () => {
    err.textContent = '';
    const spec = { alias: alias.value.trim(), hostname: hostname.value.trim(), user: user.value.trim(), port: port.value.trim(), identityFile: key.value, proxyJump: jump.value };
    try {
      await invoke('host_save', { old, spec });
      // What was read of it was read of the host as it was.
      for (const m of [readings, lists]) { m.delete(old); m.delete(spec.alias); }
      if (password.value) await invoke('set_secret', { host: spec.alias, kind: 'password', value: password.value });
      stack.pop();
      if (top().kind === 'host' && top().host === old) top().host = spec.alias;
      draw();
    } catch (e) { err.textContent = String(e); }
  };
  return el('div.view',
    bar(backButton(), titled(old ? t('Edit host') : t('Add host')), el('button.tap', { onclick: save }, t('Save'))),
    el('div.scroll',
      el('div.sec', ''),
      el('div.list', line('Name', alias), line('Address', hostname), line('User', user), line('Port', port)),
      el('div.sec', ''),
      el('div.list', line('SSH key', key), line('Password', password), line('Jump host', jump)),
      err));
}

function importView() {
  const text = asTyped(el('textarea', { placeholder: 'Host web\n    HostName 10.0.0.3\n    User deploy' }));
  const err = el('div.error');
  const doIt = () => {
    if (!text.value.trim()) return;
    invoke('config_import', { text: text.value }).then(() => root('hosts')).catch(e => { err.textContent = String(e); });
  };
  return el('div.view',
    bar(backButton(), titled(t('Import ssh config')), el('button.tap', { onclick: doIt }, t('Import'))),
    el('div.scroll', el('div.sec', ''), text, err));
}

// MARK: settings and keys

function settingsView() {
  const s = currentState();
  const keep = el('input', { type: 'checkbox', checked: keepShells(), onchange: () => invoke('set_setting', { key: 'terminal.keepShells', value: keep.checked }) });
  const size = el('span.end', String(fontSize));
  const step = n => el('button', { onclick: () => { setFont(Math.max(8, Math.min(28, fontSize + n))); size.textContent = String(fontSize); } }, n > 0 ? '+' : '−');
  return el('div.view',
    bar(el('h1', t('Settings'))),
    el('div.scroll',
      el('div.sec', ''),
      el('div.list', row({ onclick: () => go({ kind: 'keys' }) }, icon('key'), main(t('SSH keys')), chevron())),
      el('div.sec', t('Terminal')),
      el('div.list',
        el('div.field', el('label', { style: 'flex:1;width:auto' }, t('Keep temporary sessions in tmux')), keep),
        el('div.field', el('label', { style: 'flex:1;width:auto' }, t('Font size')), step(-1), size, step(1))),
      el('div.sec', ''),
      el('div.list', row(main(t('Version')), el('span.end', s.version)))),
    tabbar('settings'));
}

function keysView() {
  const body = el('div.scroll');
  const drawIt = async () => {
    const keys = await invoke('keys_list').catch(() => []);
    clear(body);
    body.append(el('div.sec', ''));
    if (keys.length) body.append(el('div.list', keys.map(k => row({ onclick: () => keySheet(k, drawIt) }, icon('key'), main(k.name, k.public.split(' ')[0]), chevron()))));
    else body.append(el('div.empty', icon('key'), t('No keys')));
    body.append(el('div.sec', ''), el('div.list',
      row({ class: 'action', onclick: () => generate(keys, drawIt) }, icon('plus'), main(t('Generate key'))),
      row({ class: 'action', onclick: () => go({ kind: 'keyimport' }) }, icon('download'), main(t('Import key')))));
  };
  drawIt();
  return el('div.view', bar(backButton(), titled(t('SSH keys'))), body);
}

function generate(keys, done) {
  let name = 'id_ed25519';
  for (let n = 2; keys.some(k => k.name === name); n++) name = `id_ed25519_${n}`;
  invoke('key_generate', { name }).then(k => { done(); keySheet(k, done); }).catch(e => say(String(e), true));
}

function keySheet(k, done) {
  sheet(close => [
    el('h3', k.name),
    el('div.list', { style: 'margin-top:10px' }, el('div.pub', k.public)),
    el('div.two',
      el('button.destructive', { style: 'color:var(--red)', onclick: () => { close(); confirmSheet(t('Remove {name}?', { name: k.name }), t('Remove'), () => invoke('key_remove', { name: k.name }).then(done).catch(e => say(String(e), true))); } }, t('Remove')),
      el('button.primary', { onclick: () => { clipboardWrite(k.public).then(() => say(t('Copied'))).catch(() => {}); } }, t('Copy'))),
  ]);
}

function keyImportView() {
  const name = asTyped(el('input', { value: 'id_imported' }));
  const text = asTyped(el('textarea', { placeholder: '-----BEGIN OPENSSH PRIVATE KEY-----' }));
  const err = el('div.error');
  const doIt = () => invoke('key_import', { name: name.value.trim(), text: text.value }).then(back).catch(e => { err.textContent = String(e); });
  return el('div.view',
    bar(backButton(), titled(t('Import key')), el('button.tap', { onclick: doIt }, t('Import'))),
    el('div.scroll', el('div.sec', ''), el('div.list', el('div.field', el('label', t('Name')), name)), el('div.sec', ''), text, err));
}

const VIEWS = {
  activity: activityView, hosts: hostsView, settings: settingsView,
  tab: tabView, host: hostView, edit: editView, import: importView,
  keys: keysView, keyimport: keyImportView,
};

// MARK: the page

/// The page as tall as what the keyboard leaves of the screen, so the key
/// bar sits on the keyboard; a phone scrolls a page under its keyboard
/// otherwise.
function followKeyboard() {
  const vv = window.visualViewport;
  if (!vv) return;
  const apply = () => {
    document.body.style.setProperty('--vh', `${vv.height}px`);
    document.body.style.setProperty('--keys-bottom', vv.height < window.innerHeight - 80 ? '0px' : 'var(--bottom)');
    window.scrollTo(0, 0);
    const v = top();
    if (v.kind === 'tab') { const x = tabs.find(y => y.uid === v.uid); if (x && x.term) requestAnimationFrame(() => { fit(x); x.term.scrollToBottom(); }); }
  };
  vv.addEventListener('resize', apply);
  vv.addEventListener('scroll', () => window.scrollTo(0, 0));
  apply();
}

let pressed = false, pending = false;
function drawSoon() {
  if (pressed) { pending = true; return; }
  pending = false;
  draw();
}

async function init() {
  await startPage();
  me = await invoke('tasks_client').then(c => `${c}/phone`, () => null);
  // Every kept shell the app knew of when it last ran, the ones its tabs
  // were on too, is come back to from Detached.
  const kept = await invoke('kept_list').catch(() => []);
  detached = kept.filter(d => d && typeof d.host === 'string' && KEEP_NAME.test(d.name || ''));
  invoke('term_reset').catch(() => {});
  await listen('term-data', ({ id, data: d }) => { const x = tabs.find(y => y.term && y.id === id); if (x) data(x, d); else heldBack(id).data.push(d); });
  await listen('term-exit', ({ id, code }) => { const x = tabs.find(y => y.term && y.id === id); if (x) exited(x, code); else heldBack(id).exit = code; });
  let last = null;
  watchState(s => {
    drawPrompt(s);
    // A root or a host's page drawn again with what changed; a form or a
    // tab is left as the user has it, and so is a panel that reads by
    // itself.
    const v = top();
    const key = JSON.stringify([s.hosts, s.statuses, s.locked, s.resolved, s.settings && s.settings.terminal]);
    if (key === last) return;
    last = key;
    if (['activity', 'hosts', 'settings'].includes(v.kind) || (v.kind === 'host' && ['status', 'sessions', 'ports'].includes(v.seg))) drawSoon();
    else if (v.kind === 'tab') termHead();
  });
  // A page drawn again under a finger loses the tap: what changes while
  // one is down is drawn once it has let go and its click has come.
  document.addEventListener('pointerdown', () => { pressed = true; }, true);
  for (const ev of ['pointerup', 'pointercancel']) document.addEventListener(ev, () => {
    pressed = false;
    if (pending) setTimeout(() => { if (pending && !pressed) drawSoon(); }, 400);
  }, true);
  // Back from the background: the tab on screen whose connection the
  // phone cut goes back to its shell.
  document.addEventListener('visibilitychange', () => {
    invoke('term_hold', { held: !document.hidden }).catch(() => {});
    if (document.hidden) return;
    const v = top();
    const x = v.kind === 'tab' && tabs.find(y => y.uid === v.uid);
    if (x && x.lost) connect(x);
  });
  followKeyboard();
  draw();
  pageReady();
  // A probe of a test (SHELLDER_PROBE) reaches the page's own state.
  window.__phone = { readTasks, openTask, tabs, groups, stack, go, draw, openTab, openPage, showTab, closeTab };
}
init();
