'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  crypto = require('node:crypto');
const { JobJournal, publishStandalone } = require('../reliability'),
  { createPublisher, windowsMove, winPath } = require('../platform-publication');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-exfat-')),
  profile = path.join(dir, 'profile'),
  media = path.join(dir, 'media');
fs.mkdirSync(media);
const unsupported = () => {
  const e = Error('hardlinks unavailable');
  e.code = 'ENOTSUP';
  throw e;
};
const collision = () => {
  const e = Error('exists');
  e.code = 'EEXIST';
  throw e;
};
(async () => {
  // The Windows helper is verified without launching Windows PowerShell.
  const src = "C:/Test/it's a file & [x].mp4",
    dst = 'D:/Video/a.mp4';
  let called = 0;
  await windowsMove(src, dst, {
    env: { SystemRoot: 'C:\\Windows' },
    exec: (exe, args, opts, cb) => {
      called++;
      assert(exe.endsWith('powershell.exe'));
      assert(args.includes('-EncodedCommand'));
      const text = Buffer.from(args.at(-1), 'base64').toString('utf16le');
      assert.match(text, /MoveFileExW/);
      assert.match(text, /MoveFileEx\(from,to,8\)/);
      assert(!text.includes("it's a file"));
      assert.equal(opts.env.DOWNLORE_MOVE_SRC, winPath(src));
      assert.equal(opts.env.DOWNLORE_MOVE_DST, winPath(dst));
      cb(null, 'DOWNLORE_MOVED\r\n');
    }
  });
  assert.equal(called, 1);
  await assert.rejects(windowsMove(src, dst, { exec: (_a, _b, _c, cb) => cb(null, 'DOWNLORE_WIN32:183') }), { code: 'EEXIST' });
  await assert.rejects(windowsMove(src, dst, { exec: (_a, _b, _c, cb) => cb(Error('timeout'), '') }), /non confermato/);
  // Emulate the exclusive native move on a real ordinary local filesystem.
  let moves = 0;
  const publisher = createPublisher({
    platform: 'win32',
    link: unsupported,
    move: async (a, b) => {
      if (fs.existsSync(b)) collision();
      fs.renameSync(a, b);
      moves++;
    }
  });
  const id = crypto.randomUUID();
  let journal = new JobJournal(profile, { publisher }),
    r = (await journal.start(id, media, 'hash')).r;
  const source = path.join(r.stage, 'result.mp4'),
    base = path.join(media, 'result.mp4');
  fs.writeFileSync(source, 'complete movie');
  fs.writeFileSync(base, 'preexisting');
  const save = journal.save.bind(journal);
  journal.save = x => {
    if (x.state === 'done') throw Error('crash after move');
    save(x);
  };
  await assert.rejects(journal.ready(r, source, base, { operation: 'remux' }), /crash after move/);
  assert.equal(moves, 1);
  assert(!fs.existsSync(source));
  assert.equal(fs.readFileSync(base, 'utf8'), 'preexisting');
  journal = new JobJournal(profile, { publisher });
  const recovered = await journal.recover(journal.read(id));
  assert.equal(fs.readFileSync(recovered.path, 'utf8'), 'complete movie');
  assert.notEqual(recovered.path, base);
  assert.equal((await journal.start(id, media, 'hash')).result.path, recovered.path);
  assert.equal(moves, 1);
  fs.writeFileSync(recovered.path, 'corrupted movie');
  await assert.rejects(journal.recover(journal.read(id)), /modificato/);
  // Identical destination with source still present is not a completed move.
  const job = (await journal.start(crypto.randomUUID(), media, 'same')).r,
    p = path.join(job.stage, 'source.mp4'),
    target = path.join(media, 'same.mp4');
  fs.writeFileSync(p, 'equal bytes');
  fs.writeFileSync(target, 'equal bytes');
  await journal.ready(job, p, target, {});
  assert.notEqual(job.result.path, target);
  assert.equal(fs.readFileSync(target, 'utf8'), 'equal bytes');
  const x = path.join(media, 'tmp.webm'),
    y = path.join(media, 'rec.webm');
  fs.writeFileSync(x, 'raw remuxed');
  const saved = await publishStandalone(x, y, { publisher });
  assert.equal(saved.method, 'move');
  assert(!fs.existsSync(x));
  assert.equal(fs.readFileSync(y, 'utf8'), 'raw remuxed');
  fs.writeFileSync(x, 'another');
  await assert.rejects(publishStandalone(x, y, { publisher }), { code: 'EEXIST' });
  assert.equal(fs.readFileSync(x, 'utf8'), 'another');
  assert.equal(fs.readFileSync(y, 'utf8'), 'raw remuxed');
  console.log(
    'PASS: native Windows no-replace invocation (mock), unsupported hardlink fallback, collision preservation, digest-confirmed crash recovery, changed-file rejection, Recorder/buffer publication'
  );
})()
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
