'use strict';
const assert = require('node:assert/strict'),
  vm = require('node:vm');
const { visiblePlayers, cleanPlayers } = require('../player-geometry');
const { expandAspect } = require('../crop-core');
function video(x, y, w, h, trackW = 1920, trackH = 1080, extra = {}) {
  return {
    videoWidth: trackW,
    videoHeight: trackH,
    paused: true,
    ended: false,
    getBoundingClientRect: () => ({ left: x, top: y, width: w, height: h }),
    getClientRects: () => [1],
    style: { visibility: 'visible', display: 'block', opacity: '1', objectFit: 'contain', objectPosition: '50% 50%' },
    ...extra
  };
}
function doc(videos, frames = []) {
  return {
    querySelectorAll: s => (s === 'video' ? videos : s === 'iframe,frame' ? frames : []),
    defaultView: { innerWidth: 1000, innerHeight: 700, getComputedStyle: e => e.style }
  };
}
function run(d, W = 1000, H = 700) {
  return cleanPlayers(
    vm.runInNewContext('(' + visiblePlayers.toString() + ')()', { document: d, innerWidth: W, innerHeight: H })
  );
}
let r = run(doc([video(100, 50, 800, 600)]));
assert.equal(r.players.length, 1);
assert.equal(r.players[0].w, 0.8);
assert.ok(Math.abs(r.players[0].h - 450 / 700) < 0.001);
assert.ok(Math.abs(r.players[0].y - 125 / 700) < 0.001);
assert.equal(r.players[0].origin, 'player');
r = run(doc([video(390, 20, 225, 400, 1080, 1920)]));
assert.equal(r.players[0].w, 0.225);
assert.equal(r.players[0].h, 400 / 700);
r = run(doc([video(-50, 0, 800, 450)]));
assert.equal(r.players.length, 0);
assert.equal(r.partial, 1);
r = run(doc([video(10, 10, 160, 90), video(100, 100, 800, 450)]));
assert.equal(r.players.length, 2);
assert.equal(r.players[0].w, 0.8);
const child = doc([video(0, 0, 1000, 562.5)]);
const frame = {
  contentDocument: child,
  getBoundingClientRect: () => ({ left: 200, top: 100, width: 500, height: 350 }),
  offsetWidth: 500,
  offsetHeight: 350,
  clientWidth: 500,
  clientHeight: 350,
  clientLeft: 0,
  clientTop: 0
};
r = run(doc([], [frame]));
assert.equal(r.players.length, 1);
assert.equal(r.players[0].x, 0.2);
assert.equal(r.players[0].w, 0.5);
assert.equal(cleanPlayers({ players: [{ x: 0, y: 0, w: 4, h: 4 }, null, { x: NaN, y: 0, w: 1, h: 1 }] }).players.length, 0);
const e = expandAspect({ x: 0.25, y: 0.25, w: 0.25, h: 0.4 }, 1920, 1080, 16 / 9);
assert(e && e.x <= 0.25 && e.w + e.x >= 0.5 && e.y <= 0.25 && e.y + e.h >= 0.65);
assert.ok(Math.abs((e.w * 1920) / (e.h * 1080) - 16 / 9) < 0.001);
assert.equal(expandAspect({ x: 0, y: 0, w: 1, h: 1 }, 1920, 1080, 9 / 16), null);
console.log(
  'PASS: paused/static player layout, object-fit, portrait, clipped viewport, multiple players, same-origin frame mapping, bounds validation, aspect expansion without trimming'
);
