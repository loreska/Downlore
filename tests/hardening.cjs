'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  crypto = require('node:crypto');
const storage = require('../storage-guard'),
  engines = require('../engine-install'),
  report = require('../public-report'),
  ipc = require('../trusted-ipc');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-hardening-'));
(async () => {
  assert.throws(() => storage.requireSpace(root, 0, { reserve: 100, statfs: () => ({ bavail: 1, bsize: 1 }) }), {
    code: 'ENOSPC'
  });
  assert.equal(storage.requireSpace(root, 10, { reserve: 100, statfs: () => ({ bavail: 200, bsize: 1 }) }), 200n);
  assert.equal(
    storage.available(root, () => {
      throw Error('unavailable');
    }),
    null
  );
  const cache = path.join(root, 'cache');
  fs.mkdirSync(cache);
  const unknown = path.join(cache, 'user.mp4');
  fs.writeFileSync(unknown, 'keep');
  const old = path.join(cache, crypto.randomUUID() + '.mp4');
  fs.writeFileSync(old, 'old');
  fs.utimesSync(old, new Date(0), new Date(0));
  storage.cleanStaleCache(cache);
  assert(!fs.existsSync(old));
  assert(fs.existsSync(unknown));
  const map = new Map();
  for (let i = 0; i < 3; i++) {
    const id = crypto.randomUUID(),
      p = path.join(cache, id + '.mp4');
    fs.writeFileSync(p, 'test');
    map.set(id, p);
  }
  storage.prunePreviews(map, { keep: 1, limit: 10 });
  assert.equal(map.size, 1);
  assert(fs.existsSync([...map.values()][0]));
  assert.equal(
    report.safeUrl('https://www.youtube.com/watch?v=pel3R0wq768&token=secret'),
    'https://www.youtube.com/watch?v=pel3R0wq768'
  );
  assert(!report.redact('https://user:pass@example.com/media?signature=secret\nCookie: a=123').includes('secret'));
  assert.match(report.csvCell('=1+1'), /^"'/);
  const handler = new Map(),
    wc = { id: 7, mainFrame: { routingId: 9, processId: 10 } },
    win = { webContents: wc, isDestroyed: () => false };
  ipc.register(
    { handle: (k, v) => handler.set(k, v) },
    () => win,
    'test',
    (_e, x) => x
  );
  assert.equal(handler.get('test')({ sender: wc, senderFrame: wc.mainFrame }, 42), 42);
  assert.throws(() => handler.get('test')({ sender: wc, senderFrame: { routingId: 8, processId: 10 } }, 42), /autorizzata/);
  const bin = path.join(root, 'engines');
  fs.mkdirSync(bin);
  const ff = path.join(bin, 'ffmpeg.exe'),
    fp = path.join(bin, 'ffprobe.exe');
  fs.writeFileSync(ff, 'old ff');
  fs.writeFileSync(fp, 'old fp');
  const stage = fs.mkdtempSync(path.join(bin, '.engine-stage-')),
    nf = path.join(stage, 'ffmpeg.exe'),
    np = path.join(stage, 'ffprobe.exe');
  fs.writeFileSync(nf, 'new ff');
  fs.writeFileSync(np, 'new fp');
  assert.throws(
    () =>
      engines.replace(
        bin,
        stage,
        new Map([
          ['ffmpeg.exe', nf],
          ['ffprobe.exe', np]
        ]),
        {
          rename: (a, b) => {
            if (a === np) throw Error('disk problem');
            fs.renameSync(a, b);
          }
        }
      ),
    /conservati/
  );
  assert.equal(fs.readFileSync(ff, 'utf8'), 'old ff');
  assert.equal(fs.readFileSync(fp, 'utf8'), 'old fp');
  let unpacked = false;
  const hash = crypto.createHash('sha256').update('fake zip').digest('hex');
  const fetch = async (url, p) => fs.writeFileSync(p, url.endsWith('.sha256') ? '0'.repeat(64) : 'fake zip');
  await assert.rejects(
    engines.installZip({
      root: bin,
      url: 'bundle',
      shaUrl: 'bundle.sha256',
      names: ['ffmpeg.exe', 'ffprobe.exe'],
      fetch,
      run: async () => {
        unpacked = true;
      }
    }),
    /Checksum/
  );
  assert(!unpacked);
  await engines.installZip({
    root: bin,
    url: 'bundle',
    shaUrl: 'bundle.sha256',
    names: ['ffmpeg.exe', 'ffprobe.exe'],
    fetch: async (url, p) => fs.writeFileSync(p, url.endsWith('.sha256') ? hash : 'fake zip'),
    run: async (cmd, args) => {
      if (cmd === 'tar.exe') {
        fs.writeFileSync(path.join(args.at(-1), 'ffmpeg.exe'), 'verified ff');
        fs.writeFileSync(path.join(args.at(-1), 'ffprobe.exe'), 'verified fp');
      }
    }
  });
  assert.equal(fs.readFileSync(ff, 'utf8'), 'verified ff');
  assert.equal(fs.readFileSync(fp, 'utf8'), 'verified fp');
  // Termination after one engine was replaced: startup restores the bundle.
  const crashed = fs.mkdtempSync(path.join(bin, '.engine-stage-'));
  fs.renameSync(ff, path.join(crashed, 'old-ffmpeg.exe'));
  fs.writeFileSync(ff, 'half installed');
  fs.writeFileSync(
    path.join(bin, '.engine-transaction.json'),
    JSON.stringify({
      state: 'working',
      stage: crashed,
      files: [
        { name: 'ffmpeg.exe', had: true },
        { name: 'ffprobe.exe', had: true }
      ]
    })
  );
  engines.recover(bin);
  assert.equal(fs.readFileSync(ff, 'utf8'), 'verified ff');
  assert.equal(fs.readFileSync(fp, 'utf8'), 'verified fp');
  console.log(
    'PASS: disk reserve, safe cache pruning, report redaction/CSV neutralization, IPC origin, verified motor install, rollback and crash recovery'
  );
})()
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(root, { recursive: true, force: true }));
