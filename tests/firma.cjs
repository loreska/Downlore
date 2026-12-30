'use strict';
const assert = require('node:assert/strict'),
  { choose } = require('../build/firma');
const now = Date.parse('2026-12-30T12:00:00Z'),
  make = (thumbprint, extra = {}) => ({
    thumbprint,
    name: 'Autore',
    issuer: 'CN=Certum Code Signing 2021 CA, O=Asseco Data Systems S.A., C=PL',
    key: true,
    from: '2026-01-01T00:00:00Z',
    to: '2027-01-01T00:00:00Z',
    usage: ['1.3.6.1.5.5.7.3.3'],
    ...extra
  });
const good = make('AA11');
assert.equal(choose([good], '', now), good);
for (const bad of [
  { key: false },
  { usage: ['1.3.6.1.5.5.7.3.4'] },
  { usage: null },
  { to: '2026-12-01T00:00:00Z' },
  { from: '2027-01-01T00:00:00Z' }
])
  assert.throws(() => choose([make('BB22', bad)], '', now), /SimplySign Desktop/);
assert.throws(() => choose([], '', now), /Nessun certificato/);
// Another code signing certificate does not get in the way of Certum's.
assert.equal(choose([make('CC33', { issuer: 'CN=Prova' }), good], '', now), good);
assert.throws(() => choose([good, make('DD44')], '', now), /più certificati[\s\S]*AA11[\s\S]*DD44/);
assert.equal(choose([good, make('DD44')], 'dd 44', now).thumbprint, 'DD44');
assert.throws(() => choose([good], 'EE55', now), /DOWNLORE_CERT/);
console.log('PASS: signing certificate chosen only when valid and unambiguous');
