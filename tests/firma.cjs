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
(async () => {
  const { insist } = require('../build/firma');
  /* The trial signature: a refusal is never taken for a yes */ {
    const fs = require('node:fs'),
      os = require('node:os'),
      path = require('node:path'),
      { findSigntool, signScrap } = require('../build/firma');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-signtool-'));
    assert.equal(findSigntool(root), null);
    for (const arch of ['x86', 'x64']) {
      const dir = path.join(root, 'winCodeSign-2.6.0', 'winCodeSign-2.6.0-5puky', 'windows-10', arch);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'signtool.exe'), '');
    }
    const signtool = findSigntool(root);
    assert.match(signtool, /windows-10.x64.signtool\.exe$/);
    const cert = { thumbprint: 'ab cd' };
    let used;
    const run = (tool, args) => {
      used = args;
      assert(fs.existsSync(args.at(-1)), 'signs a copy');
    };
    assert.equal(signScrap(cert, { signtool, sample: __filename, run }), 'ok');
    assert.equal(used[2], 'ABCD');
    assert(!fs.existsSync(used.at(-1)), 'nothing left behind');
    const refuse = () => {
      throw Object.assign(Error('Command failed'), {
        stdout: '',
        stderr: 'SignTool Error: The specified CSP could not be found.\r\n\r\nmore'
      });
    };
    assert.equal(
      signScrap(cert, { signtool, sample: __filename, run: refuse }),
      'SignTool Error: The specified CSP could not be found.'
    );
    assert.equal(signScrap(cert, { signtool: null }), null);
    fs.rmSync(root, { recursive: true });
  }
  const quiet = { wait: 1, say: () => {} };
  let n = 0;
  const busy = Object.assign(Error('EBUSY: resource busy or locked, copyfile'), { code: 'EBUSY' });
  assert.equal(
    await insist(async () => {
      if (++n < 3) throw busy;
      return 'ok';
    }, quiet),
    'ok'
  );
  assert.equal(n, 3);
  n = 0;
  await assert.rejects(
    insist(async () => {
      n++;
      throw busy;
    }, quiet),
    /EBUSY/
  );
  assert.equal(n, 4, 'not for ever');
  n = 0;
  await assert.rejects(
    insist(async () => {
      n++;
      throw Error('signtool.exe process failed 1');
    }, quiet)
  );
  assert.equal(n, 1, 'other errors are not repeated');
  console.log('PASS: signing certificate chosen only when valid and unambiguous');
})();
