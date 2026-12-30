'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  { spawn, spawnSync } = require('node:child_process');
const { createPreviewService, CANCELLED, KEEP } = require('../preview-service'),
  storage = require('../storage-guard'),
  media = require('../media-utils'),
  { valid } = require('../sources');
const locate = n => {
    const r = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [n], { encoding: 'utf8' });
    return r.status === 0 ? r.stdout.trim().split(/\r?\n/)[0] : null;
  },
  ffmpeg = process.env.DOWNLORE_TEST_FFMPEG || locate('ffmpeg'),
  ffprobe = process.env.DOWNLORE_TEST_FFPROBE || locate('ffprobe');
if (!ffmpeg || !ffprobe) {
  console.log('SKIP: preview service fixture (FFmpeg not on PATH)');
  process.exit(0);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-preview-')),
  cache = path.join(dir, 'clip-preview'),
  wait = n => new Promise(r => setTimeout(r, n));
const cancelled = new Set(),
  active = new Map(),
  previews = new Map(),
  events = [],
  downloads = [];
let concurrent = 0,
  peak = 0,
  clock = 1e6,
  engines = 0,
  holdEngine = null,
  holdDownload = false,
  full = false;
const make = (name, d, size = '320x180') => {
  const p = path.join(dir, name);
  const r = spawnSync(
    ffmpeg,
    ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=' + size + ':r=25:d=' + d, '-c:v', 'libx264', '-preset', 'ultrafast', p],
    { encoding: 'utf8' }
  );
  assert.equal(r.status, 0, r.stderr);
  return p;
};
const run = (cmd, args, id, _q, _d, onLine) =>
  new Promise((ok, fail) => {
    if (cancelled.has(id)) return fail(Error('Annullato'));
    if (cmd === 'yt') {
      if (args.includes('--dump-single-json'))
        return ok(
          JSON.stringify({
            duration: 2,
            title: 'Online',
            fps: 25,
            formats: [{ protocol: 'https', ext: 'webm', vcodec: 'vp9', acodec: 'opus', height: 1080, url: 'https://cdn.test/a' }]
          })
        );
      const stage = args[args.indexOf('-P') + 1];
      downloads.push(stage);
      fs.writeFileSync(path.join(stage, 'preview.mkv.part'), 'partial');
      onLine?.('DL_PREVIEW:50|100|100|1|NA|NA');
      if (holdDownload) {
        active.set(id, {
          kill() {
            active.delete(id);
            fail(Error('Annullato'));
          }
        });
        return;
      }
      const out = path.join(stage, 'preview.mkv');
      fs.copyFileSync(sample, out);
      return ok('LORE_FILE:' + JSON.stringify(out) + '\n');
    }
    const p = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'ignore'] });
    active.set(id, p);
    peak = Math.max(peak, ++concurrent);
    let out = '';
    p.stdout.on('data', b => {
      out += b;
      for (const l of String(b).split('\n')) onLine?.(l);
    });
    p.on('close', c => {
      concurrent--;
      active.delete(id);
      if (cancelled.has(id)) fail(Error('Annullato'));
      else c === 0 ? ok(out) : fail(Error('codice ' + c));
    });
  });
const guard = {
  ...storage,
  checkTarget: t => {
    if (full && previews.size > 1) throw Object.assign(Error('Spazio su disco insufficiente'), { code: 'ENOSPC' });
    return storage.checkTarget(t);
  }
};
const service = createPreviewService({
  run,
  exe: n => (n === 'yt-dlp' ? 'yt' : n === 'ffmpeg' ? ffmpeg : ffprobe),
  update: () => {
    engines++;
    return holdEngine || Promise.resolve();
  },
  cancelled,
  cancelProcess: id => {
    active.get(id)?.kill('SIGKILL');
  },
  diskTargets: new Map(),
  storage: guard,
  previews,
  cacheRoot: () => cache,
  progress: (...a) => events.push(a),
  common: () => [],
  valid,
  media,
  now: () => clock
});
const files = () => (fs.existsSync(cache) ? fs.readdirSync(cache) : []),
  until = async f => {
    for (let i = 0; i < 500 && !f(); i++) await wait(10);
    assert(f());
  };
const sample = make('sample.mp4', 2);
(async () => {
  const long = make('long.mp4', 240, '1280x720');
  // Cancelling the encoder stops it, removes the partial file, keeps the source.
  const a = service.local('a', long);
  await until(() => events.some(e => e[0] === 'a' && e[1] === 'conversion' && e[2] > 0));
  assert.equal(files().length, 1);
  assert.equal(service.cancel('other'), false);
  assert.equal(service.cancel('a'), true);
  await assert.rejects(a, new RegExp(CANCELLED));
  assert.equal(files().length, 0);
  assert.equal(active.size, 0);
  assert(fs.existsSync(long));
  assert.equal(cancelled.size, 0);
  assert(!service.busy());
  const quiet = events.length;
  await wait(60);
  assert.equal(events.length, quiet);
  // A newer request replaces the running one; processes never overlap.
  peak = 0;
  const b = service.local('b', long);
  await until(() => active.size === 1);
  const failed = assert.rejects(b, new RegExp(CANCELLED));
  const c = await service.local('c', sample);
  await failed;
  assert.equal(peak, 1);
  assert.match(c.url, /^downlore:/);
  assert.equal(files().length, 1);
  // Same file: immediate, no engine. Edited file: a new preview.
  const e = engines,
    again = await service.local('d', sample);
  assert.equal(again.url, c.url);
  assert(again.cached);
  assert.equal(engines, e);
  fs.utimesSync(sample, new Date(5e8), new Date(5e8));
  assert.notEqual((await service.local('e', sample)).url, c.url);
  // Cancellation while the engines are being prepared.
  holdEngine = new Promise(() => {});
  const f = service.local('f', long);
  await wait(20);
  service.cancel('f');
  await assert.rejects(f, new RegExp(CANCELLED));
  holdEngine = null;
  // Online: cancelling removes the private download folder.
  holdDownload = true;
  const g = service.online('g', 'https://a.test/v', true);
  await until(() => downloads.length === 1 && active.size === 1);
  service.cancel('g');
  await assert.rejects(g, new RegExp(CANCELLED));
  assert(!fs.existsSync(downloads[0]));
  holdDownload = false;
  assert.equal((await service.online('h', 'https://a.test/v')).needsProxy, true);
  const p = await service.online('i', 'https://a.test/v', true);
  assert.equal(p.mode, 'proxy');
  assert.deepEqual(p.heights, [1080]);
  assert(!fs.existsSync(downloads[1]));
  assert.equal((await service.online('l', 'https://a.test/v')).url, p.url, 'reopened without another transfer');
  assert.equal(downloads.length, 2);
  clock += 7 * 3600 * 1000;
  await service.online('m', 'https://a.test/v', true);
  assert.equal(downloads.length, 3, 'an old online preview is renewed');
  // Limited cache: the least recently used goes first.
  const made = [];
  for (let i = 0; i < KEEP + 2; i++) {
    const s = path.join(dir, 's' + i + '.mp4');
    fs.copyFileSync(sample, s);
    made.push(s);
    await service.local('n' + i, s);
  }
  assert.equal(previews.size, KEEP);
  assert.equal(files().length, KEEP);
  assert(!(await service.local('o', made[0])).cached);
  // Nearly full disk: older previews make room before giving up.
  full = true;
  const q = path.join(dir, 'q.mp4');
  fs.copyFileSync(sample, q);
  const kept = [...previews.keys()].at(-1);
  const last = await service.local('q', q);
  full = false;
  assert(previews.has(kept));
  assert.equal(previews.size, 2);
  fs.writeFileSync(path.join(cache, 'mio.txt'), 'utente');
  const orphan = path.join(cache, require('node:crypto').randomUUID() + '.mp4');
  fs.writeFileSync(orphan, 'x');
  const left = service.clear(last.url);
  assert.equal(left.count, 1);
  assert(!fs.existsSync(orphan));
  assert(fs.existsSync(path.join(cache, 'mio.txt')));
  assert(left.bytes > 0);
  assert.equal(service.clear().count, 0);
  await assert.rejects(service.local('bad token!', sample));
  await assert.rejects(service.local('r', path.join(dir, 'assente.mp4')), /non trovato/);
  await assert.rejects(service.local('s', {}), /non trovato/);
  // Next start after a crash: recent leftovers go too, foreign files stay.
  fs.writeFileSync(orphan, 'x');
  storage.cleanStaleCache(cache, Infinity);
  assert(!fs.existsSync(orphan));
  assert(fs.existsSync(path.join(cache, 'mio.txt')));
  console.log(
    'PASS: preview cancellation with real encoder, no partial or residual process, replaced requests, session cache, renewal, limits, low disk and safe clearing'
  );
})()
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    for (const p of active.values()) p.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  });
