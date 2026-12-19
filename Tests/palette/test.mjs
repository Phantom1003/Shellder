// ui/palette.js on lists made here: see Tests/palette.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { found, score, ranked, used } from '../../ui/palette.js';

const items = [
  { id: 'new-tab', title: 'A new shell' },
  { id: 'split-right', title: 'Split to the right' },
  { id: 'split-down', title: 'Split downwards' },
  { id: 'tab:1', title: 'git status', more: 'gpu-box ~/project' },
  { id: 'host:db', title: 'Switch to db-staging', more: 'db-staging' },
  { id: 'shell:db', title: 'A shell on db-staging', more: 'db-staging' },
  { id: 'zh', title: '向右分栏', more: '' },
];
const ids = (typed, recent) => ranked(items, typed, recent).map(i => i.id);

test('nothing typed is the list as given, the items used last first', () => {
  assert.deepEqual(ids(''), items.map(i => i.id));
  assert.deepEqual(ids('   ', ['split-down', 'tab:1']).slice(0, 3), ['split-down', 'tab:1', 'new-tab']);
  // One used that is not in the list any more is no row.
  assert.equal(ids('', ['gone']).length, items.length);
});

test('a word is found at a word\'s start before inside one, and that before letters in their order', () => {
  const start = found('split to the right', 'split');
  const inside = found('a new shell', 'hell');
  const letters = found('git status', 'gst');
  assert.ok(start > inside && inside > letters && letters > 0, `${start} ${inside} ${letters}`);
  assert.equal(found('git status', 'xyz'), null);
  assert.equal(found('git status', 'sg'), null);   // the letters' order counts
  // A later word's start is still a start.
  assert.ok(found('switch to db-staging', 'staging') > 60);
  assert.ok(found('alice@gpu-box:~/project', 'project') > 60);
});

test('every word typed has to be found, in the title or the further words', () => {
  assert.deepEqual(ids('split'), ['split-right', 'split-down']);
  assert.deepEqual(ids('split right'), ['split-right']);
  assert.deepEqual(ids('right split'), ['split-right']);
  assert.deepEqual(ids('split nothing'), []);
  // A tab is found by its host and its directory.
  assert.deepEqual(ids('project'), ['tab:1']);
  assert.ok(ids('gpu').includes('tab:1'));
});

test('a hit in the title is before one in the further words', () => {
  const list = [
    { id: 'a', title: 'A shell', more: 'status' },
    { id: 'b', title: 'Status' },
  ];
  assert.deepEqual(ranked(list, 'status').map(i => i.id), ['b', 'a']);
  assert.equal(score(list[0], 'status') < score(list[1], 'status'), true);
});

test('case is not minded, and other scripts are found as typed', () => {
  assert.deepEqual(ids('SPLIT DOWN'), ['split-down']);
  assert.deepEqual(ids('分栏'), ['zh']);
  assert.deepEqual(ids('向右'), ['zh']);
});

test('letters in their order find a name half remembered', () => {
  assert.equal(ids('gst')[0], 'tab:1');
  assert.ok(ids('dbst').includes('host:db'));
});

test('of two that match alike the one used last is first, then the list\'s order', () => {
  assert.deepEqual(ids('db-staging'), ['host:db', 'shell:db']);
  assert.deepEqual(ids('db-staging', ['shell:db']), ['shell:db', 'host:db']);
});

test('what was used is remembered first, once, and not for ever', () => {
  assert.deepEqual(used(['a', 'b', 'c'], 'b'), ['b', 'a', 'c']);
  assert.deepEqual(used([], 'a'), ['a']);
  assert.deepEqual(used(['a', 'b', 'c'], 'd', 3), ['d', 'a', 'b']);
});
