// The menu bar item's panel: the tabs of every Console window as the
// Activity panel lists them, the ones at rest as a number, and the
// hosts that are switched on with their switches. A row brings its tab
// up and puts the panel away; so does Esc.
import { invoke, listen, startPage, pageReady, watchState, currentState, t, el, clear, icon, hostColor, statusSummary, failed, LOCAL } from './shellder.js';
import { grouped, ageOf } from './activity.js';

const box = document.getElementById('panel');
const ICON = { waiting: 'bell', working: 'spinner', failed: 'xcircle', done: 'circlecheck', lost: 'unplug' };
const names = () => ({ waiting: t('Waiting'), working: t('Running'), ended: t('Ended'), lost: t('Connection lost') });
let items = [];
let at = 0;          // the row the arrows are on
let rows = [];       // what Return does, row by row
let fitted = 0;

const away = () => invoke('tray_panel_hide').catch(() => {});
const detached = () => {
  try { const l = JSON.parse(localStorage.getItem('kept-detached')); return Array.isArray(l) ? l.length : 0; } catch { return 0; }
};

function tabRow(i, marked) {
  const where = [i.host === LOCAL ? t('Local') : i.host, i.place].filter(Boolean).join(' · ');
  const age = ageOf(i.since, Date.now());
  const moving = i.state === 'working' && i.progress !== null && i.progress !== undefined;
  return el('div.arow', { class: i.state + (marked ? ' at' : ''), onclick: () => go(i) },
    icon(ICON[i.state]),
    el('div.what',
      el('div.title', i.title),
      el('div.where', where),
      i.message ? el('div.msg', i.message) : null,
      moving ? el('div.bar', el('div', { style: `width:${i.progress}%` })) : null),
    !i.since ? null : el('span.age', moving ? `${i.progress}% · ${age}` : i.state === 'working' || i.state === 'waiting' ? age : t('{time} ago', { time: age })));
}

function go(i) {
  invoke('activity_go', { target: i.window, tab: i.tab }).catch(() => {});
  away();
}

function hostRow(s, h, marked) {
  const alias = h.alias, st = s.statuses[alias], locked = s.locked.includes(alias), on = s.enabled.includes(alias);
  const color = hostColor(st, locked);
  const sub = failed(st) ? `${t('Failed')}: ${st.lastError}` : statusSummary(st);
  return el('div.arow.hrow', { class: marked ? 'at' : '', onclick: () => openHost(alias) },
    el('span.dot', { class: color }),
    el('div.what', el('div.title', alias), el('div.where', { class: color === 'red' ? 'bad' : '', title: sub }, sub)),
    el('label.switch', { onclick: e => e.stopPropagation() },
      el('input', { type: 'checkbox', checked: on, onchange: e => invoke('set_enabled', { host: alias, on: e.target.checked }) }),
      el('span.knob', { class: on ? (color === 'off' ? 'yellow' : color) : '' })));
}

function openHost(alias) {
  invoke('open_window', { which: 'console', host: alias }).catch(() => {});
  away();
}

/// The hosts worth a row: switched on, up, under way or failed.
const shownHosts = s => s.hosts.filter(h => s.enabled.includes(h.alias) || (s.statuses[h.alias] && (s.statuses[h.alias].state.kind !== 'off' || failed(s.statuses[h.alias]))));

function draw() {
  const s = currentState();
  if (!s) return;
  const groups = grouped(items).filter(g => names()[g.state]);
  const idle = items.filter(i => i.state === 'idle').length, gone = detached();
  const hosts = shownHosts(s);
  rows = [];
  const list = el('div.list');
  for (const g of groups) {
    list.append(el('div.asect', el('span', names()[g.state]), el('span.n', String(g.items.length))));
    for (const i of g.items) { list.append(tabRow(i, rows.length === at)); rows.push(() => go(i)); }
  }
  if (!groups.length) list.append(el('div.anone', t('No activity')));
  if (hosts.length) {
    list.append(el('div.asect', el('span', t('Hosts')), el('span.n', String(hosts.length))));
    for (const h of hosts) { list.append(hostRow(s, h, rows.length === at)); rows.push(() => openHost(h.alias)); }
  }
  const rest = [gone ? `${t('Detached')} ${gone}` : null, idle ? `${t('Idle')} ${idle}` : null].filter(Boolean).join(' · ');
  const foot = el('div.tfoot', el('span.rest', rest),
    el('button.link', { onclick: () => { invoke('open_window', { which: 'home' }).catch(() => {}); away(); } }, t('Open Shellder')));
  at = Math.min(at, Math.max(0, rows.length - 1));
  // Drawn again every second for the ages: where it was scrolled to.
  const old = box.querySelector('.list'), scrolled = old ? old.scrollTop : 0;
  clear(box).append(list, foot);
  list.scrollTop = scrolled;
  // As tall as what it lists, the app keeping it under its tallest.
  // (The list fills the window, so its own height says nothing: its
  // rows' do, with its padding.)
  const last = list.lastElementChild;
  const h = Math.ceil((last ? last.offsetTop + last.offsetHeight - list.offsetTop : 0) + 8 + foot.offsetHeight);
  if (h !== fitted) { fitted = h; invoke('tray_panel_fit', { height: h }).catch(() => {}); }
}

addEventListener('keydown', e => {
  if (e.key === 'Escape') { e.preventDefault(); away(); }
  else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (rows.length) { at = (at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length; draw(); const m = box.querySelector('.arow.at'); if (m) m.scrollIntoView({ block: 'nearest' }); } }
  else if (e.key === 'Enter' && rows[at]) { e.preventDefault(); rows[at](); }
});
// Opened again: from the top.
addEventListener('focus', () => { at = 0; draw(); });
addEventListener('storage', draw);

(async () => {
  await startPage();
  watchState(draw);
  await listen('activity', l => { items = l || []; draw(); });
  items = await invoke('activity_list').catch(() => []) || [];
  draw();
  setInterval(draw, 1000);
  pageReady();
})();
