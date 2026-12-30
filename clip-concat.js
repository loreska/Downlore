'use strict';
const { tr } = require('./i18n');
// One file from several intervals. Every interval becomes a verified part in
// the private job folder; a stopped job continues from the parts already
// done. The parts are then joined, and the result is checked at every join.
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
const MAX = 100,
  OWNED = /^(?:cut|got|join)-[\w.-]+$/;
const VIDEO = {
  smart: ['-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p'],
  prores: ['-c:v', 'prores_ks', '-profile:v', '2', '-pix_fmt', 'yuv422p10le'],
  proxy: ['-c:v', 'prores_ks', '-profile:v', '0', '-pix_fmt', 'yuv422p10le'],
  dnx: ['-c:v', 'dnxhd', '-profile:v', 'dnxhr_hq', '-pix_fmt', 'yuv422p']
};
VIDEO.mp4 = [...VIDEO.smart, '-fps_mode', 'cfr'];
const AUDIO = {
  smart: ['-c:a', 'aac', '-ar', '48000'],
  mp4: ['-c:a', 'aac', '-ar', '48000'],
  wav: ['-c:a', 'pcm_s16le', '-ar', '48000'],
  mp3: ['-c:a', 'libmp3lame', '-q:a', '2']
};
const EXT = { smart: 'mp4', mp4: 'mp4', remux: 'mp4', prores: 'mov', proxy: 'mov', dnx: 'mov', wav: 'wav', mp3: 'mp3' };
// The default ignores gaps under 100 ms, and many joins would add them up.
const ALIGN = ['-af', 'aresample=async=1:min_hard_comp=0.001:first_pts=0'];
function validate(clips, limit = Infinity) {
  if (
    !Array.isArray(clips) ||
    clips.length < 2 ||
    clips.length > MAX ||
    clips.some(
      c => !Number.isFinite(c?.start) || !Number.isFinite(c?.end) || c.start < 0 || c.end <= c.start || c.end > limit + 0.1
    )
  )
    throw Error(tr('Elenco degli intervalli non valido'));
  return clips;
}
// What must be identical to join streams without encoding them again.
function signature(info) {
  const s = info.streams.filter(x => (x.codec_type === 'video' && !x.disposition?.attached_pic) || x.codec_type === 'audio');
  return JSON.stringify(
    s.map(x =>
      x.codec_type === 'video'
        ? [
            'v',
            x.codec_name,
            x.profile,
            x.width,
            x.height,
            x.pix_fmt,
            x.sample_aspect_ratio || '',
            x.field_order || '',
            x.color_space || '',
            x.color_transfer || '',
            x.extradata_hash || ''
          ]
        : ['a', x.codec_name, x.sample_rate, x.channels, x.channel_layout || '', x.extradata_hash || '']
    )
  );
}
function createConcat({ run, exe, cutting, check, phase, requireSpace = () => {} }) {
  async function probe(file, id) {
    return JSON.parse(
      await run(
        exe('ffprobe'),
        ['-v', 'error', '-show_data_hash', 'sha256', '-show_streams', '-show_format', '-of', 'json', file],
        id,
        true
      )
    );
  }
  const hidden = async (file, id) =>
    parseFloat(
      await run(
        exe('ffprobe'),
        [
          '-v',
          'error',
          '-select_streams',
          'v:0',
          '-show_entries',
          'packet=pts_time',
          '-read_intervals',
          '%+#1',
          '-of',
          'csv=p=0',
          file
        ],
        id,
        true
      )
    ) < -0.05;
  const length = info => Number(info.format?.duration);
  const has = info => ({
    video: info.streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic),
    audio: info.streams.filter(s => s.codec_type === 'audio')
  });
  // A part has its final name only when complete: a leftover never counts.
  async function part(j, stage, name, expected, tolerance, make) {
    const done = path.join(stage, name);
    if (fs.existsSync(done)) {
      try {
        const d = length(await probe(done, j.id));
        if (Math.abs(d - expected) <= tolerance) return done;
      } catch {
        check(j.id);
      }
      fs.unlinkSync(done);
    }
    const temp = path.join(stage, 'cut-' + crypto.randomUUID() + '.partial' + path.extname(name));
    try {
      await make(temp);
      check(j.id);
      const d = length(await probe(temp, j.id));
      if (!Number.isFinite(d) || Math.abs(d - expected) > tolerance)
        throw Error(
          tr(
            'Un intervallo non ha la durata attesa: {0} s invece di {1} s.',
            Number.isFinite(d) ? d.toFixed(2) : '?',
            expected.toFixed(2)
          )
        );
      fs.renameSync(temp, done);
      return done;
    } catch (e) {
      try {
        fs.unlinkSync(temp);
      } catch {}
      throw e;
    }
  }
  // sources: one entry per interval. offset is where the interval begins in
  // that file; whole means that the file holds the complete programme.
  async function build(j, r, sources, { keyframe }) {
    const stage = r.stage,
      fast = j.preset === 'remux',
      audioOnly = ['wav', 'mp3'].includes(j.preset),
      clips = j.clips,
      n = clips.length;
    if (!EXT[j.preset]) throw Error(tr('Per un file unico scegli un formato di esportazione.'));
    const infos = new Map();
    for (const s of new Set(sources.map(s => s.file))) infos.set(s, await probe(s, j.id));
    for (const s of sources) {
      const m = has(infos.get(s.file));
      if (!audioOnly && !m.video) throw Error(tr('Nessun video'));
      if (audioOnly && !m.audio.length) throw Error(tr('Nessuna traccia audio'));
    }
    if (sources[0].whole) validate(clips, length(infos.get(sources[0].file)));
    const total = clips.reduce((t, c) => t + c.end - c.start, 0);
    let before = 0;
    const progress = (seconds, share = 0.9) => phase(j.id, Math.min(99, ((before + seconds) / total) * 100 * share));
    const watch = line => {
      const m = /^out_time_us=(\d+)/.exec(line);
      if (m) progress(Number(m[1]) / 1e6);
    };
    // Remote intervals already cut by the engine join as they are when equal;
    // otherwise only the precise mode may encode them.
    const ready = !sources[0].whole,
      equal = ready && new Set(sources.map(s => signature(infos.get(s.file)))).size === 1,
      copyable =
        equal &&
        (fast ||
          (['smart'].includes(j.preset) &&
            has(infos.get(sources[0].file)).video.codec_name === 'h264' &&
            has(infos.get(sources[0].file)).video.pix_fmt === 'yuv420p'));
    if (ready && fast && !equal)
      throw Error(tr('Le parti hanno caratteristiche diverse e non si possono unire senza ricodifica. Scegli Taglio preciso.'));
    const parts = [],
      early = [];
    for (let i = 0; i < n; i++) {
      check(j.id);
      const c = clips[i],
        s = sources[i],
        duration = c.end - c.start,
        key = String(i + 1).padStart(3, '0');
      if (copyable) {
        // A fast piece from the network may carry pictures before IN that only its
        // own container knows to hide: joined, they would show up at the seam.
        if (fast && (await hidden(s.file, j.id)))
          throw Error(tr('Questo sito consegna parti che il taglio rapido non può unire in modo pulito. Scegli Taglio preciso.'));
        parts.push({ file: s.file, duration: length(infos.get(s.file)) });
        early.push(null);
        continue;
      }
      const info = infos.get(s.file),
        origin = Number(info.format.start_time) || 0,
        whole = fast || audioOnly ? duration : (cutting.frameLength(has(info).video, duration) ?? duration),
        clip = s.whole
          ? { start: c.start, end: Math.min(c.start + whole, Math.max(c.end, length(info))) }
          : { start: 0, end: Math.min(whole, length(info)) };
      const at = fast ? await keyframe(s.file, clip.start, origin, j.id) : null,
        { video } = has(info),
        cut = cutting.arguments(clip, fast, at, audioOnly ? null : video);
      const ext = fast ? '.mp4' : audioOnly ? '.wav' : '.mov',
        codecs = fast
          ? ['-c', 'copy']
          : audioOnly
            ? ['-vn', '-c:a', 'pcm_s16le', '-ar', '48000']
            : [...VIDEO[j.preset], ...cutting.rateOptions(video), '-c:a', 'pcm_s16le', '-ar', '48000'];
      const expected = cut.length;
      requireSpace(stage);
      const file = await part(j, stage, 'cut-' + key + ext, expected, fast ? 0.6 : 0.12, temp =>
        run(
          exe('ffmpeg'),
          [
            '-nostdin',
            '-v',
            'error',
            '-nostats',
            '-progress',
            'pipe:1',
            '-n',
            ...cut.before,
            '-i',
            s.file,
            ...cut.after,
            ...(audioOnly ? ['-map', '0:a:0'] : ['-map', '0:' + video.index, '-map', '0:a?']),
            ...codecs,
            temp
          ],
          j.id,
          true,
          0,
          watch
        )
      );
      parts.push({ file, duration: length(await probe(file, j.id)) });
      early.push(fast ? (at === null ? null : clip.start - at) : 0);
      before += duration;
      progress(0);
    }
    // Names are ours, never taken from titles: safe inside the list file.
    const list = path.join(stage, 'join-list.txt');
    fs.writeFileSync(
      list,
      'ffconcat version 1.0\n' +
        parts.map(p => "file '" + path.basename(p.file) + "'\nduration " + p.duration.toFixed(6) + '\n').join('')
    );
    const out = path.join(stage, 'conversion-' + crypto.randomUUID() + '.partial.' + EXT[j.preset]),
      expected = parts.reduce((t, p) => t + p.duration, 0);
    const final = fast
      ? ['-map', '0', '-c', 'copy']
      : audioOnly
        ? ['-map', '0:a:0', ...ALIGN, ...AUDIO[j.preset]]
        : ['-map', '0', '-c:v', 'copy', ...ALIGN, ...(AUDIO[j.preset] || ['-c:a', 'pcm_s16le', '-ar', '48000'])];
    try {
      requireSpace(stage);
      await run(
        exe('ffmpeg'),
        [
          '-nostdin',
          '-v',
          'error',
          '-nostats',
          '-progress',
          'pipe:1',
          '-n',
          '-f',
          'concat',
          '-i',
          list,
          ...final,
          ...(EXT[j.preset] === 'mp4' ? ['-movflags', '+faststart'] : []),
          out
        ],
        j.id,
        true,
        0,
        line => {
          const m = /^out_time_us=(\d+)/.exec(line);
          if (m) phase(j.id, Math.min(99, 90 + (Number(m[1]) / 1e6 / expected) * 8));
        }
      );
      check(j.id);
      const info = await probe(out, j.id),
        d = length(info),
        { video, audio } = has(info),
        tolerance = 0.15 + n * (fast ? 0.12 : 0.05);
      if (!Number.isFinite(d) || Math.abs(d - expected) > tolerance)
        throw Error(
          tr(
            'Il file unico non ha la durata attesa ({0} s invece di {1} s).',
            Number.isFinite(d) ? d.toFixed(2) : '?',
            expected.toFixed(2)
          )
        );
      if (!audioOnly && audio.length && Math.abs(Number(audio[0].duration) - Number(video.duration)) > tolerance)
        throw Error(tr('Nel file unico audio e video hanno durate diverse.'));
      // Decode around every join: a broken reference is an error here, not a
      // surprise in the editing room.
      let at = 0;
      for (const p of parts.slice(0, -1)) {
        at += p.duration;
        await run(
          exe('ffmpeg'),
          ['-nostdin', '-v', 'error', '-xerror', '-ss', Math.max(0, at - 1).toFixed(3), '-i', out, '-t', '2', '-f', 'null', '-'],
          j.id,
          true
        ).catch(e => {
          check(j.id);
          throw Error(
            tr('L’unione non è pulita al punto {0} s.{1}', at.toFixed(1), fast ? ' ' + tr('Scegli Taglio preciso.') : '')
          );
        });
      }
    } catch (e) {
      try {
        fs.unlinkSync(out);
      } catch {}
      throw e;
    }
    const label =
      String(j.title || 'montaggio')
        .replace(/[<>:\x22/\\|?*\x00-\x1f]/g, '_')
        .slice(0, 90)
        .trim() || 'montaggio';
    return {
      path: out,
      base: path.join(r.dir, label + '_' + j.preset + '.' + EXT[j.preset]),
      operation: fast ? 'remux' : 'transcode',
      early: early.every(Number.isFinite) ? early.reduce((a, b) => a + b, 0) : null,
      joined: n
    };
  }
  // Only names created here, and only regular files in the job folder.
  function clean(stage) {
    try {
      for (const n of fs.readdirSync(stage)) {
        const p = path.join(stage, n);
        if (OWNED.test(n) && fs.lstatSync(p).isFile()) fs.unlinkSync(p);
      }
    } catch {}
  }
  return { build, clean, probe };
}
module.exports = { createConcat, validate, signature, MAX };
