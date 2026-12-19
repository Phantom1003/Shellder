// The command palette's list: which of the things a Console can do
// match what was typed, and in which order. No DOM and nothing of the
// app in it (`Tests/palette.sh` runs it in node); console.js gathers
// the items (the window's tabs, the hosts, the column's panels, every
// action of keys.js) and draws them.
//
// An item is `{ id, title, more }`: `title` is what the row says,
// `more` further words it is found by (a host's name, a tab's
// directory). What is typed is taken word by word, every word of it to
// be found in the item: at the start of one of its words (best), inside
// one, or as letters in their order with others between (`gst` finds
// "git status"), which is how a name half remembered is found. Without
// anything typed the list is as given, the items used last first.

/// The words of a text as they are compared: lower case, as typed.
const fold = s => String(s || '').toLowerCase();

/// How well `word` is found in `text` (both folded): the higher the
/// better, null when it is not there. A hit at a word's start counts
/// most, one inside a word less, letters in their order least; of two
/// alike the one nearer the text's start, and the one that leaves the
/// fewest letters between.
export function found(text, word) {
  if (!word) return 0;
  let at = text.indexOf(word);
  let inside = null;
  while (at !== -1) {
    if (at === 0 || /[\s/:._@~-]/.test(text[at - 1])) return 100 - Math.min(at, 50) * 0.5;
    inside ??= at;
    at = text.indexOf(word, at + 1);
  }
  if (inside !== null) return 60 - Math.min(inside, 50) * 0.5;
  // Letters in their order: from the first place the first letter is.
  let i = text.indexOf(word[0]);
  if (i === -1) return null;
  const start = i;
  for (let k = 1; k < word.length; k++) {
    i = text.indexOf(word[k], i + 1);
    if (i === -1) return null;
  }
  const gaps = i - start + 1 - word.length;
  return Math.max(1, 30 - gaps * 0.5 - Math.min(start, 20) * 0.25);
}

/// How well an item matches what was typed: every word found, in the
/// title before the further words; null when one is not.
export function score(item, typed) {
  const words = fold(typed).split(/\s+/).filter(Boolean);
  const title = fold(item.title), more = fold(item.more);
  let sum = 0;
  for (const w of words) {
    const a = found(title, w);
    const b = more ? found(more, w) : null;
    if (a === null && b === null) return null;
    sum += Math.max(a ?? -Infinity, b === null ? -Infinity : b - 15);
  }
  return sum;
}

/// The items that match, the best first. `recent` is the ids used
/// last, the latest first: they lead a list nothing was typed for, in
/// that order, and come first of two that match about alike (a few
/// letters further into the title is no difference).
const ALIKE = 5;
export function ranked(items, typed, recent = []) {
  const age = id => { const i = recent.indexOf(id); return i === -1 ? Infinity : i; };
  const rows = [];
  items.forEach((item, n) => {
    const s = score(item, typed);
    if (s !== null) rows.push({ item, s, n, age: age(item.id) });
  });
  const none = !fold(typed).trim();
  const rough = r => none ? 0 : Math.round(r.s / ALIKE);
  rows.sort((a, b) => rough(b) - rough(a) || a.age - b.age || (none ? 0 : b.s - a.s) || a.n - b.n);
  return rows.map(r => r.item);
}

/// `recent` with `id` used now: first, once, no more than `kept`.
export function used(recent, id, kept = 8) {
  return [id, ...recent.filter(x => x !== id)].slice(0, kept);
}
