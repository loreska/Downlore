'use strict';
// Exercise the actual main-process download and conversion handlers with
// a local fixture, mock yt-dlp, and real FFmpeg/FFprobe when available.
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  vm = require('node:vm'),
  crypto = require('node:crypto');
const { execFile, spawnSync } = require('node:child_process'),
  { promisify } = require('node:util');
const exec = promisify(execFile),
  policy = require('../download-policy'),
  retry = require('../download-retry'),
  { valid } = require('../sources'),
  { downloadFormat } = require('../media-utils');
const locate = name => {
  const r = spawnSync(process.platform === 'win32' ? 'where.exe' : 'which', [name], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim().split(/\r?\n/)[0] : null;
};
const ffmpeg = process.env.DOWNLORE_TEST_FFMPEG || locate('ffmpeg'),
  ffprobe = process.env.DOWNLORE_TEST_FFPROBE || locate('ffprobe');
if (!ffmpeg || !ffprobe) {
  console.log('SKIP: main download/conversion fixture (FFmpeg and FFprobe not on PATH)');
  process.exit(0);
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-download-')),
  fixture = path.join(__dirname, 'fixtures', 'retry-sample.mp4');
const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8'),
  section = main.slice(main.indexOf('const workInFlight ='), main.indexOf('const previewProgress ='));
const cancelled = new Set(),
  handlers = new Map(),
  events = [];
let transferAttempts = 0,
  conversionCalls = 0,
  permanent = false,
  outside = null,
  holdTransfer = false,
  receivedStages = [],
  dnsFailures = 0,
  dnsResume = false,
  rejectResume = false,
  virtual = 0,
  stopTransfer = false,
  holdPauseId = null,
  held = new Map(),
  pauseUnconfirmed = false,
  onSend = null,
  cutCase = null;
const rel = require('../reliability'),
  journal = new rel.JobJournal(path.join(dir, 'profile'));
const ctx = {
  tr: require('../i18n').tr,
  cutting: require('../clip-cut'),
  ...{
    createConcat: o => require('../clip-concat').createConcat({ ...o, run: (...a) => ctx.run(...a) }),
    validateClips: require('../clip-concat').validate
  },
  rel,
  journal,
  resumeWarning: require('../resume-diagnostics').resumeWarning,
  interruption: retry.interruption,
  networkWaitMs: policy.networkWaitMs,
  networkProbe: async () => true,
  publicReport: require('../public-report'),
  mainHandler: (k, v) => handlers.set(k, v),
  storage: require('../storage-guard'),
  diskTargets: new Map(),
  shuttingDown: false,
  unconfirmed: new Set(),
  fs,
  path,
  crypto,
  PRESETS: policy.PRESETS,
  QUALITIES: policy.QUALITIES,
  valid,
  downloadFormat,
  cancelled,
  downloadsInFlight: new Set(),
  send: (...x) => {
    events.push(x);
    onSend?.(...x);
  },
  cancelProcess: async id => {
    if (pauseUnconfirmed) ctx.unconfirmed.add(id);
    const cb = held.get(id);
    if (cb) {
      held.delete(id);
      cb(Error(pauseUnconfirmed ? 'Annullato; arresto di tutti i processi secondari non confermato' : 'Annullato'));
    }
    return !pauseUnconfirmed;
  },
  exists: p => {
    try {
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  },
  ipcMain: { handle: (k, v) => handlers.set(k, v) },
  update: async () => {},
  common: () => [],
  exe: n => (n === 'ffmpeg' ? ffmpeg : n === 'ffprobe' ? ffprobe : 'yt-dlp-mock'),
  withRetry: (fn, opts) => retry.withRetry(fn, { ...opts, sleep: async n => (virtual += n), now: () => virtual }),
  run: async (cmd, args, id, _quiet, _duration, onLine) => {
    if (cancelled.has(id)) throw Error('Annullato');
    if (cmd === 'yt-dlp-mock') {
      if (cutCase && args.includes('--simulate')) {
        cutCase.sized++;
        return cutCase.bytes ? 'LORE_SIZE:' + cutCase.bytes + '\n' : 'LORE_SIZE:NA\n';
      }
      if (cutCase) {
        cutCase.args.push(args);
        if (cutCase.error) throw Error(cutCase.error);
        if (cutCase.serve) return 'LORE_FILE:' + JSON.stringify(await cutCase.serve(args)) + '\n';
        const out = path.join(args[args.indexOf('-P') + 1], 'remoto.mp4');
        if (!fs.existsSync(out)) fs.copyFileSync(cutCase.file, out);
        return 'LORE_FILE:' + JSON.stringify(out) + '\n';
      }
      transferAttempts++;
      assert(args.includes('--continue'));
      assert(args.includes('--no-overwrites'));
      const stage = args[args.indexOf('-P') + 1];
      receivedStages.push(stage);
      if (outside) return 'LORE_FILE:' + JSON.stringify(outside) + '\n';
      if (id === holdPauseId) {
        fs.writeFileSync(path.join(stage, 'acquired.mp4.part'), 'synthetic partial');
        onLine?.('[download] 37.5%');
        return new Promise((_res, rej) => held.set(id, rej));
      }
      if (holdTransfer) {
        fs.writeFileSync(path.join(stage, 'acquired.mp4.part'), 'partial');
        throw Error('HTTP Error 403');
      }
      if (stopTransfer) {
        fs.writeFileSync(path.join(stage, 'acquired.mp4.part'), 'synthetic partial');
        onLine?.('[download] 63.5%');
        cancelled.add(id);
        throw Error('Annullato');
      }
      if (dnsFailures > 0) {
        dnsFailures--;
        fs.writeFileSync(path.join(stage, 'acquired.mp4.part'), 'synthetic partial');
        onLine?.('[download] 7.7%');
        throw Error(fs.readFileSync(path.join(__dirname, 'fixtures', 'yt-dlp-dns-multiline.log'), 'utf8'));
      }
      if (dnsResume) {
        if (rejectResume) {
          onLine?.('[download] Unable to resume');
          onLine?.('[download] Unable to resume');
          rejectResume = false;
        }
        onLine?.('[download] 0.0%');
        onLine?.('[download] 64.0%');
        assert.equal(fs.readFileSync(path.join(stage, 'acquired.mp4.part'), 'utf8'), 'synthetic partial');
        fs.unlinkSync(path.join(stage, 'acquired.mp4.part'));
        dnsResume = false;
      }
      if (permanent) throw Error('HTTP Error 403');
      if (transferAttempts === 1) throw Error('HTTP Error 503: Service Unavailable');
      const target = path.join(args[args.indexOf('-P') + 1], 'acquired.mp4');
      if (!fs.existsSync(target)) fs.copyFileSync(fixture, target);
      if (args.includes('--write-subs')) fs.writeFileSync(path.join(stage, 'acquired.it.srt'), 'synthetic subtitle');
      return 'LORE_FILE:' + JSON.stringify(target) + '\n';
    }
    if (cmd === ffmpeg) conversionCalls++;
    return (await exec(cmd, args, { maxBuffer: 10 * 1024 * 1024 })).stdout;
  }
};
vm.runInNewContext(section, ctx, { filename: 'main-download-extracted.js' });
const invoke = j =>
  handlers.get('download')(
    {},
    { id: crypto.randomUUID(), workId: crypto.randomUUID(), dir, preset: 'smart', quality: 'best', subs: false, retries: 2, ...j }
  );
(async () => {
  const first = await invoke({ url: 'https://example.test/fixture', preset: 'remux' });
  assert.equal(transferAttempts, 2);
  assert.equal(conversionCalls, 1);
  assert.equal(first.attempts, 2);
  assert.equal(first.operation, 'remux');
  assert.equal(first.width, 320);
  assert.equal(first.height, 180);
  assert.equal(first.videoCodec, 'h264');
  assert.equal(first.outputDuration, 3);
  assert.equal(first.outputBytes, fs.statSync(first.path).size);
  assert(fs.existsSync(first.path));
  assert(events.some(e => e[0] === 'downloadAttempt' && e[2].delayMs === 3000));
  assert.equal(fs.readdirSync(dir).filter(x => x.endsWith('_remux.mp4')).length, 1);
  // Exact DNS regression: preserve the same partial across two failed
  // transfers, then convert and publish only once after connectivity returns.
  const beforeDNS = transferAttempts,
    beforeConvert = conversionCalls,
    dnsStart = receivedStages.length,
    dnsEventStart = events.length;
  dnsFailures = 2;
  dnsResume = true;
  const dnsResult = await invoke({ url: 'https://example.test/dns', preset: 'remux', remove: true });
  assert.equal(transferAttempts - beforeDNS, 3);
  assert.equal(conversionCalls - beforeConvert, 1);
  assert.equal(new Set(receivedStages.slice(dnsStart)).size, 1);
  assert.equal(dnsResult.attempts, 3);
  assert(fs.existsSync(dnsResult.path));
  assert.deepEqual(
    events
      .slice(dnsEventStart)
      .filter(e => e[0] === 'downloadAttempt' && e[2].delayMs)
      .map(e => [e[2].kind, e[2].delayMs]),
    [
      ['dns', 15000],
      ['dns', 30000]
    ]
  );
  // Main integration with a two-minute simulated outage, no budget.
  const outageStart = virtual,
    stageCount = receivedStages.length,
    clockEvents = events.length;
  ctx.networkProbe = async () => virtual - outageStart >= 120000;
  dnsFailures = 1;
  dnsResume = true;
  const online = await invoke({
    url: 'https://example.test/offline',
    preset: 'remux',
    remove: true,
    retries: 0,
    networkWait: '5'
  });
  assert.equal(virtual - outageStart, 120000);
  assert.equal(online.attempts, 2);
  assert.equal(new Set(receivedStages.slice(stageCount)).size, 1);
  assert(events.slice(clockEvents).some(e => e[0] === 'downloadAttempt' && e[2].waitingNetwork));
  const phases = events
    .slice(clockEvents)
    .filter(e => e[0] === 'phase')
    .map(e => [e[2], e[3]]);
  assert(phases.some(e => e[0] === 'connecting'));
  assert(!phases.some(e => e[0] === 'download' && e[1] === 0));
  assert(phases.some(e => e[0] === 'download' && e[1] === 64));
  assert(!events.slice(clockEvents).some(e => e[0] === 'downloadAttempt' && e[2].resumeWarning));
  ctx.networkProbe = async () => true;
  // Graceful cancellation is an interruption, never a generic failure;
  // saved last percentage and staging survive the next invocation.
  const stopId = crypto.randomUUID(),
    stopJob = { workId: stopId, url: 'https://example.test/stop', preset: 'remux', remove: true };
  stopTransfer = true;
  await assert.rejects(invoke(stopJob), /DOWNLORE_INTERRUPTED/);
  const pausedRecord = journal.read(stopId);
  assert.equal(pausedRecord.progress.pct, 63.5);
  assert(pausedRecord.interruption);
  assert.equal(pausedRecord.inProgress, false);
  stopTransfer = false;
  dnsResume = true;
  rejectResume = true;
  const restartEvents = events.length;
  const resumedStop = await invoke(stopJob);
  assert(fs.existsSync(resumedStop.path));
  assert.equal(receivedStages.at(-1), pausedRecord.stage);
  const resumeMsg = require('../resume-diagnostics').message;
  assert.equal(resumedStop.resumeWarning, resumeMsg);
  assert.equal(journal.read(stopId).resumeWarning, resumeMsg);
  assert.equal(events.slice(restartEvents).filter(e => e[0] === 'downloadAttempt' && e[2].resumeWarning === resumeMsg).length, 1);
  assert(events.slice(restartEvents).some(e => e[0] === 'phase' && e[2] === 'download' && e[3] === 0));
  // Actual pause IPC while one transfer is held; another job can finish.
  const pauseId = crypto.randomUUID(),
    pauseRun = crypto.randomUUID(),
    pauseJob = { id: pauseRun, workId: pauseId, url: 'https://example.test/paused', preset: 'remux', remove: true };
  holdPauseId = pauseRun;
  const pausedTask = invoke(pauseJob);
  const pausedAssertion = assert.rejects(pausedTask, /DOWNLORE_PAUSED/);
  for (let i = 0; i < 100 && !held.has(pauseRun); i++) await new Promise(r => setImmediate(r));
  assert(held.has(pauseRun));
  assert.equal(await handlers.get('pauseDownload')({}, 'not-active'), false);
  const other = await invoke({ url: 'https://example.test/parallel-pause', preset: 'original', remove: true });
  assert(fs.existsSync(other.path));
  assert.equal(await handlers.get('pauseDownload')({}, pauseRun), true);
  await pausedAssertion;
  const pauseRecord = journal.read(pauseId);
  assert(pauseRecord.paused);
  assert.equal(pauseRecord.inProgress, false);
  assert.equal(pauseRecord.progress.pct, 37.5);
  assert(fs.existsSync(path.join(pauseRecord.stage, 'acquired.mp4.part')));
  const recoveredPause = await journal.reconcile({ jobs: [{ workId: pauseId, status: 'In corso' }] });
  assert.equal(recoveredPause.jobs[0].status, 'In pausa');
  assert.equal(recoveredPause.jobs[0].lastProgress.pct, 37.5);
  assert.equal(await handlers.get('pauseDownload')({}, pauseRun), false);
  holdPauseId = null;
  dnsResume = true;
  const resumedPause = await invoke({ ...pauseJob, id: crypto.randomUUID() });
  assert(fs.existsSync(resumedPause.path));
  assert.equal(receivedStages.at(-1), pauseRecord.stage);
  assert(!journal.read(pauseId).paused);
  // Pause during offline wait: no active child, no retries consumed.
  const waitId = crypto.randomUUID(),
    waitRun = crypto.randomUUID();
  dnsFailures = 1;
  ctx.networkProbe = async () => false;
  onSend = (channel, id, event) => {
    if (channel === 'downloadAttempt' && id === waitRun && event.waitingNetwork) handlers.get('pauseDownload')({}, id);
  };
  await assert.rejects(
    invoke({ id: waitRun, workId: waitId, url: 'https://example.test/wait-pause', retries: 0, networkWait: '5' }),
    /DOWNLORE_PAUSED/
  );
  assert(journal.read(waitId).paused);
  onSend = null;
  ctx.networkProbe = async () => true;
  // If the process tree could not be stopped, never assert a safe pause.
  const uncertainId = crypto.randomUUID(),
    uncertainRun = crypto.randomUUID();
  holdPauseId = uncertainRun;
  pauseUnconfirmed = true;
  const uncertain = assert.rejects(
    invoke({ id: uncertainRun, workId: uncertainId, url: 'https://example.test/uncertain' }),
    /DOWNLORE_INTERRUPTED/
  );
  for (let i = 0; i < 100 && !held.has(uncertainRun); i++) await new Promise(r => setImmediate(r));
  assert(held.has(uncertainRun));
  await handlers.get('pauseDownload')({}, uncertainRun);
  await uncertain;
  assert(!journal.read(uncertainId).paused);
  assert.equal(journal.read(uncertainId).inProgress, true);
  holdPauseId = null;
  pauseUnconfirmed = false;
  console.log(
    'PASS: individual pause IPC, unrelated parallel job, durable partial and resume, offline pause, unconfirmed stop rejected'
  );
  // Local jobs bypass transfer; identical names at once reserve distinct files.
  const [a, b] = await Promise.all([invoke({ local: fixture, preset: 'mp4' }), invoke({ local: fixture, preset: 'mp4' })]);
  assert.notEqual(a.path, b.path);
  assert.equal(a.operation, 'transcode');
  assert.equal(b.operation, 'transcode');
  assert(fs.existsSync(fixture));
  assert(fs.existsSync(a.path));
  assert(fs.existsSync(b.path));
  const orig = await invoke({ local: fixture, preset: 'original' });
  assert.equal(orig.operation, 'original');
  assert.equal(path.dirname(orig.path), dir);
  assert.equal(orig.outputBytes, fs.statSync(fixture).size);
  const attemptsBefore = transferAttempts;
  permanent = true;
  await assert.rejects(invoke({ url: 'https://example.test/denied' }), /403/);
  assert.equal(transferAttempts, attemptsBefore + 1);
  permanent = false;
  // The original-loss regression from Alpha 15: a preexisting file is never
  // consumed/deleted, even if a buggy extractor returns its path.
  const pre = path.join(dir, 'acquired.mp4');
  fs.writeFileSync(pre, 'preexisting-original');
  outside = pre;
  await assert.rejects(invoke({ url: 'https://example.test/other', preset: 'remux', remove: true }), /esterno/);
  outside = null;
  assert.equal(fs.readFileSync(pre, 'utf8'), 'preexisting-original');
  const keep = await invoke({ url: 'https://example.test/other', preset: 'remux', remove: true });
  assert(fs.existsSync(keep.path));
  assert.equal(fs.readFileSync(pre, 'utf8'), 'preexisting-original');
  const keepOriginal = await invoke({ url: 'https://example.test/other', preset: 'remux', remove: false, subs: true });
  assert(fs.existsSync(keepOriginal.path));
  assert(fs.existsSync(path.join(dir, 'acquired (2).mp4')) || fs.existsSync(path.join(dir, 'acquired (1).mp4')));
  assert(fs.readdirSync(dir).some(x => /^acquired.*\.it\.srt$/.test(x)));
  const stagesBefore = receivedStages.length;
  const [x, y] = await Promise.all([
    invoke({ url: 'https://example.test/watch?v=1', preset: 'remux', remove: true }),
    invoke({ url: 'https://example.test/1', preset: 'remux', remove: true })
  ]);
  assert.notEqual(x.path, y.path);
  assert.notEqual(receivedStages[stagesBefore], receivedStages[stagesBefore + 1]);
  assert.equal(fs.readFileSync(pre, 'utf8'), 'preexisting-original');
  // Confirmed manual retry uses the same work directory; completed retry
  // returns the same committed path without another network or encode call.
  const w = crypto.randomUUID(),
    job = { workId: w, url: 'https://example.test/resume', preset: 'remux', remove: true, retries: 0 };
  holdTransfer = true;
  await assert.rejects(invoke(job), /403/);
  const paused = receivedStages.at(-1);
  assert(fs.existsSync(path.join(paused, 'acquired.mp4.part')));
  holdTransfer = false;
  const out = await invoke(job);
  assert.equal(receivedStages.at(-1), paused);
  const transfers = transferAttempts,
    conversions = conversionCalls;
  const again = await invoke(job);
  assert.equal(again.path, out.path);
  assert.equal(transferAttempts, transfers);
  assert.equal(conversionCalls, conversions);
  // Copy failure never publishes a truncated final file.
  const originalCopy = fs.promises.copyFile;
  const destDir = fs.mkdtempSync(path.join(dir, 'copy-test-'));
  fs.promises.copyFile = async (_src, tmp) => {
    fs.writeFileSync(tmp, 'partial');
    throw Error('ENOSPC simulated');
  };
  try {
    await assert.rejects(invoke({ local: fixture, dir: destDir, preset: 'original' }), /ENOSPC/);
  } finally {
    fs.promises.copyFile = originalCopy;
  }
  assert(!fs.existsSync(path.join(destDir, path.basename(fixture))));
  assert(fs.existsSync(fixture));
  console.log(
    'PASS: preexisting source preserved, external-path rejection, isolated equivalent URLs, auxiliary subtitles, resumed working directory, idempotent committed retry and failed local copy'
  );
  // Integration: force the exFAT-style path through the actual download
  // handler, not just the standalone publisher. Native move is simulated.
  const normalPublisher = journal.publisher;
  journal.publisher = require('../platform-publication').createPublisher({
    platform: 'win32',
    link: () => {
      const e = Error('unsupported');
      e.code = 'ENOTSUP';
      throw e;
    },
    move: async (a, b) => {
      if (fs.existsSync(b)) {
        const e = Error('exists');
        e.code = 'EEXIST';
        throw e;
      }
      fs.renameSync(a, b);
    }
  });
  try {
    const id = crypto.randomUUID(),
      opts = { workId: id, url: 'https://example.test/move', preset: 'original', remove: true };
    const moved = await invoke(opts);
    assert(fs.existsSync(moved.path));
    assert.equal(journal.read(id).method, 'move');
    assert.equal((await invoke(opts)).path, moved.path);
    assert.equal(fs.readFileSync(pre, 'utf8'), 'preexisting-original');
    assert(!moved.warning.includes('Copia temporanea conservata'));
  } finally {
    journal.publisher = normalPublisher;
  }
  // Three intervals of one source, reversed and overlapping, exactly as the
  // Clip Editor queues them: distinct files with the requested durations.
  {
    const long = path.join(dir, 'lunga.mp4');
    await exec(ffmpeg, [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=320x180:r=25:d=12',
      '-f',
      'lavfi',
      '-i',
      'sine=d=12',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-c:a',
      'aac',
      '-shortest',
      long
    ]);
    const M = require('../clip-model');
    let list = [];
    for (const [a, b] of [
      [8, 10.5],
      [1, 3],
      [2, 5]
    ])
      list = M.add(list, String(a), a, b, 12);
    const made = await Promise.all(M.jobs(list, 'Puntata').map(j => invoke({ local: long, preset: 'smart', ...j })));
    assert.equal(new Set(made.map(m => m.path)).size, 3);
    made.forEach((m, i) => {
      assert(path.basename(m.path).includes('Puntata - 0' + (i + 1)));
      const want = [2.5, 2, 3][i];
      assert(Math.abs(m.outputDuration - want) <= 0.08, 'durata ' + m.outputDuration + ' invece di ' + want);
    });
    assert(fs.existsSync(long));
    console.log('PASS: three intervals exported to three verified files, order, names and durations');
  }
  // Cutting on real media: keyframes every 5 s, 25 fps, a clock in the picture.
  {
    const src = path.join(dir, 'taglio.mp4');
    await exec(ffmpeg, [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=320x180:r=25:d=40',
      '-f',
      'lavfi',
      '-i',
      'sine=d=40',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-g',
      '125',
      '-keyint_min',
      '125',
      '-sc_threshold',
      '0',
      '-c:a',
      'aac',
      src
    ]);
    const frame = async (file, at) =>
      (
        await exec(
          ffmpeg,
          [
            '-v',
            'error',
            ...(at === undefined ? [] : ['-ss', String(at)]),
            ...(file === src ? [] : ['-ignore_editlist', '1']),
            '-i',
            file,
            '-frames:v',
            '1',
            '-vf',
            'scale=160:90',
            '-pix_fmt',
            'gray',
            '-f',
            'rawvideo',
            'pipe:1'
          ],
          { encoding: 'buffer' }
        )
      ).stdout;
    const distance = (a, b) => {
      let n = 0;
      for (let i = 0; i < a.length; i++) n += Math.abs(a[i] - b[i]);
      return n / a.length;
    };
    const closest = async (file, times) => {
      const f = await frame(file),
        d = [];
      for (const t of times) d.push(distance(f, await frame(src, t)));
      return times[d.indexOf(Math.min(...d))];
    };
    const clip = { start: 32.4, end: 38.6 },
      fast = await invoke({ local: src, preset: 'remux', title: 'Rapido', clip }),
      exact = await invoke({ local: src, preset: 'smart', title: 'Preciso', clip });
    assert.equal(fast.operation, 'remux');
    assert(Math.abs(fast.cut.early - 2.4) < 0.001);
    assert(fast.cut.delta > 2.3 && fast.cut.delta < 2.8);
    assert.equal(await closest(fast.path, [30, 31, 32.4]), 30, 'the file begins where the report says');
    assert.equal(exact.operation, 'transcode');
    assert(Math.abs(exact.cut.delta) <= 0.04 + 0.03);
    assert.equal(exact.cut.early, 0);
    assert.equal(await closest(exact.path, [32.32, 32.36, 32.4, 32.44, 32.48]), 32.4, 'precise to the frame');
    const onKey = await invoke({ local: src, preset: 'remux', title: 'Chiave', clip: { start: 10, end: 12 } });
    assert(Math.abs(onKey.cut.early) < 0.001);
    const wav = await invoke({ local: src, preset: 'wav', title: 'Audio', clip: { start: 32.4, end: 33.4 } });
    assert(Math.abs(wav.outputDuration - 1) < 0.03);
    // Remote: normal interval, complete delivery, refusal with and without size.
    const url = 'https://example.test/cut',
      piece = path.join(dir, 'pezzo.mp4');
    await exec(ffmpeg, ['-v', 'error', '-ss', '30', '-i', src, '-t', '8.6', '-c', 'copy', piece]);
    cutCase = { file: piece, args: [], sized: 0 };
    const remote = await invoke({ url, preset: 'remux', title: 'Remoto', clip, sourceDuration: 40, remove: true });
    assert.equal(remote.cut.origin, 'remote');
    assert.equal(remote.cut.early, null);
    assert.equal(remote.remoteCut, true);
    assert(cutCase.args[0].includes('*32.398-38.598'));
    assert(!cutCase.args[0].includes('--force-keyframes-at-cuts'));
    cutCase = { file: src, args: [], sized: 0 };
    const whole = await invoke({ url: url + '2', preset: 'smart', title: 'Intero', clip, sourceDuration: 40, remove: true });
    assert.equal(whole.cut.origin, 'full');
    assert.equal(whole.remoteCut, false);
    assert(Math.abs(whole.outputDuration - 6.2) < 0.08);
    assert.equal(await closest(whole.path, [0, 32.36, 32.4, 32.44]), 32.4);
    assert(cutCase.args[0].includes('--force-keyframes-at-cuts'));
    for (const bytes of [891289600, 0]) {
      cutCase = { error: 'x\nERROR: ffmpeg exited with code 8', bytes, args: [], sized: 0 };
      await assert.rejects(
        invoke({ url: url + '3', preset: 'smart', clip, retries: 3 }),
        e => JSON.parse(e.message.match(/DOWNLORE_FULL_NEEDED:(\{[^}]*\})/)[1]).bytes === (bytes || null)
      );
      assert.equal(cutCase.args.length, 1, 'no retry, no full transfer without a yes');
      assert.equal(cutCase.sized, 1);
    }
    cutCase = { error: 'ERROR: Private video. Sign in', args: [], sized: 0 };
    await assert.rejects(invoke({ url: url + '4', preset: 'smart', clip }), e => !e.message.includes('FULL_NEEDED'));
    cutCase = { error: 'ERROR: ffmpeg exited with code 8', args: [], sized: 0 };
    await assert.rejects(
      invoke({ url: url + '5', preset: 'smart' }),
      e => !e.message.includes('FULL_NEEDED'),
      'only for an extract'
    );
    cutCase = null;
    console.log(
      'PASS: fast cut starts at the declared keyframe, precise cut exact to the frame, remote interval, complete delivery extracted locally, refusal reported with size'
    );
  }
  // Reported case: which frames are inside. Every picture carries its number.
  {
    const read = async f => {
      const b = (
          await exec(
            ffmpeg,
            [
              '-v',
              'error',
              '-i',
              f,
              '-fps_mode',
              'passthrough',
              '-vf',
              'scale=480:40',
              '-pix_fmt',
              'gray',
              '-f',
              'rawvideo',
              'pipe:1'
            ],
            { encoding: 'buffer', maxBuffer: 1e9 }
          )
        ).stdout,
        out = [];
      for (let i = 0; i < b.length / 19200; i++) {
        let n = 0;
        for (let k = 0; k < 12; k++) if (b[i * 19200 + 20 * 480 + k * 40 + 20] > 120) n += 2 ** k;
        out.push(n);
      }
      return out;
    };
    for (const [rate, fps] of [
      ['25', 25],
      ['30000/1001', 30000 / 1001],
      ['50', 50]
    ]) {
      const src = path.join(dir, 'numeri' + Math.round(fps) + '.mp4');
      await exec(ffmpeg, [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=black:s=480x40:r=' +
          rate +
          ":d=20,format=yuv420p,geq=lum='if(lt(mod(floor(N/pow(2,floor(X/40))),2),1),16,235)':cb=128:cr=128",
        '-f',
        'lavfi',
        '-i',
        'sine=d=20',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-c:a',
        'aac',
        src
      ]);
      const ms = n => Math.round((n / fps) * 1000) / 1000,
        want = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
      for (const preset of ['smart', 'mp4', 'prores'])
        for (const [a, b] of [
          [100, 150],
          [0, 30],
          [301, 301]
        ]) {
          const o = await invoke({ local: src, preset, title: 'n', clip: { start: ms(a), end: ms(b + 1) } });
          assert.deepEqual(await read(o.path), want(a, b), [rate, preset, a, b].join(' '));
        }
      for (const preset of ['smart', 'prores']) {
        const o = await invoke({
          local: src,
          preset,
          title: 'u',
          clips: [
            { start: ms(200), end: ms(251) },
            { start: ms(33), end: ms(41) },
            { start: ms(35), end: ms(36) }
          ]
        });
        assert.deepEqual(await read(o.path), [...want(200, 250), ...want(33, 40), 35], rate + ' ' + preset + ' unito');
      }
    }
    console.log('PASS: exact first and last frame at 25, 29.97 and 50 fps, separate and joined');
  }
  // One file from several intervals: order, overlaps, joins, resume, cleanup.
  {
    const src = path.join(dir, 'montaggio.mp4');
    await exec(ffmpeg, [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=320x180:r=25:d=40',
      '-f',
      'lavfi',
      '-i',
      'aevalsrc=0.5*sin(2*PI*(200+40*floor(t))*t):d=40',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-g',
      '125',
      '-keyint_min',
      '125',
      '-sc_threshold',
      '0',
      '-c:a',
      'aac',
      src
    ]);
    const raw = async (file, at) =>
        (
          await exec(
            ffmpeg,
            [
              '-v',
              'error',
              '-ss',
              String(at),
              '-i',
              file,
              '-frames:v',
              '1',
              '-vf',
              'scale=160:90',
              '-pix_fmt',
              'gray',
              '-f',
              'rawvideo',
              'pipe:1'
            ],
            { encoding: 'buffer' }
          )
        ).stdout,
      gap = (a, b) => {
        let n = 0;
        for (let i = 0; i < a.length; i++) n += Math.abs(a[i] - b[i]);
        return n / a.length;
      };
    const shows = async (file, at, want) => {
      const f = await raw(file, at),
        near = gap(f, await raw(src, want));
      for (const o of [want - 1, want + 1, want + 3])
        if (o > 0 && o < 39) assert(near < gap(f, await raw(src, o)), 'a ' + at + ' s dovrebbe esserci ' + want);
    };
    const streams = async f =>
        JSON.parse((await exec(ffprobe, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', f])).stdout),
      stages = () =>
        fs
          .readdirSync(dir)
          .filter(
            n =>
              n.startsWith('.downlore-work-') &&
              fs.readdirSync(path.join(dir, n)).some(f => /^(cut|got|join|take|conversion)-/.test(f))
          );
    const clips = [
        { start: 32.4, end: 38.6 },
        { start: 1, end: 3 },
        { start: 2, end: 5 }
      ],
      held = stages().length;
    const one = await invoke({ local: src, preset: 'smart', title: 'Puntata: montaggio', clips });
    assert(path.basename(one.path).startsWith('Puntata_ montaggio_smart'));
    assert.equal(one.cut.joined, 3);
    assert(Math.abs(one.outputDuration - 11.2) < 0.15);
    for (const [at, want] of [
      [0.5, 32.9],
      [5.9, 38.3],
      [6.7, 1.5],
      [8, 2.8],
      [8.7, 2.5],
      [10.7, 4.5]
    ])
      await shows(one.path, at, want);
    {
      const i = await streams(one.path),
        v = i.streams.find(x => x.codec_type === 'video'),
        au = i.streams.find(x => x.codec_type === 'audio');
      assert(Math.abs(v.duration - au.duration) < 0.1);
      assert.equal(v.codec_name, 'h264');
      assert.equal(au.codec_name, 'aac');
    }
    assert.equal(stages().length, held, 'no working files left');
    // Many joins: audio and picture do not drift apart.
    const many = await invoke({
      local: src,
      preset: 'prores',
      title: 'Tanti',
      clips: Array.from({ length: 24 }, (_, i) => ({ start: i + 0.013, end: i + 0.52 }))
    });
    {
      const i = await streams(many.path),
        v = i.streams.find(x => x.codec_type === 'video'),
        au = i.streams.find(x => x.codec_type === 'audio');
      assert.equal(v.codec_name, 'prores');
      assert(Math.abs(v.duration - au.duration) < 0.1);
      await shows(many.path, Number(v.duration) - 0.25, 23.3);
    }
    const fast = await invoke({
      local: src,
      preset: 'remux',
      title: 'Rapido',
      clips: [
        { start: 12, end: 14 },
        { start: 31, end: 33 }
      ]
    });
    assert.equal(fast.operation, 'remux');
    assert(Math.abs(fast.cut.early - 3) < 0.01);
    assert(Math.abs(fast.outputDuration - 7) < 0.4);
    await shows(fast.path, 0.2, 10.2);
    await shows(fast.path, 5.2, 31.1);
    const wav = await invoke({ local: src, preset: 'wav', title: 'Voce', clips });
    assert(Math.abs(wav.outputDuration - 11.2) < 0.05);
    assert.equal(wav.videoCodec, null);
    // Stopped during the second interval: the first is not encoded again.
    const w = crypto.randomUUID(),
      job = { workId: w, local: src, preset: 'smart', title: 'Ripresa', clips },
      real = ctx.run,
      cuts = () => made.filter(a => a.some(x => /cut-.*partial/.test(x))).length;
    let made = [],
      stopAt = 2;
    ctx.run = async (cmd, args, id, ...rest) => {
      if (cmd === ffmpeg) made.push(args);
      if (cuts() === stopAt) {
        stopAt = -1;
        cancelled.add(id);
        throw Error('Annullato');
      }
      return real(cmd, args, id, ...rest);
    };
    await assert.rejects(invoke(job), /DOWNLORE_INTERRUPTED/);
    const stage = journal.read(w).stage;
    assert(fs.existsSync(path.join(stage, 'cut-001.mov')));
    assert(!fs.readdirSync(stage).some(f => f.includes('partial')));
    made = [];
    const resumed = await invoke(job);
    assert.equal(cuts(), 2);
    assert(Math.abs(resumed.outputDuration - 11.2) < 0.15);
    assert(!fs.existsSync(stage));
    made = [];
    assert.equal((await invoke(job)).path, resumed.path);
    assert.equal(made.length, 0);
    ctx.run = real;
    // Changed order is another job: old parts are never mixed in.
    const h = j => rel.fingerprint({ dir, preset: 'smart', quality: 'best', url: 'https://a', ...j });
    assert.notEqual(h({ clips }), h({ clips: [...clips].reverse() }));
    assert.equal(h({}), h({ clips: undefined }));
    // Remote: one transfer per interval, resumed after a failure.
    const url = 'https://example.test/join',
      piece = async (args, opts = []) => {
        const [a, b] = args[args.indexOf('--download-sections') + 1].slice(1).split('-').map(Number),
          out = path.join(args[args.indexOf('-P') + 1], args[args.indexOf('-o') + 1].replace('%(ext)s', 'mkv'));
        await exec(ffmpeg, [
          '-v',
          'error',
          '-y',
          '-ss',
          String(a),
          '-i',
          src,
          '-t',
          String(b - a),
          ...(opts.length ? opts : ['-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac']),
          out
        ]);
        return out;
      };
    let fail = true;
    cutCase = {
      args: [],
      sized: 0,
      serve: async args => {
        if (fail && cutCase.args.length === 2) {
          fail = false;
          throw Error('HTTP Error 410');
        }
        return piece(args);
      }
    };
    const rj = { workId: crypto.randomUUID(), url, preset: 'smart', title: 'Rete', clips, sourceDuration: 40, remove: true };
    await assert.rejects(invoke(rj), /410/);
    assert.equal(cutCase.args.length, 2);
    const net = await invoke(rj);
    assert.equal(cutCase.args.length, 4, 'first interval not transferred again');
    assert.equal(net.cut.origin, 'remote');
    assert.equal(net.remoteCut, true);
    await shows(net.path, 6.7, 1.5);
    await shows(net.path, 10.7, 4.5);
    assert(cutCase.args.every(a => !a.includes('--write-subs')));
    // A part that arrives nearly empty is asked again; if it stays so, the job
    // never ends with a file that lacks it.
    const stub = async args => {
      const out = await piece(args),
        cutOut = out.replace('.mkv', '-x.mkv');
      await exec(ffmpeg, ['-v', 'error', '-y', '-i', out, '-t', '0.3', '-c:v', 'libx264', '-c:a', 'aac', cutOut]);
      fs.renameSync(cutOut, out);
      return out;
    };
    let empty = 1;
    cutCase = { args: [], sized: 0, serve: args => (empty-- > 0 ? stub(args) : piece(args)) };
    const again = await invoke({ url: url + '5', preset: 'smart', title: 'Vuoto', clips, sourceDuration: 40, remove: true });
    assert.equal(cutCase.args.length, 4);
    assert(Math.abs(again.outputDuration - 11.2) < 0.2);
    await shows(again.path, 6.7, 1.5);
    cutCase = { args: [], sized: 0, bytes: 1000, serve: stub };
    await assert.rejects(invoke({ url: url + '6', preset: 'smart', title: 'Vuoto', clips, sourceDuration: 40 }), /FULL_NEEDED/);
    assert.equal(cutCase.args.length, 2);
    // Pieces with different properties: encoded if precise, refused if fast.
    const mixed = args => piece(args, cutCase.args.length === 2 ? ['-vf', 'scale=160:90', '-c:v', 'libx264', '-c:a', 'aac'] : []);
    cutCase = { args: [], sized: 0, serve: mixed };
    await assert.rejects(invoke({ url: url + '2', preset: 'remux', title: 'M', clips, sourceDuration: 40 }), /Taglio preciso/);
    // Complete delivery and refusal, as for a single extract.
    cutCase = { args: [], sized: 0, file: src };
    const whole = await invoke({ url: url + '3', preset: 'smart', title: 'Intero', clips, sourceDuration: 40, remove: true });
    assert.equal(cutCase.args.length, 1);
    assert.equal(whole.cut.origin, 'full');
    await shows(whole.path, 6.7, 1.5);
    cutCase = { args: [], sized: 0, bytes: 1000, error: 'ERROR: ffmpeg exited with code 8' };
    await assert.rejects(invoke({ url: url + '4', preset: 'smart', clips }), /FULL_NEEDED/);
    cutCase = null;
    for (const bad of [
      [],
      [clips[0]],
      [{ start: 1, end: 1 }, clips[0]],
      [clips[0], { start: 39, end: 60 }],
      Array(101).fill(clips[0]),
      'x'
    ])
      await assert.rejects(invoke({ local: src, preset: 'smart', clips: bad }));
    await assert.rejects(invoke({ local: src, preset: 'original', clips }));
    console.log(
      'PASS: single file from intervals, exact order and joins, no audio drift, resume without repeating parts, remote pieces, incompatible fast join refused, clean job folder'
    );
  }
  const csv = path.join(dir, 'fonti.csv');
  fs.rmSync(csv);
  fs.mkdirSync(csv);
  const warning = await invoke({ local: fixture, preset: 'remux' });
  assert(fs.existsSync(warning.path));
  assert.match(warning.warning, /registro fonti/);
  assert(!fs.readdirSync(dir).some(x => x.includes('.partial.')));
  console.log(
    'PASS: actual main download handler retries transfer only, DNS partial retained across retries, FFmpeg remux/transcode, final metadata, collision-safe local outputs, original copy, non-retryable HTTP and post-output warnings'
  );
})()
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
