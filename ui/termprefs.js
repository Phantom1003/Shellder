// The terminals' settings, the pages of the Console's settings window
// (consoleprefs.js, opened from the gear in a Console's bar): the letters,
// the cursor, the scrollback, the colours (the built-in palettes and the
// user's theme files), how see-through; the manners; the quick
// terminal's key and host; and the Theme page, the palettes beside the
// one chosen, colour by colour. Every change goes to the app (`set_setting`)
// and comes back in the state, which every Console window applies to its
// terminals. Settings draws its cards with the rows and switches here
// and sends its settings the same way; the rule that spares a field
// being typed in is its page's and the Host Settings window's host page's too.
import { invoke, t, el, icon, LOCAL, toast, dialog, menuAt, append, clear, currentState, ownHosts } from './shellder.js';
import { THEMES, resolveTheme, editThemeText, themeText, setThemeFiles, withAlpha } from './themes.js';
import { describe, fromShortcut, keyOf } from './keys.js';

/// A setting sent to the app. One it refuses (a value it does not take,
/// the settings file that could not be written) is told in this window,
/// where the change was made; the state that comes back puts the row as
/// it was.
export function setSetting(key, value) {
  return invoke('set_setting', { key, value }).catch(e => toast(String(e), true));
}

/// What `watchState` calls for a page drawn from the state, `draw`: the
/// page is drawn again with every change, except while one of its fields
/// in `box` is typed in (Tab from one field to the next, or digits half
/// typed, would be lost to a page built anew), or while `held` says so.
/// The drawing put off is done once the focus has left the fields, or by
/// the caller once the hold is over. `fresh` draws at once (another page
/// or host to show).
export function sparingFields(box, draw, held = () => false) {
  let pending = false;
  const typing = () => {
    const a = document.activeElement;
    return box.contains(a) && a.tagName === 'INPUT' && ['text', 'number', 'range'].includes(a.type);
  };
  // The focus is somewhere else only after focusout: looked at a moment later.
  box.addEventListener('focusout', () => setTimeout(() => {
    if (pending && !typing() && !held()) { pending = false; draw(currentState()); }
  }));
  return (s, fresh = false) => {
    if (!fresh && (typing() || held())) { pending = true; return; }
    pending = false;
    draw(s);
  };
}

/// A card of rows. A row is its cells, with `tip` for what a hover of it
/// explains and `sub` when it belongs to the row above (its label
/// indented), the way the Host Settings window draws a host's reconnect rule.
export function section(title, rows) {
  return el('div', el('div.card-title', title), el('div.card', rows.filter(Boolean).map(r => el('div.crow', { class: r.sub ? 'sub' : '', title: r.tip }, r))));
}

export function row(cells, { tip, sub } = {}) { return Object.assign(cells, { tip, sub }); }

export function toggle(label, key, value, disabled, opts) {
  return row([el('span.k', label), el('label.switch', el('input', { type: 'checkbox', checked: value, disabled, onchange: e => setSetting(key, e.target.checked) }), el('span.knob'))], opts);
}

/// A setting typed in: a text or a number, sent when it is left or
/// Return is pressed (a number within its bounds, `null` for an empty
/// field, which puts the default back).
function field(label, key, value, { number = false, min, max, step, placeholder = '', width = 180, unit = null, tip, sub } = {}) {
  const input = el('input.text', { type: number ? 'number' : 'text', value: value ?? '', placeholder, spellcheck: false, style: `width:${width}px; text-align:${number ? 'right' : 'left'}` });
  if (number) { if (min !== undefined) input.min = min; if (max !== undefined) input.max = max; if (step !== undefined) input.step = step; }
  const send = () => {
    let v = input.value.trim();
    if (number) { v = v === '' ? null : Math.min(max ?? Infinity, Math.max(min ?? -Infinity, Number(v))); if (v !== null && Number.isNaN(v)) return; if (v !== null) input.value = v; }
    if (String(v ?? '') === String(value ?? '')) return;
    setSetting(key, v);
  };
  input.onchange = send;
  input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } };
  return row([el('span.k', label), el('span.v', input, unit ? el('span.secondary', ' ' + unit) : null)], { tip, sub });
}

function choice(label, key, value, options, opts) {
  return row([el('span.k', label), el('select', { onchange: e => setSetting(key, e.target.value) },
    options.map(([id, name]) => el('option', { value: id, selected: value === id }, name)))], opts);
}

/// Whether a slider's thumb is held by the pointer. The page must not
/// be drawn again meanwhile (consoleprefs.js asks): WebKit gives a
/// slider no focus on a click, so the rule that spares a focused field
/// would not spare it, and the slider would be rebuilt under the pointer
/// at every change it sends. `slider-done` on the document says the
/// thumb was let go.
let sliding = false;
export const isSliding = () => sliding;

/// A setting dragged: a slider between `min` and `max`, its value shown
/// beside it as it moves. The value goes to the app (`send` turns the
/// number shown into what is kept) a few times a second while the
/// thumb is dragged, so the Consoles follow, and once more when it is
/// let go; the page is drawn again then, with the rows that depend on
/// it. The keys move it a step at a time, the slider keeping the focus.
/// A slider of a few `steps` has a tick at each (WebKit draws them, for
/// the steps a datalist names) and, in place of the value, what its two
/// ends mean: `ends`, the one beside its left end, the other its right.
function slider(label, key, value, { min, max, step = 1, unit = '', steps = false, ends = null, send = n => n, disabled = false, tip, sub } = {}) {
  const ticks = steps ? el('datalist', { id: `ticks-${key}` }, Array.from({ length: Math.round((max - min) / step) + 1 }, (_, i) => el('option', { value: min + i * step }))) : null;
  const input = el('input', { type: 'range', min, max, step, value: value ?? min, disabled, list: ticks && ticks.id });
  const shown = el('span.v.num', ends && ends[1]);
  const show = () => { if (!ends) shown.textContent = `${input.value}${unit}`; };
  show();
  let timer = 0;
  const post = () => { clearTimeout(timer); timer = 0; setSetting(key, send(Number(input.value))); };
  input.oninput = () => { show(); if (!timer) timer = setTimeout(post, 120); };
  input.onchange = post;
  const done = () => {
    if (!sliding) return;
    sliding = false;
    document.removeEventListener('pointerup', done, true);
    document.removeEventListener('pointercancel', done, true);
    input.blur();
    setTimeout(() => document.dispatchEvent(new Event('slider-done')), 0);
  };
  input.onpointerdown = () => {
    sliding = true;
    document.addEventListener('pointerup', done, true);
    document.addEventListener('pointercancel', done, true);
  };
  return row([el('span.k', label), ends && ends[0], input, ticks, shown], { tip, sub });
}

let fontsListed = null;
/// This machine's font families (`system_fonts`), read once per
/// settings window: the list takes a moment, and the page is drawn
/// again with every change.
function fonts() {
  fontsListed ??= invoke('system_fonts').catch(e => { fontsListed = null; throw e; });
  return fontsListed;
}

/// The terminals' font, picked from the families installed on this
/// machine: first the one the terminals use when none is chosen (the
/// system's monospace font, named as such once the list is in), then
/// the monospaced families, then the rest. A family chosen earlier
/// that is not installed (or a stack typed into an older version)
/// stays listed, so the choice shows as it is. Should the list not
/// come, the family is typed in.
function fontRow(value) {
  const chosen = (value || '').trim();
  const option = (v, name) => el('option', { value: v, selected: v === chosen }, name);
  const sel = el('select', { onchange: e => setSetting('terminal.font', e.target.value || null) });
  const dflt = option('', t('Default'));
  sel.append(dflt);
  if (chosen) sel.append(option(chosen, chosen));
  fonts().then(({ defaultFamily, families }) => {
    dflt.textContent = t('{font} (default)', { font: defaultFamily });
    const list = families.filter(f => f.name !== defaultFamily);
    const mono = list.filter(f => f.monospaced), rest = list.filter(f => !f.monospaced);
    const group = (title, fams) => fams.length ? el('optgroup', { label: title }, fams.map(f => option(f.name, f.name))) : null;
    const known = list.some(f => f.name === chosen);
    for (const o of [...sel.children]) if (o.value !== '' && (known || o.value !== chosen)) o.remove();
    append(sel, [group(t('Monospaced'), mono), group(t('Other fonts'), rest)]);
  }).catch(() => {
    const input = el('input.text', { type: 'text', value: chosen, placeholder: 'SF Mono, Menlo, …', spellcheck: false, style: 'width:180px' });
    input.onchange = () => { const v = input.value.trim(); if (v !== chosen) setSetting('terminal.font', v || null); };
    input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } };
    sel.replaceWith(el('span.v', input));
  });
  return row([el('span.k', t('Font')), sel], { tip: t('The family. The size is ⌘+ and ⌘− in the Console itself.') });
}

let soundsListed = null;
/// The system's sounds (`system_sounds`), read once per settings window.
function sounds() {
  soundsListed ??= invoke('system_sounds').catch(e => { soundsListed = null; throw e; });
  return soundsListed;
}

const PICK_SOUND = '\u0000pick';
/// The kinds of file offered for a sound of one's own (`sound::KINDS`).
const SOUND_KINDS = ['aiff', 'aif', 'caf', 'wav', 'mp3', 'm4a', 'oga', 'ogg', 'flac'];
const playSound = path => invoke('play_sound', { sound: path || null }).catch(() => {});

/// A sound for `key` (`app::sound`): `none` first, what no sound is
/// there (the system's alert, or silence); the system's sounds; the
/// file of one's own chosen, and another to choose. A sound picked
/// plays, and the button beside it plays it again. A file chosen that
/// is not there any more stays listed, so the choice shows as it is.
function soundRow(key, value, none, opts) {
  const chosen = value || '';
  const silent = key === 'terminal.noticeSound';
  const option = (v, name) => el('option', { value: v, selected: v === chosen }, name);
  const own = list => chosen && !list.some(x => x.path === chosen)
    ? el('optgroup', { label: t('Your own') }, option(chosen, chosen.split('/').pop())) : null;
  const sel = el('select');
  const fill = list => {
    clear(sel);
    append(sel, [option('', none),
      list.length ? el('optgroup', { label: t('The system\'s') }, list.map(x => option(x.path, x.name))) : null,
      own(list),
      el('option', { value: PICK_SOUND }, t('Choose a file…'))]);
  };
  fill([]);
  sounds().then(fill).catch(() => {});
  sel.onchange = async () => {
    const v = sel.value;
    if (v !== PICK_SOUND) {
      if (v || !silent) playSound(v);
      setSetting(key, v || null);
      return;
    }
    sel.value = chosen;
    const path = await window.__TAURI__.dialog.open({ title: t('Choose a sound'), filters: [{ name: t('Sounds'), extensions: SOUND_KINDS }] }).catch(() => null);
    if (!path || path === chosen) return;
    playSound(path);
    setSetting(key, path);
  };
  const play = el('button.borderless', { title: t('Play'), disabled: silent && !chosen, onclick: () => playSound(chosen) }, icon('play'));
  return row([el('span.k', t('Sound')), sel, play], opts);
}

/// The terminals' look (ui/console.js): their letters, cursor,
/// scrollback, colours, see-through and padding.
export function lookSection(s) {
  const st = s.settings, ts = st.terminal;
  const themes = THEMES.map(x => [x.id, x.id === 'default' ? t('Default') : x.file ? `${x.name} (${t('file')})` : x.name]);
  return section(t('Terminal'), [
    fontRow(ts.font),
    field(t('Line height'), 'terminal.lineHeight', ts.lineHeight, { number: true, min: 1, max: 2, step: 0.05, width: 70 }),
    choice(t('Cursor'), 'terminal.cursor', ts.cursor, [['block', t('Block')], ['bar', t('Bar')], ['underline', t('Underline')]]),
    toggle(t('Blinking cursor'), 'terminal.cursorBlink', ts.cursorBlink, false, { sub: true }),
    field(t('Scrollback'), 'terminal.scrollback', ts.scrollback, { number: true, min: 100, max: 1000000, step: 1000, width: 90, unit: t('lines') }),
    choice(t('Colours, light'), 'terminal.themeLight', ts.themeLight, themes),
    choice(t('Colours, dark'), 'terminal.themeDark', ts.themeDark, themes),
    slider(t('Opacity'), 'terminal.opacity', Math.round(ts.opacity * 100), { min: 30, max: 100, step: 1, unit: '%', send: n => n >= 100 ? null : n / 100 }),
    // The blur is the window server's: macOS only (windows.rs).
    st.platform === 'macos' ? slider(t('Background blur'), 'terminal.blurStrength', ts.blurStrength, { min: 0, max: 5, steps: true, ends: [el('span.blurend', { title: t('Sharp') }), el('span.blurend.blurred', { title: t('Blurred') })], send: n => n || null, disabled: ts.opacity >= 1, sub: true, tip: t('What is behind the window, blurred. A blur is redrawn with each frame: leave it off on a laptop or when typing feels slow.') }) : null,
    field(t('Padding'), 'terminal.padding', ts.padding, { number: true, min: 0, max: 40, step: 1, width: 70, unit: 'px' }),
  ]);
}

/// What a tab out of sight is told of, a row for each kind of news: a
/// notification, one without the sound, or none; and how long a command
/// has run for its end to be news. A page of an older state has no
/// `notify`: every kind is on then.
function notifyRows(ts) {
  const how = [['on', t('Notify')], ['quiet', t('Notify without the sound')], ['off', t('Do not notify')]];
  const kinds = [
    ['input', t('A command waits for input'), t('A command that stopped at a question (a password, a [y/N]), or a program that says it waits for you.')],
    ['failed', t('A command failed'), t('A command that ended with an exit status other than 0, however short it was.')],
    ['finished', t('A command finished'), t('A command that ended well after running long: as long as the row below says.')],
    ['bell', t('The bell rings'), t('The bell in a window that is not in front.')],
    ['program', t('A program sends its own'), t('A notification a program in the terminal sends itself (OSC 9, 777 or 99).')],
  ];
  const set = (ts.notify || {});
  const rows = kinds.map(([kind, label, tip]) => choice(label, `terminal.notify.${kind}`, set[kind] || 'on', how, { sub: true, tip }));
  rows.splice(3, 0, field(t('A command is long after'), 'terminal.longCommand', ts.longCommand ?? 10, { number: true, min: 1, max: 3600, step: 1, width: 70, unit: t('seconds'), sub: true,
    tip: t('How long a command has run for its end to be told, and to be listed in the Activity list when it ended in a tab you were not looking at.') }));
  return rows;
}

/// The terminals' manners: the clipboard, the questions asked, the
/// notifications, the shell integration and the renderer.
export function mannersSection(s) {
  const st = s.settings, ts = st.terminal;
  const bellSounds = ts.bell === 'sound' || ts.bell === 'both';
  return section(t('Manners'), [
    toggle(t('Copy on select'), 'terminal.copyOnSelect', ts.copyOnSelect),
    toggle(t('Ask before pasting several lines'), 'terminal.pasteProtection', ts.pasteProtection),
    toggle(t('Ask before closing a tab with a command running'), 'terminal.confirmClose', ts.confirmClose),
    choice(t('Bell'), 'terminal.bell', ts.bell, [['flash', t('Flash')], ['sound', t('Sound')], ['both', t('Flash and sound')], ['off', t('Neither')]], { tip: t('What the bell does: the terminal flashes when it is on screen, and the sound is the one picked below it. A tab out of sight is marked either way.') }),
    bellSounds ? soundRow('terminal.bellSound', ts.bellSound, t('The system\'s alert'), { sub: true, tip: t('The system\'s alert sound (as set in the system\'s Sound settings), another of the system\'s sounds or a file of your own. A sound picked plays once.') }) : null,
    toggle(t('Notifications'), 'terminal.notifications', ts.notifications, false, { tip: t('A tab out of sight finishes a command, waits for input, rings the bell or a program sends one of its own. A click on one brings the tab up.') }),
    ts.notifications ? soundRow('terminal.noticeSound', ts.noticeSound, t('None'), { sub: true, tip: st.platform === 'macos'
      ? t('What a notification sounds like. One of the system\'s sounds is played by macOS with the notification, and kept quiet with it in a Focus; a file of your own is played by Shellder itself.')
      : t('What a notification sounds like, played by Shellder itself.') }) : null,
    ...(ts.notifications ? notifyRows(ts) : []),
    toggle(t('Shell integration'), 'terminal.shellIntegration', ts.shellIntegration, false, { tip: t('A shell opened from the Console (bash, zsh or fish) marks its prompts and reports its directory. The Console can then jump between prompts (⌘↑, ⌘↓), open a new tab in the same directory, name the tab after it, tell when a command is done and ask before closing a tab with one running. Shells of tmux and screen sessions started earlier are not covered.') }),
    toggle(t('Keep temporary sessions in tmux'), 'terminal.keepShells', ts.keepShells, false, { tip: t('A new shell tab runs in a tmux session of its own on the host (tmux 3.2 or later). It stays when the connection drops, and any Shellder that logs in there can bring it back with what it showed.') }),
    ts.keepShells ? choice(t('Keep'), 'terminal.keepWhat', ts.keepWhat, [['unfinished', t('Unfinished')], ['all', t('All')]], { sub: true, tip: t('What stays when a window closes or Shellder quits. Unfinished: a shell with a command running, jobs in the background, or output you have not dealt with; the others end. All: every one.') }) : null,
    ts.keepShells ? field(t('Idle limit'), 'terminal.keepLimit', ts.keepLimit, { number: true, min: 0, max: 200, step: 1, width: 70, sub: true, tip: t('How many idle shells that no tab shows stay on a host. Over it, the ones used longest ago end. A shell at work or detached by hand is never ended.') }) : null,
    toggle(t('Draw with WebGL'), 'terminal.webgl', ts.webgl, false, { tip: t('Faster with much output. The letters are less crisp.') }),
  ]);
}


// MARK: the quick terminal

/// The recording of the quick terminal's key under way: the button that
/// shows it and what it shows otherwise. The page may be drawn again
/// meanwhile (the state changes with any host), and the new button takes
/// the recording over; once there is none on the page (another page is
/// shown), the next key goes where it would have gone and the recording
/// ends.
let recording = null;

function takeKey(e) {
  const r = recording;
  if (!r.btn.isConnected) { stopRecording(); return; }
  if (!keyOf(e)) return;   // a modifier alone: the key comes with it
  e.preventDefault(); e.stopPropagation();
  stopRecording();
  r.btn.classList.remove('primary');
  if (e.key === 'Escape') { r.btn.textContent = r.label(); return; }
  if (e.key === 'Backspace' || e.key === 'Delete') { setSetting('quickConsoleKey', null); return; }
  const mods = [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
  if (!mods.length || !e.code) { r.btn.textContent = r.label(); return; }
  setSetting('quickConsoleKey', [...mods, e.code].join('+'));
}

function stopRecording() {
  document.removeEventListener('keydown', takeKey, true);
  recording = null;
}

/// The key that brings the quick terminal in from an edge of the screen
/// in any application, recorded on a click: the next keys pressed (a
/// modifier with them), Esc leaves it, ⌫ takes it off; why the app could
/// not have it, when it could not; whose host its shell is on; and the
/// edge it comes from.
export function quickTerminalSection(s) {
  const st = s.settings;
  const label = () => st.quickConsoleKey ? describe(fromShortcut(st.quickConsoleKey)) : t('None');
  const btn = el('button', { class: recording ? 'primary' : '', title: t('Click, then press the keys to use') }, recording ? t('Press the keys…') : label());
  if (recording) recording = { btn, label };
  btn.onclick = () => {
    if (recording) return;
    recording = { btn, label };
    btn.textContent = t('Press the keys…');
    btn.classList.add('primary');
    document.addEventListener('keydown', takeKey, true);
  };
  const hosts = [[LOCAL, t('Local')], ...ownHosts(s).map(h => [h.alias, h.alias])];
  return section(t('Quick terminal'), [
    row([el('span.k', t('Key')), el('span.v', btn, st.quickConsoleKey ? el('button.borderless', { title: t('Take this key off'), onclick: () => setSetting('quickConsoleKey', null) }, icon('close')) : null)],
      { tip: t('The key works in any application. A shell on the host comes in from an edge of the pointer\'s screen, over all other windows, and goes away with the key again, with Esc at its prompt or when the keyboard moves elsewhere. The key needs a modifier, and one taken by the system or another application cannot be had.') }),
    st.quickKeyError ? row([el('span.k.orange.wraps', icon('warning'), ' ', t('The app could not have this key: {why}', { why: st.quickKeyError }))], { sub: true }) : null,
    choice(t('Host'), 'quickConsoleHost', st.quickConsoleHost || LOCAL, hosts, { sub: true }),
    choice(t('Comes from'), 'quickEdge', st.quickEdge || 'top',
      [['top', t('The top of the screen')], ['bottom', t('The bottom of the screen')], ['left', t('The left side of the screen')], ['right', t('The right side of the screen')]],
      { sub: true, tip: t('The edge of the screen the quick terminal slides in from and lies along. It is as long as that edge and a third of the screen deep until an edge of it is dragged.') }),
  ]);
}


// MARK: the Theme page

const SLOT_STORE = 'consoleprefs-themeslot';
/// The side being chosen for, 'light' or 'dark' terminals: the system's
/// look at first, then as last picked.
let slot = (() => { try { return localStorage.getItem(SLOT_STORE); } catch { return null; } })();
if (slot !== 'light' && slot !== 'dark') slot = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
let listScroll = 0;
let lastWrite = 0;
/// When this page last wrote a theme file: the window ignores the
/// change event that follows its own write (the list already shows it).
export const lastThemeWrite = () => lastWrite;

const ANSI_LABELS = () => [t('Black'), t('Red'), t('Green'), t('Yellow'), t('Blue'), t('Magenta'), t('Cyan'), t('White'), t('Bright black'), t('Bright red'), t('Bright green'), t('Bright yellow'), t('Bright blue'), t('Bright magenta'), t('Bright cyan'), t('Bright white')];
/// What a colour the palette does not set falls back on.
const FROM = { window: () => t("the window's"), foreground: () => t('the foreground'), background: () => t('the background'), accent: () => t('the accent'), text: () => t('unchanged'), xterm: () => t("xterm's") };
const themeName = th => th.id === 'default' ? t('Default') : th.name;
const slotKey = () => slot === 'dark' ? 'terminal.themeDark' : 'terminal.themeLight';

/// A palette in small: its background with its foreground and six
/// colours as bars.
function swatch(r) {
  return el('span.sw', { style: `background:${r.background.value}` },
    [r.foreground, r.ansi[1], r.ansi[2], r.ansi[3], r.ansi[4], r.ansi[5], r.ansi[6]].map(c => el('i', { style: `background:${c.value}` })));
}

/// A terminal's worth of the palette: a prompt, an `ls`, a diff, a
/// warning and an error, a selection and the cursor, then its sixteen
/// colours in a strip.
function sample(r) {
  const a = i => r.ansi[i].value;
  const span = (color, text) => el('span', { style: `color:${color}` }, text);
  const prompt = () => [span(a(10), 'user@host'), ':', span(a(12), '~/project'), ' $ '];
  const selStyle = `background:${withAlpha(r.selectionBackground.value, r.selectionBackground.from ? (r.dark ? 0.35 : 0.25) : 0.6)}` + (r.selectionForeground.value ? `;color:${r.selectionForeground.value}` : '');
  return el('div.td-sample', { style: `background:${r.background.value}; color:${r.foreground.value}` },
    el('div', prompt(), 'ls -l'),
    el('div', span(a(4), 'docs   src   ui'), '   ', span(a(2), 'build.sh'), '   README.md   ', span(a(6), 'latest.json')),
    el('div', prompt(), 'git diff --stat'),
    el('div', ' ui/console.js | 12 ', span(a(2), '++++++++'), span(a(1), '----')),
    el('div', span(a(3), 'warning'), ': ', el('span', { style: selStyle }, 'selected text'), ' and ', span(a(5), 'magenta')),
    el('div', span(a(9), 'error'), ': ', span(a(14), 'cyan'), ', ', span(a(13), 'magenta'), ', ', span(a(11), 'yellow'), ', ', span(a(8), 'dim')),
    el('div', prompt(), el('span.cursor', { style: `background:${r.cursor.value}; color:${r.cursorAccent.value}` }, 'a')),
    el('div.strip', r.ansi.map((c, i) => el('i', { title: ANSI_LABELS()[i], style: `background:${c.value}` }))));
}

/// The Theme page: the palettes on the left (the window's own colours,
/// the built-in ones, the user's theme files), each with a swatch, the
/// one chosen for the side marked; a click chooses the one clicked
/// for the side picked at the top (light or dark terminals, the group's
/// button in a Console says which a terminal is) and the right shows it:
/// a sample terminal in its colours and every colour it sets, with what
/// an unset one falls back on. A colour is changed with its well; a
/// theme file takes the change (its line replaced, the rest of the
/// file kept, the terminals following), a built-in palette or the
/// default is copied to a theme file first, on a question. A theme file
/// can be renamed and deleted (the pencil and the bin beside Duplicate,
/// or a row's menu, a right click, which also chooses a palette for a
/// side); a built-in palette cannot.
export function themePage(s, files) {
  const ts = s.settings.terminal;
  const isDark = slot === 'dark';
  const chosen = isDark ? ts.themeDark : ts.themeLight;
  const id = THEMES.some(x => x.id === chosen) ? chosen : 'default';
  const th = THEMES.find(x => x.id === id);
  const file = th.file ? files.find(f => f.name === th.name) : null;
  /// A theme file gone: the sides that had it get the default.
  const unchoose = async x => {
    if (ts.themeLight === x.id) await setSetting('terminal.themeLight', 'default');
    if (ts.themeDark === x.id) await setSetting('terminal.themeDark', 'default');
  };
  const duplicate = async x => {
    const a = await dialog({ title: t('Duplicate the palette'), message: t('A copy as a theme file in the themes folder, yours to change colour by colour.'), input: true, preset: t('{name} copy', { name: themeName(x) }), action: t('Duplicate') });
    if (!a.ok || !a.value) return;
    const name = a.value;
    if (/[/\\]/.test(name) || name.startsWith('.')) { toast(t('Not a file name: {name}', { name }), true); return; }
    if (files.some(f => f.name.toLowerCase() === name.toLowerCase())) { toast(t('There is a theme file named {name} already', { name }), true); return; }
    // The list knows the file before the app says so: the state change
    // that follows draws the copy, not a fallback.
    const text = themeText(resolveTheme(x.id, isDark));
    try {
      lastWrite = Date.now();
      await invoke('theme_write', { name, text });
      files.push({ name, text });
      files.sort((a, b) => a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0);
      setThemeFiles(files);
      await setSetting(slotKey(), 'file:' + name);
    } catch (e) { toast(String(e), true); }
  };
  /// A theme file gets another name; the sides that had it follow.
  const rename = async x => {
    if (!x.file) return;
    const a = await dialog({ title: t('Rename the theme file'), input: true, preset: x.name, action: t('Rename') });
    if (!a.ok || !a.value || a.value === x.name) return;
    const to = a.value;
    if (/[/\\]/.test(to) || to.startsWith('.')) { toast(t('Not a file name: {name}', { name: to }), true); return; }
    if (files.some(f => f.name.toLowerCase() === to.toLowerCase())) { toast(t('There is a theme file named {name} already', { name: to }), true); return; }
    try {
      lastWrite = Date.now();
      await invoke('theme_rename', { name: x.name, to });
      const f = files.find(y => y.name === x.name); f.name = to;
      files.sort((a, b) => a.name.toLowerCase() < b.name.toLowerCase() ? -1 : a.name.toLowerCase() > b.name.toLowerCase() ? 1 : 0);
      setThemeFiles(files);
      if (ts.themeLight === x.id) await setSetting('terminal.themeLight', 'file:' + to);
      if (ts.themeDark === x.id) await setSetting('terminal.themeDark', 'file:' + to);
      // Chosen for no side, nothing in the state changes: drawn here.
      if (ts.themeLight !== x.id && ts.themeDark !== x.id) redraw();
    } catch (e) { toast(String(e), true); }
  };
  /// A theme file is deleted. Chosen for no side, nothing in the state
  /// changes: drawn here.
  const remove = async x => {
    if (!x.file) return;
    const a = await dialog({ title: t('Delete the theme file {name}?', { name: x.name }), message: t('The terminals using it get the default colours.'), action: t('Delete'), destructive: true });
    if (!a.ok) return;
    try {
      lastWrite = Date.now();
      await invoke('theme_delete', { name: x.name });
      files.splice(files.findIndex(f => f.name === x.name), 1);
      setThemeFiles(files);
      await unchoose(x);
      if (ts.themeLight !== x.id && ts.themeDark !== x.id) redraw();
    } catch (e) { toast(String(e), true); }
  };

  // The left: the side, the list, the folder.
  const seg = el('div.seg', { title: t("The colours of a light and of a dark terminal are chosen apart; the group's sun-and-moon button in a Console says which a terminal is.") },
    ['light', 'dark'].map(x => el('button', { class: slot === x ? 'active' : '', onclick: () => { if (slot === x) return; slot = x; try { localStorage.setItem(SLOT_STORE, x); } catch {} redraw(); } },
      icon(x === 'light' ? 'sun' : 'moon'), x === 'light' ? t('Light') : t('Dark'))));
  const list = el('div.tl-list');
  const items = {};
  const item = x => {
    const r = resolveTheme(x.id, isDark);
    const e = el('div.tl-item', { class: x.id === id ? 'active' : '', onclick: () => { if (x.id !== id) setSetting(slotKey(), x.id); },
      oncontextmenu: ev => { ev.preventDefault(); menuAt(ev.clientX, ev.clientY, [
        { title: t('Use for light terminals'), icon: 'sun', disabled: ts.themeLight === x.id, run: () => setSetting('terminal.themeLight', x.id) },
        { title: t('Use for dark terminals'), icon: 'moon', disabled: ts.themeDark === x.id, run: () => setSetting('terminal.themeDark', x.id) },
        { sep: true },
        { title: t('Duplicate…'), icon: 'duplicate', run: () => duplicate(x) },
        x.file ? { title: t('Rename…'), icon: 'pencil', run: () => rename(x) } : null,
        x.file ? { title: t('Delete the theme file'), icon: 'trash', run: () => remove(x) } : null,
      ]); } },
      swatch(r), el('span.name', themeName(x)));
    items[x.id] = e;
    return e;
  };
  const builtIn = THEMES.filter(x => x.id !== 'default' && !x.file), own = THEMES.filter(x => x.file);
  append(list, [item(THEMES[0]), el('div.tl-group', t('Built in')), builtIn.map(item),
    own.length ? [el('div.tl-group', t('Theme files')), own.map(item)] : null]);
  list.onscroll = () => { listScroll = list.scrollTop; };
  const openFolder = async () => { try { const dir = await invoke('themes_dir'); await invoke('open_path', { path: dir, editor: false }); } catch (e) { toast(String(e), true); } };
  const left = el('div.tl', seg, list,
    el('div.tl-foot', el('button', { onclick: openFolder, title: t('One file per theme, in Ghostty\'s format: `background = 1d1f21`, `foreground = c5c8c6`, `palette = 0=#1d1f21` up to 15, with `cursor-color`, `cursor-text`, `selection-background` and `selection-foreground` when present. Ghostty\'s themes and the Ghostty exports of iTerm2-Color-Schemes go in as they are. The file\'s name is the theme\'s.') }, icon('folder'), ' ', t('Open the themes folder'))));

  // The right: the palette chosen, its sample and its colours.
  let r = resolveTheme(id, isDark);
  const kind = id === 'default' ? t("The window's own colours, light or dark as the terminal is; xterm's sixteen.")
    : th.file ? t('A theme file in the themes folder. A colour changed here is written to it.')
    : t('Built in. Duplicate it to change its colours.');
  const head = el('div.td-head', el('div.text', el('div.title', themeName(th)), el('div.caption', kind)),
    el('div.acts', el('button', { onclick: () => duplicate(th), title: t('Duplicate') }, icon('duplicate')),
      th.file ? el('button', { onclick: () => rename(th), title: t('Rename the theme file') }, icon('pencil')) : null,
      th.file ? el('button', { onclick: () => remove(th), title: t('Delete the theme file') }, icon('trash')) : null));
  let sampleEl = sample(r);

  // A colour's row: its name, its value or what it falls back on, its
  // well, and for a file's own colour an × that takes it out again.
  const rows = [];
  let timer = null;
  const write = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { lastWrite = Date.now(); invoke('theme_write', { name: file.name, text: file.text }).catch(e => toast(String(e), true)); }, 250);
  };
  /// The file gets `key` (its `index` for the palette) set to `value`,
  /// null taking it out; the page follows at once, the file a moment
  /// later, the terminals with it.
  const edit = (key, index, value) => {
    file.text = editThemeText(file.text, key, index, value);
    setThemeFiles(files);
    r = resolveTheme(id, isDark);
    const fresh = sample(r); sampleEl.replaceWith(fresh); sampleEl = fresh;
    for (const u of rows) u(r);
    const it = items[id]; if (it) it.firstChild.replaceWith(swatch(r));
    write();
  };
  const colourRow = (label, idx, pick, key, index, required = false) => {
    const from = el('span.from');
    const well = el('input', { type: 'color' });
    const reset = required ? null : el('button.borderless.reset', { title: t('Take this colour out of the file: it falls back') }, icon('close'));
    const update = rr => {
      const c = pick(rr);
      from.textContent = c.from ? FROM[c.from]() : c.value;
      from.classList.toggle('fb', !!c.from);
      if (document.activeElement !== well) well.value = c.value || rr.foreground.value;
      if (reset) reset.classList.toggle('hidden', !!c.from);
    };
    update(r);
    if (file) {
      well.oninput = () => edit(key, index, well.value);
      if (reset) reset.onclick = () => edit(key, index, null);
    } else {
      // Not a file: the well is the question, the picker is not opened.
      well.onclick = e => { e.preventDefault(); duplicate(th); };
      well.title = t('Duplicate the palette to change its colours');
      if (reset) reset.classList.add('hidden');
    }
    rows.push(update);
    return el('div.trow', el('span.k', idx !== null ? el('span.idx', String(idx)) : null, label), from, well, reset);
  };
  const colours = el('div.card.td-colours',
    colourRow(t('Background colour'), null, x => x.background, 'background', null, true),
    colourRow(t('Foreground colour'), null, x => x.foreground, 'foreground', null, true),
    colourRow(t('Cursor'), null, x => x.cursor, 'cursor-color', null),
    colourRow(t('Text under the cursor'), null, x => x.cursorAccent, 'cursor-text', null),
    colourRow(t('Selection'), null, x => x.selectionBackground, 'selection-background', null),
    colourRow(t('Selected text'), null, x => x.selectionForeground, 'selection-foreground', null));
  const ansi = el('div.card.td-colours', r.ansi.map((c, i) => colourRow(ANSI_LABELS()[i], i, x => x.ansi[i], 'palette', i)));
  const right = el('div.td', head, sampleEl, colours,
    el('div.td-sub', t('The sixteen colours a program names (palette 0 to 15 in the file): the normal eight and the bright eight.')), ansi);

  const page = el('div.themepage', left, right);
  const redraw = () => page.replaceWith(themePage(s, files));
  requestAnimationFrame(() => { list.scrollTop = listScroll; });
  return page;
}
