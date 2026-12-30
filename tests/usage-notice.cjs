'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const { VERSION, acknowledged, ensureUsageNotice, reviewUsageNotice } = require('../usage-notice');
(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-notice-'));
  try {
    let next = 1,
      calls = [];
    const dialog = {
      showMessageBox: async (...a) => {
        calls.push(a);
        return { response: next };
      }
    };
    assert(!acknowledged(root));
    assert.equal(await ensureUsageNotice({ dialog, root }), false);
    assert(!acknowledged(root));
    next = 0;
    assert.equal(await ensureUsageNotice({ dialog, root }), true);
    assert(acknowledged(root));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'usage-notice.json'))), { version: VERSION });
    assert.equal(calls.length, 2);
    assert.equal(await ensureUsageNotice({ dialog, root }), true);
    assert.equal(calls.length, 2);
    const win = {};
    await reviewUsageNotice(dialog, win);
    assert.equal(calls.at(-1)[0], win);
    assert.deepEqual(calls.at(-1)[1].buttons, ['Chiudi']);
    fs.writeFileSync(path.join(root, 'usage-notice.json'), JSON.stringify({ version: VERSION - 1 }));
    assert(!acknowledged(root));
    assert(await ensureUsageNotice({ dialog, root }));
    assert(acknowledged(root));
    fs.writeFileSync(path.join(root, 'usage-notice.json'), '{bad');
    assert(!acknowledged(root));
    assert(await ensureUsageNotice({ dialog, root }));
    assert(acknowledged(root));
    // A failure to persist does not silently imply acceptance in future runs.
    const badroot = path.join(root, 'not-a-directory');
    fs.writeFileSync(badroot, 'x');
    assert(await ensureUsageNotice({ dialog, root: badroot }));
    assert.equal(calls.at(-1)[0].type, 'warning');
    assert(!acknowledged(badroot));
    console.log(
      'PASS: first-launch decline/acknowledge, versioned persistence, read-only review, corrupted/obsolete notice and save failure'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
