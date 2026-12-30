'use strict';
const { tr } = require('./i18n');
const fs = require('node:fs'),
  fsp = fs.promises,
  path = require('node:path');
const { randomUUID } = require('node:crypto'),
  { spawn } = require('node:child_process');
const { RollingBuffer } = require('./rolling-buffer');
const { publishStandalone } = require('./reliability');
const storage = require('./storage-guard');
const { errorInfo } = require('./diagnostics');
const { NativeCapture } = require('./native-capture');
const { ID, isOwnWindow, findWindow, matchOwnWindow } = require('./internal-capture');
const MAX_CHUNK = 32 * 1024 * 1024;
function frameMatches(frame, main) {
  return !!frame && !!main && frame.processId === main.processId && frame.routingId === main.routingId;
}
async function remuxWebm(
  ffmpeg,
  input,
  output,
  spawnProcess = spawn,
  args = ['-nostdin', '-v', 'error', '-n', '-i', input, '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-f', 'webm', output],
  timeout = 600000
) {
  if (!ffmpeg || !fs.existsSync(ffmpeg)) throw Error(tr('FFmpeg non disponibile'));
  await new Promise((resolve, reject) => {
    const p = spawnProcess(ffmpeg, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '',
      settled = false,
      failure = null;
    const finish = e => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(watch);
      e ? reject(e) : resolve();
    };
    const abort = e => {
      if (failure) return;
      failure = e;
      try {
        p.kill();
      } catch {}
    };
    const timer = setTimeout(() => abort(Error(tr('Timeout finalizzazione'))), timeout),
      watch = setInterval(() => {
        try {
          storage.requireSpace(path.dirname(output));
        } catch (e) {
          abort(e);
        }
      }, 3000);
    p.stderr?.on('data', x => {
      err = (err + String(x)).slice(-2000);
    });
    p.once('error', finish);
    p.once('close', code => finish(failure || (code === 0 ? null : Error(err.trim() || tr('Finalizzazione non riuscita')))));
  });
}
// H.264 recordings become an ordinary MP4: the picture is copied, only the
// sound is turned into AAC, which editing programs read. Gaps in the recorded
// sound stay gaps, otherwise the rest would slide forward.
const mp4Arguments = (input, output) => [
  '-nostdin',
  '-v',
  'error',
  '-n',
  '-i',
  input,
  '-map',
  '0:v:0',
  '-map',
  '0:a:0?',
  '-c:v',
  'copy',
  '-video_track_timescale',
  '30000',
  '-c:a',
  'aac',
  '-b:a',
  '192k',
  '-ar',
  '48000',
  '-af',
  'aresample=async=1000:min_hard_comp=0.1:first_pts=0',
  '-movflags',
  '+faststart',
  '-f',
  'mp4',
  output
];
// Second step: pictures on an even grid of 30 per second, half a frame of
// difference at most, because editing programs want one rate. It starts from
// the MP4, whose clock counts 1/30000 of a second, so the grid is exact. The
// clock is never changed inside the filter: FFmpeg versions disagree on it.
const GRID = "setts=ts='max(round(PTS*TB*30)/30/TB,if(gt(N,0),PREV_OUTPTS+1/30/TB,0))'";
const gridArguments = (input, output) => [
  '-nostdin',
  '-v',
  'error',
  '-n',
  '-i',
  input,
  '-map',
  '0',
  '-c',
  'copy',
  '-bsf:v',
  GRID,
  '-video_track_timescale',
  '30000',
  '-movflags',
  '+faststart',
  '-f',
  'mp4',
  output
];
function probeTool(ffmpeg) {
  const probe = path.join(path.dirname(ffmpeg), path.basename(ffmpeg).replace('ffmpeg', 'ffprobe'));
  return probe !== ffmpeg && fs.existsSync(probe) ? probe : null;
}
// Pictures and their span, read from the packets and not from what the
// container declares.
function timing(ffmpeg, file, spawnProcess = spawn) {
  const probe = probeTool(ffmpeg);
  if (!probe) return Promise.resolve(null);
  return new Promise(resolve => {
    let rest = '',
      n = 0,
      first = Infinity,
      last = -Infinity,
      p;
    const end = v => {
      clearTimeout(timer);
      resolve(v);
    };
    const timer = setTimeout(() => {
      try {
        p.kill();
      } catch {}
      end(null);
    }, 600000);
    const read = line => {
      const t = parseFloat(line);
      if (!Number.isFinite(t)) return;
      n++;
      first = Math.min(first, t);
      last = Math.max(last, t);
    };
    try {
      p = spawnProcess(
        probe,
        ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file],
        { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }
      );
    } catch {
      return end(null);
    }
    p.stdout.on('data', b => {
      const lines = (rest + b).split(/\r?\n/);
      rest = lines.pop();
      lines.forEach(read);
    });
    p.once('error', () => end(null));
    p.once('close', code => {
      read(rest);
      end(
        code === 0 && n
          ? {
              frames: n,
              span: last - first,
              fps: n > 1 && last > first ? Math.round(((n - 1) / (last - first)) * 10) / 10 : null
            }
          : null
      );
    });
  });
}
// Same pictures, over the same time. Without a reading nothing is confirmed.
const sameTiming = (a, b) => !!a && !!b && a.frames === b.frames && Math.abs(a.span - b.span) <= 0.25;
// Every step is compared with the raw recording. The even grid is optional;
// a file whose pictures lost their time is never delivered.
async function finishMp4(ffmpeg, raw, temp, remux = remuxWebm) {
  const plain = temp.replace(/\.mp4$/, '.1.mp4'),
    expected = await timing(ffmpeg, raw);
  try {
    await remux(ffmpeg, raw, plain, undefined, mp4Arguments(raw, plain), 7200000);
    const first = await timing(ffmpeg, plain);
    if (expected && !sameTiming(expected, first)) throw Error(tr('I tempi dei fotogrammi non corrispondono alla registrazione'));
    let even = null;
    try {
      await remux(ffmpeg, plain, temp, undefined, gridArguments(plain, temp), 7200000);
      even = await timing(ffmpeg, temp);
    } catch {}
    if (expected && sameTiming(expected, even)) return even;
    await fsp.rm(temp, { force: true });
    await fsp.rename(plain, temp);
    return first;
  } finally {
    await fsp.rm(plain, { force: true }).catch(() => {});
  }
}
// "Screen 2" alone does not say which monitor it is.
function screenLabel(source, screenApi) {
  try {
    const list = screenApi?.getAllDisplays() || [],
      d = list.find(x => String(x.id) === String(source.display_id));
    if (!d || list.length < 2) return source.name;
    const main = String(screenApi.getPrimaryDisplay?.().id) === String(d.id),
      scale = d.scaleFactor || 1;
    return (
      [source.name, String(d.label || '').trim(), Math.round(d.size.width * scale) + ' × ' + Math.round(d.size.height * scale)]
        .filter(Boolean)
        .join(' · ') + (main ? ' ' + tr('(principale)') : '')
    );
  } catch {
    return source.name;
  }
}
function installRecorder({
  win,
  ipcMain,
  desktopCapturer,
  dialog,
  app,
  ffmpeg,
  remux = remuxWebm,
  platform = process.platform,
  diagnostics = null,
  finderCapture = null,
  monitorAt = null,
  screenApi = null,
  nativeFactory = opts => new NativeCapture(opts)
}) {
  const wc = win.webContents,
    ses = wc.session,
    channels = [],
    pendingOps = new Set();
  const log = (event, data) => diagnostics?.log(event, data);
  let cleanupPromise = null;
  let allowed = new Map(),
    armed = null,
    permission = false,
    folder = app.getPath('videos'),
    job = null,
    bufferSession = null,
    busy = false,
    closed = false,
    internal = null,
    armEpoch = 0,
    sourceType = 'window',
    internalRevoked = false,
    granted = null,
    nativeCapture = null,
    timerArmed = false;
  // The folder chosen for recordings is remembered; if it is gone (a removed
  // disk, for instance) the system folder for videos is used again.
  // Never wait for a disk on the main thread: a network folder can take long.
  let folderFile = '',
    restored = null;
  try {
    folderFile = path.join(app.getPath('userData'), 'recorder.json');
  } catch {}
  const restoreFolder = () =>
    (restored ??= (async () => {
      try {
        const saved = JSON.parse(await fsp.readFile(folderFile, 'utf8')).folder;
        if (typeof saved === 'string' && path.isAbsolute(saved) && (await fsp.stat(saved)).isDirectory()) folder = saved;
      } catch {}
    })());
  async function rememberFolder() {
    try {
      const temp = folderFile + '.tmp';
      await fsp.writeFile(temp, JSON.stringify({ folder }));
      await fsp.rename(temp, folderFile);
    } catch {}
  }
  const send = (name, ...args) => {
    try {
      if (!win.isDestroyed() && !wc.isDestroyed()) wc.send(name, ...args);
    } catch {}
  };
  function handle(name, fn) {
    const channel = 'recorder:' + name;
    channels.push(channel);
    ipcMain.handle(channel, (e, ...args) => {
      if (closed || e.sender.id !== wc.id || !frameMatches(e.senderFrame, wc.mainFrame))
        throw Error(tr('Richiesta non autorizzata'));
      const task = Promise.resolve().then(() => {
        if (closed) throw Error(tr('Sessione chiusa'));
        return fn(...args);
      });
      if (['begin', 'buffer-begin', 'chunk', 'finish', 'buffer-export', 'buffer-clear'].includes(name)) {
        pendingOps.add(task);
        task.then(
          () => pendingOps.delete(task),
          () => pendingOps.delete(task)
        );
      }
      return task;
    });
  }
  async function sources() {
    // Standard OS capture only. No tweaks to hardware acceleration or protected surfaces.
    const list = await desktopCapturer.getSources({
      types: ['window', 'screen'],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false
    });
    return list.filter(s => typeof s.id === 'string' && typeof s.name === 'string' && !isOwnWindow(s));
  }
  ses.setDisplayMediaRequestHandler((req, callback) => {
    const token = armed;
    armed = null;
    if (
      closed ||
      !token ||
      (token.internal && !token.internal.valid()) ||
      Date.now() > token.expires ||
      !frameMatches(req.frame, wc.mainFrame) ||
      !req.videoRequested ||
      Boolean(req.audioRequested) !== token.audio
    ) {
      callback(null);
      return;
    }
    permission = true;
    sourceType = token.kind;
    granted = token.source;
    const grant = { video: token.source };
    if (token.audio && platform === 'win32') grant.audio = 'loopback';
    callback(grant);
  });
  handle('sources', async () => {
    if (job || busy) throw Error(tr('Attendi la fine della registrazione'));
    const list = await sources();
    allowed = new Map(list.map(s => [s.id, s]));
    return [
      ...(finderCapture
        ? [
            {
              id: ID,
              name: tr('Browser integrato'),
              type: 'internal',
              available: finderCapture.captureAvailable(),
              reason: finderCapture.captureReason?.() || null,
              hasPage: finderCapture.hasPage?.() ?? finderCapture.captureAvailable()
            }
          ]
        : []),
      ...list.map(s => {
        const screen = s.id.startsWith('screen:');
        return { id: s.id, name: screen ? screenLabel(s, screenApi) : s.name, type: screen ? 'screen' : 'window' };
      })
    ];
  });
  async function releaseInternal() {
    timerArmed = false;
    if (nativeCapture) {
      nativeCapture.stop();
      nativeCapture = null;
    }
    granted = null;
    const lease = internal;
    internal = null;
    if (lease)
      try {
        await lease.release();
      } catch (e) {
        log('preview-error', errorInfo(e));
      }
  }
  function invalidateInternal(reason, epoch) {
    if (epoch !== armEpoch) return;
    internalRevoked = true;
    timerArmed = false;
    armed = null;
    permission = false;
    if (nativeCapture) {
      nativeCapture.stop();
      nativeCapture = null;
    }
    if (job && sourceType === 'internal') job.broken = true;
    log('browser-capture-invalid', { reason, source: 'internal' });
    send('recorder:source-invalid', reason);
  }
  handle('arm', async (id, audio) => {
    if (job || busy || (id !== ID && !allowed.has(id)) || (id === ID && !finderCapture) || typeof audio !== 'boolean')
      throw Error(tr('Sorgente non disponibile'));
    if (audio && platform !== 'win32') throw Error(tr('Audio di sistema disponibile nel prototipo Windows'));
    const epoch = ++armEpoch;
    permission = false;
    armed = null;
    internalRevoked = false;
    await releaseInternal();
    if (id === ID) {
      let lease;
      try {
        lease = await finderCapture.openCapture(reason => invalidateInternal(reason, epoch));
        if (closed || epoch !== armEpoch || internalRevoked || !lease.valid())
          throw Error(tr('Il browser non è più disponibile per la cattura.'));
        internal = lease;
        const source = await findWindow(
          desktopCapturer,
          lease.hwnd,
          () => !closed && epoch === armEpoch && !internalRevoked && lease.valid(),
          undefined,
          matchOwnWindow
        );
        if (closed || epoch !== armEpoch || internalRevoked || !lease.valid()) throw Error(tr('Browser non disponibile'));
        armed = { source, audio, expires: Date.now() + 15000, kind: 'internal', internal: lease };
        log('browser-capture-ready', { source: 'internal' });
        return { geometry: lease.geometry };
      } catch (e) {
        if (internal === lease) internal = null;
        if (lease)
          try {
            await lease.release();
          } catch {}
        throw e;
      }
    }
    if (closed || epoch !== armEpoch) throw Error(tr('Sorgente non disponibile'));
    armed = { source: allowed.get(id), audio, expires: Date.now() + 15000, kind: id.startsWith('screen:') ? 'screen' : 'window' };
    return true;
  });
  handle('native-start', async exclude => {
    if (platform !== 'win32' || !permission || !granted || typeof exclude !== 'boolean' || job || busy || nativeCapture)
      throw Error(tr('Cattura nativa non disponibile per questa sorgente.'));
    const epoch = armEpoch,
      source = granted;
    let target;
    if (source.id.startsWith('window:')) {
      const m = /^window:(\d+):[01]$/.exec(source.id);
      if (!m) throw Error(tr('Finestra Windows non identificata')); // Our own window: Downlore already shows what is taken, and the border
      // that Windows draws around the whole window would suggest otherwise.
      target = { kind: 'hwnd', handle: m[1], own: sourceType === 'internal' };
    } else if (source.id.startsWith('screen:')) {
      const display = screenApi?.getAllDisplays().find(d => String(d.id) === String(source.display_id));
      if (!display || !monitorAt || !screenApi.dipToScreenPoint)
        throw Error(tr('Il monitor non è identificabile in modo univoco. Scegli Compatibilità.'));
      const b = display.bounds,
        p = screenApi.dipToScreenPoint({ x: Math.floor(b.x + b.width / 2), y: Math.floor(b.y + b.height / 2) });
      target = { kind: 'hmonitor', handle: await monitorAt(p.x, p.y) };
    } else throw Error(tr('Sorgente Windows non valida'));
    if (closed || epoch !== armEpoch || !permission || !granted) throw Error(tr('Cattura annullata.'));
    const native = nativeFactory({
      ffmpeg: ffmpeg(),
      target,
      exclude,
      onEnded: reason => {
        if (epoch !== armEpoch) return;
        timerArmed = false;
        permission = false;
        armed = null;
        if (job) job.broken = true;
        log('browser-capture-invalid', { reason, source: sourceType });
        send('recorder:source-invalid', reason);
      }
    });
    nativeCapture = native;
    try {
      await native.start();
      if (closed || epoch !== armEpoch || nativeCapture !== native || !permission) throw Error(tr('Cattura annullata.'));
      return { cursor: exclude ? 'never' : 'always' };
    } catch (e) {
      native.stop();
      if (nativeCapture === native) nativeCapture = null;
      throw e;
    }
  });
  handle('native-frame', async (after, wait = false) => {
    if (!permission || !nativeCapture || !Number.isSafeInteger(after) || after < 0) return null;
    const native = nativeCapture,
      epoch = armEpoch;
    const frame = wait === true && native.waitForFrame ? await native.waitForFrame(after, 300) : native.read(after);
    return permission && epoch === armEpoch && native === nativeCapture ? frame : null;
  });
  // This flag blocks inadvertent app close while an explicit timer is armed.
  // The local renderer still requests a normal REC using the existing source.
  handle('timer', enabled => {
    if (typeof enabled !== 'boolean') throw Error(tr('Timer non valido'));
    if (enabled && (!permission || job || busy || timerArmed || bufferSession))
      throw Error(tr('Apri una sorgente valida prima di programmare REC.'));
    timerArmed = enabled;
    return true;
  });
  handle('release', async () => {
    ++armEpoch;
    armed = null;
    permission = false;
    await releaseInternal();
    return true;
  });
  handle('folder', async choose => {
    await restoreFolder();
    if (choose) {
      if (job || busy) throw Error(tr('Registrazione in corso'));
      const result = await dialog.showOpenDialog(win, {
        properties: ['openDirectory'],
        title: tr('Cartella registrazioni'),
        defaultPath: folder
      });
      if (!result.canceled && result.filePaths[0]) {
        folder = result.filePaths[0];
        await rememberFolder();
      }
    }
    return folder;
  });
  handle('space', async () => {
    await restoreFolder();
    try {
      const s = await fsp.statfs(folder);
      return Number(s.bavail) * Number(s.bsize);
    } catch {
      return null;
    }
  });
  function checkStart(epoch) {
    if (closed || epoch !== armEpoch || !permission || (sourceType === 'internal' && (!internal?.valid() || internalRevoked)))
      throw Error(tr('Avvio registrazione annullato: sorgente non più disponibile.'));
  }
  async function prepareInternalRecording() {
    if (sourceType !== 'internal') return;
    const lease = internal;
    await lease?.prepareRecord?.();
    if (!permission || lease !== internal || !lease?.valid() || internalRevoked)
      throw Error(tr('Sorgente browser non più disponibile'));
  }
  handle('begin', async format => {
    const mp4 = format === 'h264';
    if (!permission || job || busy || (sourceType === 'internal' && (!internal?.valid() || internalRevoked)))
      throw Error(tr('Avvia prima l’anteprima e seleziona la sorgente'));
    busy = true;
    const epoch = armEpoch;
    try {
      await prepareInternalRecording();
      const stat = await fsp.stat(folder);
      if (!stat.isDirectory()) throw Error(tr('Cartella registrazioni non disponibile'));
      storage.requireSpace(folder);
      checkStart(epoch);
      const id = randomUUID(),
        stamp = new Date().toISOString().replace(/[:.]/g, '-'),
        base = path.join(folder, 'Downlore-live-' + stamp + '-' + id.slice(0, 8));
      const raw = base + (mp4 ? '.partial.mkv' : '.partial.webm'),
        file = await fsp.open(raw, 'wx');
      try {
        checkStart(epoch);
      } catch (e) {
        try {
          await file.close();
        } catch {}
        /* leave the exclusive empty raw file if cleanup failed */ try {
          if ((await fsp.stat(raw)).size === 0) await fsp.unlink(raw);
        } catch {}
        throw e;
      }
      job = {
        id,
        raw,
        mp4,
        final: base + (mp4 ? '.mp4' : '.webm'),
        file,
        bytes: 0,
        seq: 0,
        writing: false,
        broken: false,
        lastLog: Date.now(),
        started: Date.now()
      };
      if (sourceType === 'internal' && internalRevoked) job.broken = true;
      log('record-start', { mode: 'rec', source: sourceType });
      return { id, path: raw };
    } finally {
      if (!job) internal?.resumeGuide?.();
      busy = false;
    }
  });
  handle('buffer-begin', async minutes => {
    if (!permission || job || busy || (sourceType === 'internal' && (!internal?.valid() || internalRevoked)))
      throw Error(tr('Attiva prima una sorgente e l’anteprima'));
    if (bufferSession) throw Error(tr('Svuota il buffer precedente prima di iniziarne uno nuovo.'));
    busy = true;
    const epoch = armEpoch;
    try {
      await prepareInternalRecording();
      const stat = await fsp.stat(folder);
      if (!stat.isDirectory()) throw Error(tr('Destinazione non disponibile'));
      storage.requireSpace(folder);
      checkStart(epoch);
      const session = new RollingBuffer({ ffmpeg: ffmpeg(), folder, minutes: Number(minutes) });
      await session.start();
      try {
        checkStart(epoch);
      } catch (e) {
        try {
          await session.stop();
          await session.clear();
        } catch {}
        throw e;
      }
      bufferSession = session;
      job = {
        id: randomUUID(),
        buffer: session,
        bytes: 0,
        seq: 0,
        writing: false,
        broken: false,
        lastLog: Date.now(),
        started: Date.now()
      };
      if (sourceType === 'internal' && internalRevoked) job.broken = true;
      log('buffer-start', { minutes: session.seconds / 60, source: sourceType });
      return { id: job.id, path: session.dir };
    } finally {
      if (!job) internal?.resumeGuide?.();
      busy = false;
    }
  });
  handle('buffer-status', () => bufferSession?.status() || null);
  handle('buffer-export', async (start, end) => {
    if (!bufferSession) throw Error(tr('Buffer non disponibile'));
    log('buffer-export-start', { duration: Number(end) - Number(start) });
    try {
      const r = await bufferSession.export(start, end);
      log('buffer-export-done', { bytes: r.bytes });
      return r;
    } catch (e) {
      log('buffer-export-error', errorInfo(e));
      throw e;
    }
  });
  handle('buffer-clear', async () => {
    if (bufferSession) {
      await bufferSession.clear();
      bufferSession = null;
      log('buffer-reset');
    }
    return true;
  });
  handle('chunk', async (id, seq, data) => {
    const j = job;
    if (
      !j ||
      j.id !== id ||
      j.writing ||
      j.broken ||
      j.seq !== seq ||
      !(data instanceof ArrayBuffer) ||
      data.byteLength < 1 ||
      data.byteLength > MAX_CHUNK
    )
      throw Error(tr('Blocco registrazione non valido'));
    const buf = Buffer.from(data);
    j.writing = true;
    const report = () => {
      const now = Date.now();
      if (j.seq === 1 || now - j.lastLog >= 15000) {
        const m = process.memoryUsage();
        let total = 0,
          gpu = 0,
          renderer = 0;
        try {
          for (const p of app.getAppMetrics()) {
            const n = Number(p.memory?.workingSetSize) || 0;
            total += n;
            if (p.type === 'GPU') gpu += n;
            else if (p.type === 'Tab') renderer += n;
          }
        } catch {}
        log(j.seq === 1 ? 'record-first-chunk' : 'record-heartbeat', {
          mode: j.buffer ? 'buffer' : 'rec',
          bytes: j.bytes,
          elapsed: (now - j.started) / 1000,
          rss: m.rss,
          heap: m.heapUsed,
          processMemoryKB: total,
          gpuMemoryKB: gpu,
          rendererMemoryKB: renderer
        });
        j.lastLog = now;
      }
    };
    try {
      if (j.buffer) {
        j.bytes = await j.buffer.write(buf);
        j.seq++;
        report();
        return j.bytes;
      }
      storage.requireSpace(path.dirname(j.raw), buf.length);
      let pos = 0;
      while (pos < buf.length) {
        const { bytesWritten } = await j.file.write(buf, pos, buf.length - pos, null);
        if (!bytesWritten) throw Error(tr('Scrittura interrotta'));
        pos += bytesWritten;
        j.bytes += bytesWritten;
      }
      j.seq++;
      report();
      return j.bytes;
    } catch (e) {
      j.broken = true;
      log('record-error', { phase: 'write', ...errorInfo(e) });
      throw Error(tr('Scrittura registrazione non riuscita: {0}', e.message));
    } finally {
      j.writing = false;
    }
  });
  handle('finish', async id => {
    const j = job;
    if (!j || j.id !== id || j.writing || busy) throw Error(tr('Registrazione non disponibile'));
    busy = true;
    log('record-stop', { mode: j.buffer ? 'buffer' : 'rec', bytes: j.bytes });
    try {
      if (j.buffer) {
        const state = await j.buffer.stop();
        log('buffer-stop', { segments: state.segments.length, bytes: state.bytes, warning: !!state.error });
        return { buffer: true, bytes: state.bytes, warning: state.error || '', state };
      }
      let flushError = null;
      try {
        await j.file.sync();
      } catch (e) {
        flushError = e;
      }
      try {
        await j.file.close();
      } catch (e) {
        flushError = flushError || e;
      }
      if (flushError) {
        log('record-error', { phase: 'flush', ...errorInfo(flushError), preserved: true });
        return {
          path: j.raw,
          bytes: j.bytes,
          warning: tr('Scrittura su disco non confermata; file parziale conservato: {0}', flushError.message)
        };
      }
      if (j.bytes === 0) {
        await fsp.rm(j.raw, { force: true });
        return { path: null, bytes: 0, warning: tr('Nessun fotogramma registrato') };
      }
      if (j.broken) return { path: j.raw, bytes: j.bytes, warning: tr('Registrazione interrotta: conservato il file parziale') };
      // Remux adds duration/index, without transcoding the recorded material.
      const temp = j.final + (j.mp4 ? '.tmp.mp4' : '.tmp.webm');
      try {
        storage.requireSpace(path.dirname(j.raw), j.bytes);
        let info = null;
        if (j.mp4) info = await finishMp4(ffmpeg(), j.raw, temp, remux);
        else {
          await remux(ffmpeg(), j.raw, temp);
          info = await timing(ffmpeg(), temp).catch(() => null);
        }
        const published = await publishStandalone(temp, j.final);
        const size = Number(published.identity.size);
        await fsp.rm(temp, { force: true }).catch(() => {});
        await fsp.rm(j.raw, { force: true }).catch(() => {});
        log('record-finalized', { bytes: size, warning: false });
        return { path: j.final, bytes: size, warning: '', fps: info?.fps ?? null };
      } catch (e) {
        log('record-error', { phase: 'finalize', ...errorInfo(e), preserved: true });
        await fsp.rm(temp, { force: true }).catch(() => {});
        return {
          path: j.raw,
          bytes: j.bytes,
          warning: tr('Finalizzazione non riuscita; file originale conservato: {0}', e.message)
        };
      }
    } finally {
      job = null;
      internal?.resumeGuide?.();
      busy = false;
    }
  });
  handle('metrics', () => {
    let cpu = 0;
    try {
      for (const p of app.getAppMetrics()) cpu += Number(p.cpu?.percentCPUUsage) || 0;
    } catch {}
    return { cpu: Math.round(cpu * 10) / 10 };
  });
  // A close request while recording returns to the recorder; never silently truncate.
  win.on('close', e => {
    if ((job || busy || timerArmed || bufferSession?.exporting) && !wc.isDestroyed()) {
      e.preventDefault();
      send('recorder:close-request');
      return;
    }
    if (bufferSession?.status().segments.length && typeof dialog.showMessageBoxSync === 'function') {
      const choice = dialog.showMessageBoxSync(win, {
        type: 'question',
        title: tr('Buffer temporaneo'),
        message: tr('Chiudendo Downlore verrà eliminato il buffer temporaneo.'),
        detail: tr('Gli estratti già salvati resteranno disponibili.'),
        buttons: [tr('Torna al Recorder'), tr('Chiudi')],
        defaultId: 0,
        cancelId: 0
      });
      if (choice !== 1) {
        e.preventDefault();
        send('recorder:close-request');
      }
    }
  });
  function cleanup(preserveBuffer = false) {
    if (cleanupPromise) return cleanupPromise;
    closed = true;
    ++armEpoch;
    armed = null;
    permission = false;
    cleanupPromise = (async () => {
      await releaseInternal();
      try {
        ses.setDisplayMediaRequestHandler(null);
      } catch {}
      for (const n of channels) ipcMain.removeHandler(n);
      await Promise.allSettled([...pendingOps]);
      const j = job;
      job = null;
      if (j) {
        log('recovery', { phase: 'preserve', mode: j.buffer ? 'buffer' : 'rec', bytes: j.bytes, preserved: true });
        try {
          if (j.buffer) await j.buffer.stop();
          else {
            try {
              await j.file.sync();
            } finally {
              await j.file.close();
            }
          }
        } catch {}
      }
      if (!preserveBuffer && bufferSession && !bufferSession.active && !bufferSession.exporting) {
        try {
          await bufferSession.clear();
        } catch {}
      }
    })();
    return cleanupPromise;
  }
  win.on('closed', () => {
    cleanup().catch(() => {});
  });
  wc.on('render-process-gone', () => {
    cleanup(true).catch(() => {});
  });
  return {
    cleanup,
    blocksClose: () => !!(job || busy || timerArmed || bufferSession?.exporting),
    canUpdateEngines: () => !permission && !armed && !job && !busy && !nativeCapture
  };
}
module.exports = {
  installRecorder,
  mp4Arguments,
  gridArguments,
  timing,
  sameTiming,
  finishMp4,
  screenLabel,
  remuxWebm,
  frameMatches,
  MAX_CHUNK
};
