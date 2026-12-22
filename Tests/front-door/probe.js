// What the app opens with, said by its own pages: loaded into every page
// of a debug build by SHELLDER_PROBE (Tests/front-door.sh; `serve.py`
// puts `window.__DOOR` in front of this file). The first page has to be
// this machine's Console; its Targets panel has to have this machine and
// the two hosts of the test's ssh config, each with a lock and a + and
// no Connect switch; Host Settings in fd-db's row menu opens the Host
// Settings window, whose page has to come up with
// fd-db selected, and the menu bar item's panel, asked for from there,
// lists nothing, counts the tab at rest and goes with Esc. The Console's tabs have to be this machine's: the
// pages of a copy with a state directory of its own keep their storage
// apart, and a layout of another copy's, with tabs on its hosts, is
// none of this one's to bring back.
(async () => {
  'use strict';
  const DOOR = window.__DOOR;
  const T = window.__TAURI__;
  const label = T.window.getCurrentWindow().label;
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  // One request at a time, so the lines arrive in their order.
  let said = Promise.resolve();
  const say = line => {
    said = said.then(() => new Promise(done => {
      const img = new Image();
      img.onload = img.onerror = done;
      img.src = `${DOOR.origin}/say?l=${encodeURIComponent(line)}&t=${Date.now()}${Math.random()}`;
    }));
    return said;
  };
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

  try {
    await say(`page ${label}`);
    if (label.startsWith('console-')) {
      // The left side bar opens on Targets; the hosts are resolved a
      // moment after the start, and the panel follows the state.
      const rows = await until('the hosts in the Targets panel', 10000, () => { const r = $$('.tlist .trow'); return r.length >= 3 && r; });
      const names = rows.map(r => r.querySelector('.name').textContent);
      await say(`the Targets panel has ${names.join(', ')}`);
      if (names.slice(1).join(',') !== 'fd-web,fd-db') throw new Error(`the hosts of the panel are ${names.slice(1).join(',')}`);
      for (const r of rows.slice(1)) {
        if (r.querySelector('.switch')) throw new Error('a Connect switch on a host row');
        if (!r.querySelector('.rowbtn.lock') || !r.querySelector('.rowbtn.add')) throw new Error('a host without its lock or its +');
      }
      if (!$('#left-body .lhead .rowbtn')) throw new Error('no Host Settings button in the panel');
      // The card of the host shown (this machine), open right under its
      // row: its summary and the Files window's button.
      const summary = await until('the summary in the card', 10000, () => $('.tcard.open > .trow + .tbody .tstat .meter'));
      await say(`the summary in the card is ${summary.textContent}`);
      if ($$('.tcard.open').length !== 1 || $('.tcard.open .trow .name').textContent !== names[0]) throw new Error('the card open is not that of this machine, or not the only one');
      if (!$('.tcard.open .thead .rowbtn')) throw new Error('a card without the button of the Files window');
      if ($('.sidetabs .tab[data-key=files]')) throw new Error('a Files panel in the right side bar');
      const head = $('.sidehost .label');
      await say(`the right side bar shows ${head ? head.textContent : 'nothing'}`);
      // Long enough for a main window opened by itself to have said so,
      // and for a layout kept by another copy to have come back.
      await sleep(1500);
      const tabs = window.__shellder.terms;
      await say(`the Console has ${tabs.length} tab${tabs.length === 1 ? '' : 's'}, the page keeps ${localStorage.length} thing${localStorage.length === 1 ? '' : 's'}`);
      const others = [...new Set(tabs.map(x => x.host).filter(h => h !== 'this machine'))];
      if (others.length) throw new Error(`tabs on ${others.join(', ')}: the page's storage is not this copy's own`);
      await say('asking for the Host Settings window');
      const at = rows[2].getBoundingClientRect();
      rows[2].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: at.left + 20, clientY: at.top + 8 }));
      const item = await until('the row\'s menu', 5000, () => $$('.menu .item').find(i => i.querySelector('.icon') && /Host Settings/.test(i.textContent)));
      item.click();
      return;
    }
    if (label === 'main') {
      const row = await until('a host selected in the main window', 10000, () => $('.host-row.selected'));
      await say(`the main window is on ${row.dataset.alias}`);
      if (row.dataset.alias !== 'fd-db') throw new Error(`the main window opened on ${row.dataset.alias}, not on fd-db`);
      await say('asking for the menu bar panel');
      await T.core.invoke('open_window', { which: 'tray' });
      return;
    }
    // The menu bar item's panel: no tab has anything to say and no host
    // is switched on, so it says so, counts the Console's shell among
    // the tabs at rest, and Esc puts it away.
    if (label === 'tray') {
      const rest = await until('the tab at rest in the panel', 10000, () => { const r = $('.tpanel .tfoot .rest'); return r && r.textContent.match(/[0-9]/) && r.textContent; });
      const none = $('.tpanel .anone');
      await say(`the panel says: ${none ? none.textContent : 'rows'}; ${rest}`);
      if (!none || $$('.tpanel .arow').length) throw new Error('rows in a panel with nothing to list');
      if (!$('.tpanel .tfoot button')) throw new Error('no way to the app from the panel');
      await until('the panel as tall as its line', 5000, () => innerHeight < 200);
      await say(`the panel is ${innerHeight} points tall`);
      dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await until('the panel put away', 5000, () => document.visibilityState === 'hidden');
      await say('the panel went with Esc');
      await say('DONE');
    }
  } catch (e) {
    await say(`FAIL ${label}: ${e && e.message || e}`);
  }
})();
