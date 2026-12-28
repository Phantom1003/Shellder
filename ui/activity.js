// What a terminal tab is doing, as the Console's Activity list and panel
// and the tab's mark show it: waiting for the user, at work, ended unseen. Worked
// out from what the page knows of the tab already (the shell
// integration's marks, the bell, a program's notifications and progress,
// a question on the last line), so that a program has nothing to do for
// it; one that wants to say more can, with OSC 7501 (the program status
// protocol Rex published, https://www.superlogical.com/rex/docs/build/program-status),
// read here too.
//
// No DOM and nothing of the app in this file: console.js gathers the
// facts and draws the result, Tests/activity.sh runs this in node.

/// A command is listed as at work once it has run this long, and its end
/// is listed when it took this long (a failure always is).
export const LONG_MS = 10000;
/// A program that was typed into is at work only while it writes: at
/// rest this long, it is taken to wait at a prompt of its own.
export const QUIET_MS = 8000;

/// The state of a tab at `now`, or null for one with nothing to say.
/// `f` is what is known of it:
///   question   {line, at}: its command stopped at a question (a
///              `[y/N]`, a `Password:`), until it writes again
///   attention  {text, at}: the bell rang or a program notified, the tab
///              not looked at since (`text` null for the bell)
///   records    what programs reported with OSC 7501 (`applyReport`)
///   progress   {state, value, since}: OSC 9;4
///   running    {cmd, start, typedAt}: the command the shell integration
///              says is running; `typedAt` the last time the user typed
///              into it, null for one never typed into
///   full       the program has the alternate screen (an editor, a pager,
///              htop): there as long as the user likes, not at work
///   lastOut    when the terminal last wrote
///   ended      {ok, exit, quiet, kept, cmd, at}: a command's end, or a
///              program gone quiet, not looked at since; `kept` for a
///              tab the user marked unread, to come back to
/// The answer: {state, why, since, text, title, exit, kind, progress}
/// (`title` a program's own name for what it does, OSC 7501), where
/// `state` is 'waiting', 'working', 'failed' or 'done' and `why` says
/// which fact it comes from, for console.js to put into words.
export function statusOf(f, now) {
  const rec = urgent(f.records);
  if (f.question) return { state: 'waiting', why: 'question', text: f.question.line, since: f.question.at };
  if (rec && rec.state === 'blocked') return { state: 'waiting', why: 'report', kind: rec.kind, text: rec.msg, title: rec.title, since: rec.at, progress: rec.progress };
  if (f.attention) return { state: 'waiting', why: f.attention.text ? 'said' : 'bell', text: f.attention.text, since: f.attention.at };
  if (rec && rec.state === 'working') return { state: 'working', why: 'report', text: rec.msg, title: rec.title, since: rec.at, progress: rec.progress };
  if (f.progress) return { state: 'working', why: 'progress', since: (f.running && f.running.start) || f.progress.since || now, progress: f.progress.value };
  if (atWork(f, now)) return { state: 'working', why: 'command', since: f.running.typedAt ?? f.running.start };
  if (rec && rec.state === 'error') return { state: 'failed', why: 'report', text: rec.msg, title: rec.title, since: rec.at };
  if (f.ended) return { state: f.ended.ok ? 'done' : 'failed', why: f.ended.kept ? 'kept' : f.ended.quiet ? 'quiet' : 'exit', exit: f.ended.exit, since: f.ended.at };
  if (rec && rec.state === 'done') return { state: 'done', why: 'report', text: rec.msg, title: rec.title, since: rec.at };
  return null;
}

/// A command at work: one never typed into, for as long as it runs (a
/// build, a copy), once it has run a while; one typed into (a remote
/// shell, a REPL, an agent), while it still writes a while after the
/// last key, which is its own command at work.
function atWork(f, now) {
  const r = f.running;
  if (!r || f.full) return false;
  if (r.typedAt == null) return now - r.start >= LONG_MS;
  return f.lastOut != null && now - f.lastOut < QUIET_MS && f.lastOut - r.typedAt >= LONG_MS;
}

/// A program typed into that was at work and has now stopped writing: it
/// is back at a prompt of its own, done or with a question. True from
/// the moment it has been quiet long enough, for as long as nothing
/// else is written or typed.
export function quieted(f, now) {
  const r = f.running;
  if (!r || f.full || r.typedAt == null || f.lastOut == null) return false;
  return f.lastOut - r.typedAt >= LONG_MS && now - f.lastOut >= QUIET_MS;
}

/// Whether the user is done with a shell, which then need not stay on
/// its host when the window goes: at its prompt (`prompt`: it has said
/// so), with nothing said or asked in it that was not seen, and what it
/// showed dealt with (`due`: a command that took a while has ended in
/// it, or the tab came back to it, and no key was typed since).
export function handled(f) {
  return !!f.prompt && !f.running && !f.due && !f.ended && !f.attention && !f.question && !f.progress && !urgent(f.records);
}

/// The list in the order it is shown: who waits, the one waiting longest
/// first; who works, the longest first; what ended, the latest first;
/// and the tabs at rest ('idle': a shell at its prompt, a full-screen
/// program), which never change places by themselves: window by window,
/// each window's as its page said them. Each a group, `{state, items}`, the ended ones
/// (failed and done) one group named 'ended', then the tabs whose
/// terminal is gone ('lost': the connection dropped, the login failed),
/// which console.js says, and the kept shells no tab shows
/// ('detached'), each the latest first; a group with nothing in
/// it is left out.
export function grouped(items) {
  const by = (state, cmp) => items.filter(i => state.includes(i.state)).sort(cmp);
  const oldest = (a, b) => a.since - b.since || String(a.window).localeCompare(String(b.window)) || a.tab - b.tab;
  const latest = (a, b) => b.since - a.since || String(a.window).localeCompare(String(b.window)) || a.tab - b.tab;
  const rest = (a, b) => String(a.window).localeCompare(String(b.window));
  return [
    { state: 'waiting', items: by(['waiting'], oldest) },
    { state: 'working', items: by(['working'], oldest) },
    { state: 'ended', items: by(['failed', 'done'], latest) },
    { state: 'lost', items: by(['lost'], latest) },
    { state: 'detached', items: by(['detached'], latest) },
    { state: 'idle', items: by(['idle'], rest) },
  ].filter(g => g.items.length);
}

/// How long ago `since` was, as a row says it: 40s, 5m, 2h 10m, 3d.
export function ageOf(since, now) {
  const s = Math.max(0, Math.round((now - since) / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : `${Math.floor(s / 86400)}d`;
}

/// The tabs with something to say, which is all the Activity list, the
/// menu bar and the Dock show: every one but those at rest.
export const busy = items => items.filter(i => i.state !== 'idle');

// MARK: the command a tab runs, by its words

/// The command in what follows `133;C`, which the shell integration says
/// it with (`cmdline_url`, kitty's and fish's word for it, percent-encoded
/// UTF-8): one line, no control characters, nothing that turns the text's
/// direction around. Null when the shell did not say.
export function commandSaid(params) {
  const said = params.find(p => p.startsWith('cmdline_url='));
  if (!said) return null;
  const raw = [];
  const text = said.slice('cmdline_url='.length);
  for (let i = 0; i < text.length; i++) {
    const hex = text[i] === '%' && /^[0-9A-Fa-f]{2}$/.test(text.slice(i + 1, i + 3));
    if (hex) { raw.push(parseInt(text.slice(i + 1, i + 3), 16)); i += 2; } else raw.push(...new TextEncoder().encode(text[i]));
  }
  // A character cut in two at the end (the integration sends a thousand at
  // most, a shell that counts bytes may end in the middle of one) goes.
  return new TextDecoder().decode(Uint8Array.from(raw)).replace(/\ufffd+$/, '')
    .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim() || null;
}

/// The command in a prompt's line as the screen has it, for a shell that
/// marks neither its prompt's end nor the command: what comes after the
/// first sign a prompt ends with that has a blank after it, and after any
/// more of them right there (`100% ❯ `). A sign further on is the
/// command's own.
export const afterPrompt = line => line.replace(/^.*?[$%#>❯»]\s+(?:[$%#>❯»]\s+)*(?=\S)/, '');

// MARK: OSC 7501, a program's own word on its state

const STATES = ['idle', 'working', 'done', 'blocked', 'error', 'clear'];
const KINDS = ['permission', 'question', 'auth'];
const SEGMENT = /^[A-Za-z0-9_.+-]{1,32}$/;
const RECORDS_KEPT = 64;

/// What the terminal answers a program that asks whether it takes the
/// reports (`OSC 7501 ; ? ST`): nothing of any report is in it.
export const REPORT_ANSWER = `\x1b]7501;?:states=idle,working,done,blocked,error:kinds=${KINDS.join(',')}\x1b\\`;

/// The text of a `msg` or a `title`: base64 of UTF-8, its padding
/// optional. Undefined for what does not decode or holds a control
/// character, which refuses the whole report; what turns the direction
/// of the text around is taken out, since it is shown outside the
/// terminal's grid.
function decoded(value, most) {
  if (value.length > Math.ceil(most / 3) * 4) return undefined;
  let text;
  try {
    const raw = atob(value + '='.repeat((4 - value.length % 4) % 4));
    if (raw.length > most) return undefined;
    text = new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(raw, c => c.charCodeAt(0)));
  } catch { return undefined; }
  if (/[\u0000-\u001f\u007f-\u009f]/.test(text)) return undefined;
  return text.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
}

/// An OSC 7501's payload (what follows `7501;`) read: 'query' for the
/// question whether the reports are taken, a report `{id, state, kind,
/// progress, app, title, msg}` (what it does not say is undefined), or
/// null for one to be ignored whole: no state or an unknown one, an id
/// that is no path, a text that does not decode, a limit passed.
export function parseReport(data) {
  if (data.length > 4080) return null;
  if (data.trim() === '?') return 'query';
  const got = {};
  for (const pair of data.split(':')) {
    const eq = pair.indexOf('=');
    if (eq < 1) continue;
    const key = pair.slice(0, eq).trim(), value = pair.slice(eq + 1).trim();
    if (!/^[a-z]{1,16}$/.test(key) || !/^[A-Za-z0-9_.,+/=-]*$/.test(value)) continue;
    got[key] = value;
  }
  if (!STATES.includes(got.state)) return null;
  const r = { state: got.state, id: '' };
  if (got.id !== undefined) {
    const parts = got.id.split('/');
    if (got.id.length > 128 || parts.length > 8 || !parts.every(s => SEGMENT.test(s))) return null;
    r.id = got.id;
  }
  if (r.state === 'blocked' && KINDS.includes(got.kind)) r.kind = got.kind;
  if ((r.state === 'working' || r.state === 'blocked') && /^\d{1,3}$/.test(got.progress || '') && Number(got.progress) <= 100) r.progress = Number(got.progress);
  if (got.app !== undefined && SEGMENT.test(got.app)) r.app = got.app;
  for (const [key, most] of [['msg', 2048], ['title', 192]]) {
    if (got[key] === undefined) continue;
    const text = decoded(got[key], most);
    if (text === undefined) return null;
    if (text) r[key] = text;
  }
  return r;
}

/// The report taken into the tab's records (a Map by id, '' the root):
/// it is its record from now on, whole; `clear` takes the record away
/// and every one under it, without an id all of them. Over the number
/// kept, the one reported longest ago goes.
export function applyReport(records, r, now) {
  if (r.state === 'clear') {
    for (const id of [...records.keys()]) if (!r.id || id === r.id || id.startsWith(r.id + '/')) records.delete(id);
    return;
  }
  records.delete(r.id);
  records.set(r.id, { ...r, at: now });
  while (records.size > RECORDS_KEPT) records.delete(records.keys().next().value);
}

/// The process ended, or the shell is back at its prompt: what was at
/// work or waiting is neither any more; what ended stays to be seen.
export function dropLive(records) {
  for (const [id, r] of [...records]) if (r.state !== 'done' && r.state !== 'error') records.delete(id);
}

/// The tab was looked at: what ended has been seen.
export function dropSeen(records) {
  for (const [id, r] of [...records]) if (r.state === 'done' || r.state === 'error') records.delete(id);
}

/// The record that speaks for the tab: one that waits before one that
/// failed, that before one at work, that before one done; of two alike
/// the later. Null when none says anything (`idle` is at rest).
function urgent(records) {
  if (!records || !records.size) return null;
  const rank = { blocked: 4, error: 3, working: 2, done: 1 };
  let best = null;
  for (const r of records.values()) {
    if (!rank[r.state]) continue;
    if (!best || rank[r.state] > rank[best.state] || (rank[r.state] === rank[best.state] && r.at >= best.at)) best = r;
  }
  return best;
}
