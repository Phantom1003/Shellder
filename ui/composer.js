// The sheet a task and a session are made with, and a task changed, one
// line under the other with no boxes: its mark and its name, the host
// and the directory, and the folders to walk through. Every line has its
// picture in one column and its words in the next.

import { t, el, icon, popup, smoothWheel } from './shellder.js';
import { typedPath } from './filesview.js';

const ROWS = 300;    // folders of a directory listed

let sheets = 0;

/// `title` is what the sheet is called, which is not on it: the button
/// says `action`. `mark()` draws what stands beside the name, and `reroll`, where given, is another one asked for by a
/// click on it. `name` is {value, hint()}. `hosts` is
/// [{value, title, colour}], one alone being named and not chosen, `host`
/// the one it begins with.
/// `dir` is the directory it begins with, as typed, null for none asked;
/// `folders` is where they come from: {up(h), home(h), list(h, path)},
/// a host that is not up being asked only at a click. `command` asks for
/// one too. `focus` is 'name' or 'dir'. `check({name, host, dir, cmd})`
/// answers what the sheet is to answer, or throws what is wrong, which
/// is said in the sheet, still open. Null when it was put away.
export function composer({ title, action, mark, reroll = null, name, hosts = null, host = null, dir = null, folders, command = false, focus = 'name', check }) {
  return new Promise(resolve => {
    const id = `sheet-${++sheets}`;
    const input = (cls, more) => el('input', { class: cls, type: 'text', spellcheck: false, autocomplete: 'off', autocapitalize: 'off', ...more });
    const problem = el('p.red', { hidden: true });
    const quiet = () => { problem.hidden = true; };

    // MARK: the name

    const tile = el(reroll ? 'button.tile' : 'div.tile', reroll ? { title: t('Another name'), 'aria-label': t('Another name'), onclick: () => { reroll(); drawMark(); nameField.focus(); } } : {});
    const nameField = input('naming', { id: `${id}-name`, value: name.value || '', 'aria-label': t('Name'), oninput: quiet });
    const drawMark = () => {
      const m = mark();
      tile.replaceChildren(m, ...(reroll ? [el('span.again', icon('refresh'))] : []));
      tile.dataset.colour = m.dataset.colour || '';
      nameField.placeholder = name.hint();
    };
    drawMark();

    // MARK: the hosts

    const texts = new Map();   // what each host's directory was when another was chosen
    const face = o => el('span.face', o.colour === null ? icon('laptop') : el('span.dot', { class: o.colour }));
    const many = !!hosts && hosts.length > 1;
    const hostButton = !hosts ? null : el(many ? 'button.host' : 'div.host', many ? { type: 'button', 'aria-haspopup': 'listbox', onclick: () => pickHost() } : {});
    const choose = h => {
      if (h !== host) {
        texts.set(host, dirField.value);
        host = h;
        quiet();
        if (dir !== null) go(texts.get(h) ?? '~/');
      }
      drawHost();
      if (dir !== null) dirField.focus();
    };
    const drawHost = () => {
      const o = hosts && hosts.find(o => o.value === host);
      if (!o) return;
      hostButton.dataset.host = o.value;
      hostButton.title = o.title;
      if (many) hostButton.setAttribute('aria-label', `${t('Host')}: ${o.title}`);
      hostButton.replaceChildren(face(o), el('span.label', o.title), ...(many ? [icon('chevrondown')] : []));
    };
    // The list under it: ↑ and ↓ mark one, a letter the next that begins
    // with it, Return chooses it.
    let picking = null;
    const pickHost = () => {
      const m = el('div.menu.hostlist', { role: 'listbox', 'aria-label': t('Host') }, hosts.map(o => el('div.item', { role: 'option', 'aria-selected': String(o.value === host), 'data-host': o.value, onclick: () => { close(); choose(o.value); } }, face(o), el('span.label', o.title), o.value === host ? icon('check') : null)));
      const close = popup(hostButton, m);
      if (!close) return;
      let at = hosts.findIndex(o => o.value === host);
      const markAt = i => { at = i; [...m.children].forEach((r, j) => r.classList.toggle('marked', j === i)); m.children[i].scrollIntoView({ block: 'nearest' }); };
      markAt(at);
      picking = { m, close, key: e => {
        const n = hosts.length;
        if (e.key === 'Escape' || e.key === 'Tab') close();
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') markAt(Math.max(0, Math.min(n - 1, at + (e.key === 'ArrowDown' ? 1 : -1))));
        else if (e.key === 'Enter' || e.key === ' ') m.children[at].click();
        else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) { const k = e.key.toLowerCase(); for (let i = 1; i <= n; i++) if (hosts[(at + i) % n].title.toLowerCase().startsWith(k)) { markAt((at + i) % n); break; } }
        else return false;
        return true;
      } };
    };

    // MARK: the directory

    // What is typed up to its last slash is the directory listed, and the
    // rest is looked for in it.
    const dirField = input('path', { id: `${id}-dir`, value: '', placeholder: '~/', 'aria-label': t('Directory'), oninput: () => { quiet(); list(); } });
    const rows = el('div.folders');
    smoothWheel(rows);
    const listed = new Map();  // `host\npath` → its folders, or {error}
    const homes = new Map();
    let shown = [], marked = -1, asked = 0, timer = null;
    const split = () => { const v = dirField.value.trimStart(), i = v.lastIndexOf('/'); return v === '~' ? ['~/', ''] : [v.slice(0, i + 1), v.slice(i + 1)]; };
    const go = text => {
      dirField.value = text.endsWith('/') ? text : `${text}/`;
      dirField.scrollLeft = dirField.scrollWidth;
      quiet();
      list();
    };
    const into = o => { go(split()[0] + o.title); dirField.focus(); };
    const note = (...what) => { shown = []; marked = -1; rows.replaceChildren(el('div.empty', what)); };
    const setMark = i => {
      marked = i;
      [...rows.children].forEach((r, j) => r.classList.toggle('marked', j === i));
      if (rows.children[i]) rows.children[i].scrollIntoView({ block: 'nearest' });
    };
    const list = (login = false) => {
      if (dir === null) return;
      const [base, word] = split(), h = host, n = ++asked;
      clearTimeout(timer);
      const draw = got => {
        up.disabled = base === '/' || base === '' && !word;
        if (got.error) { note(got.error); return; }
        const low = word.toLowerCase(), at = o => o.title.toLowerCase().indexOf(low);
        // A folder whose name begins with a dot is last, until one is typed.
        const late = o => !word.startsWith('.') && o.title.startsWith('.') ? 2 : at(o) > 0 ? 1 : 0;
        shown = got.filter(o => at(o) >= 0).sort((a, b) => late(a) - late(b)).slice(0, ROWS);
        if (!shown.length) { note(word ? t('No match') : t('No folders inside')); return; }
        rows.replaceChildren(...shown.map(o => el('div.folder', { title: o.path, onmousedown: e => e.preventDefault(), onclick: () => into(o) }, el('span.face', icon('folder')), el('span.label', o.title), icon('chevron'))));
        rows.scrollTop = 0;
        marked = -1;
      };
      if (!login && !folders.up(h) && !homes.has(h)) { note(el('button', { type: 'button', onclick: () => { list(true); dirField.focus(); } }, t('Connect'))); return; }
      const read = async () => {
        try {
          if (!homes.has(h)) homes.set(h, await folders.home(h));
          const path = typedPath(base || '~', homes.get(h), homes.get(h)), key = `${h}\n${path}`;
          if (!listed.has(key)) listed.set(key, await folders.list(h, path));
          if (n === asked) draw(listed.get(key));
        } catch (e) { if (n === asked) draw({ error: String(e) }); }
      };
      const home = homes.get(h), have = home && listed.get(`${h}\n${typedPath(base || '~', home, home)}`);
      if (have) { draw(have); return; }
      // (Words typed fast ask once; the spinner is not for a quick one.)
      timer = setTimeout(() => { if (n === asked) note(icon('spinner')); }, 150);
      read().finally(() => { if (n === asked) clearTimeout(timer); });
    };
    const parent = () => { const [base, word] = split(); if (word) return base; const bare = base.replace(/\/+$/, ''); if (bare === '~') { const h = homes.get(host); return h ? `${h.replace(/\/[^/]*$/, '')}/` : '/'; } return bare.slice(0, bare.lastIndexOf('/') + 1) || '/'; };
    const step = (label, name, run) => el('button.borderless', { type: 'button', title: label, 'aria-label': label, onclick: () => { run(); dirField.focus(); } }, icon(name));
    const up = step(t('Up one directory'), 'arrowup', () => go(parent()));
    const browser = dir === null ? null : [el('div.line.pathrow', hostButton, dirField, el('div.steps', up, step(t('Home'), 'home', () => go('~/')))), rows];

    // MARK: the sheet

    const cmdField = command ? input('path', { id: `${id}-cmd`, placeholder: t('Shell'), 'aria-label': t('Command'), oninput: quiet }) : null;
    const ok = el('button.primary', { type: 'button', onclick: () => submit() }, action);
    let over = false, busy = false;
    const done = v => { if (over) return; over = true; asked++; clearTimeout(timer); if (picking) picking.close(); back.remove(); document.removeEventListener('keydown', keys, true); resolve(v); };
    const submit = async () => {
      if (busy) return;
      busy = true;
      quiet();
      ok.disabled = true;
      box.classList.add('busy');
      try { done(await check({ name: nameField.value.trim(), host, dir: dir === null ? '' : dirField.value.trim(), cmd: cmdField ? cmdField.value.trim() : '' })); }
      catch (e) { problem.textContent = String(e); problem.hidden = false; }
      busy = false;
      ok.disabled = false;
      box.classList.remove('busy');
    };
    const box = el('div.dialog.composer', { role: 'dialog', 'aria-label': title },
      el('div.line.top', tile, nameField),
      browser,
      cmdField ? el('div.line.cmdrow', el('span.face', icon('terminal')), cmdField) : null,
      problem,
      el('div.buttons', el('button', { type: 'button', onclick: () => done(null) }, t('Cancel')), ok));
    const back = el('div.backdrop', box);
    // As `dialog`'s: taken before anything under it, but for what is
    // another's (the hosts' list, a button Return presses, a word an input
    // method is composing). In the directory's field ↑ and ↓ mark a
    // folder, which Return and Tab go into; Tab also into the only one.
    const keys = e => {
      if (e.isComposing || e.keyCode === 229 || [...document.querySelectorAll('.backdrop')].pop() !== back) return;
      const target = e.target instanceof Element ? e.target : null, inDir = target === dirField;
      const take = () => { e.preventDefault(); e.stopPropagation(); };
      if (picking && picking.m.isConnected) { if (picking.key(e)) take(); return; }
      if (e.key === 'Escape') { take(); done(null); }
      else if (inDir && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && shown.length) { take(); setMark(Math.max(0, Math.min(shown.length - 1, marked + (e.key === 'ArrowDown' ? 1 : -1)))); }
      else if (inDir && shown[marked] && (e.key === 'Enter' || e.key === 'Tab' && !e.shiftKey)) { take(); into(shown[marked]); }
      else if (inDir && e.key === 'Tab' && !e.shiftKey && split()[1] && shown.length === 1) { take(); into(shown[0]); }
      else if (e.key === 'Enter' && !(target && target.tagName === 'BUTTON' && box.contains(target))) { take(); submit(); }
    };
    document.addEventListener('keydown', keys, true);
    document.body.append(back);
    drawHost();
    if (dir !== null) go(dir || '~');
    const field = focus === 'dir' && dir !== null ? dirField : nameField;
    field.focus();
    if (field === nameField) field.select(); else field.setSelectionRange(field.value.length, field.value.length);
  });
}
