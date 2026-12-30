'use strict';
const assert = require('node:assert/strict'),
  vm = require('node:vm');
const { cleanGuideRect, renderGuide } = require('../crop-guide');
const rect = { x: 0.1, y: 0.2, w: 0.7, h: 0.5 };
assert.deepEqual(cleanGuideRect(rect), rect);
for (const v of [
  undefined,
  {},
  { x: -1, y: 0, w: 1, h: 1 },
  { x: 0, y: 0, w: 1.1, h: 1 },
  { x: 0, y: 0, w: 0, h: 1 },
  { x: '0', y: 0, w: 1, h: 1 },
  { x: 0, y: NaN, w: 1, h: 1 }
])
  assert.throws(() => cleanGuideRect(v), /non valido/);
assert.equal(cleanGuideRect(null), null);
const nodes = new Map(),
  timers = [];
const document = {
  fullscreenElement: null,
  documentElement: {
    append: e => {
      e.isConnected = true;
      nodes.set(e.id, e);
    }
  },
  getElementById: id => nodes.get(id),
  createElement: () => {
    const e = {
      styles: {},
      attrs: {},
      isConnected: false,
      style: {
        setProperty(k, v, priority) {
          assert.equal(priority, 'important');
          e.styles[k] = v;
        }
      },
      setAttribute(k, v) {
        e.attrs[k] = v;
      },
      remove() {
        if (nodes.get(e.id) === e) nodes.delete(e.id);
        e.isConnected = false;
      }
    };
    return e;
  }
};
const ctx = vm.createContext({
  document,
  setTimeout: (cb, ms) => {
    assert.equal(ms, 6500);
    timers.push(cb);
  }
});
const draw = r => vm.runInContext('(' + String(renderGuide) + ')("guide-test",' + JSON.stringify(r) + ')', ctx);
assert.equal(draw(rect), true);
let e = nodes.get('guide-test');
assert.equal(e.styles['pointer-events'], 'none');
assert.equal(e.styles.background, 'transparent');
assert.match(e.styles.border, /#22d3ee/);
assert.equal(e.styles.left, 'max(0px, calc(10.0000vw - 4px))');
assert.equal(e.styles.height, 'calc(min(100%, calc(70.0000vh + 4px)) - max(0px, calc(20.0000vh - 4px)))');
assert.equal(e.attrs['aria-hidden'], 'true');
assert(draw({ ...rect, x: 0.2 }));
assert(!e.isConnected);
e = nodes.get('guide-test');
timers.shift()();
assert(e.isConnected);
assert.equal(draw(null), true);
assert(!nodes.has('guide-test'));
assert(draw(rect));
timers.at(-1)();
assert(!nodes.has('guide-test'));
document.fullscreenElement = {};
assert.equal(draw(rect), false);
assert(!nodes.has('guide-test'));
// With popovers the outline also stays above a player in full screen.
const make = document.createElement;
document.createElement = () => {
  const n = make();
  n.showPopover = () => {
    assert.equal(n.attrs.popover, 'manual');
    n.shown = true;
  };
  return n;
};
assert.equal(draw({ x: 0, y: 0, w: 1, h: 1 }), true);
assert(nodes.get('guide-test').shown);
assert.equal(nodes.get('guide-test').styles.left, 'max(0px, calc(0.0000vw - 4px))');
console.log(
  'PASS: normalized bounds, nonblocking crop guide, outline outside crop but always on the page, replacement, verified removal, expiration and fullscreen fallback'
);
