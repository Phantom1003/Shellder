// A kept shell in the app itself, said by its Console's page: loaded
// into every page of a debug build by SHELLDER_PROBE
// (Tests/kept-shell.sh; `serve.py` puts `window.__DOOR` in front of
// this file). With *Keep shells in tmux* on, a new shell tab on this
// machine has to be a kept one; what it writes has to come, and a
// question its program asks of the terminal has to be answered once
// (by tmux, not by xterm.js too); *Detach* in the tab's menu has to
// close the tab and list the shell under the Activity panel's
// *Detached*; its row has to bring it back in a tab, drawn what it
// showed, the lines scrolled away too, and the same shell; and the tab
// closed has to end it.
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
    return until(`“${title}” in the menu`, 5000, () => $$('.menu .item').find(i => i.textContent.trim() === title));
  };

  if (!label.startsWith('console-')) return;
  try {
    await say(`page ${label}`);
    const S = window.__shellder;
    await until('the first tab', 10000, () => S.terms.length);
    await invoke('set_setting', { key: 'terminal.keepShells', value: true });
    await sleep(800);
    const before = S.terms.length;
    (await until('the button for a new tab', 5000, () => $('.termtabs .add'))).click();
    const x = await until('a new tab', 5000, () => S.terms.length > before && S.terms[S.terms.length - 1]);
    if (!x.keep) throw new Error('the new shell tab is no kept shell');
    const name = x.keep;
    await until('the kept shell\'s terminal', 15000, () => x.id !== null);
    // (What is waited for is spelled so that the command's echo does not hold it.)
    await type(x, 'mark=kept; seq 1 200; echo all-"printed"\r');
    await until('the shell\'s output', 15000, () => /^all-printed$/m.test(text(x)));
    await say('a kept shell runs and writes');

    // The cursor's place asked by a program: one answer reaches it.
    await type(x, 'stty raw -echo min 0 time 5; printf \'\\033[6n\'; sleep 1; a=$(dd bs=64 count=1 2>/dev/null); stty sane; echo; echo "answers=$(printf %s "$a" | tr -cd R | wc -c | tr -d \' \')"\r');
    const answers = await until('the answers counted', 15000, () => { const m = /^answers=(\d+)$/m.exec(text(x)); return m && m[1]; });
    if (answers !== '1') throw new Error(`a program that asked for the cursor's place got ${answers} answers`);
    await say('a question to the terminal is answered once');

    // Detached by the tab's menu: the tab goes, the shell is listed.
    const tab = await until('the tab\'s button', 5000, () => $$('.ttab').find(el => el.classList.contains('active')) || $$('.ttab').pop());
    (await menuItem(tab, 'Detach')).click();
    await until('the tab to go', 5000, () => !S.terms.includes(x));
    // (Listed at once, and again as the host has it.)
    await sleep(2500);
    const kept = JSON.parse(localStorage.getItem('kept-detached') || '[]');
    if (!kept.some(d => d.name === name)) throw new Error('the detached shell is not kept in the list');
    if (!$('.apanel')) (await until('the left side bar', 5000, () => $('#ltabs .tab'))).click();
    const row = await until('the row under Detached', 5000, () => $('.apanel .arow.detached'));
    await say('detached, and listed in the Activity panel');

    // Back in a tab: what it showed, each line once, and the same shell.
    await sleep(500);
    row.click();
    const y = await until('the tab that came back', 5000, () => S.terms.find(z => z.keep === name));
    await until('what the shell showed', 15000, () => /^all-printed$/m.test(text(y)));
    const shown = text(y);
    for (const line of ['1', '100', '200', 'all-printed']) {
      const n = shown.split('\n').filter(l => l === line).length;
      if (n !== 1) throw new Error(`the line ${line} is there ${n} times after coming back`);
    }
    if (JSON.parse(localStorage.getItem('kept-detached') || '[]').some(d => d.name === name)) throw new Error('the shell is still listed as detached');
    await until('the terminal of the tab that came back', 15000, () => y.id !== null);
    await type(y, 'echo "$mark"-shell\r');
    await until('the same shell', 15000, () => /^kept-shell$/m.test(text(y)));
    await say('attached again: what it showed, and the same shell');

    // Closed: the shell ends with its tab.
    S.close(y);
    await until('the tab to close', 5000, () => !S.terms.includes(y));

    // One another Shellder began (Tests/kept-shell.sh did), at work with
    // no client: in the host's Sessions panel with its command, not in the
    // Tasks panel, and brought back by a click, in the task shown.
    (await until('the Sessions button', 5000, () => $('#tabs .tab[data-key=sessions]'))).click();
    const other = await until('the shell this app did not begin', 40000, () => $$('#side-body .session').find(r => r.textContent.includes('sleep 987')));
    if (!other.textContent.includes('Running')) throw new Error('its row does not say that it runs');
    if ($('.apanel') && $('.apanel').textContent.includes('sleep 987')) throw new Error('the Tasks panel lists a shell of the host\'s');
    other.click();
    const z = await until('its tab', 5000, () => S.terms.find(q => q.keep === 'elsewhere'));
    await until('its command known to run', 15000, () => z.running && z.running.cmd === 'sleep 987');
    if (Date.now() - z.running.start < 2000) throw new Error('its command is said to have just started');
    await say('a shell begun elsewhere is in the Sessions panel with its command and brought back');

    // What the quit leaves (the script looks once the app is gone): two
    // shells at their prompt, one that ran a command seen to its end and
    // one whose command took long, and the one at work.
    const fresh = async () => {
      const n = S.terms.length;
      $('.termtabs .add').click();
      const q = await until('another tab', 5000, () => S.terms.length > n && S.terms[S.terms.length - 1]);
      await until('its prompt', 15000, () => q.atPrompt);
      return q;
    };
    await invoke('set_setting', { key: 'terminal.longCommand', value: 1 });
    const long = await fresh();
    await type(long, 'sleep 2\r');
    await until('the long command\'s end', 15000, () => long.due && !long.running);
    const idle = await fresh();
    await sleep(1500);
    if (long.saidDone) throw new Error('the output of a long command nobody answered counts as dealt with');
    await say(`names ${JSON.stringify({ idle: idle.keep, long: long.keep })}`);
    await say('DONE');
  } catch (e) {
    await say(`FAIL ${label}: ${e && e.message || e}`);
  }
})();
