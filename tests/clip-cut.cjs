'use strict';
const assert = require('node:assert/strict'),
  C = require('../clip-cut');
// Fast from a keyframe, fast without one, precise near and far from the start.
assert.deepEqual(C.arguments({ start: 12.4, end: 18.6 }, true, 10).before, ['-ss', '10.000000']);
assert.equal(C.arguments({ start: 12.4, end: 18.6 }, true, 10).length, 8.600000000000001);
assert.deepEqual(C.arguments({ start: 12.4, end: 18.6 }, true, null).before, ['-ss', '12.4']);
assert.deepEqual(C.arguments({ start: 3, end: 5 }, false), {
  before: [],
  after: ['-ss', '2.998000', '-t', '2.000000'],
  length: 2
});
assert.deepEqual(C.arguments({ start: 3000, end: 3005 }, false).before, ['-ss', '2989.998000']);
assert.equal(C.arguments({ start: 3000, end: 3005 }, false).after[1], '10.000000');
assert.equal(C.parseKeyframe('10.000000,\n', 12.4), 10);
assert.equal(C.parseKeyframe('11.400000', 12.4, 1.4), 10);
for (const bad of ['', 'N/A', '15.0']) assert.equal(C.parseKeyframe(bad, 12.4), null);
assert.equal(C.section({ start: 32.4, end: 38.6 }), '*32.398-38.598');
assert.equal(C.section({ start: 0, end: 1 }), '*0.000-0.998');
assert.equal(C.parseKeyframe('10.000333', 10), 10, 'rounded IN on a keyframe');
// A complete delivery is recognised only when the length really matches.
const clip = { start: 100, end: 110 };
for (const [d, s, x] of [
  [10, 3600, 0],
  [9.6, 3600, 0],
  [9, 3600, 1],
  [0.2, 3600, 1],
  [NaN, 3600, 1],
  [9, 110, 0],
  [5, 110, 1],
  [3599, 3600, 0]
])
  assert.equal(C.isShort(d, clip, s), !!x);
assert(C.isFull(3599, clip, 3600));
for (const [d, s] of [
  [10.2, 3600],
  [18, 3600],
  [400, 3600],
  [NaN, 3600],
  [3600, undefined],
  [12, 12]
])
  assert(!C.isFull(d, clip, s));
// Only a failed partial transfer proposes the full video.
for (const t of ['x\nERROR: ffmpeg exited with code 8', 'ERROR: This protocol does not support partial download'])
  assert(C.sectionFailure(Error(t)), t);
for (const t of [
  'ERROR: [x] This video is DRM protected; ffmpeg exited with code 1',
  'ERROR: Private video. Sign in',
  'ERROR: Video not available',
  'HTTP Error 403: Forbidden',
  'ERROR: ffmpeg exited with code 1: No space left',
  'Annullato',
  'ERROR: Failed to resolve host',
  'warning ffmpeg exited with code 8\nERROR: Unsupported URL: https://a'
])
  assert(!C.sectionFailure(Error(t)), t);
// Wording: a difference is stated only when it was measured.
const base = { clip: { start: 12.4, end: 18.6 } };
let l = C.lines(C.assess({ ...base, preset: 'remux', outputDuration: 8.765, keyframe: 10, local: true })).join('\n');
assert.match(l, /rapido/);
assert.match(l, /6,200 s · ottenuta: 8,765 s \(\+2,565 s\)/);
assert.match(l, /2,400 s prima di IN/);
l = C.lines(C.assess({ ...base, preset: 'smart', outputDuration: 6.2, local: true })).join('\n');
assert.match(l, /preciso/);
assert.match(l, /sul punto IN/);
l = C.lines(C.assess({ ...base, preset: 'remux', outputDuration: 9 })).join('\n');
assert.match(l, /non verificabile, il taglio è avvenuto durante lo scaricamento/);
assert(!/prima di IN/.test(l));
assert.match(C.lines(C.assess({ ...base, preset: 'remux', outputDuration: null, local: true })).join('\n'), /non verificabile/);
assert.match(C.lines(C.assess({ ...base, preset: 'smart', outputDuration: 6.2, full: true })).join('\n'), /video completo/);
assert.deepEqual(C.lines(undefined), []);
assert.equal(C.summary(null), '');
console.log('PASS: cut modes, keyframe parsing, full delivery detection, selective fallback and measured wording');
