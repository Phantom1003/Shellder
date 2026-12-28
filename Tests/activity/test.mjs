// ui/activity.js on facts made here: see Tests/activity.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handled, statusOf, quieted, grouped, busy, parseReport, applyReport, dropLive, dropSeen, commandSaid, afterPrompt, REPORT_ANSWER, LONG_MS, QUIET_MS } from '../../ui/activity.js';

const T = 1_700_000_000_000;   // now
const none = { question: null, attention: null, records: new Map(), progress: null, running: null, full: false, lastOut: null, ended: null };
const facts = more => ({ ...none, ...more });
const b64 = text => Buffer.from(text, 'utf8').toString('base64');
const state = (more, now = T) => { const s = statusOf(facts(more), now); return s && s.state; };

test('the user is done with a shell at its prompt whose words were seen and answered', () => {
  const at = more => handled(facts({ prompt: true, ...more }));
  assert.equal(at({}), true);
  // Nothing is known of a shell that has said no prompt.
  assert.equal(handled(facts({})), false);
  assert.equal(at({ running: { cmd: 'make', start: T, typedAt: null } }), false);
  // A long command's output, looked at or not, until a key is typed.
  assert.equal(at({ due: true }), false);
  assert.equal(at({ ended: { ok: true, at: T } }), false);
  assert.equal(at({ attention: { text: null, at: T } }), false);
  assert.equal(at({ question: { line: 'Password:', at: T } }), false);
  const records = new Map();
  applyReport(records, parseReport('state=blocked'), T);
  assert.equal(at({ records }), false);
});

test('a shell at its prompt has nothing to say', () => {
  assert.equal(statusOf(none, T), null);
});

test('a command never typed into is at work once it has run a while', () => {
  const running = { cmd: 'cargo build', start: T - LONG_MS + 1, typedAt: null };
  assert.equal(state({ running }), null);
  const s = statusOf(facts({ running }), T + 1);
  assert.equal(s.state, 'working');
  assert.equal(s.since, running.start);
  // Silent or not: a copy that prints nothing is at work all the same.
  assert.equal(state({ running: { ...running, start: T - 3_600_000 }, lastOut: null }), 'working');
});

test('a full-screen program is not at work', () => {
  const running = { cmd: 'vim nginx.conf', start: T - 3_600_000, typedAt: null };
  assert.equal(state({ running, full: true }), null);
  assert.equal(state({ running: { ...running, typedAt: T - 60_000 }, full: true, lastOut: T }), null);
});

test('a program typed into is at work only while it writes', () => {
  const running = { cmd: 'ssh build', start: T - 3_600_000, typedAt: T - 30_000 };
  // Idle at its own prompt since the key: an open remote shell.
  assert.equal(state({ running, lastOut: T - 30_000 }), null);
  // The echo of the key, and a short answer, are not work.
  assert.equal(state({ running, lastOut: T - 29_000 }), null);
  // Still writing long after the last key: its command is at work.
  const s = statusOf(facts({ running, lastOut: T - 100 }), T);
  assert.equal(s.state, 'working');
  assert.equal(s.since, running.typedAt);
  // And no more once it has been quiet for a while.
  assert.equal(state({ running, lastOut: T - QUIET_MS }), null);
});

test('gone quiet after work: once the rest has lasted, not before', () => {
  const running = { cmd: 'claude', start: T - 600_000, typedAt: T - 120_000 };
  assert.equal(quieted(facts({ running, lastOut: T - QUIET_MS + 1 }), T), false);
  assert.equal(quieted(facts({ running, lastOut: T - QUIET_MS }), T), true);
  // It never worked: the answer came at once.
  assert.equal(quieted(facts({ running, lastOut: running.typedAt + 500 }), T), false);
  // A command never typed into does not go quiet, it ends.
  assert.equal(quieted(facts({ running: { ...running, typedAt: null }, lastOut: T - 60_000 }), T), false);
  assert.equal(quieted(facts({ running, full: true, lastOut: T - 60_000 }), T), false);
  // Listed as ended, by its quiet, where nobody saw it.
  const s = statusOf(facts({ running, lastOut: T - 60_000, ended: { ok: true, quiet: true, cmd: 'claude', at: T - 60_000 } }), T);
  assert.deepEqual([s.state, s.why, s.since], ['done', 'quiet', T - 60_000]);
});

test('a question waits, before anything else the tab does', () => {
  const running = { cmd: 'apt upgrade', start: T - 60_000, typedAt: null };
  const s = statusOf(facts({ running, question: { line: 'Do you want to continue? [Y/n]', at: T - 5000 }, progress: { state: 'normal', value: 40, since: T - 50_000 } }), T);
  assert.deepEqual([s.state, s.why, s.text, s.since], ['waiting', 'question', 'Do you want to continue? [Y/n]', T - 5000]);
  // In a full-screen program too.
  assert.equal(state({ running, full: true, question: { line: 'Password:', at: T } }), 'waiting');
});

test('the bell and a notification wait until looked at', () => {
  const bell = statusOf(facts({ attention: { text: null, at: T - 1000 } }), T);
  assert.deepEqual([bell.state, bell.why], ['waiting', 'bell']);
  const word = statusOf(facts({ attention: { text: 'Claude needs your permission', at: T - 1000 }, running: { cmd: 'claude', start: T - 60_000, typedAt: null } }), T);
  assert.deepEqual([word.state, word.why, word.text], ['waiting', 'said', 'Claude needs your permission']);
});

test('progress is work, with its percent', () => {
  const s = statusOf(facts({ progress: { state: 'normal', value: 62, since: T - 4000 }, running: { cmd: 'make', start: T - 5000, typedAt: null } }), T);
  assert.deepEqual([s.state, s.progress, s.since], ['working', 62, T - 5000]);
  assert.equal(statusOf(facts({ progress: { state: 'busy', value: null, since: T - 4000 } }), T).since, T - 4000);
});

test('a command that ended unseen: failed or done', () => {
  const failed = statusOf(facts({ ended: { ok: false, exit: 2, cmd: 'make test', at: T - 1000 } }), T);
  assert.deepEqual([failed.state, failed.why, failed.exit], ['failed', 'exit', 2]);
  assert.equal(state({ ended: { ok: true, exit: 0, cmd: 'pg_dump', at: T - 1000 } }), 'done');
  // The next command at work in the tab is what the tab does now.
  assert.equal(state({ ended: { ok: true, exit: 0, at: T - 60_000 }, running: { cmd: 'make', start: T - 30_000, typedAt: null } }), 'working');
});

test('the list: who waits first, the longest first; what ended, the latest first', () => {
  const item = (window, tab, s, since) => ({ window, tab, state: s, since });
  const g = grouped([
    item('console-a', 1, 'done', 100), item('console-a', 2, 'waiting', 300), item('console-b', 1, 'working', 50),
    item('console-b', 2, 'waiting', 200), item('console-b', 3, 'failed', 400), item('console-a', 3, 'working', 20),
  ]);
  assert.deepEqual(g.map(x => x.state), ['waiting', 'working', 'ended']);
  assert.deepEqual(g[0].items.map(i => i.since), [200, 300]);
  assert.deepEqual(g[1].items.map(i => i.since), [20, 50]);
  assert.deepEqual(g[2].items.map(i => i.state), ['failed', 'done']);
  assert.deepEqual(grouped([item('w', 1, 'done', 1)]).map(x => x.state), ['ended']);
  assert.deepEqual(grouped([]), []);
});

test('the tabs at rest come last and keep their places', () => {
  const item = (window, tab, s, since) => ({ window, tab, state: s, since });
  const items = [
    item('console-b', 1, 'idle', 0),
    item('console-a', 7, 'idle', 0),
    item('console-a', 2, 'idle', 0),
    item('console-b', 3, 'waiting', 50),
    item('console-c', 1, 'idle', 0),
  ];
  const g = grouped(items);
  assert.deepEqual(g.map(x => x.state), ['waiting', 'idle']);
  // Window by window, each as it was said: the order of its tabs, not
  // of their numbers.
  assert.deepEqual(g[1].items.map(i => `${i.window}/${i.tab}`), ['console-a/7', 'console-a/2', 'console-b/1', 'console-c/1']);
  // The list, the menu bar and the Dock have the ones with something to say.
  assert.deepEqual(busy(items).map(i => `${i.window}/${i.tab}`), ['console-b/3']);
  assert.deepEqual(grouped(busy([item('w', 1, 'idle', 0)])), []);
});

test('a program\'s own title comes with its report, and the tabs that lost their terminal have a group', () => {
  const records = new Map();
  applyReport(records, parseReport(`state=blocked:kind=permission:title=${b64('Deploy to staging')}:msg=${b64('Allow kubectl apply?')}`), T - 2000);
  const s = statusOf(facts({ records }), T);
  assert.equal(s.state, 'waiting');
  assert.equal(s.title, 'Deploy to staging');
  assert.equal(s.text, 'Allow kubectl apply?');
  const item = (window, tab, st, since) => ({ window, tab, state: st, since });
  const g = grouped([item('a', 1, 'idle', 0), item('a', 2, 'lost', 100), item('b', 1, 'lost', 300), item('a', 3, 'done', 50)]);
  assert.deepEqual(g.map(x => [x.state, x.items.map(i => `${i.window}/${i.tab}`)]), [['ended', ['a/3']], ['lost', ['b/1', 'a/2']], ['idle', ['a/1']]]);
  // The kept shells no tab shows come after them, before the ones at rest.
  const d = grouped([item('a', 1, 'idle', 0), item(null, null, 'detached', 10), item(null, null, 'detached', 20), item('a', 2, 'lost', 100)]);
  assert.deepEqual(d.map(x => [x.state, x.items.map(i => i.since)]), [['lost', [100]], ['detached', [20, 10]], ['idle', [0]]]);
});

test('a tab marked unread is listed as ended until it is looked at', () => {
  const s = statusOf(facts({ ended: { ok: true, kept: true, cmd: null, at: T - 5000 } }), T);
  assert.equal(s.state, 'done');
  assert.equal(s.why, 'kept');
  assert.equal(s.since, T - 5000);
  // What the tab does now comes first.
  assert.equal(state({ ended: { ok: true, kept: true, at: T - 5000 }, question: { line: 'Password:', at: T - 1000 } }), 'waiting');
});

// MARK: OSC 7501

test('a report is read: its state, what it waits for, its words', () => {
  const r = parseReport(`state=blocked:kind=permission:app=terraform:msg=${b64('Apply 3 to add, 1 to change, 0 to destroy?')}`);
  assert.deepEqual(r, { state: 'blocked', id: '', kind: 'permission', app: 'terraform', msg: 'Apply 3 to add, 1 to change, 0 to destroy?' });
  // The spec's own examples.
  assert.equal(parseReport('state=working:app=brew:msg=SW5zdGFsbGluZyB1cGRhdGVz').msg, 'Installing updates');
  assert.deepEqual(parseReport('state=working:id=us-east:title=VVMgRWFzdA==:progress=40:msg=UHVzaGluZyBpbWFnZQ=='),
    { state: 'working', id: 'us-east', progress: 40, msg: 'Pushing image', title: 'US East' });
  assert.deepEqual(parseReport('state=clear:id=us-east'), { state: 'clear', id: 'us-east' });
  // Padding is optional, spaces round a pair are not part of it, an
  // unknown key is passed over, the last of a key twice counts.
  assert.equal(parseReport(`state=done : msg=${b64('ok!').replace(/=+$/, '')} : later=1`).msg, 'ok!');
  assert.equal(parseReport('state=working:state=done').state, 'done');
  assert.equal(parseReport(' ? '), 'query');
});

test('what a report may not say is left out, or refuses it whole', () => {
  // No state, or one unknown: ignored.
  assert.equal(parseReport('msg=aGk='), null);
  assert.equal(parseReport('state=busy'), null);
  // A kind or a percent where it means nothing, or out of range: absent.
  assert.deepEqual(parseReport('state=working:kind=auth:progress=101'), { state: 'working', id: '' });
  assert.deepEqual(parseReport('state=done:progress=50'), { state: 'done', id: '' });
  assert.deepEqual(parseReport('state=blocked:kind=whim:app=a b'), { state: 'blocked', id: '' });
  // An id that is no path would otherwise write over the root's record.
  assert.equal(parseReport('state=done:id=a//b'), null);
  assert.equal(parseReport(`state=done:id=${'a/'.repeat(8)}a`), null);
  assert.equal(parseReport(`state=done:id=${'a'.repeat(33)}`), null);
  // A text that is not base64 of UTF-8, or holds a control character.
  assert.equal(parseReport('state=done:msg=a.b'), null);
  assert.equal(parseReport('state=done:msg=a'), null);
  // A pair with a byte no value may hold is passed over, the rest read.
  assert.deepEqual(parseReport('state=done:msg=****'), { state: 'done', id: '' });
  assert.equal(parseReport(`state=done:msg=${Buffer.from([0xff, 0xfe]).toString('base64')}`), null);
  assert.equal(parseReport(`state=done:msg=${b64('one\ntwo')}`), null);
  assert.equal(parseReport(`state=done:msg=${b64('\x1b[31mred')}`), null);
  // Over a limit.
  assert.equal(parseReport(`state=done:msg=${b64('x'.repeat(2049))}`), null);
  assert.equal(parseReport(`state=done:title=${b64('x'.repeat(193))}`), null);
  assert.equal(parseReport(`state=done:msg=${b64('x'.repeat(2048))}`).msg.length, 2048);
  // What turns the text's direction round is taken out of what is shown.
  assert.equal(parseReport(`state=done:msg=${b64('safe\u202Eexe.txt')}`).msg, 'safeexe.txt');
});

test('the answer to a program that asks names no report', () => {
  assert.equal(REPORT_ANSWER, '\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\');
});

test('records: one per id, replaced whole, cleared with what is under them', () => {
  const records = new Map();
  const say = (data, at = T) => applyReport(records, parseReport(data), at);
  say(`state=working:app=deploy:msg=${b64('Deploying')}`);
  say('state=working:id=us-east:progress=40');
  say('state=working:id=us-east/push');
  say('state=blocked:id=eu-west:kind=auth');
  assert.equal(records.size, 4);
  // Replaced whole: what the new report does not say is gone.
  say('state=working');
  assert.deepEqual(records.get(''), { state: 'working', id: '', at: T });
  // The one that waits speaks for the tab.
  assert.equal(statusOf(facts({ records }), T).state, 'waiting');
  say('state=clear:id=us-east');
  assert.deepEqual([...records.keys()].sort(), ['', 'eu-west']);
  say('state=clear');
  assert.equal(records.size, 0);
  for (let n = 0; n < 100; n++) say(`state=working:id=job${n}`);
  assert.equal(records.size, 64);
  assert.ok(!records.has('job0') && records.has('job99'));
});

test('records: what was at work goes with the prompt, what ended stays to be seen', () => {
  const records = new Map();
  applyReport(records, parseReport('state=working:id=a'), T);
  applyReport(records, parseReport('state=blocked:id=b'), T);
  applyReport(records, parseReport('state=idle:id=c'), T);
  applyReport(records, parseReport(`state=error:id=d:msg=${b64('rsync failed')}`), T);
  applyReport(records, parseReport('state=done:id=e'), T + 1);
  dropLive(records);
  assert.deepEqual([...records.keys()], ['d', 'e']);
  // A failure before a success, whichever came later.
  const s = statusOf(facts({ records }), T + 2);
  assert.deepEqual([s.state, s.text], ['failed', 'rsync failed']);
  dropSeen(records);
  assert.equal(records.size, 0);
  assert.equal(statusOf(facts({ records }), T), null);
  // Idle is at rest: nothing to list.
  applyReport(records, parseReport('state=idle'), T);
  assert.equal(statusOf(facts({ records }), T), null);
});

test('the command is what the shell says it is', () => {
  const said = text => commandSaid([`cmdline_url=${encodeURIComponent(text)}`]);
  assert.equal(said('mill -i Top.Sim.run --help'), 'mill -i Top.Sim.run --help');
  assert.equal(said(`echo 'a;b' # 中文 100%`), `echo 'a;b' # 中文 100%`);
  // On one line, and nothing in it that is no text.
  assert.equal(said('for i in 1 2; do\n  echo $i\ndone'), 'for i in 1 2; do echo $i done');
  assert.equal(said('ls \u001b[31m\u202ecod.exe'), 'ls [31mcod.exe');
  // Cut in the middle of a character; a sign that is no escape.
  assert.equal(commandSaid(['cmdline_url=echo%20%E4%B8']), 'echo');
  assert.equal(commandSaid(['cmdline_url=100%']), '100%');
  // Not said: read off the screen then.
  assert.equal(commandSaid([]), null);
  assert.equal(commandSaid(['cmdline_url=']), null);
  assert.equal(commandSaid(['aid=7']), null);
});

test('the command in a line of the screen is all of it, not its last word', () => {
  assert.equal(afterPrompt('❯ mill -i Top.Sim.run'), 'mill -i Top.Sim.run');
  assert.equal(afterPrompt('~/work ❯ cd ../..'), 'cd ../..');
  assert.equal(afterPrompt('t@box:~/work$ ls -la > out.txt'), 'ls -la > out.txt');
  assert.equal(afterPrompt('100% ❯ make all'), 'make all');
  assert.equal(afterPrompt('make all'), 'make all');
});
