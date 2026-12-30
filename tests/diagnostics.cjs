const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os');
const { createDiagnostics, clean, errorInfo } = require('../diagnostics');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-diag-'));
try {
  const dir = path.join(root, 'diagnostics');
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, 'open-old.json'), JSON.stringify({ pid: 999999 }));
  fs.writeFileSync(path.join(dir, 'open-active.json'), JSON.stringify({ pid: 123 }));
  const d = createDiagnostics({ root, version: '0.8.0-alpha.4', pid: 77, isAlive: p => p === 123 });
  assert.equal(d.info().previousInterrupted, 1);
  assert(!fs.existsSync(path.join(dir, 'open-old.json')));
  assert(fs.existsSync(path.join(dir, 'open-active.json')));
  d.log('cursor-setting', {
    wanted: 'never',
    cursor: 'always',
    confirmed: false,
    supported: false,
    url: 'https://example.test?token=secret',
    title: 'Private title',
    file: 'C:/Users/Test/secret.m3u8',
    name: 'https://credentials.test'
  });
  d.log('not-permitted', { phase: 'secret' });
  const records = fs.readFileSync(d.file, 'utf8').trim().split('\n').map(JSON.parse);
  const c = records.at(-1);
  assert.equal(c.event, 'cursor-setting');
  assert.equal(c.confirmed, false);
  for (const k of ['url', 'title', 'file', 'name']) assert(!(k in c));
  const e = errorInfo({
    name: 'TypeError',
    code: 'E_TEST',
    stack: 'TypeError: hidden\n at action (C:\\private\\recorder-ui.js:31:7)'
  });
  assert.deepEqual(e, { name: 'TypeError', code: 'E_TEST', file: 'recorder-ui.js', line: 31, column: 7 });
  fs.appendFileSync(d.file, 'x'.repeat(1024 * 1024));
  d.log('record-start', { mode: 'rec' });
  assert(fs.existsSync(d.file + '.1'));
  assert.equal(JSON.parse(fs.readFileSync(d.file, 'utf8').trim()).event, 'record-start');
  d.finish();
  assert(fs.readdirSync(dir).filter(x => x.startsWith('open-')).length === 1);
  assert(JSON.parse(fs.readFileSync(d.file, 'utf8').trim().split('\n').at(-1)).event === 'clean-quit');
  assert.deepEqual(clean({ phase: 'write', bytes: 12, foo: 'secret', reason: 'https://foo' }), { phase: 'write', bytes: 12 });
  console.log('PASS: local diagnostic log, interrupted-session detection, privacy field filtering, rotation and clean exit');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
