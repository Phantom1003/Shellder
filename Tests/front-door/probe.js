// What the app opens with, said by its own pages: loaded into every page
// of a debug build by SHELLDER_PROBE (Tests/front-door.sh; `serve.py`
// puts `window.__DOOR` in front of this file). The first page has to be
// this machine's Console; its Targets panel has to have this machine and
// the two hosts of the test's ssh config, each with a lock and a + and
// no Connect switch; its right side bar has to have a part for this
// machine and take another host's; Host Settings in fd-db's row menu
// opens the Host Settings window, whose page has to come up with
// fd-db selected. Before that *Open here* in the Files window has to
// begin a task in the Console, twice: in the one that is open, and,
// that one closed, in one opened for it, whose own tabs come back too. The Console's tabs have to be this machine's: the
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

  // Kept in the pages' storage, which is this copy's own: 'closed' once
  // the first Console has gone, for the Files window and the next one.
  const STEP = 'front-door-step';
  const step = () => localStorage.getItem(STEP);
  const opened = name => until(`a shell in ${name}`, 15000, () => window.__shellder.terms.find(x => x.host === 'this machine' && x.cwd === `${DOOR.dir}/${name}`));
  const showTargets = () => { if (!$('.tlist')) $$('#ltabs .tab').find(b => b.getAttribute('aria-label') === 'Targets').click(); };
  const settings = async rows => {
    await say('asking for the Host Settings window');
    const at = rows[2].getBoundingClientRect();
    rows[2].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: at.left + 20, clientY: at.top + 8 }));
    const item = await until('the row\'s menu', 5000, () => $$('.menu .item').find(i => i.querySelector('.icon') && /Host Settings/.test(i.textContent)));
    item.click();
  };

  try {
    await say(`page ${label}`);
    if (label.startsWith('files-')) {
      const openHere = async name => {
        // Once the pane has its first folder, home, or that would come after.
        await until('the Files window\'s first listing', 10000, () => $('tr[data-path]'));
        await T.core.invoke('files_set_root', { host: 'this machine', pane: 'left', path: DOOR.dir });
        const row = await until(`the folder ${name}`, 10000, () => $$('tr[data-path]').find(r => r.dataset.path === `${DOOR.dir}/${name}`));
        const at = row.getBoundingClientRect();
        row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: at.left + 20, clientY: at.top + 6 }));
        const item = await until('Open here in the folder\'s menu', 5000, () => $$('.menu .item').find(i => i.textContent === 'Open here'));
        await say(`Open here on ${name}`);
        item.click();
      };
      await openHere('one');
      await until('the Console to close', 30000, () => step() === 'closed');
      await sleep(1500);
      await openHere('two');
      return;
    }
    if (label.startsWith('console-') && step() === 'closed') {
      await opened('two');
      // (A tab brought back has its directory as `was` until its shell says it.)
      const dirs = window.__shellder.terms.map(x => x.cwd || x.was).filter(d => d && d.startsWith(DOOR.dir)).map(d => d.slice(DOOR.dir.length + 1)).sort();
      await say(`the Console opened for it has tabs in ${dirs.join(', ')}`);
      if (dirs.join(',') !== 'one,two') throw new Error('a tab missing, or there twice');
      localStorage.removeItem(STEP);
      showTargets();
      await settings(await until('the hosts in the Targets panel', 10000, () => { const r = $$('.tlist .trow'); return r.length >= 3 && r; }));
      return;
    }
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
      if ($$('#left-body .lhead .rowbtn').length !== 3) throw new Error('the panel without its buttons: reload, edit, Host Settings');
      // The card of the host shown (this machine), open right under its
      // row: its summary and the tasks it keeps, which is the one the
      // window began with, named after a colour and a thing.
      const summary = await until('the summary in the card', 10000, () => $('.tcard.open > .trow + .tbody .tstat .meter'));
      await say(`the summary in the card is ${summary.textContent}`);
      if ($$('.tcard.open').length !== 1 || $('.tcard.open .trow .name').textContent !== names[0]) throw new Error('the card open is not that of this machine, or not the only one');
      const first = await until('the first task in the card', 10000, () => $('.tcard.open .tdirs .krow.here'));
      const named = first.querySelector('.name').textContent;
      await say(`the card lists the task ${named} in ${first.querySelector('.where').textContent}`);
      if (!/^\S+ \S+$/.test(named) || $$('.tcard.open .tdirs .krow').length !== 1) throw new Error('not one task with a name of two words');
      if (!$('.sidetabs .tab[data-key=files]')) throw new Error('no Files panel in the right side bar');
      // The right side bar: one part, that of the task's machine; a host
      // added comes above it with the same buttons, and is taken out
      // again by its own.
      const parts = () => $$('#side-body .part');
      const hostOf = p => p.querySelector('.who .label').textContent;
      await until('a part in the right side bar', 10000, () => parts().length === 1);
      await say(`the right side bar shows ${hostOf(parts()[0])}`);
      if (hostOf(parts()[0]) !== names[0]) throw new Error('the part is not this machine');
      $('#side-head .addhost').click();
      const add = await until('the hosts to add', 5000, () => $$('.menu .item').find(i => i.textContent === 'fd-web'));
      add.click();
      await until('a second part', 5000, () => parts().length === 2);
      const [a, b] = parts();
      const buttons = p => p.querySelectorAll('.parthead button').length;
      if (buttons(a) !== buttons(b)) throw new Error(`one part has ${buttons(a)} buttons in its head, the other ${buttons(b)}`);
      if (hostOf(a) !== 'fd-web' || hostOf(b) !== names[0]) throw new Error('the host added is not above the one there was');
      a.querySelector('.parthead .rowbtn:last-child').click();
      await until('the part to go', 5000, () => parts().length === 1);
      await say('a host was added to the right side bar and taken out');
      // A part folded is right under the one above, not at the column's
      // foot: in the Diff panel, which has a line to say of a home that
      // is no git tree.
      $('.sidetabs .tab[data-key=diff]').click();
      await until('the Diff panel', 5000, () => $('.sidetabs .tab.active[data-key=diff]') && parts().length === 1 && $('#side-body .partin').textContent);
      $('#side-head .addhost').click();
      (await until('the hosts to add', 5000, () => $$('.menu .item').find(i => i.textContent === 'fd-web'))).click();
      await until('a second part', 5000, () => parts().length === 2);
      parts()[1].querySelector('.fold').click();
      await until('the part to fold', 5000, () => parts()[1] && parts()[1].classList.contains('shut'));
      const foot = $('#side-body').getBoundingClientRect().bottom, end = parts()[1].getBoundingClientRect().bottom;
      await say(`the folded part ends ${Math.round(foot - end)} above the column's foot`);
      if (foot - end < 100) throw new Error('the folded part is at the foot of the column');
      // Long enough for a main window opened by itself to have said so,
      // and for a layout kept by another copy to have come back.
      await sleep(1500);
      const tabs = window.__shellder.terms;
      await say(`the Console has ${tabs.length} tab${tabs.length === 1 ? '' : 's'}, the page keeps ${localStorage.length} thing${localStorage.length === 1 ? '' : 's'}`);
      const others = [...new Set(tabs.map(x => x.host).filter(h => h !== 'this machine'))];
      if (others.length) throw new Error(`tabs on ${others.join(', ')}: the page's storage is not this copy's own`);
      // The row's +: a tree of folders and files, a folder begins a task
      // with a shell in it, a file one with its preview.
      const pick = async (path, name) => {
        $('.tcard.open .trow .rowbtn.add').click();
        const field = await until('the picker', 10000, () => $('.menu.folders.pickany input.path'));
        field.value = path;
        field.dispatchEvent(new Event('input', { bubbles: true }));
        if (!name) { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); return; }
        (await until(`${name} in the picker`, 5000, () => $$('.menu.folders.pickany .item').find(i => i.title === `${path}/${name}` || i.querySelector('.label').textContent === name))).click();
      };
      const rowIn = name => $$('.tcard.open .tdirs .krow').find(r => r.title.endsWith(`/${name}`));
      const menuItem = async (target, title) => {
        const r = target.getBoundingClientRect();
        target.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 8, clientY: r.top + 8 }));
        return until(`“${title}” in the menu`, 5000, () => $$('.menu .item').find(i => i.textContent.trim() === title));
      };
      const previews = () => tabs.filter(x => x.kind === 'preview');
      const start = tabs.length;
      await pick(DOOR.dir, 'note.txt');
      const file = await until('the file\'s preview', 5000, () => previews()[0]);
      if (file.name !== `${DOOR.dir}/note.txt` || tabs.length !== start + 1) throw new Error('the file is not one preview');
      showTargets();
      await pick(DOOR.dir, 'three');
      await opened('three');
      if (tabs.length !== start + 2) throw new Error('the folder is not one shell');
      showTargets();
      await until('the folder\'s task in the card', 8000, () => rowIn('three'));
      await pick(`${DOOR.dir}/other.txt`);
      await until('the preview of the path typed', 5000, () => previews().some(x => x.name === `${DOOR.dir}/other.txt`));
      await say('the + opened a file, a folder and a path typed');
      // Put away, a task stays in the card and leaves the window; a click
      // opens it as it was. Ended, it is gone from the machine.
      showTargets();
      let at = await until('the folder\'s task in the card', 8000, () => rowIn('three'));
      const its = at.querySelector('.name').textContent;
      (await menuItem(at, 'Close')).click();
      await until('its tab to go', 5000, () => !tabs.some(x => x.cwd === `${DOOR.dir}/three`));
      at = await until('the task still in the card', 8000, () => { const r = rowIn('three'); return r && !r.classList.contains('here') && r; });
      await sleep(300);
      at.click();
      await opened('three');
      const kept = (await T.core.invoke('tasks_list', { host: 'this machine' })).filter(r => (r.task.dir || '').endsWith('/three'));
      if (kept.length !== 1) throw new Error(`${kept.length} files for the one task`);
      showTargets();
      at = await until('the task open again', 5000, () => { const r = rowIn('three'); return r && r.classList.contains('here') && r; });
      if (at.querySelector('.name').textContent !== its) throw new Error('the task came back under another name');
      (await menuItem(at, 'End')).click();
      await until('the task to end', 8000, () => !rowIn('three') && !tabs.some(x => x.cwd === `${DOOR.dir}/three`));
      await sleep(800);
      if ((await T.core.invoke('tasks_list', { host: 'this machine' })).some(r => r.id === kept[0].id)) throw new Error('the task that ended is still kept');
      await say(`the task ${its} was put away, opened again and ended`);
      for (const x of tabs.filter(x => x.kind === 'preview' || x.cwd === `${DOOR.dir}/three`)) await window.__shellder.close(x);
      if (tabs.length !== start) throw new Error(`${tabs.length} tabs once they are closed`);
      // A new task asks for its directory, one that is not there is
      // refused in the sheet; the sheet and a shell that went elsewhere give it another.
      const form = title => until(`the dialog “${title}”`, 8000, () => { const d = $('.backdrop .dialog'); return d && d.getAttribute('aria-label') === title && d; });
      const fill = (d, values) => {
        const boxes = [...d.querySelectorAll('input')], of = k => boxes.find(b => b.getAttribute('aria-label') === k);
        for (const [k, v] of Object.entries(values)) of(k).value = v;
        if (boxes.length !== 2) throw new Error(`${boxes.length} fields to type in`);
        d.querySelector('button.primary').click();
      };
      const keptIn = async name => (await T.core.invoke('tasks_list', { host: 'this machine' })).filter(r => r.task.dir === `${DOOR.dir}/${name}`);
      const waitKept = async (name, what) => { for (let i = 0; i < 40; i++) { const r = (await keptIn(name)).find(what || (() => true)); if (r) return r; await sleep(250); } throw new Error(`no task kept in ${name}`); };
      $$('#ltabs .tab')[0].click();
      const begin = await until('the panel\'s +', 5000, () => $$('#left-body .lhead .rowbtn').find(b => b.title.startsWith('New task')));
      begin.click();
      let d = await form('New task');
      d.querySelector('button.host').click();
      const machines = [...(await until('the hosts\' list', 5000, () => $('.menu.hostlist'))).querySelectorAll('.item')].map(o => o.textContent);
      document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      if ($('.menu.hostlist') || !d.isConnected) throw new Error('Escape did not close the hosts\' list alone');
      if (machines.join() !== 'Local,fd-web,fd-db') throw new Error(`the machines are ${machines}`);
      await say(`a new task is offered ${d.querySelector('.path').value}, named ${d.querySelector('.naming').placeholder}`);
      fill(d, { Directory: `${DOOR.dir}/nowhere`, Name: 'Reef' });
      await until('what is wrong with the directory', 8000, () => !d.querySelector('p.red').hidden && !d.querySelector('button.primary').disabled);
      if (!d.isConnected || d.querySelector('.path').value !== `${DOOR.dir}/nowhere` || d.querySelector('.naming').value !== 'Reef') throw new Error('what was typed is gone');
      fill(d, { Directory: `${DOOR.dir}/three` });
      const shell = await opened('three');
      const reef = await waitKept('three', r => r.task.name === 'Reef');
      const head = () => $$('.apanel .ktask').find(e => e.textContent.includes('Reef'));
      (await menuItem((await until('its row', 5000, head)).firstElementChild, 'Edit…')).click();
      fill(await form('Edit task'), { Directory: `${DOOR.dir}/two/../two/`, Name: 'Shoal' });
      const moved = await waitKept('two', r => r.task.name === 'Shoal');
      if (moved.id !== reef.id || (await keptIn('three')).length) throw new Error('the task changed is another one');
      await T.core.invoke('term_write', { id: shell.id, data: `cd ../one\r` });
      await until('the shell to go to one', 5000, () => shell.cwd === `${DOOR.dir}/one`);
      const row = $$('.apanel .ktask').find(e => e.textContent.includes('Shoal')).firstElementChild;
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: row.getBoundingClientRect().left + 8, clientY: row.getBoundingClientRect().top + 8 }));
      (await until('the shell\'s directory in the menu', 5000, () => $$('.menu .item').find(i => /^Set to .*\/one$/.test(i.textContent)))).click();
      await waitKept('one', r => r.id === reef.id && r.task.name === 'Shoal');
      await say('a task was begun in a directory typed, and given two others');
      // Renamed where it stands: what is typed is the field's, not the
      // shell's, however long the panel would have been drawn anew.
      const shoal = () => $$('.apanel .ktask').find(e => e.textContent.includes('Shoal') || e.querySelector('.naming'));
      const twice = r => { for (const detail of [1, 2]) r.dispatchEvent(new MouseEvent('click', { bubbles: true, detail })); r.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 })); };
      const press = (f, key) => f.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      const colour = shoal().querySelector('.mark').dataset.colour;
      if (!colour) throw new Error('the task has no colour');
      twice(shoal().querySelector('.name'));
      let field = await until('the name to be a field', 5000, () => $('.apanel .naming'));
      await sleep(6000);
      if (!field.isConnected || document.activeElement !== field) throw new Error('the field lost the keyboard');
      field.value = 'Nothing';
      press(field, 'Escape');
      await until('the name as it was', 5000, () => !$('.apanel .naming') && shoal());
      twice(shoal().querySelector('.name'));
      field = await until('the field again', 5000, () => $('.apanel .naming'));
      field.value = 'Cove';
      press(field, 'Enter');
      await waitKept('one', r => r.id === reef.id && r.task.name === 'Cove');
      if ($$('.apanel .ktask').find(e => e.textContent.includes('Cove')).querySelector('.mark').dataset.colour !== colour) throw new Error('the task changed its colour with its name');
      // The pencil and its directory open the dialog, which has its machine.
      const cove = () => $$('.apanel .ktask').find(e => e.textContent.includes('Cove'));
      cove().querySelector('.edit').click();
      d = await form('Edit task');
      if (d.querySelector('.host').dataset.host !== 'this machine' || document.activeElement !== d.querySelector('.naming')) throw new Error('the pencil\'s dialog is another');
      press(document.activeElement, 'Escape');
      await until('the dialog to go', 5000, () => !$('.backdrop .dialog'));
      twice(cove().querySelector('.where'));
      d = await form('Edit task');
      if (document.activeElement !== d.querySelector('.path')) throw new Error('its directory does not begin the dialog there');
      press(document.activeElement, 'Escape');
      await until('the dialog to go', 5000, () => !$('.backdrop .dialog'));
      await say('a task was renamed in its row');
      // Put away, it is changed where it is kept.
      showTargets();
      (await menuItem(await until('its row in the card', 8000, () => rowIn('one')), 'Close')).click();
      at = await until('it put away', 8000, () => { const r = rowIn('one'); return r && !r.classList.contains('here') && r; });
      at.querySelector('.edit').click();
      fill(await form('Edit task'), { Name: 'Atoll' });
      await waitKept('one', r => r.id === reef.id && r.task.name === 'Atoll');
      at = await until('its row, renamed', 8000, () => { const r = rowIn('one'); return r && r.textContent.includes('Atoll') && r; });
      (await menuItem(at, 'Edit…')).click();
      fill(await form('Edit task'), { Directory: `${DOOR.dir}/two`, Name: '' });
      const plain = await waitKept('two', r => r.id === reef.id);
      if (plain.task.name) throw new Error(`the name taken off is ${plain.task.name}`);
      (await menuItem(await until('its row, changed', 8000, () => rowIn('two')), 'End')).click();
      (await until('the question', 5000, () => $('.backdrop .dialog button.destructive'))).click();
      await until('it ended', 8000, () => !rowIn('two'));
      await say('one put away was changed and ended');
      if (tabs.length !== start) throw new Error(`${tabs.length} tabs once it ended`);
      showTargets();
      // The Files window; the Console closed once the directory chosen
      // there is a task of its own.
      const before = tabs.length;
      await T.core.invoke('open_window', { which: 'files', host: 'this machine' });
      await opened('one');
      await say(`a task in one, ${tabs.length - before} tab more`);
      if (tabs.length !== before + 1) throw new Error('more than one tab opened');
      // A command there is listed by all of its words, as the shell says
      // it: one on two lines, which the screen has with a prompt between.
      const one = await opened('one');
      if (!$('.apanel')) $$('#ltabs .tab')[0].click();
      await T.core.invoke('term_write', { id: one.id, data: ": 'a\rb' Top.Sim.run; sleep 3\r" });
      const said = ": 'a b' Top.Sim.run; sleep 3";
      const listed = (await until('the command in the Tasks panel', 5000, () => $$('.apanel .arow .title').find(e => e.textContent.endsWith('sleep 3')))).textContent;
      await say(`the command is listed as ${listed}`);
      if (listed !== said) throw new Error(`the command is not listed as ${said}`);
      await until('the command to end', 8000, () => !one.running);
      showTargets();
      await sleep(500);
      localStorage.setItem(STEP, 'closed');
      await T.window.getCurrentWindow().close();
      return;
    }
    if (label === 'main') {
      const row = await until('a host selected in the main window', 10000, () => $('.host-row.selected'));
      await say(`the main window is on ${row.dataset.alias}`);
      if (row.dataset.alias !== 'fd-db') throw new Error(`the main window opened on ${row.dataset.alias}, not on fd-db`);
      await say('DONE');
    }
  } catch (e) {
    await say(`FAIL ${label}: ${e && e.message || e}`);
  }
})();
