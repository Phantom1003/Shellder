// Glue every page shares: the bridge to the app, translations, and a few
// helpers for building the DOM.

import { ICONS } from './icons.js';

const tauri = window.__TAURI__;
/// A call of the app's. One about a host reached through another machine
/// that this one has not asked about yet waits for that (`hopReady`).
export function invoke(cmd, args) {
  const h = args && (args.host || (args.source && args.source.host));
  return typeof h === 'string' && h.includes(HOP) && isHop(h) && !(state && state.resolved[h]) && !cmd.startsWith('hop_') && cmd !== 'term_open'
    ? hopReady(h).then(() => tauri.core.invoke(cmd, args)) : tauri.core.invoke(cmd, args);
}
/// A host reached through another machine, ready for what opens on it:
/// that machine asked about it and a login there (`Model::reach`). Those
/// that ask meanwhile are answered together.
const readying = new Map();
export function hopReady(h) {
  if (!isHop(h)) return Promise.resolve();
  if (!readying.has(h)) readying.set(h, tauri.core.invoke('hop_ready', { host: h }).finally(() => readying.delete(h)));
  return readying.get(h);
}
/// The display's own pixel ratio, read before a page changes what
/// `window.devicePixelRatio` says (the Console does, for its terminals).
export const REAL_DPR = window.devicePixelRatio || 1;
const ratioGetter = (Object.getOwnPropertyDescriptor(window, 'devicePixelRatio') || Object.getOwnPropertyDescriptor(Object.getPrototypeOf(window), 'devicePixelRatio') || {}).get;
/// The same, read now: the window may have gone to another display.
export const realDpr = () => (ratioGetter ? ratioGetter.call(window) : REAL_DPR) || 1;

/// Where in the page a native drag-drop event is. Tauri calls its
/// position physical, but wry gives it as AppKit's `draggingLocation`
/// (and GTK's widget coordinates on Linux): points, which are the page's
/// CSS pixels. Divided by the pixel ratio, as it was, every drop on a
/// Retina screen landed at half the pointer's distance from the corner.
export const dropPoint = position => ({ x: position.x, y: position.y });
export const listen = (name, fn) => tauri.event.listen(name, e => fn(e.payload));
/// The clipboard, through the app rather than the web view's
/// `navigator.clipboard`: WebKit reads it only after a Paste button of
/// its own has been clicked (a second "Paste" under the menu's), and
/// writes it only during a click or a key, so a copy that comes later
/// (tmux's, by OSC 52, once the host has answered) was refused.
export const clipboardWrite = text => invoke('plugin:clipboard-manager|write_text', { text });
export const clipboardRead = () => invoke('plugin:clipboard-manager|read_text');

// MARK: scroll bars

// Every area that scrolls gets scroll bars of the page's own: a thumb
// drawn over its right edge for up and down, over its bottom edge for
// sideways (`.thumb`, `.thumb.x`, position: fixed), while it scrolls
// that way and, a moment after the last step, faded out frame by frame.
// The WebKit scroll bar is given no width (app.css), so that no list keeps
// room for one: a styled WebKit bar is a classic one that takes its width
// out of the area, and the system's bars are classic too wherever the
// system shows scroll bars always (a mouse connected). The terminals have
// xterm's own overlay bar, and the Console's tab row keeps a styled bar
// of its own (a line over the terminal's top), whose thumb takes the
// same --thumb-alpha on its area: an area with a styled bar gets no
// thumb of the page's that way.
//
// The thumb is held as a system bar is. The pointer in an area's right
// edge, or its bottom one where it scrolls sideways (`THUMB_EDGE`),
// brings it out, wider (`.hot`), for as long as it stays there; a press
// there drags it, one beside it first jumps it to the pointer, and the
// click that follows the press is swallowed. The thumb itself lets the
// pointer through: the edge is found from the element under the pointer
// and its ancestors, so the wheel there still scrolls the area and what
// lies over it (a column's handle, a popup) keeps its clicks. A thumb
// drawn only while the area scrolled, and never under the pointer, could
// not be taken at all, and an area that scrolled sideways with no bar
// could be moved by a trackpad or ⇧ and the wheel only.
//
// An area that begins under the strip that moves the window (`.titlebar`,
// the main and the settings windows on macOS) has its track begin under
// the strip: a press on the strip is the strip's, and a short thumb at
// the top lay under it whole.
//
// An area in a frame (a web page's preview: the frame's document, which
// this page can read but hears nothing of, no scroll and no pointer)
// has its bars here too: whoever draws the frame says when it moved
// (`barMoved`) and lays an element over each edge that stands for the
// bar there (`barEdge`), since the pointer over the frame itself is the
// frame's. Its thumbs lie over the frame, where the frame is.
const thumbs = new WeakMap();   // area → { x, y: a thumb's { el, held, timer, frame }, left, top: where it was scrolled to, styled }
const THUMB_EDGE = 12;
const areaOf = area => {
  let t = thumbs.get(area);
  if (!t) thumbs.set(area, t = { x: null, y: null, left: area.scrollLeft, top: area.scrollTop, styled: null });
  return t;
};
const thumbOf = (area, axis) => { const t = areaOf(area); return t[axis] || (t[axis] = { el: null, held: false, timer: 0, frame: 0 }); };
/// The frame an area of another document is shown in, null for one of this page's.
const frameOf = area => area.ownerDocument !== document && area.ownerDocument.defaultView ? area.ownerDocument.defaultView.frameElement : null;
const rectOf = area => area === document.documentElement ? { left: 0, top: 0, right: innerWidth, bottom: innerHeight, width: innerWidth, height: innerHeight } : (frameOf(area) || area).getBoundingClientRect();
/// Whether `area` is still on the page: a frame's, while its frame is.
const alive = area => area.ownerDocument === document ? area.isConnected : !!(frameOf(area) && frameOf(area).isConnected);
const scrollsOn = (area, axis) => axis === 'x' ? area.scrollWidth > area.clientWidth + 1 : area.scrollHeight > area.clientHeight + 1;
/// Whether `area` has a styled bar of its own for sideways (the tab row).
const styledBar = area => {
  const t = areaOf(area);
  if (t.styled === null) t.styled = parseFloat(getComputedStyle(area, '::-webkit-scrollbar').height) > 0;
  return t.styled;
};

/// How much of the top of an area at `r` the strip that moves the window
/// takes: what a press at the top of its right edge would land on.
function stripOver(r) {
  const strip = document.querySelector('.titlebar');
  if (!strip || document.elementFromPoint(r.right - THUMB_EDGE / 2, r.top + 1) !== strip) return 0;
  return Math.max(0, Math.min(strip.getBoundingClientRect().bottom, r.bottom) - r.top);
}

/// Where the thumb of `area` is along `axis` (client coordinates): where
/// its track starts, where it is and its size, how far it travels along
/// the track, and how far the area scrolls. Where both bars are, the
/// corner is the upright one's.
function thumbBox(area, axis) {
  const r = rectOf(area);
  const x = axis === 'x';
  const from = x ? r.left + 2 : r.top + 2 + stripOver(r);
  const track = Math.max(0, (x ? r.right - (scrollsOn(area, 'y') ? THUMB_EDGE : 2) : r.bottom - 2) - from);
  const size = Math.min(track, Math.max(18, track * (x ? area.clientWidth / area.scrollWidth : area.clientHeight / area.scrollHeight)));
  const room = Math.max(1, x ? area.scrollWidth - area.clientWidth : area.scrollHeight - area.clientHeight);
  return { r, from, size, travel: track - size, room, at: from + (track - size) * Math.min(1, Math.max(0, (x ? area.scrollLeft : area.scrollTop) / room)) };
}

/// The layer (z-index) the thumb of `area` is drawn in: the page's, under
/// what comes over the page (a popup, a dialog), or that of the popup or
/// dialog the area is in, where the thumb, put on the page after it, is
/// over it.
const THUMB_LAYER = 39;
function layerOf(area) {
  let layer = 0;
  for (let n = frameOf(area) || area; n && n !== document.body; n = n.parentElement) {
    const style = getComputedStyle(n);
    if (style.position !== 'static' && style.zIndex !== 'auto') layer = Number(style.zIndex);
  }
  return Math.max(THUMB_LAYER, layer);
}

/// The thumb of `area` along `axis` shown where it is now, faded out a
/// moment later unless the pointer holds it. An area with a styled bar
/// for sideways (the tab row) has that bar's thumb take --thumb-alpha
/// from it instead.
function showThumb(area, axis = 'y') {
  const t = thumbOf(area, axis);
  const own = axis === 'x' && styledBar(area);
  if (!own) {
    if (!t.el) {
      t.el = document.createElement('div');
      t.el.className = axis === 'x' ? 'thumb x' : 'thumb';
      // In the colour its area names (a preview's own light or dark, a
      // web page's grey): the thumb is no child of the area.
      const from = getComputedStyle(frameOf(area) || area);
      for (const name of ['--thumb-rgb', '--thumb-a']) { const v = from.getPropertyValue(name); if (v) t.el.style.setProperty(name, v); }
      t.el.style.zIndex = layerOf(area);
      document.body.append(t.el);
    }
    const b = thumbBox(area, axis);
    if (axis === 'x') Object.assign(t.el.style, { left: `${b.at}px`, top: `${b.r.bottom - 3}px`, width: `${b.size}px` });
    else Object.assign(t.el.style, { top: `${b.at}px`, left: `${b.r.right - 3}px`, height: `${b.size}px` });
    t.el.classList.toggle('hot', t.held);
  }
  const target = own ? area : t.el;
  clearTimeout(t.timer);
  cancelAnimationFrame(t.frame);
  target.style.setProperty('--thumb-alpha', '1');
  if (t.held || t.steady) return;
  t.timer = setTimeout(() => {
    const start = performance.now();
    const step = now => {
      const k = Math.min(1, (now - start) / 400);
      if (k < 1) {
        target.style.setProperty('--thumb-alpha', String((1 - k) * (1 - k)));
        t.frame = requestAnimationFrame(step);
      } else {
        target.style.removeProperty('--thumb-alpha');
        if (t.el) { t.el.remove(); t.el = null; }
      }
    };
    t.frame = requestAnimationFrame(step);
  }, 800);
}

/// The upright thumb of `area` kept in sight, not only while it scrolls:
/// for a list in a popup, cut at the popup's height with nothing else to
/// say there is more below. Called again when the list changed (the
/// thumb is placed and sized anew, and goes when the list no longer
/// scrolls); with `on` false when the area leaves the page, which takes
/// the thumb away. The area has the class `scrolls` while it does, for
/// its rows to keep clear of the bar's edge.
export function steadyThumb(area, on = true) {
  const t = thumbOf(area, 'y');
  const scrolls = on && area.isConnected && scrollsOn(area, 'y');
  area.classList.toggle('scrolls', scrolls);
  t.steady = scrolls;
  if (scrolls) { showThumb(area, 'y'); return; }
  clearTimeout(t.timer);
  cancelAnimationFrame(t.frame);
  if (t.el) { t.el.remove(); t.el = null; }
}

// The bar of the way the area moved; of the first scroll heard of an
// area nothing says which way it went, and it is the upright one's
// where there is one.
document.addEventListener('scroll', e => {
  const area = e.target === document ? document.documentElement : e.target;
  if (!(area instanceof Element) || area.closest('.xterm')) return;
  const t = areaOf(area);
  const dx = area.scrollLeft !== t.left, dy = area.scrollTop !== t.top;
  t.left = area.scrollLeft;
  t.top = area.scrollTop;
  const up = scrollsOn(area, 'y');
  if (up && (dy || !dx)) showThumb(area, 'y');
  if (scrollsOn(area, 'x') && (dx || (!dy && !up))) showThumb(area, 'x');
}, true);

const edges = new WeakMap();   // an element laid over an edge of an area in a frame → { axis, area() }

/// `edge` stands for the bar of an area the pointer never gets to: laid
/// over the right edge (`axis` 'y') or the bottom one ('x') of a frame,
/// the pointer on it holds the bar of `area()`, the frame's scrolling
/// element as it is now (null: none), and a press there drags it.
export function barEdge(edge, axis, area) { edges.set(edge, { axis, area }); }

/// `area`, of which no scroll is heard here, scrolled along `axis`: its
/// thumb is shown as for a scroll of this page's.
export function barMoved(area, axis) {
  const t = areaOf(area);
  t.left = area.scrollLeft;
  t.top = area.scrollTop;
  if (scrollsOn(area, axis)) showThumb(area, axis);
}

/// The bar at the pointer, { area, axis }: of the nearest of the element
/// under it and its ancestors that scrolls and has the pointer in its
/// right edge (up and down) or its bottom one (sideways, where the area
/// has no styled bar of its own), or the one an element over a frame's
/// edge stands for. A terminal has its own bar.
function barAt(e) {
  for (let n = e.target instanceof Element ? e.target : null; n; n = n.parentElement) {
    if (n.classList.contains('xterm')) return null;
    const edge = edges.get(n);
    if (edge) {
      const area = edge.area();
      return area && scrollsOn(area, edge.axis) ? { area, axis: edge.axis } : null;
    }
    const up = scrollsOn(n, 'y'), across = scrollsOn(n, 'x');
    if (!up && !across) continue;
    const r = n.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX >= r.right || e.clientY < r.top || e.clientY >= r.bottom) continue;
    const onRight = up && e.clientX >= r.right - THUMB_EDGE, onBottom = across && e.clientY >= r.bottom - THUMB_EDGE;
    if (!onRight && !onBottom) continue;
    const style = getComputedStyle(n);
    const scrolling = o => o === 'auto' || o === 'scroll';
    if (onRight && scrolling(style.overflowY)) return { area: n, axis: 'y' };
    if (onBottom && scrolling(style.overflowX) && !styledBar(n)) return { area: n, axis: 'x' };
  }
  return null;
}

let barHeld = null;   // the bar the pointer is on: { area, axis }
let barDrag = null;   // a press on that bar: { area, axis, offset }, the pointer `offset` past the thumb's start
let barClick = false; // the rest of that press (its mouseup, click, dblclick), swallowed

/// The bar `bar` held (null: none), the one held before let go.
function holdBar(bar) {
  if (bar && barHeld && bar.area === barHeld.area && bar.axis === barHeld.axis) { showThumb(bar.area, bar.axis); return; }
  if (!bar && !barHeld) return;
  const was = barHeld;
  barHeld = bar;
  document.documentElement.classList.toggle('on-thumb', !!bar);
  const t = was && areaOf(was.area)[was.axis];
  if (t) {
    t.held = false;
    if (alive(was.area)) showThumb(was.area, was.axis);
    else { clearTimeout(t.timer); cancelAnimationFrame(t.frame); if (t.el) { t.el.remove(); t.el = null; } }
  }
  if (bar) { thumbOf(bar.area, bar.axis).held = true; showThumb(bar.area, bar.axis); }
}

const along = (e, axis) => axis === 'x' ? e.clientX : e.clientY;

function dragBar(e) {
  const { area, axis, offset } = barDrag;
  const b = thumbBox(area, axis);
  if (b.travel <= 0) return;
  const to = (along(e, axis) - offset - b.from) / b.travel * b.room;
  if (axis === 'x') area.scrollLeft = to; else area.scrollTop = to;
}

function endBarDrag(e) {
  if (!barDrag) return false;
  barDrag = null;
  barClick = true;
  setTimeout(() => { barClick = false; });
  holdBar(e ? barAt(e) : null);
  return true;
}

window.addEventListener('pointermove', e => {
  if (barDrag) { e.stopPropagation(); dragBar(e); return; }
  holdBar(e.buttons ? null : barAt(e));
}, { capture: true, passive: true });
window.addEventListener('pointerdown', e => {
  if (e.button !== 0 || e.ctrlKey) return;
  const bar = barAt(e);
  if (!bar) return;
  e.preventDefault();
  e.stopPropagation();
  // A drag from a frame's edge goes over the frame, which would have the
  // pointer from there on.
  if (edges.has(e.target)) { try { e.target.setPointerCapture(e.pointerId); } catch {} }
  holdBar(bar);
  const b = thumbBox(bar.area, bar.axis);
  const p = along(e, bar.axis);
  const on = p >= b.at && p < b.at + b.size;
  barDrag = { ...bar, offset: on ? p - b.at : b.size / 2 };
  if (!on) dragBar(e);
}, true);
window.addEventListener('pointerup', e => { if (endBarDrag(e)) e.stopPropagation(); }, true);
window.addEventListener('pointercancel', () => endBarDrag(null), true);
window.addEventListener('blur', () => { endBarDrag(null); holdBar(null); });
// The pointer gone from the window, or into a frame, where nothing more is heard of it.
document.addEventListener('pointerout', e => { if ((!e.relatedTarget || e.relatedTarget.localName === 'iframe') && !barDrag) holdBar(null); }, true);
// The mouse events of a press on a bar, which WebKit may send after a
// pointerdown that was cancelled: no selection begun, no row picked.
for (const type of ['mousedown', 'mousemove', 'mouseup', 'click', 'dblclick']) {
  window.addEventListener(type, e => { if (barDrag || barClick) { e.preventDefault(); e.stopPropagation(); } }, true);
}

// A drag begun in this page (a line between groups, a column's edge, a
// selection) that comes over a web page's frame would lose the pointer
// to it: no move, and no button let go, so the drag went on with no
// button down. While a button is down here the frames take no pointer
// (app.css, `pressing`). A release never heard (the system's menu took
// it, or it was outside the window) is made up for by the next move.
const pressing = on => document.documentElement.classList.toggle('pressing', on);
window.addEventListener('pointerdown', () => pressing(true), true);
for (const type of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(type, e => { if (type !== 'blur' || e.target === window) pressing(false); }, true);
window.addEventListener('pointermove', e => { if (!e.buttons) pressing(false); }, { capture: true, passive: true });

/// Wheel scrolling of `area` by hand: each turn of the wheel moves the
/// area `factor` of what the system would, and the move is eased over a
/// few frames rather than jumped, so a mouse wheel's notches do not throw
/// a long list about. A trackpad's gestures come as many small deltas,
/// which the easing follows closely. ⌘ and the wheel is left alone (a
/// zoom), as is a mostly sideways turn.
export function smoothWheel(area, factor = 0.6) {
  let target = null;
  let frame = 0;
  const step = () => {
    const diff = target - area.scrollTop;
    if (Math.abs(diff) < 0.5) { area.scrollTop = target; target = null; frame = 0; return; }
    area.scrollTop += diff * 0.22;
    frame = requestAnimationFrame(step);
  };
  area.addEventListener('wheel', e => {
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * area.clientHeight : e.deltaY;
    if (!dy) return;
    e.preventDefault();
    if (target === null) target = area.scrollTop;
    target = Math.max(0, Math.min(area.scrollHeight - area.clientHeight, target + dy * factor));
    if (!frame) frame = requestAnimationFrame(step);
  }, { passive: false });
}

/// A column whose width the user sets by dragging its right edge, kept on
/// this machine under `key`; `min` and `max` are the widths allowed.
/// `collapse(folded)`, when given, is told when the drag goes well under
/// `min` (the column folds away, as an editor's side bar does) and when
/// it comes back out; `collapsed()` says whether it is folded now.
/// A column's width dragged by a handle on its right edge, or its left
/// one (`edge`), kept under `key`; `collapse` folds it away when it is
/// dragged well under `min`.
export function resizableWidth(column, key, min, max, { collapse = null, collapsed = () => false, edge = 'right' } = {}) {
  try { const saved = Number(localStorage.getItem(key)); if (saved) column.style.width = `${Math.min(max, Math.max(min, saved))}px`; } catch {}
  const handle = el('div.col-handle', { class: edge === 'left' ? 'left' : '', title: t('Drag to set the width') });
  handle.onmousedown = e => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    let folded = collapsed();
    const startW = folded ? min : column.getBoundingClientRect().width;
    let width = startW;
    handle.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    const move = ev => {
      const w = startW + (edge === 'left' ? startX - ev.clientX : ev.clientX - startX);
      if (collapse) {
        if (w < min - 60) { if (!folded) { folded = true; collapse(true); } return; }
        if (folded) { folded = false; collapse(false); }
      }
      width = Math.min(max, Math.max(min, w));
      column.style.width = `${width}px`;
    };
    const up = () => {
      document.removeEventListener('mousemove', move); document.removeEventListener('mouseup', up);
      handle.classList.remove('dragging');
      document.body.style.cursor = '';
      if (!folded) { try { localStorage.setItem(key, String(Math.round(width))); } catch {} }
    };
    document.addEventListener('mousemove', move); document.addEventListener('mouseup', up);
  };
  column.append(handle);
}

// MARK: translations

let strings = {};
let language = 'en';

/// Load the language chosen in Settings. The keys are the English text;
/// what a translation lacks falls back to it.
export async function loadLanguage(lang) {
  language = lang || 'en';
  document.documentElement.lang = language;
  if (language === 'en') { strings = {}; return; }
  try {
    const r = await fetch(`lang/${language}.json`);
    strings = r.ok ? await r.json() : {};
  } catch { strings = {}; }
}

export function currentLanguage() { return language; }

/// t("Waiting for jump host {j}", {j: "gw"})
export function t(key, vars) {
  let s = strings[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

/// The name this machine goes by where a host's would (the app's
/// `ssh::LOCAL`: a Console window switched to it reads this machine and
/// opens its shells here), and how it reads in a sentence.
export const LOCAL = 'this machine';

/// A host as the Files model's events name it (files.rs's `event_key`):
/// letters, digits and `-` as they are, every other byte, `_` included,
/// as `_` and two hex digits, so that `db.prod` and `db_prod` do not
/// hear each other's trees.
export const hostKey = h => 'files-' + [...new TextEncoder().encode(h)]
  .map(b => (b >= 48 && b <= 57) || (b >= 65 && b <= 90) || (b >= 97 && b <= 122) || b === 45 ? String.fromCharCode(b) : '_' + b.toString(16).padStart(2, '0')).join('');
/// (A host reached through another is named after both, `core::hops`.)
export const hostName = h => h === LOCAL ? t('this machine') : h.split(HOP).join(' › ');
const HOP = '~';
/// The hosts of this machine's ssh config, the ones reached through
/// another machine (`via`) left out: they are that machine's.
export const ownHosts = s => s && s.hosts ? s.hosts.filter(h => !h.via) : [];
/// The machine of this one's config a host is reached through, itself
/// for a host of its own.
export const rootOf = h => { const s = currentState(); return h === LOCAL || !h.includes(HOP) || (s && s.hosts.some(o => o.alias === h && !o.via)) ? h : h.split(HOP)[0]; };
export const isHop = h => rootOf(h) !== h;

// MARK: DOM

/// el('div.card', {title: 'x', onclick: f}, child, 'text', ...)
export function el(spec, attrs, ...children) {
  if (attrs && (attrs instanceof Node || typeof attrs !== 'object' || Array.isArray(attrs))) { children.unshift(attrs); attrs = {}; }
  const [tag, ...classes] = spec.split('.');
  const e = document.createElement(tag || 'div');
  if (classes.length) e.className = classes.join(' ');
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'class') e.className += ' ' + v;
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (k === 'style') e.style.cssText = v;
    else if (k in e && k !== 'list') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  append(e, children);
  return e;
}

export function append(parent, children) {
  for (const c of children.flat(Infinity)) {
    if (c === null || c === undefined || c === false) continue;
    parent.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return parent;
}

export function clear(e) { while (e.firstChild) e.removeChild(e.firstChild); return e; }

// MARK: icons (Lucide, see scripts/icons.py; drawn in the text colour)

export function icon(name, cls) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'icon' + (cls ? ' ' + cls : ''));
  svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = ICONS[name] || ICONS.question;
  return svg;
}

// MARK: formatting

/// Bytes for people: decimal units (1 GB = 10⁹ bytes, what files, disks
/// and traffic are counted in, as Finder and the vendors do), or with
/// `binary` the 1024-based ones, labelled as such (1 GiB = 2³⁰ bytes:
/// memory, swap and a GPU's memory, as the kernel and the system's own
/// tools count them, so that 4 GiB of swap reads as 4.0 GiB, not 4.3 GB).
export function fmtBytes(n, binary = false) {
  if (n === null || n === undefined) return '';
  const units = binary ? ['B', 'KiB', 'MiB', 'GiB', 'TiB'] : ['B', 'KB', 'MB', 'GB', 'TB'];
  const step = binary ? 1024 : 1000;
  let i = 0, v = Number(n);
  while (v >= step && i < units.length - 1) { v /= step; i++; }
  return (i === 0 ? v.toFixed(0) : v < 10 ? v.toFixed(1) : v.toFixed(0)) + ' ' + units[i];
}

export function fmtDuration(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
}

// Times are on the 24-hour clock whatever the locale (hourCycle h23).
// The locale dates, times and numbers are written in: the language chosen,
// not the system's, so an English page does not carry the system's
// dates. English keeps the system's region (en-GB, en-DE) for the order
// of day, month and year; a system that is not English gets en-REGION.
const locale = () => {
  if (language === 'zh-Hans') return 'zh-CN';
  if (language !== 'en') return language;
  const region = (navigator.language || '').split('-')[1];
  return region ? `en-${region}` : 'en';
};

// A formatter is costly to make and a file list writes a date per row
// at every drawing: one per locale and kind, made once.
const formats = new Map();
const dateFormat = options => {
  const key = `${locale()} ${JSON.stringify(options)}`;
  let f = formats.get(key);
  if (!f) formats.set(key, f = new Intl.DateTimeFormat(locale(), options));
  return f;
};

export function fmtTime(unixSeconds) {
  return dateFormat({ timeStyle: 'medium', hourCycle: 'h23' }).format(new Date(unixSeconds * 1000));
}

/// A file's date the way a file list writes it: "Today, 10:31" or a short
/// date with the time. `compact`, for a narrow column: the time alone
/// today, "Yesterday", else the date without the time.
export function fmtFileDate(unixSeconds, compact = false) {
  if (unixSeconds === null || unixSeconds === undefined) return '—';
  const d = new Date(unixSeconds * 1000);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const yesterday = new Date(today); yesterday.setDate(today.getDate() - 1);
  const time = dateFormat({ timeStyle: 'short', hourCycle: 'h23' }).format(d);
  if (sameDay) return compact ? time : t('Today') + ', ' + time;
  if (d.toDateString() === yesterday.toDateString()) return compact ? t('Yesterday') : t('Yesterday') + ', ' + time;
  if (compact) return dateFormat({ dateStyle: 'medium' }).format(d);
  return dateFormat({ dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' }).format(d);
}

export function abbreviateHome(path, home) {
  return home && path.startsWith(home + '/') ? '~' + path.slice(home.length) : path === home ? '~' : path;
}

// MARK: the app's state

let state = null;
const watchers = [];

export function currentState() { return state; }

/// Call `fn` with the state now and after every change.
export async function watchState(fn) {
  watchers.push(fn);
  if (state) fn(state);
}

export async function connectState() {
  await listen('state', s => { state = s; for (const w of watchers) w(s); });
  state = await invoke('get_state');
  for (const w of watchers) w(state);
  return state;
}

/// What every page does first: the state and the translation, fetched
/// side by side. The language comes from the window (`__SHELLDER_LANG`,
/// set by the app when it built it), so the fetch need not wait for the
/// state to say which it is.
export async function startPage() {
  const lang = window.__SHELLDER_LANG;
  const [s] = await Promise.all([connectState(), lang ? loadLanguage(lang) : null]);
  if (!lang) await loadLanguage(s.settings.language);
  return s;
}

/// Tell the app the page is drawn: the window, built hidden, comes on
/// screen. Until then the user would see the web view's blank first frame.
export function pageReady() { invoke('window_ready'); }

/// A sentence for a host's state, for the dot's tooltip, the host page
/// and the menu. `socket` false: the master keeps the connection without a
/// socket other ssh commands could reuse.
export function stateLabel(st, socket) {
  if (!st) return t('Disconnected');
  switch (st.kind) {
    case 'off': return t('Disconnected');
    case 'up': return socket === false ? t('Connected (no socket)') : t('Connected');
    case 'connecting': return t('Connecting…');
    case 'foreign': return t('Connected (external master)');
    case 'waiting': return st.retryIn > 0 ? t('Dropped — retrying in {n}s', { n: st.retryIn }) : t('Retrying…');
    case 'waitingForJump': return t('Waiting for jump host {j}', { j: st.jump });
    case 'error': return st.message;
  }
  return '';
}

export const isUp = st => st && (st.kind === 'up' || st.kind === 'foreign');
export const isRunning = st => st && (st.kind === 'up' || st.kind === 'connecting');
export const failed = status => status && status.state.kind === 'off' && status.lastError;

export function statusSummary(status) {
  const base = failed(status) ? t('Failed') : stateLabel(status && status.state, status && status.socket);
  const by = status ? status.neededBy : [];
  return by.length ? t('{base} · jump host for {hosts}', { base, hosts: by.join(', ') }) : base;
}

/// One colour per host, worn by its dot and by its switch: red when the
/// last attempt failed, yellow while one is under way, green once the
/// master is up, blue once it is up and locked, cyan when the master up is
/// somebody else's (an interactive ssh's ControlMaster=auto): the lock
/// cannot keep that one, so it does not turn blue. Off is grey.
export function hostColor(status, locked) {
  if (!status) return 'off';
  if (failed(status)) return 'red';
  switch (status.state.kind) {
    case 'up': return locked ? 'blue' : 'green';
    case 'foreign': return 'cyan';
    case 'connecting': case 'waiting': case 'waitingForJump': return 'yellow';
    case 'error': return 'red';
    default: return 'off';
  }
}

/// Modal dialogs drawn in the page: ask for a line of text, confirm.
/// `secret` masks what is typed, with an eye button that shows it.
/// `fields` asks for several lines at once, each with its label, in place
/// of `input`: `{name, label, value, placeholder, type}` ('text',
/// 'number' or 'password'), or `options` ([{value, title}]) for a choice,
/// `changed(value, inputs)` told of another one, and `button` ({icon,
/// title, run(anchor, input, inputs)}) for one beside its input; the
/// keyboard starts in the first, or in the one with `focus`; the answer
/// has them as `values`, by name, trimmed. `select` is the part of `preset` that starts out
/// selected, `[from, to]`, all of it without (a file's name up to its
/// extension). `validate(values)` is asked on OK and Return (with
/// `input`, `values` is `{value}`): a sentence it gives is shown in the
/// dialog, which stays open. Esc and Return are the dialog's wherever the
/// keyboard is while it is up. An AbortSignal as `signal` takes the
/// dialog away when it fires, answering `{ok: false, gone: true}`.
let dialogs = 0;
export function dialog({ title, message, preset, select, placeholder, action, destructive, cancel, input, secret, extra, fields, validate, signal }) {
  return new Promise(resolve => {
    const field = input && !fields ? el('input.text', { type: secret ? 'password' : 'text', value: preset || '', placeholder: placeholder || '', spellcheck: false, autocomplete: 'off', autocapitalize: 'off', oninput: () => { problem.hidden = true; } }) : null;
    const eye = field && secret ? el('button.borderless', { title: t('Show what you typed'), onclick: () => {
      field.type = field.type === 'password' ? 'text' : 'password';
      eye.replaceChildren(icon(field.type === 'password' ? 'eye' : 'eyeoff'));
      eye.title = field.type === 'password' ? t('Show what you typed') : t('Hide');
      field.focus();
    } }, icon('eye')) : null;
    // The fields in a grid: the labels one column, as wide as the widest,
    // the inputs the rest.
    const n = ++dialogs;
    const inputs = {};
    const problem = el('p.red', { hidden: true });
    const grid = fields ? el('div.fields', fields.map(f => {
      const id = `dialog-${n}-${f.name}`;
      const i = inputs[f.name] = f.options ? el('select', { id, onchange: e => { problem.hidden = true; if (f.changed) f.changed(e.target.value, inputs); } }, f.options.map(o => el('option', { value: o.value, selected: o.value === f.value }, o.title))) : el('input.text', { id, type: f.type || 'text', value: f.value ?? '', placeholder: f.placeholder || '', spellcheck: false, autocomplete: 'off', autocapitalize: 'off', oninput: () => { problem.hidden = true; } });
      const b = f.button ? el('button', { title: f.button.title, onclick: e => f.button.run(e.currentTarget, i, inputs) }, icon(f.button.icon)) : null;
      return el('div.field', el('label', { htmlFor: id }, f.label), i, b);
    })) : null;
    const extraBox = extra ? el('label.row', el('input', { type: 'checkbox' }), ' ', extra) : null;
    const checked = () => extraBox ? extraBox.firstChild.checked : false;
    const values = () => fields ? Object.fromEntries(Object.entries(inputs).map(([k, i]) => [k, i.value.trim()])) : { value: field ? field.value.trim() : '' };
    const done = v => { back.remove(); document.removeEventListener('keydown', keys, true); resolve(v); };
    const submit = () => {
      const why = validate ? validate(values()) : null;
      if (why) { problem.textContent = why; problem.hidden = false; return; }
      done(fields ? { ok: true, values: values(), extra: checked() } : { ok: true, value: field ? field.value.trim() : true, extra: checked() });
    };
    const ok = el('button.primary', { class: destructive ? 'destructive' : '', onclick: submit }, action || t('OK'));
    const no = el('button', { onclick: () => done({ ok: false, extra: checked() }) }, cancel || t('Cancel'));
    const box = el('div.dialog', el('h3', title), message ? el('p.secondary', message) : null, grid, eye ? el('div.row', field, eye) : field, problem, extraBox, el('div.buttons', no, ok));
    const back = el('div.backdrop', box);
    // Taken before anything under the dialog sees them (a terminal that
    // got the keyboard back meanwhile, the page's own keys), except where
    // they are another's: a dialog opened over this one, a popup's field
    // (a folder picker's path), a button of the dialog that Return
    // presses, a word an input method is still composing.
    const keys = e => {
      if ((e.key !== 'Escape' && e.key !== 'Enter') || e.isComposing || e.keyCode === 229) return;
      if ([...document.querySelectorAll('.backdrop')].pop() !== back) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target && !box.contains(target) && target.closest('.menu')) return;
      if (e.key === 'Enter' && target && target.tagName === 'BUTTON' && box.contains(target)) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') done({ ok: false, extra: checked() });
      else if (!field || field.value.trim()) submit();
    };
    document.addEventListener('keydown', keys, true);
    // Taken away by its caller (the question went), it answers `gone`.
    if (signal) {
      if (signal.aborted) { done({ ok: false, gone: true }); return; }
      signal.addEventListener('abort', () => done({ ok: false, gone: true }), { once: true });
    }
    document.body.append(back);
    const first = fields && fields.length ? inputs[(fields.find(f => f.focus) || fields[0]).name] : field;
    (first || ok).focus();
    if (first && first === field && select) first.setSelectionRange(select[0], select[1]);
    else if (first && first.select) first.select();
  });
}

/// The toasts stack in the top right corner, where a Console puts its
/// offers, the way the system's notifications do: the newest on top, the
/// older ones pushed down. Three are in view (`TOAST_SHOWN`); the rest
/// are piled beyond them, cards behind the last, and the wheel over the stack
/// scrolls through them. A toast's seconds run only while it is in
/// view and the pointer is elsewhere, so nothing goes unseen: one
/// browsing the pile keeps what is there.
const TOAST_MS = 4000, TOAST_SHOWN = 3, TOAST_PILE = 4;
const toasts = []; // newest first
let toastStack = null, toastFrom = 0, toastHover = false;
const toastWheel = { at: 0, acc: 0, taken: 0 }; // the wheel gesture under way
const toastPiles = {}; // the two piles, kept so their cards animate once
/// A toast is the offers' kind of strip: the words, a close button and
/// a countdown bar along the bottom, which runs with its seconds (and
/// holds with them, so a toast out of view or under the pointer keeps
/// what is left); the keyboard stays where it was.
export function toast(text, isError) {
  // The same words again are the one toast, fresh at the top, not a copy.
  const same = toasts.findIndex(y => y.text === text && !y.e.classList.contains('gone'));
  if (same >= 0) { const [y] = toasts.splice(same, 1); clearTimeout(y.timer); if (same < toastFrom) toastFrom--; }
  const x = { text, left: TOAST_MS };
  x.bar = el('div.countdown', { style: `animation-duration: ${TOAST_MS}ms; animation-play-state: paused` });
  x.e = el('div.toast.new', {
    class: isError ? 'error' : '',
    onanimationend: ev => { if (ev.target === x.e) x.e.classList.remove('new'); },
    onmousedown: ev => ev.preventDefault(),
  }, el('span.what', text), el('button.borderless', { title: t('Close'), onclick: () => expireToast(x) }, icon('close')), x.bar);
  toasts.unshift(x);
  if (toastHover) toastFrom++; else toastFrom = 0;
  renderToasts();
}
/// A toast leaves to the right and folds up, the ones under it sliding
/// up as it does; it is taken out of the stack once folded.
function expireToast(x) {
  if (x.e.classList.contains('gone')) return;
  clearTimeout(x.timer); x.timer = null;
  x.e.style.height = x.e.offsetHeight + 'px';
  x.e.offsetHeight; // laid out at that height before the fold starts
  x.e.classList.add('gone');
  const off = () => { const i = toasts.indexOf(x); if (i < 0) return; toasts.splice(i, 1); if (i < toastFrom) toastFrom--; renderToasts(); };
  x.e.addEventListener('transitionend', ev => { if (ev.propertyName === 'height') off(); });
  setTimeout(off, 500);
}
function renderToasts() {
  if (!toasts.length) { if (toastStack) toastStack.remove(); toastStack = null; return; }
  if (!toastStack || !toastStack.isConnected) {
    toastStack = el('div.toasts', {
      onmouseenter: () => { toastHover = true; renderToasts(); },
      onmouseleave: () => { toastHover = false; renderToasts(); },
      // The first event of a gesture is a step at once (a trackpad's
      // first events are tiny, and waiting for a notch's worth read as
      // a lag); the gesture then steps once per 40px of travel past the
      // first, and a pause ends it.
      onwheel: ev => {
        ev.preventDefault();
        const now = performance.now();
        if (now - toastWheel.at > 150) { toastWheel.acc = 0; toastWheel.taken = 0; }
        toastWheel.at = now;
        toastWheel.acc += ev.deltaMode ? ev.deltaY * 20 : ev.deltaY;
        const want = toastWheel.acc === 0 ? 0 : Math.sign(toastWheel.acc) * (1 + Math.floor(Math.max(0, Math.abs(toastWheel.acc) - 30) / 40));
        if (want === toastWheel.taken) return;
        toastFrom += want - toastWheel.taken; toastWheel.taken = want;
        renderToasts();
      },
    });
    document.body.append(toastStack);
  }
  toastFrom = Math.max(0, Math.min(toastFrom, toasts.length - TOAST_SHOWN));
  const shown = toasts.slice(toastFrom, toastFrom + TOAST_SHOWN);
  // A pile shows as many cards as it holds, up to `TOAST_PILE`, each a
  // step further out and fainter; a card added later fans out on its own.
  const pile = (n, where) => {
    const p = toastPiles[where] || (toastPiles[where] = el('div.pile', { class: where }));
    const want = Math.min(n, TOAST_PILE);
    while (p.children.length > want) p.lastChild.remove();
    while (p.children.length < want) p.append(el('span.card', { style: `--i: ${p.children.length + 1}` }));
    return p;
  };
  const above = toastFrom, below = toasts.length - toastFrom - shown.length;
  const nodes = [above ? pile(above, 'above') : null, ...shown.map(x => x.e), below ? pile(below, 'below') : null].filter(Boolean);
  // Where each toast was, so that one moved by the change slides there
  // from its old place rather than jumping.
  const was = new Map([...toastStack.children].filter(e => e.classList.contains('toast') && !e.classList.contains('gone')).map(e => [e, e.getBoundingClientRect().top]));
  // Only what changed is touched: a node put back in restarts its animation.
  for (const e of [...toastStack.children]) if (!nodes.includes(e)) e.remove();
  let arriving = 0;
  nodes.forEach((n, i) => {
    if (toastStack.children[i] === n) return;
    toastStack.insertBefore(n, toastStack.children[i] || null);
    if (n.classList.contains('new')) n.style.animationDelay = (arriving++ * 50) + 'ms';
  });
  // A pile is the cards behind the toast at its end of the view, so it
  // takes that toast's size and is laid over its box, behind it.
  for (const p of toastStack.querySelectorAll('.pile')) {
    const t = p.classList.contains('above') ? p.nextSibling : p.previousSibling;
    p.style.width = t.offsetWidth + 'px';
    p.style.height = t.offsetHeight + 'px';
    p.style[p.classList.contains('above') ? 'marginBottom' : 'marginTop'] = -(t.offsetHeight + 4) + 'px';
    p.style[p.classList.contains('above') ? 'marginTop' : 'marginBottom'] = (p.children.length * 4) + 'px';
  }
  for (const [e, top] of was) {
    if (!e.isConnected) continue;
    const d = top - e.getBoundingClientRect().top;
    if (!d) continue;
    e.style.transition = 'none'; e.style.transform = `translateY(${d}px)`;
    e.offsetHeight;
    e.style.transition = ''; e.style.transform = '';
  }
  for (const x of toasts) {
    const runs = shown.includes(x) && !toastHover && !x.e.classList.contains('gone');
    if (runs && !x.timer) { x.since = performance.now(); x.timer = setTimeout(() => expireToast(x), x.left); x.bar.style.animationPlayState = 'running'; }
    if (!runs && x.timer) { clearTimeout(x.timer); x.timer = null; x.left = Math.max(0, x.left - (performance.now() - x.since)); x.bar.style.animationPlayState = 'paused'; }
  }
}

// MARK: menus

let openMenu = null;

/// Show a popup under its button and return what closes it. The button
/// toggles: when its popup is already open the click closes it and this
/// returns null. A mousedown anywhere else, another such button included,
/// closes the popup.
export function popup(anchor, m) {
  if (openMenu && openMenu.anchor === anchor) { openMenu.close(); return null; }
  if (openMenu) openMenu.close();
  const rect = anchor.getBoundingClientRect();
  const close = () => { m.remove(); document.removeEventListener('mousedown', outside); if (openMenu && openMenu.anchor === anchor) openMenu = null; };
  const outside = e => { if (!m.contains(e.target) && !anchor.contains(e.target)) close(); };
  openMenu = { anchor, close };
  if (anchor instanceof Element && anchor.closest('.backdrop')) m.classList.add('above');
  // Measured at the window's left edge first: a fixed box placed at the
  // button is no wider than the room right of it, so near the right edge
  // its lines would wrap and it would measure as fitting. Then put under
  // the button, shifted left near the right edge and above the button
  // when there is no room below it.
  m.style.left = '0px'; m.style.top = '0px'; m.style.visibility = 'hidden';
  document.body.append(m);
  const w = m.offsetWidth, h = m.offsetHeight;
  m.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - 8 - w))}px`;
  m.style.top = `${rect.bottom + 4 + h > window.innerHeight - 8 ? Math.max(8, rect.top - 4 - h) : rect.bottom + 4}px`;
  m.style.visibility = '';
  setTimeout(() => document.addEventListener('mousedown', outside), 0);
  return close;
}

/// The popup that is open, if any, closed: for what takes the mouse
/// before a mousedown gets to the document.
export function closeMenu() { if (openMenu) openMenu.close(); }

/// What a popup opened at a point is placed against: a right-click's.
export function pointAnchor(x, y) {
  return { getBoundingClientRect: () => ({ left: x, top: y, bottom: y - 4, right: x }), contains: () => false };
}

/// A menu at a point: what a right-click opens.
export function menuAt(x, y, items) {
  menu(pointAnchor(x, y), items);
}

/// `items`: `{title, icon, run, disabled}` or `{sep: true}`; a null is
/// left out, and so is a separator that would start or end the menu or
/// follow another.
export function menu(anchor, items) {
  const m = el('div.menu');
  let close = null;
  const shown = [];
  for (const it of items) if (it && !(it.sep && (!shown.length || shown[shown.length - 1].sep))) shown.push(it);
  if (shown.length && shown[shown.length - 1].sep) shown.pop();
  for (const it of shown) m.append(it.sep ? el('div.sep') : el('div.item', { class: it.disabled ? 'disabled' : '', onclick: () => { close(); it.run(); } }, it.icon ? icon(it.icon) : null, it.title));
  close = popup(anchor, m);
}

export function closeWindow() { tauri.window.getCurrentWindow().close(); }

/// The window's title, the page's and the native window's alike (Tauri
/// does not carry `document.title` over), so the Window menu and the
/// window switcher name it in the page's language.
export function setTitle(text) {
  document.title = text;
  tauri.window.getCurrentWindow().setTitle(text).catch(() => {});
}

/// The window full screen, or back (⌘↩).
export async function toggleFullscreen() {
  const w = tauri.window.getCurrentWindow();
  await w.setFullscreen(!(await w.isFullscreen()));
}

/// Keyboard shortcuts common to every window: ⌘W closes the window, or
/// does what `close` says instead (the Console's tab); ⌘⇧W closes the
/// window whatever `close` is. ⌘⌥W is not taken (the Console's group).
export function commonKeys({ close = closeWindow } = {}) {
  document.addEventListener('keydown', e => {
    const mod = e.metaKey || e.ctrlKey;
    if (mod && !e.altKey && e.key.toLowerCase() === 'w') { e.preventDefault(); if (e.shiftKey) closeWindow(); else close(); }
    if (mod && e.key === ',') { e.preventDefault(); invoke('open_window', { which: 'settings' }); }
    if (mod && e.key === 'q') { e.preventDefault(); invoke('quit'); }
  });
}
