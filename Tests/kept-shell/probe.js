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
    const kept = JSON.parse(localStorage.getItem('kept-detached') || '[]');
    if (!kept.some(d => d.name === name)) throw new Error('the detached shell is not kept in the list');
    $('#tabs .tab').click();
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
    await sleep(1500);
    await say('DONE');
  } catch (e) {
    await say(`FAIL ${label}: ${e && e.message || e}`);
  }
})();
