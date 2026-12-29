// A task as the machine its directory is on keeps it (`core::tasks`),
// without a page: the names tasks get, whether two copies of one say the
// same, and a layout changed by a page that shows its tabs without their
// splits (the phone's). No DOM and nothing of the app in here
// (Tests/tasks.sh runs it in node).

/// A new task is named after a colour and an animal, a fruit or a
/// vegetable (each with a silhouette, scripts/things.py), kept as the two English words (its `tag`) and shown in the
/// language of the one who looks.
export const COLOURS = ['Red', 'Orange', 'Yellow', 'Green', 'Teal', 'Blue', 'Purple', 'Pink', 'Brown', 'Grey', 'Golden', 'Silver', 'White', 'Black'];
export const THINGS = ['Elephant', 'Fox', 'Owl', 'Panda', 'Whale', 'Dolphin', 'Penguin', 'Rabbit', 'Squirrel', 'Hedgehog', 'Koala', 'Tiger', 'Deer', 'Swan', 'Eagle', 'Turtle', 'Seal', 'Beaver', 'Camel', 'Lynx', 'Gecko', 'Octopus', 'Crab',
  'Pineapple', 'Peach', 'Cherry', 'Lemon', 'Grape', 'Watermelon', 'Avocado', 'Kiwi', 'Banana', 'Acorn', 'Plum', 'Pear', 'Coconut', 'Strawberry', 'Apple',
  'Pumpkin', 'Carrot', 'Beet', 'Tomato', 'Potato', 'Pepper', 'Eggplant', 'Asparagus', 'Broccoli', 'Corn', 'Garlic', 'Leek', 'Mushroom', 'Cabbage'];

/// The colour a tag begins with, which its task is marked with; null for
/// a tag of other words, or none.
export const colourOf = tag => { const [colour] = String(tag || '').split(' '); return COLOURS.includes(colour) ? colour : null; };

/// A name none of `used` has, of a colour none of them has while there is
/// one; with all of them taken, one of theirs.
export function newTag(used = [], random = Math.random) {
  const taken = new Set(used), seen = new Set(used.map(colourOf)), n = COLOURS.length * THINGS.length;
  const at = Math.floor(random() * n);
  for (const other of [true, false]) {
    for (let i = 0; i < n; i++) {
      const k = (at + i) % n, colour = COLOURS[k % COLOURS.length], tag = `${colour} ${THINGS[Math.floor(k / COLOURS.length)]}`;
      if (!taken.has(tag) && !(other && seen.has(colour))) return tag;
    }
  }
  return `${COLOURS[at % COLOURS.length]} ${THINGS[Math.floor(at / COLOURS.length)]}`;
}

/// What a tag names, whose silhouette its task is marked with
/// (ui/taskmark.js).
export const thingOf = tag => String(tag || '').split(' ')[1] || null;

/// A tag in words, `t` the page's translation. A thing no task is named
/// after any more still has its translation; one that never was is as it
/// is.
export function tagName(tag, t) {
  const [colour, thing] = String(tag || '').split(' ');
  return COLOURS.includes(colour) && thing ? t('{colour} {thing}', { colour: t(colour), thing: t(thing) }) : String(tag || '');
}

/// The name a task goes by: the one it was given, else its tag's.
export const nameOf = (k, t) => (typeof k.name === 'string' && k.name) || (k.tag ? tagName(k.tag, t) : t('New task'));

export const TASK_KEY = /^[A-Za-z0-9_-]{1,40}$/;
export const taskKey = () => 't' + Array.from(crypto.getRandomValues(new Uint8Array(8)), b => (b % 36).toString(36)).join('');

/// What a task says, as a short word: two copies that say the same have
/// the same one, whatever the order of their fields and whether a field
/// without a value is written down.
export function digest(task) {
  const plain = v => Array.isArray(v) ? v.map(plain)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().filter(k => v[k] !== null && v[k] !== undefined && v[k] !== false).map(k => [k, plain(v[k])])) : v;
  const s = JSON.stringify(plain(task));
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  return (a >>> 0).toString(36) + '-' + (b >>> 0).toString(36);
}

/// Every tab of a layout, left to right and top to bottom.
export const tabsIn = n => !n ? [] : Array.isArray(n.tabs) ? n.tabs : (n.children || []).flatMap(tabsIn);

/// A layout with some of its tabs gone (`keep` says which stay, given a
/// tab, and may give another in its place) and `added` at the end of its
/// last group; null when no tab is left. A group without a tab goes, and
/// a split of one is that one, as in the Console.
export function changed(layout, keep, added = []) {
  const walk = n => {
    if (Array.isArray(n.tabs)) {
      const shown = n.tabs[n.active];
      const both = n.tabs.map(x => [x, keep(x)]).filter(([, y]) => y).map(([x, y]) => [x, y === true ? x : y]);
      if (!both.length) return null;
      return { ...n, tabs: both.map(([, y]) => y), active: Math.max(0, both.findIndex(([x]) => x === shown)) };
    }
    const left = (n.children || []).map((c, i) => [walk(c), (n.sizes || [])[i] || 1]).filter(([c]) => c);
    if (!left.length) return null;
    return left.length === 1 ? left[0][0] : { ...n, children: left.map(([c]) => c), sizes: left.map(([, s]) => s) };
  };
  const out = layout ? walk(layout) : null;
  if (!added.length) return out;
  if (!out) return { tabs: [...added], active: 0 };
  let last = out;
  while (!Array.isArray(last.tabs)) last = last.children[last.children.length - 1];
  last.tabs = [...last.tabs, ...added];
  return out;
}
