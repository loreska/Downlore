'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  crypto = require('node:crypto'),
  { spawnSync, spawn } = require('node:child_process');
const { createTimelineAnalysis, createReducer, peaksPerSecond, RATE } = require('../timeline-analysis');
// Reducer: chunk borders, even in the middle of a sample, change nothing.
{
  const n = RATE * 2,
    b = Buffer.alloc(n * 2);
  for (let i = RATE; i < n; i++) b.writeInt16LE(i % 2 ? -32768 : 16000, i * 2);
  const whole = createReducer(100, 2);
  whole.push(b);
  const split = createReducer(100, 2);
  for (let i = 0; i < b.length; i += 777) split.push(b.subarray(i, i + 777));
  assert.deepEqual(split.peaks, whole.peaks);
  assert.equal(whole.peaks.length, 200);
  assert.equal(Math.max(...whole.peaks.subarray(0, 100)), 0);
  assert.equal(Math.min(...whole.peaks.subarray(100)), 255);
  const over = createReducer(100, 1);
  over.push(b);
  assert.equal(over.peaks.length, 100);
}
assert.equal(peaksPerSecond(60), 100);
assert(peaksPerSecond(10 * 3600) * 36000 <= 400000);
const locate = n => {
    const r = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [n], { encoding: 'utf8' });
    return r.status === 0 ? r.stdout.trim().split(/\r?\n/)[0] : null;
  },
  ffmpeg = process.env.DOWNLORE_TEST_FFMPEG || locate('ffmpeg'),
  ffprobe = process.env.DOWNLORE_TEST_FFPROBE || locate('ffprobe');
if (!ffmpeg || !ffprobe) {
  console.log('SKIP: timeline analysis fixture (FFmpeg not on PATH)');
  process.exit(0);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-timeline-')),
  ids = {},
  launched = [];
function make(name, args) {
  const id = crypto.randomUUID(),
    p = path.join(dir, id + '.mp4');
  const r = spawnSync(ffmpeg, ['-v', 'error', ...args, p], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  ids[id] = p;
  return 'downlore://' + id + '/preview.mp4';
}
const a = createTimelineAnalysis({
  ffmpeg: () => ffmpeg,
  ffprobe: () => ffprobe,
  resolve: id => ids[id],
  spawn: (...x) => {
    launched.push(x[1]);
    return spawn(...x);
  }
});
(async () => {
  const enc = ['-c:v', 'libx264', '-preset', 'ultrafast', '-g', '48', '-pix_fmt', 'yuv420p'];
  // Silence for 2 s, tone for 2 s, silence; red then blue picture.
  const url = make('a', [
    '-f',
    'lavfi',
    '-i',
    'color=red:s=320x180:r=25:d=3,format=yuv420p[a];color=blue:s=320x180:r=25:d=3,format=yuv420p[b];[a][b]concat',
    '-f',
    'lavfi',
    '-i',
    "aevalsrc='if(between(t,2,4),0.8*sin(2*PI*440*t),0)':d=6",
    ...enc,
    '-c:a',
    'aac'
  ]);
  const w = await a.waveform(url, 6);
  assert(w.audio);
  assert.equal(w.perSecond, 100);
  const max = (x, y) => Math.max(...w.peaks.subarray(x * 100, y * 100));
  assert(max(0, 1.8) < 8);
  assert(Math.min(...w.peaks.subarray(230, 370)) > 150);
  assert(max(4.2, 6) < 8);
  const red = await a.thumbnail(url, 0.5),
    blue = await a.thumbnail(url, 4.5);
  assert.equal(red.readUInt16BE(0), 0xffd8);
  assert(red.length < 20000);
  const colour = jpg =>
    spawnSync(
      ffmpeg,
      ['-v', 'error', '-f', 'mjpeg', '-i', 'pipe:0', '-vf', 'scale=1:1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1'],
      { input: jpg }
    ).stdout;
  const r = colour(red),
    b = colour(blue);
  assert(r[0] > 200 && r[2] < 60);
  assert(b[2] > 200 && b[0] < 60);
  // Audio that starts later stays aligned with the picture.
  const late = make('late', [
    '-f',
    'lavfi',
    '-i',
    'color=red:s=160x90:r=25:d=4',
    '-itsoffset',
    '2',
    '-f',
    'lavfi',
    '-i',
    'sine=d=2',
    ...enc,
    '-c:a',
    'aac'
  ]);
  const l = await a.waveform(late, 4);
  assert(Math.max(...l.peaks.subarray(0, 180)) < 8);
  assert(Math.max(...l.peaks.subarray(230, 380)) > 10);
  const mute = make('mute', ['-f', 'lavfi', '-i', 'color=red:s=160x90:r=25:d=1', ...enc]);
  assert.deepEqual(await a.waveform(mute, 1), { audio: false, perSecond: 0, peaks: null });
  // Only registered previews: no path, no web address, no other scheme.
  const before = launched.length;
  for (const bad of [
    'https://example.test/v.mp4',
    'C:/v.mp4',
    'file:///etc/passwd',
    'downlore://' + crypto.randomUUID() + '/preview.mp4',
    'downlore://../preview.mp4',
    null,
    {}
  ])
    await assert.rejects(a.thumbnail(bad, 0));
  for (const t of [NaN, -1, Infinity, '0']) await assert.rejects(a.thumbnail(url, t));
  for (const d of [0, NaN, 1e9]) await assert.rejects(a.waveform(url, d));
  assert.equal(launched.length, before);
  // Changing source stops the running work and leaves no process behind.
  const long = make('long', [
    '-f',
    'lavfi',
    '-i',
    'color=red:s=160x90:r=5:d=900',
    '-f',
    'lavfi',
    '-i',
    'sine=d=900',
    ...enc,
    '-c:a',
    'aac',
    '-b:a',
    '48k'
  ]);
  const stopped = assert.rejects(a.waveform(long, 900), /Annullato/);
  while (!a.running()) await new Promise(r => setImmediate(r));
  a.cancel();
  await stopped;
  for (let i = 0; i < 100 && a.running(); i++) await new Promise(r => setTimeout(r, 10));
  assert.equal(a.running(), 0);
  assert((await a.waveform(long, 900)).peaks.length === 90000, 'usable again after a cancellation');
  console.log(
    'PASS: timeline thumbnails and waveform on real media, late and missing audio, owned previews only, bounded memory, cancellation without residual processes'
  );
})()
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
