// ui/trail.js on places made here: see Tests/trail.sh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTrail } from '../../ui/trail.js';

const walked = (places, options) => { const t = createTrail(options); for (const p of places) t.visit(p); return t; };

test('back and forward through what was visited, and no further', () => {
  const t = walked(['a', 'b', 'c']);
  assert.equal(t.can(1), false);
  assert.equal(t.go(-1), 'b');
  assert.equal(t.go(-1), 'a');
  assert.equal(t.go(-1), null);
  assert.equal(t.go(1), 'b');
  assert.equal(t.go(1), 'c');
  assert.equal(t.go(1), null);
});

test('a visit after going back forgets what lay ahead, the same place does not', () => {
  const t = walked(['a', 'b', 'c']);
  t.go(-1);
  t.visit('b');
  assert.equal(t.can(1), true);
  t.visit('d');
  assert.equal(t.can(1), false);
  assert.equal(t.go(-1), 'b');
});

test('a place that is gone is passed over, and what is left beside it is one', () => {
  const gone = new Set();
  const t = walked(['a', 'b', 'a', 'c'], { alive: p => !gone.has(p) });
  gone.add('b');
  assert.equal(t.go(-1), 'a');
  assert.equal(t.go(-1), null);
  assert.equal(t.go(1), 'c');
});

test('the place left being gone does not keep one from going back', () => {
  const gone = new Set(['c']);
  const t = walked(['a', 'b', 'c'], { alive: p => !gone.has(p) });
  assert.equal(t.go(-1), 'b');
  assert.equal(t.can(1), false);
});

test('where the reader is can be said anew', () => {
  const t = walked([{ top: 0 }, { top: 500 }]);
  t.here({ top: 700 });
  t.go(-1);
  assert.deepEqual(t.go(1), { top: 700 });
});

test('no more places than the most', () => {
  const t = walked([1, 2, 3, 4], { most: 2 });
  assert.equal(t.go(-1), 3);
  assert.equal(t.go(-1), null);
});
