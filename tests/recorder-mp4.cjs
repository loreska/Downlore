'use strict';
// Real FFmpeg: what the Recorder delivers and what the queue makes of the old
// WebM files, whose clock of milliseconds reads as 1000 pictures per second.
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  { spawnSync } = require('node:child_process');
const { finishMp4, timing, sameTiming, remuxWebm } = require('../recorder-main'),
  cutting = require('../clip-cut');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-mp4-')),
  file = n => path.join(dir, n),
  which = n => spawnSync('which', [n], { encoding: 'utf8' }).stdout.trim(),
  ffmpeg = which('ffmpeg'),
  ffprobe = which('ffprobe');
const ff = (...a) => {
  const r = spawnSync(ffmpeg, ['-v', 'error', '-y', ...a], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
};
const video = f =>
  JSON.parse(spawnSync(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', f], { encoding: 'utf8' }).stdout).streams.find(
    s => s.codec_type === 'video'
  );
(async () => {
  if (!ffmpeg || !ffprobe) {
    console.log('SKIP: FFmpeg non disponibile');
    return;
  }
  const tools = file('engines');
  fs.mkdirSync(tools);
  fs.symlinkSync(ffmpeg, path.join(tools, 'ffmpeg'));
  fs.symlinkSync(ffprobe, path.join(tools, 'ffprobe'));
  // Uneven pictures, as they come from a live source, with some missing.
  const uneven = [
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=320x180:r=30:d=8',
    '-f',
    'lavfi',
    '-i',
    'sine=440:d=8',
    '-vf',
    "select='gt(mod(n,17),0)',settb=1/1000,setpts='PTS+mod(N*7,13)'",
    '-fps_mode',
    'passthrough',
    '-enc_time_base',
    '1:1000'
  ];
  ff(...uneven, '-c:v', 'libx264', '-bf', '0', '-g', '54', '-c:a', 'libopus', file('raw.mkv'));
  const tool = path.join(tools, 'ffmpeg'),
    raw = file('raw.mkv'),
    out = file('rec.tmp.mp4'),
    expected = await timing(tool, raw);
  const m = await finishMp4(tool, raw, out);
  assert.deepEqual(
    fs.readdirSync(dir).filter(n => /\.1\.mp4$/.test(n)),
    [],
    'no working file left'
  );
  const v = video(out);
  assert.equal(v.codec_name, 'h264');
  assert.equal(v.r_frame_rate, '30/1');
  assert(Math.abs(Number(v.duration) - 8) < 0.15, 'the last picture is not held: ' + v.duration);
  assert(m.fps > 27 && m.fps < 30.1, String(m.fps));
  assert(sameTiming(expected, m));
  const audio = JSON.parse(
    spawnSync(ffprobe, ['-v', 'error', '-show_streams', '-of', 'json', out], { encoding: 'utf8' }).stdout
  ).streams.find(s => s.codec_type === 'audio');
  assert.equal(audio.codec_name, 'aac');
  assert(Math.abs(audio.duration - v.duration) < 0.15);
  const times = f =>
      spawnSync(ffprobe, ['-v', 'error', '-select_streams', 'v', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', f], {
        encoding: 'utf8'
      })
        .stdout.trim()
        .split(/\s+/)
        .map(parseFloat),
    before = times(raw),
    after = times(out);
  assert(
    before.every((t, i) => Math.abs(t - before[0] - (after[i] - after[0])) < 0.04),
    'nothing moves by more than a frame'
  );
  assert(
    after.every(t => {
      const n = (t - after[0]) * 30;
      return Math.abs(n - Math.round(n)) < 0.001;
    }),
    'every picture is exactly on the grid'
  );
  // Reported case: an FFmpeg that squeezes all pictures into a moment. The
  // second step is then left out; if even the first is wrong nothing is delivered.
  const squeeze = (...a) => {
    const o = a[2];
    ff('-i', a[1], '-map', '0', '-c', 'copy', '-bsf:v', "setts=ts='N*TB/TB'", o + '.x.mp4');
    fs.renameSync(o + '.x.mp4', o);
    return Promise.resolve();
  };
  let step = 0;
  const kept = await finishMp4(tool, raw, file('b.tmp.mp4'), (...a) => (++step === 2 ? squeeze(...a) : remuxWebm(...a)));
  assert(sameTiming(expected, kept));
  assert(sameTiming(expected, await timing(tool, file('b.tmp.mp4'))));
  await assert.rejects(finishMp4(tool, raw, file('c.tmp.mp4'), squeeze), /tempi dei fotogrammi/);
  assert(!fs.existsSync(file('c.tmp.mp4')));
  assert(fs.existsSync(raw));
  // Old WebM recordings.
  ff(...uneven, '-c:v', 'libvpx', '-b:v', '1M', '-deadline', 'realtime', '-c:a', 'libopus', file('old.webm'));
  const old = video(file('old.webm'));
  assert.equal(old.codec_name, 'vp8');
  const clock = { ...old, r_frame_rate: '1000/1' };
  /* as MediaRecorder leaves it */ assert.deepEqual(cutting.rateOptions(clock), ['-r', '30']);
  assert.deepEqual(cutting.rateOptions({ r_frame_rate: '16000/1' }), ['-r', '30']);
  assert.deepEqual(cutting.rateOptions({ r_frame_rate: '30000/1001' }), []);
  assert.deepEqual(cutting.rateOptions({ r_frame_rate: '60/1' }), []);
  assert.deepEqual(cutting.rateOptions(undefined), []);
  ff(
    '-i',
    file('old.webm'),
    '-c:v',
    'libx264',
    '-fps_mode',
    'cfr',
    '-c:a',
    'aac',
    ...cutting.rateOptions(clock),
    file('new.mp4')
  );
  const n = video(file('new.mp4'));
  assert.equal(n.r_frame_rate, '30/1');
  assert(Number(n.nb_frames) < 250);
  console.log(
    'PASS: H.264 recording to MP4 at 30 on an even grid, exact even grid, wrong timing never delivered, sound aligned, old WebM converted at 30'
  );
})()
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
