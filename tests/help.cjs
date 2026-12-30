'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  { TOPICS, place } = require('../help');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const used = [...html.matchAll(/data-help="(\w+)"(?: data-for="(\w+)")?/g)];
assert.deepEqual(
  [...new Set(used.map(m => m[1]))].sort(),
  Object.keys(TOPICS).sort(),
  'every button has a text, every text a button'
);
// A menu and its explanation never tell different things: same options.
for (const [, topic, select] of used) {
  if (!select) continue;
  const menu = html.match(new RegExp('<select id="' + select + '".*?</select>'))[0],
    options = [...menu.matchAll(/<option(?: value="([^"]*)")?([^>]*)>/g)]
      .filter(m => m[1] && !/hidden/.test(m[2]))
      .map(m => m[1]);
  assert.deepEqual(TOPICS[topic].list.map(x => x[0]).sort(), options.sort(), select);
}
const size = { width: 340, height: 160 },
  view = { width: 1280, height: 760 },
  box = (left, top, w = 20, h = 20) => ({ left, top, right: left + w, bottom: top + h }),
  hits = (p, a) =>
    p.left < a.right &&
    p.left + size.width > a.left &&
    p.top < a.bottom &&
    p.top + Math.min(size.height, p.maxHeight ?? 1e9) > a.top;
assert.deepEqual(place(box(300, 100), size, view), { left: 300, top: 128, maxHeight: null });
assert.equal(place(box(300, 700), size, view).top, 532, 'above, at the bottom of the window');
assert(place(box(1250, 100), size, view).left + size.width <= 1270);
// Under the web page of the Recorder there is little room: never behind it.
const page = box(0, 48, 1280, 492);
for (const a of [box(340, 560), box(420, 680), box(1200, 700), box(200, 610)]) {
  const p = place(a, size, view, page);
  assert(!hits(p, page), JSON.stringify([a, p]));
  assert(p.top + Math.min(size.height, p.maxHeight ?? 1e9) <= 760);
}
console.log('PASS: explanations match the menus, card inside the window and never behind the web page');
