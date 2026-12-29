// One task on two clients, each saying what its page finds
// (Tests/task-clients.sh, `serve.py`): a Console, whose ssh config names
// one host, the box, and the phone's page with the same config and ssh
// in the process. The Console begins a task in a directory of the box
// and opens a shell in it on a host that only the box knows; the phone
// opens the task from the box, has both shells as they were and adds a
// tab; the Console says that it is open elsewhere, takes it back with
// that tab in it, puts it away, opens it again from the box's card and
// ends it, and its shells with it. The steps wait for each other
// through the server.
(async () => {
  'use strict';
  const DOOR = window.__DOOR;
  const T = window.__TAURI__;
  const invoke = T.core.invoke;
  const label = T.window.getCurrentWindow().label;
  // The clock is the server's: a window nobody can see (the screen is
  // locked) has its timers held back by WebKit, for minutes in the end,
  // and the page takes itself for hidden.
  const due = new Map();
  let nextTimer = 1e9;
  const timer = again => (f, ms = 0, ...args) => { due.set(++nextTimer, { f, args, at: performance.now() + ms, every: again ? Math.max(ms, 40) : 0 }); return nextTimer; };
  for (const [set, clear, again] of [['setTimeout', 'clearTimeout', false], ['setInterval', 'clearInterval', true]]) {
    const was = window[clear].bind(window);
    window[set] = timer(again);
    window[clear] = id => { if (!due.delete(id)) was(id); };
  }
  const early = [...window.__FRAMES.entries()];
  for (const [id] of early) window.cancelAnimationFrame(id);
  window.requestAnimationFrame = f => window.setTimeout(() => f(performance.now()), 16);
  window.cancelAnimationFrame = id => window.clearTimeout(id);
  for (const [, f] of early) window.requestAnimationFrame(f);
  // What goes wrong in the page is said: an error in a mark's handler
  // stops the terminal, and nothing else tells.
  window.addEventListener('error', e => say(`FAIL ${label}: ${e.message} (${e.filename}:${e.lineno})`));
  const tick = () => {
    const now = performance.now();
    for (const [id, d] of [...due]) {
      if (d.at > now || !due.has(id)) continue;
      if (d.every) d.at = now + d.every; else due.delete(id);
      try { d.f(...d.args); } catch (e) { say(`FAIL ${label}: ${e.stack || e}`); }
    }
    const img = new Image();
    img.onload = img.onerror = tick;
    img.src = `${DOOR.origin}/wait?t=${now}${Math.random()}`;
  };
  Object.defineProperty(document, 'hidden', { get: () => false });
  document.hasFocus = () => true;

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  let said = Promise.resolve();
  const say = line => {
    said = said.then(() => new Promise(done => {
      const img = new Image();
      img.onload = img.onerror = done;
      img.src = `${DOOR.origin}/say?l=${encodeURIComponent(line)}&t=${Date.now()}${Math.random()}`;
    }));
    return said;
  };
  tick();
  async function until(what, ms, test) {
    const t = performance.now();
    for (;;) {
      const got = test();
      if (got) return got;
      if (performance.now() - t > ms) throw new Error(`${what}: not within ${Math.round(ms / 1000)} s`);
      await sleep(50);
    }
  }
  const $ = q => document.querySelector(q);
  const $$ = q => [...document.querySelectorAll(q)];
  // What the tab's terminal holds, the lines scrolled away included.
  const text = x => {
    const b = x.term.buffer.active;
    const lines = [];
    for (let i = 0; i < b.length; i++) lines.push(b.getLine(i).translateToString(true));
    return lines.join('\n');
  };
  const type = (x, s) => invoke('term_write', { id: x.id, data: s });
  const menuItem = async (target, title) => {
    const r = target.getBoundingClientRect();
    target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 8, clientY: r.top + 8 }));
    return until(`“${title}” in the menu`, 5000, () => $$('.menu .item').find(i => i.textContent.trim() === title))
      .catch(e => { throw new Error(`${e.message}; it has ${$$('.menu .item').map(i => i.textContent.trim()).join(', ')}`); });
  };

  // The server answers once the other client has said that it is there.
  const wait = step => new Promise((done, no) => {
    const img = new Image();
    const t = performance.now();
    img.onload = img.onerror = () => performance.now() - t > 39000 ? no(new Error(`the other client did not get to ${step}`)) : done();
    img.src = `${DOOR.origin}/until?s=${step}&t=${Math.random()}`;
  });
  const reached = step => say(`STEP ${step}`);
  const runs = async (x, command, line) => {
    await type(x, command + '\r');
    await until(`the line ${line}`, 15000, () => text(x).split('\n').includes(line));
  };

  // (A click on the button of the panel that is open folds the side bar.)
  const panel = n => { const b = $$('#ltabs .tab')[n]; if (!b.classList.contains('active')) b.click(); };

  async function desktop() {
    const S = window.__shellder;
    await until('the first tab', 10000, () => S.terms.length);
    panel(1);
    const card = () => $$('.tcard').find(c => c.querySelector('.trow .name').textContent === 'box');
    (await until('the box', 10000, card)).querySelector('.trow').click();
    card().querySelector('.rowbtn.add').click();
    const field = await until('the picker', 20000, () => $('.menu.folders.pickany input.path'));
    field.value = '/home/t/work';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    const x = await until('the task\'s shell', 15000, () => S.terms.find(y => y.host === 'box' && y.id !== null));
    if (!x.keep) throw new Error('the shell on the box is no temporary session');
    await until('its directory', 15000, () => x.cwd === '/home/t/work');
    await runs(x, 'mark=box; echo on-"$mark"', 'on-box');
    // The host only the box knows, from the + of the tab row.
    const add = $$('.termtabs .add').find(b => b.offsetParent);
    (await menuItem(add, 'box › inner')).click();
    const y = await until('the shell behind the box', 30000, () => S.terms.find(z => z.host === 'box~inner' && z.id !== null));
    await runs(y, 'mark=in; echo on-"$mark"-$(cat /etc/inside)', 'on-in-inside');
    await say('a task on the box, with a shell on a host only the box knows');
    const rows = await until('the task in the card', 15000, () => { const r = card().querySelector('.tdirs .krow.here'); return r && r.title.endsWith('~/work') && r; }).catch(async e => { throw new Error(`${e.message}: ${card().textContent} / ${JSON.stringify(await invoke('tasks_list', { host: 'box' }).catch(String)).slice(0, 300)}`); });
    const name = rows.querySelector('.name').textContent;
    await until('both tabs to be written', 8000, () => true);
    await sleep(3000);
    const kept = await invoke('tasks_list', { host: 'box' });
    if (kept.length !== 1 || JSON.stringify(kept).split('"keep"').length !== 3) throw new Error(`the box keeps ${JSON.stringify(kept)}`);
    await reached('begun');

    await wait('changed');
    panel(0);
    const taken = await until('the task open elsewhere', 25000, () => $('.apanel .ktask.taken'));
    if (!taken.textContent.includes('Open elsewhere') || !taken.textContent.includes(name)) throw new Error(`the row says ${taken.textContent}`);
    await until('its terminals to end', 5000, () => x.ended && y.ended);
    await say('the Console says that the task is open elsewhere');
    taken.querySelector('.krow').click();
    const back = await until('the task back with the phone\'s tab', 25000, () => { const all = S.terms.filter(z => z.host.startsWith('box')); return all.length === 3 && all.every(z => z.id !== null) && all; });
    const a = back.find(z => z.keep === x.keep), b = back.find(z => z.keep === y.keep);
    if (!a || !b) throw new Error('a shell of the task did not come back');
    await runs(a, 'echo same-"$mark"', 'same-box');
    await runs(b, 'echo same-"$mark"', 'same-in');
    if (!text(a).includes('on-phone-box')) throw new Error('what the phone typed is not there');
    if (S.task().dir !== '/tmp') throw new Error(`the task is in ${S.task().dir}, not where the phone put it`);
    await say('taken back: three tabs, the same shells');
    await reached('back');
    await wait('lost');

    // Put away and opened again from the card.
    panel(1);
    const row = here => until(here ? 'the task open' : 'the task in the card', 15000, () => { const r = card() && card().querySelector('.tdirs .krow'); return r && r.classList.contains('here') === here && r; });
    (await menuItem(await row(true), 'Close')).click();
    await until('its tabs to go', 8000, () => !S.terms.some(z => z.host.startsWith('box')));
    if (JSON.parse(localStorage.getItem('kept-detached') || '[]').length) throw new Error('the shells of a task put away are listed as detached');
    const r = await row(false);
    if (r.querySelector('.name').textContent !== name) throw new Error('another name in the card');
    await sleep(500);
    r.click();
    const again = await until('the task opened again', 25000, () => { const all = S.terms.filter(z => z.host.startsWith('box')); return all.length === 3 && all.every(z => z.id !== null) && all.find(z => z.keep === x.keep); });
    await runs(again, 'echo again-"$mark"', 'again-box');
    await say('put away and opened again');
    (await menuItem(await row(true), 'End')).click();
    await until('its tabs to go', 8000, () => !S.terms.some(z => z.host.startsWith('box')));
    await until('the card to be empty', 15000, () => card().querySelector('.tdirs .note'));
    await sleep(1500);
    if ((await invoke('tasks_list', { host: 'box' })).length) throw new Error('the box still keeps the task');
    for (const h of ['box', 'box~inner']) {
      const left = await invoke('kept_shells', { host: h });
      if (left.length) throw new Error(`${left.length} shells left on ${h}`);
    }
    await say('ended, with its shells on both hosts');
    await say('DONE');
  }

  async function phone() {
    await wait('begun');
    const P = window.__phone;
    P.go({ kind: 'host', host: 'box', seg: 'tasks' });
    const row = await until('the task on the phone', 25000, () => $$('.row').find(r => r.textContent.includes('~/work')));
    await say(`the phone lists ${row.textContent.trim()}`);
    // Its directory changed there, one that is not there asked again; and
    // a task of the phone's own in a directory typed.
    const form = async (title, values) => {
      const d = await until(`the sheet “${title}”`, 15000, () => $$('.drawer').find(e => e.querySelector('h3') && e.querySelector('h3').textContent === title));
      [...d.querySelectorAll('input')].forEach((i, n) => { if (values[n] !== null) i.value = values[n]; });
      d.querySelector('button.primary').click();
      await until('the sheet to go', 5000, () => !d.isConnected);
    };
    row.querySelector('button').click();
    (await until('Edit… in its menu', 5000, () => $$('.drawer .row').find(r => r.textContent === 'Edit…'))).click();
    await form('Edit task', ['~/nowhere', null]);
    await form('Edit task', ['/tmp/', null]);
    const there = await until('the task in /tmp', 15000, () => $$('.row').find(r => r.textContent.endsWith('/tmp')));
    $$('.row').find(r => r.textContent === 'New task').click();
    await form('New task', ['~/work', 'Reef']);
    const own = await until('its shell', 20000, () => P.tabs.find(x => x.id !== null && x.cwd === '/home/t/work'));
    let mine = null;
    for (let i = 0; i < 40 && !mine; i++) { await sleep(250); mine = (await invoke('tasks_list', { host: 'box' })).find(r => r.task.name === 'Reef'); }
    if (!mine || mine.task.dir !== '/home/t/work') throw new Error(`the box keeps ${JSON.stringify(mine)}`);
    P.closeTab(own, false);
    await until('it closed', 5000, () => !P.tabs.length);
    await say('the phone changed the task\'s directory and began one of its own');
    P.go({ kind: 'host', host: 'box', seg: 'tasks' });
    (await until('the task again', 15000, () => $$('.row').find(r => r.textContent.endsWith('/tmp')))).click();
    await until('its two tabs', 30000, () => P.tabs.length === 2 && P.tabs.every(x => x.id !== null));
    const [x, y] = P.tabs;
    if (x.group !== y.group || y.host !== 'box~inner') throw new Error('its tabs are not one group, or not on their hosts');
    await until('what the shells showed', 10000, () => text(x).includes('on-box') && text(y).includes('on-in-inside'));
    await runs(x, 'echo on-phone-"$mark"', 'on-phone-box');
    await runs(y, 'echo on-phone-"$mark"', 'on-phone-in');
    P.openTab('box', { group: x.group, after: y });
    await until('the third tab', 15000, () => P.tabs.length === 3 && P.tabs[2].id !== null);
    await sleep(3500);
    await say('the phone has both shells as they were, the host behind the box through it');
    await reached('changed');
    await wait('back');
    await until('the phone\'s terminals to end', 10000, () => P.tabs.every(z => z.ended));
    await reached('lost');
  }

  try {
    await say(`page ${label}`);
    await sleep(800);
    if (label === 'phone') await phone(); else if (label.startsWith('console-')) await desktop();
  } catch (e) {
    await say(`FAIL ${label}: ${e && e.message || e}`);
  }
})();
