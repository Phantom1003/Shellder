// ui/tasks.js on tasks made here: see Tests/tasks.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COLOURS, THINGS, newTag, colourOf, tagName, nameOf, taskKey, TASK_KEY, digest, tabsIn, changed } from '../../ui/tasks.js';

const zh = JSON.parse(readFileSync(new URL('../../ui/lang/zh-Hans.json', import.meta.url)));
const inWords = dict => (s, v = {}) => (dict[s] || s).replace(/\{(\w+)\}/g, (_, k) => v[k]);

test('a name is two words, none that is taken, and one is found to the last', () => {
  const used = [];
  for (let i = 0; i < COLOURS.length * THINGS.length; i++) used.push(newTag(used));
  assert.equal(new Set(used).size, COLOURS.length * THINGS.length);
  assert.ok(used.includes(newTag(used)));
});

test('a name has a colour none of the others has, while there is one', () => {
  const used = [];
  for (let i = 0; i < COLOURS.length; i++) used.push(newTag(used));
  assert.equal(new Set(used.map(colourOf)).size, COLOURS.length);
  assert.ok(colourOf(newTag(used)));
  assert.equal(colourOf('Teal Squirrel'), 'Teal');
  assert.equal(colourOf('Plaid Yak'), null);
  assert.equal(colourOf(null), null);
});

test('a name is said in the language of the page, every word of it', () => {
  assert.equal(tagName('Teal Squirrel', inWords({})), 'Teal Squirrel');
  assert.equal(tagName('Teal Squirrel', inWords(zh)), '青色松鼠');
  for (const w of [...COLOURS, ...THINGS]) assert.ok(zh[w], w);
  assert.equal(new Set(THINGS.map(w => zh[w])).size, THINGS.length);
  assert.equal(tagName('Plaid Yak', inWords(zh)), 'Plaid Yak');
});

test('the name given goes before the one it got', () => {
  assert.equal(nameOf({ name: 'deploy', tag: 'Red Fox' }, inWords({})), 'deploy');
  assert.equal(nameOf({ name: null, tag: 'Red Fox' }, inWords({})), 'Red Fox');
  assert.equal(nameOf({}, inWords({})), 'New task');
});

test('a key is one', () => assert.match(taskKey(), TASK_KEY));

test('two copies that say the same are known for the same', () => {
  const a = { id: 't', layout: { tabs: [{ kind: 'shell', name: '/a', command: null }], active: 0 } };
  const b = { layout: { active: 0, tabs: [{ name: '/a', kind: 'shell', temporary: false }] }, id: 't' };
  assert.equal(digest(a), digest(b));
  b.layout.tabs[0].name = '/b';
  assert.notEqual(digest(a), digest(b));
});

const layout = () => ({ dir: 'row', sizes: [2, 1], children: [
  { tabs: [{ name: 'a' }, { name: 'b' }], active: 1 },
  { dir: 'col', sizes: [1, 1], children: [{ tabs: [{ name: 'c' }], active: 0 }, { tabs: [{ name: 'd' }], active: 0 }] }] });
const names = l => tabsIn(l).map(x => x.name).join('');

test('a layout loses a tab, then its group, and keeps the rest as it was', () => {
  assert.equal(names(changed(layout(), x => x.name !== 'a')), 'bcd');
  assert.equal(changed(layout(), x => x.name !== 'a').children[0].active, 0);
  const l = changed(layout(), x => x.name !== 'c');
  assert.deepEqual(l.children[1], { tabs: [{ name: 'd' }], active: 0 });
  assert.deepEqual(l.sizes, [2, 1]);
  assert.equal(changed(layout(), () => false), null);
});

test('a tab opened goes to the end, one that changed keeps its place', () => {
  assert.equal(names(changed(layout(), () => true, [{ name: 'e' }])), 'abcde');
  assert.equal(names(changed(layout(), x => x.name === 'b' ? { name: 'B' } : true)), 'aBcd');
  assert.equal(names(changed(null, () => true, [{ name: 'e' }])), 'e');
});
