// The Console's diff tab: a file's changes, or a commit's, from the Diff
// panel (console.js `diffPanel`), drawn as git prints them: each file a
// bar with its path and its lines added and taken out, each hunk under
// its `@@` line, a line with its numbers on either side. The diff is
// read by `load` (the app's git_diff or git_show), again with the
// refresh button and whenever the tab is shown again.
import { el, clear, icon, t } from './shellder.js';
import { parseDiff } from './diffparse.js';

/// The most lines drawn: a diff longer than that is cut, and says so.
const LINES_DRAWN = 20000;
const STATUS_WORD = () => ({ added: t('Added'), deleted: t('Deleted'), renamed: t('Renamed'), copied: t('Copied'), mode: t('Mode') });

/// `root` gets the view; `title` names what is shown at its top, `load`
/// reads it (a promise of `{text, cut}`).
export function createDiffView(root, { title, load }) {
  const count = el('span.caption');
  const body = el('div.body.diffbody', { tabIndex: 0 });
  const reload = el('button', { title: t('Read again'), onclick: () => read() }, icon('refresh'));
  root.append(el('div.top', icon('gitcompare'), el('span.path', { title }, title), count, el('span.spacer'), reload), body);
  let reading = null;
  let gone = false;

  function draw(d) {
    const top = body.scrollTop;
    clear(body);
    const { head, files } = parseDiff(d.text);
    const added = files.reduce((n, f) => n + f.added, 0), deleted = files.reduce((n, f) => n + f.deleted, 0);
    clear(count);
    if (files.length) count.append(el('span.add', `+${added}`), ' ', el('span.del', `−${deleted}`));
    if (head.some(l => l.trim())) body.append(el('pre.dmsg', head.join('\n').replace(/\n+$/, '')));
    if (!files.length && !head.some(l => l.trim())) { body.append(el('div.message', t('No changes'))); return; }
    let drawn = 0;
    const words = STATUS_WORD();
    for (const f of files) {
      if (drawn >= LINES_DRAWN) break;
      const name = f.status === 'renamed' || f.status === 'copied' ? `${f.oldPath} → ${f.path}` : f.path;
      body.append(el('div.dfile',
        el('span.dpath', { title: name }, name),
        words[f.status] ? el('span.dstate', words[f.status]) : null,
        el('span.spacer'),
        f.binary ? el('span.dstate', t('Binary')) : el('span.dcount', el('span.add', `+${f.added}`), ' ', el('span.del', `−${f.deleted}`))));
      const table = el('div.dlines');
      for (const h of f.hunks) {
        table.append(el('div.dhunk', el('span.dno'), el('span.dno'), el('span.dtext', h.header)));
        for (const l of h.lines) {
          if (drawn++ >= LINES_DRAWN) break;
          const cls = l.kind === '+' ? 'add' : l.kind === '-' ? 'del' : l.kind === '\\' ? 'eof' : '';
          table.append(el('div.dline', { class: cls },
            el('span.dno', l.old === null ? '' : String(l.old)),
            el('span.dno', l.new === null ? '' : String(l.new)),
            el('span.dtext', l.kind === '\\' ? l.text : `${l.kind === ' ' ? ' ' : l.kind}${l.text}`)));
        }
      }
      body.append(table);
    }
    if (drawn >= LINES_DRAWN || d.cut) body.append(el('div.note', t('Cut short')));
    body.scrollTop = top;
  }

  function read() {
    if (reading || gone) return reading;
    reload.disabled = true;
    reading = load().then(d => { if (!gone) draw(d); }, err => {
      if (gone) return;
      clear(body);
      body.append(el('div.message', icon('warning'), t(String(err))));
    }).finally(() => { reading = null; reload.disabled = false; });
    return reading;
  }
  read();

  return {
    /// Read again: the tab is shown, or what it shows changed.
    refresh: read,
    focus: () => body.focus({ preventScroll: true }),
    find: () => {},
    dispose: () => { gone = true; },
  };
}
