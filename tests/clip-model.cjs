'use strict';
const assert = require('node:assert/strict'),
  M = require('../clip-model');
let l = [];
const D = 120;
for (const [a, b] of [
  [NaN, 1],
  [0, Infinity],
  [5, 5],
  [6, 5],
  [-1, 4],
  [1, 121]
])
  assert.throws(() => M.range(a, b, D));
for (const d of [0, NaN, Infinity, undefined]) assert.throws(() => M.range(0, 1, d));
assert.deepEqual(M.range(12, 26, D), { inMs: 12000, outMs: 26000 });
assert.deepEqual(M.range(0, 10.0106, 10.0106), { inMs: 0, outMs: 10010 }, 'never past the measured duration');
l = M.add(l, 'a', 45, 57.5, D);
l = M.add(l, 'b', 12, 26, D);
l = M.add(l, 'c', 20, 30, D); // reverse order and overlap
assert.deepEqual(
  l.map(s => s.id),
  ['a', 'b', 'c']
);
assert.equal(M.total(l), 36500);
assert.throws(() => M.add(l, 'd', 12, 26, D), /già in elenco/);
l = M.rename(l, 'b', '  Intervento\n finale ');
assert.equal(l[1].label, 'Intervento  finale');
assert.deepEqual(M.jobs(l, 'Titolo'), [
  { title: 'Titolo - 01', clip: { start: 45, end: 57.5 } },
  { title: 'Titolo - 02 - Intervento  finale', clip: { start: 12, end: 26 } },
  { title: 'Titolo - 03', clip: { start: 20, end: 30 } }
]);
l = M.move(l, 'c', -1);
assert.deepEqual(
  l.map(s => s.id),
  ['a', 'c', 'b']
);
assert.equal(M.move(l, 'a', -1), l);
assert.equal(M.move(l, 'b', 1), l);
l = M.update(l, 'c', 1, 2, D);
assert.equal(l[1].inMs, 1000);
assert.throws(() => M.update(l, 'c', 2, 1, D));
l = M.remove(l, 'a');
assert.deepEqual(
  l.map(s => s.id),
  ['c', 'b']
);
const long = 'x'.repeat(200),
  t = [M.title(long, 0, long), M.title(long, 1, long)].map(s => s.slice(0, 70));
assert.notEqual(t[0], t[1]);
assert(M.title(long, 99, long).length <= 70);
let many = [];
for (let i = 0; i < M.MAX; i++) many = M.add(many, String(i), i, i + 1, 1000);
assert.throws(() => M.add(many, 'x', 500.5, 501, 1000), /massimo/);
console.log('PASS: interval model, validation, overlaps, order, distinct titles and limit');
