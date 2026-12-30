'use strict';
const assert = require('node:assert/strict');
const { fit, point, hitMode, editRect } = require('../browser-crop-editor');
const rect = { x: 0.2, y: 0.2, w: 0.6, h: 0.5 },
  p = { x: 0.4, y: 0.4 };
function approximately(actual, expected) {
  for (const k of Object.keys(expected)) assert(Math.abs(actual[k] - expected[k]) < 1e-8, `${k}: ${actual[k]} vs ${expected[k]}`);
}
const f = fit({ left: 100, top: 50, width: 1000, height: 500 }, 1920, 1080);
assert(f);
assert(f.dx > 0);
approximately(point(f, f.left + f.w * 0.2, f.top + f.h * 0.2), { x: 0.2, y: 0.2 });
for (const [x, y, mode] of [
  [0.2, 0.2, 'nw'],
  [0.5, 0.2, 'n'],
  [0.8, 0.2, 'ne'],
  [0.8, 0.5, 'e'],
  [0.8, 0.7, 'se'],
  [0.5, 0.7, 's'],
  [0.2, 0.7, 'sw'],
  [0.2, 0.5, 'w'],
  [0.5, 0.5, 'move'],
  [0.05, 0.05, 'new']
])
  assert.equal(hitMode(rect, { x, y }, f), mode);
assert.equal(hitMode({ x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0 }, f), 'nw');
assert.equal(hitMode(rect, { x: 0.2 + 0.01, y: 0.4 }, f), 'w');
approximately(editRect(rect, 'move', p, { x: 1, y: 1 }, 0.05, 0.05), { x: 0.4, y: 0.5, w: 0.6, h: 0.5 });
approximately(editRect(rect, 'nw', p, { x: 0.1, y: 0.3 }, 0.05, 0.05), { x: 0, y: 0.1, w: 0.8, h: 0.6 });
approximately(editRect(rect, 'se', p, { x: 0, y: 0 }, 0.05, 0.05), { x: 0.2, y: 0.2, w: 0.2, h: 0.1 });
approximately(editRect(rect, 'w', p, { x: 1, y: 0.4 }, 0.05, 0.05), { x: 0.75, y: 0.2, w: 0.05, h: 0.5 });
approximately(editRect(rect, 'new', { x: 0.9, y: 0.8 }, { x: 0.2, y: 0.1 }, 0.05, 0.05), { x: 0.2, y: 0.1, w: 0.7, h: 0.7 });
assert.equal(editRect(rect, 'new', p, { x: 0.42, y: 0.42 }, 0.05, 0.05), null);
assert.equal(fit({ left: 0, top: 0, width: 0, height: 10 }, 1920, 1080), null);
console.log(
  'PASS: local crop geometry with letterboxing, all eight edge/corner hit targets, move and new drag, inclusive viewport limits'
);
