'use strict';
const { tr } = require('./i18n');
// Lifecycle of the Clip Editor previews: one preparation at a time, real
// cancellation, and a session cache limited in number and size. A preview is
// never a source for the exported file: callers receive only its opaque URL.
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
const { steadyRate, rateOptions } = require('./clip-cut');
const CANCELLED = 'DOWNLORE_PREVIEW_CANCELLED',
  KEEP = 5,
  ONLINE_MAX_AGE = 6 * 3600 * 1000;
const TOKEN = /^[\w-]{1,64}$/;
function createPreviewService({
  run,
  exe,
  update,
  cancelled,
  cancelProcess,
  diskTargets,
  storage,
  previews,
  cacheRoot,
  progress,
  common,
  valid,
  media,
  now = Date.now,
  stopTimeout = 20000
}) {
  let current = null;
  const index = new Map();
  const cancelError = () => Error(CANCELLED),
    isCancelled = e => String(e?.message || e).includes(CANCELLED);
  function stopJob(job) {
    if (!job || job.stopped) return;
    job.stopped = true;
    job.signal();
    if (job.process) {
      cancelled.add(job.process);
      cancelProcess(job.process);
    }
  }
  // A new request replaces the running one, and starts only after the old
  // processes have ended: two preparations never write or compete together.
  async function exclusive(token, work) {
    if (typeof token !== 'string' || !TOKEN.test(token)) throw Error(tr('Richiesta di anteprima non valida.'));
    const prior = current,
      job = { token, stopped: false, process: null };
    let finished;
    job.done = new Promise(r => (finished = r));
    job.cancelledSignal = new Promise((_, fail) => (job.signal = () => fail(cancelError())));
    job.cancelledSignal.catch(() => {});
    current = job;
    try {
      if (prior) {
        stopJob(prior);
        let timer;
        await Promise.race([prior.done, new Promise(r => (timer = setTimeout(r, stopTimeout)))]);
        clearTimeout(timer);
      }
      check(job);
      return await work(job);
    } catch (e) {
      throw job.stopped ? cancelError() : e;
    } finally {
      if (current === job) current = null;
      finished();
    }
  }
  function check(job) {
    if (job.stopped) throw cancelError();
  }
  function report(job, ...args) {
    if (!job.stopped && current === job) progress(job.token, ...args);
  }
  async function engine(job) {
    check(job);
    await Promise.race([update(), job.cancelledSignal]);
    check(job);
  }
  async function exec(job, target, cmd, args, ...rest) {
    check(job);
    const id = 'preview-' + crypto.randomUUID();
    job.process = id;
    if (target) diskTargets.set(id, target);
    try {
      const out = await run(cmd, args, id, ...rest);
      check(job);
      return out;
    } finally {
      job.process = null;
      diskTargets.delete(id);
      cancelled.delete(id);
    }
  }
  function lookup(key, maxAge = Infinity) {
    const entry = index.get(key);
    if (!entry) return null;
    const file = previews.get(entry.id);
    let ok = false;
    try {
      ok = !!file && fs.statSync(file).isFile();
    } catch {}
    if (!ok || now() - entry.at > maxAge) {
      index.delete(key);
      return null;
    }
    previews.delete(entry.id);
    previews.set(entry.id, file); // most recent last
    return entry.value;
  }
  function remember(key, value) {
    index.set(key, { id: new URL(value.url).hostname, value, at: now() });
    for (const [k, e] of index) if (!previews.has(e.id)) index.delete(k);
    return value;
  }
  // Leave room for the new preview. If the disk is nearly full, older ones go
  // first; the preview on screen is the most recent and always stays.
  function makeRoom(folder) {
    storage.prunePreviews(previews, { keep: KEEP - 1, limit: storage.CACHE_LIMIT / 2 });
    try {
      storage.checkTarget({ folder, cache: folder });
    } catch {
      storage.prunePreviews(previews, { keep: 1 });
      storage.checkTarget({ folder, cache: folder });
    }
  }
  function cacheFolder() {
    const folder = cacheRoot();
    fs.mkdirSync(folder, { recursive: true });
    return folder;
  }
  async function encode(job, src, limit) {
    report(job, 'inspect', null, null, tr('Analisi del file video'));
    const info = JSON.parse(
        await exec(job, null, exe('ffprobe'), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', src], true)
      ),
      v = info.streams.find(x => x.codec_type === 'video' && !x.disposition?.attached_pic);
    if (!v) throw Error(tr('Nessuna traccia video'));
    const duration = Number(info.format.duration);
    if (!Number.isFinite(duration) || duration <= 0) throw Error(tr('Durata non disponibile'));
    const cache = cacheFolder(),
      id = crypto.randomUUID(),
      dest = path.join(cache, id + '.mp4'),
      started = now();
    makeRoom(cache);
    try {
      report(job, 'conversion', 0, null, tr('Creazione anteprima MP4'));
      await exec(
        job,
        { folder: cache, cache },
        exe('ffmpeg'),
        [
          '-nostdin',
          '-v',
          'error',
          '-nostats',
          '-progress',
          'pipe:1',
          '-i',
          src,
          '-map',
          '0:' + v.index,
          '-map',
          '0:a:0?',
          '-vf',
          'scale=-2:min(' + limit + '\\,ih)',
          '-c:v',
          'libx264',
          '-preset',
          'ultrafast',
          '-crf',
          '25',
          '-g',
          '48',
          ...rateOptions(v),
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-movflags',
          '+faststart',
          dest
        ],
        true,
        0,
        line => {
          const p = media.previewConversionProgress(line, duration, (now() - started) / 1000);
          if (p) report(job, 'conversion', p.percent, p.eta, tr('Creazione anteprima MP4'));
        }
      );
      previews.set(id, dest);
    } catch (e) {
      try {
        fs.unlinkSync(dest);
      } catch {}
      throw e;
    }
    const rate = x => {
        const [a, b] = String(x || '')
          .split('/')
          .map(Number);
        return a / b || 0;
      },
      average = rate(v.avg_frame_rate),
      nominal = rate(v.r_frame_rate);
    // A recording with a few missing pictures still lies on its nominal grid.
    return {
      url: 'downlore://' + id + '/preview.mp4',
      duration,
      fps: steadyRate(v) || (nominal && average && nominal >= average && nominal / average < 1.25 ? nominal : average) || 25
    };
  }
  function local(token, src) {
    return exclusive(token, async job => {
      let s;
      try {
        s = typeof src === 'string' ? fs.statSync(src) : null;
      } catch {}
      if (!s?.isFile()) throw Error(tr('File non trovato'));
      // Size and time in the key: an edited file gets a new preview.
      const key = ['local', src, s.size, s.mtimeMs].join('|'),
        hit = lookup(key);
      if (hit) return { ...hit, cached: true };
      await engine(job);
      const made = await encode(job, src, 720);
      report(job, 'complete', 100, 0, tr('Anteprima pronta'));
      return remember(key, made);
    });
  }
  function describe(info) {
    if (info.is_live || info.live_status === 'is_live' || info.live_status === 'is_upcoming')
      throw Error(tr('Il Clip Editor non supporta le dirette.'));
    if (info.has_drm === true || (info.formats?.length && info.formats.every(f => f.has_drm === true)))
      throw Error(tr('Contenuto protetto: anteprima non disponibile'));
    const duration = Number(info.duration) || Math.max(0, ...(info.formats || []).map(f => Number(f.duration) || 0));
    return {
      duration: duration > 0 ? duration : null,
      title: info.title || tr('Video online'),
      fps: Number(info.fps) || 25,
      heights: media.availableHeights(info),
      previewSource: media.previewSourceHint(info)
    };
  }
  function online(token, input, temporary = false, hint = null) {
    return exclusive(token, async job => {
      const url = valid(input),
        key = 'online|' + url,
        hit = lookup(key, ONLINE_MAX_AGE);
      if (hit) return { ...hit, cached: true };
      try {
        report(job, 'inspect', null, null, tr('Ricerca dei formati'));
        await engine(job);
        // Use the same tolerant format selector during discovery and generation.
        const info = JSON.parse(
            await exec(
              job,
              null,
              exe('yt-dlp'),
              [
                ...common(),
                '--no-playlist',
                '--socket-timeout',
                '15',
                ...media.previewFormat(),
                '--skip-download',
                '--dump-single-json',
                '--',
                url
              ],
              true
            )
          ),
          meta = describe(info);
        if (!meta.duration && Number.isFinite(hint?.duration) && hint.duration > 0 && hint.duration < 86400)
          meta.duration = hint.duration;
        if (!temporary) {
          const formats = (info.formats || [info]).filter(
            f =>
              !f.has_drm &&
              ['http', 'https'].includes(f.protocol) &&
              f.ext === 'mp4' &&
              /^avc1/.test(f.vcodec || '') &&
              /^mp4a/.test(f.acodec || '') &&
              f.url &&
              !f.http_headers?.Cookie &&
              !f.http_headers?.Authorization
          );
          formats.sort((a, b) => Math.abs((a.height || 360) - 360) - Math.abs((b.height || 360) - 360));
          if (!formats.length) return { ...meta, needsProxy: true };
          return { ...meta, fps: Number(formats[0].fps) || meta.fps, url: valid(formats[0].url), mode: 'direct' };
        }
        // An unknown-length stream may be live. Do not start an unbounded download.
        if (!meta.duration && info.live_status !== 'not_live' && info.live_status !== 'was_live')
          throw Error(tr('Durata non disponibile: usa il link della pagina per verificare che sia un video on demand.'));
        const parent = cacheFolder(),
          cache = path.join(parent, 'preview-' + crypto.randomUUID());
        makeRoom(parent);
        fs.mkdirSync(cache, { recursive: true });
        try {
          report(job, 'download', 0, null, tr('Scaricamento sorgente per anteprima'));
          const out = await exec(
            job,
            { folder: cache, cache: parent },
            exe('yt-dlp'),
            [
              ...common(),
              '--no-playlist',
              '--newline',
              '--progress-template',
              'download:DL_PREVIEW:%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.eta)s|%(progress.fragment_index)s|%(progress.fragment_count)s',
              '--socket-timeout',
              '15',
              '--retries',
              '2',
              '--fragment-retries',
              '2',
              ...media.previewFormat(),
              '--merge-output-format',
              'mkv',
              '-P',
              cache,
              '-o',
              'preview.%(ext)s',
              '--print',
              'after_move:LORE_FILE:%(filepath)j',
              '--no-simulate',
              '--progress',
              '--',
              url
            ],
            true,
            0,
            line => {
              const p = media.parsePreviewDownloadLine(line, meta.duration);
              if (p)
                report(
                  job,
                  'download',
                  p.percent,
                  p.eta,
                  tr('Scaricamento della traccia corrente{0}', p.estimated ? ' ' + tr('(stima)') : '')
                );
              else if (/\[Merger\]|\[Fixup/i.test(line)) report(job, 'merge', null, null, tr('Unione delle tracce'));
            }
          );
          let src;
          for (const line of out.split(/\r?\n/))
            if (line.startsWith('LORE_FILE:'))
              try {
                const p = JSON.parse(line.slice(10));
                if (fs.statSync(p).isFile()) src = p;
              } catch {}
          if (!src) throw Error(tr('Nessuna anteprima utilizzabile ottenuta'));
          const made = await encode(job, src, 480);
          report(job, 'complete', 100, 0, tr('Anteprima pronta'));
          return remember(key, { ...meta, ...made, mode: 'proxy' });
        } finally {
          fs.rmSync(cache, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        }
      } catch (e) {
        if (job.stopped || isCancelled(e)) throw cancelError();
        throw Error(media.previewError(e));
      }
    });
  }
  // Only the request named by the renderer: a late click cannot stop the next.
  function cancel(token) {
    if (!current || current.token !== token) return false;
    stopJob(current);
    return true;
  }
  function stop() {
    stopJob(current);
  }
  function info() {
    return { bytes: storage.previewBytes(cacheRoot()), count: previews.size };
  }
  function clear(keepUrl) {
    let keep = '';
    try {
      keep = new URL(keepUrl).hostname;
    } catch {}
    for (const [id, file] of [...previews]) {
      if (id === keep) continue;
      try {
        fs.unlinkSync(file);
        previews.delete(id);
      } catch (e) {
        if (e.code === 'ENOENT') previews.delete(id);
      }
    }
    for (const [k, e] of index) if (!previews.has(e.id)) index.delete(k);
    if (!current) storage.removeOrphans(cacheRoot(), previews.values());
    return info();
  }
  return { local, online, cancel, stop, info, clear, busy: () => !!current };
}
module.exports = { createPreviewService, CANCELLED, KEEP };
