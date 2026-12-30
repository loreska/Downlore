'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  { createRefresh, EVERY } = require('../engine-refresh');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-engine-')),
    exe = path.join(dir, 'yt-dlp.exe'),
    read = () => fs.readFileSync(exe, 'utf8');
  fs.writeFileSync(exe, 'uno');
  let clock = 1e12,
    next = 'due',
    calls = [],
    busy = 0,
    fail = '';
  const execute = (file, args, opts, done) => {
    assert.notEqual(file, exe, 'the installed engine is never run to update itself');
    assert(opts.windowsHide && opts.timeout > 0);
    calls.push(args[0] === '--version' ? 'version' : args.at(-1));
    setImmediate(() => {
      if (fail && calls.at(-1) === fail) return done(Error('rete'));
      if (args.includes('--update-to') && next) {
        fs.renameSync(file, file + '.old');
        fs.writeFileSync(file, next);
      }
      done(null, '2026.12.30\n');
    });
    return { kill() {} };
  };
  const make = () =>
    createRefresh({
      bin: () => dir,
      idle: () => busy-- <= 0,
      execute,
      now: () => clock,
      wait: async () => {
        await new Promise(r => setImmediate(r));
        assert(['uno', 'due'].includes(read()));
      }
    });
  busy = 2;
  const r = make();
  const [a, b] = await Promise.all([r.refresh('nightly'), r.refresh('nightly')]);
  assert.equal(a, '2026.12.30');
  assert.equal(a, b);
  assert.equal(read(), 'due');
  assert.equal(fs.readFileSync(exe + '.bak', 'utf8'), 'uno');
  assert.deepEqual(calls, ['nightly', 'version']);
  // Once a day, but at once when the channel changes.
  calls = [];
  assert.equal(await r.refresh('nightly'), null);
  assert.deepEqual(calls, []);
  next = '';
  assert.equal(await r.refresh('stable'), null);
  assert.deepEqual(calls, ['stable']);
  // Nothing new, no network, a version that does not start: all stay as before.
  clock += EVERY + 1;
  calls = [];
  assert.equal(await r.refresh('stable'), null);
  assert.deepEqual(calls, ['stable']);
  clock += EVERY + 1;
  fail = 'stable';
  await assert.rejects(r.refresh('stable'), /rete/);
  next = 'rotto';
  fail = 'version';
  await assert.rejects(r.refresh('stable'), /rete/);
  assert.equal(read(), 'due');
  fail = '';
  // Closing the program stops it before any exchange.
  const c = make();
  busy = 1e9;
  const p = c.refresh('stable');
  await new Promise(r => setTimeout(r, 30));
  c.stop();
  assert.equal(await p, null);
  assert.equal(read(), 'due');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['.update-check', 'yt-dlp.exe', 'yt-dlp.exe.bak'], 'no leftovers');
  console.log(
    'PASS: engine updated on a copy, exchanged only when idle, once a day, failures and closing leave the installed engine untouched'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
