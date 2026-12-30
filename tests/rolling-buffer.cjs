const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  { spawnSync } = require('node:child_process');
const { RollingBuffer, parseSegments } = require('../rolling-buffer');
assert.deepEqual(parseSegments('seg-000001.webm,4.0,8.0\n../../evil,1,2\n'), [{ name: 'seg-000001.webm', start: 4, end: 8 }]);
const locate = name => {
  const r = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [name], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim().split(/\r?\n/)[0] : null;
};
const ffmpeg = process.env.DOWNLORE_TEST_FFMPEG || locate('ffmpeg'),
  ffprobe = process.env.DOWNLORE_TEST_FFPROBE || locate('ffprobe');
if (!ffmpeg || !ffprobe) {
  console.log('PASS: segment list parsing; real FFmpeg test skipped (executables not in PATH)');
  process.exit(0);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-buffer-test-'));
let b;
const delay = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const fixture = path.join(dir, 'source.webm'),
    r = spawnSync(
      ffmpeg,
      [
        '-hide_banner',
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=160x96:rate=25',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=700:sample_rate=48000',
        '-t',
        '14',
        '-c:v',
        'libvpx',
        '-g',
        '50',
        '-b:v',
        '200k',
        '-c:a',
        'libopus',
        '-y',
        fixture
      ],
      { encoding: 'utf8' }
    );
  assert.equal(r.status, 0, r.stderr);
  b = new RollingBuffer({ ffmpeg, folder: dir, minutes: 5, segmentSeconds: 2 });
  b.seconds = 8;
  await b.start();
  await b.write(fs.readFileSync(fixture));
  for (let n = 0; n < 40 && b.status().start < 1; n++) {
    await delay(150);
    b.poll();
  }
  let state = b.status();
  assert(state.active);
  assert(state.segments.length >= 2, JSON.stringify(state));
  assert(state.end - state.start <= 10.5);
  assert(!fs.existsSync(path.join(b.dir, 'seg-000000.webm')), 'expired segment should be deleted');
  const a = state.start + 0.3,
    z = a + 1.6;
  const output = await b.export(a, z);
  assert(fs.existsSync(output.path));
  assert(b.status().active, 'capture continues during export');
  const measure = spawnSync(
    ffprobe,
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', output.path],
    { encoding: 'utf8' }
  );
  assert.equal(measure.status, 0);
  assert(Math.abs(Number(measure.stdout) - 1.6) < 0.15, measure.stdout);
  const stopped = await b.stop();
  assert(!stopped.active);
  assert(stopped.segments.length);
  await b.clear();
  assert(!fs.existsSync(b.dir));
  assert(fs.existsSync(output.path));
  console.log(
    'PASS: real FFmpeg rolling segmentation, pruning, MP4 excerpt export while input remains active, duration, stop and cleanup'
  );
})()
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (b?.active) await b.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
