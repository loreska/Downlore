'use strict';
const assert = require('node:assert/strict'),
  { LINES, deck, start } = require('../waiting-lines');
assert.equal(new Set(LINES).size, LINES.length);
assert(LINES.every(l => l.length < 60 && !/[.…]$/.test(l)));
const next = deck();
let previous = '';
for (let round = 0; round < 20; round++) {
  const seen = LINES.map(() => {
    const line = next();
    assert.notEqual(line, previous, 'never the same line twice in a row');
    return (previous = line);
  });
  assert.equal(new Set(seen).size, LINES.length, 'every line before any comes back');
}
const element = { textContent: '' },
  stop = start(element);
assert(LINES.includes(element.textContent.slice(0, -1)));
stop();
assert.equal(element.textContent, '');
start(null)();
console.log('PASS: waiting lines, no repetition, nothing left behind');
