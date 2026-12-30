'use strict';
// Rules for cutting an interval: what each mode does, what is measured, and
// how it is told. A difference is stated only when it was measured.
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else window.ClipCut = factory();
})(() => {
  const { tr, decimal } = typeof module === 'object' && module.exports ? require('./i18n') : I18n;
  const FULL_NEEDED = 'DOWNLORE_FULL_NEEDED:',
    PREROLL = 10;
  // IN and OUT are edges of frames, stored with rounding: 3,337 s for a frame
  // at 3,33667 s. Reading 2 ms earlier keeps the first frame and leaves out the
  // one that begins at OUT. It is well below the length of a frame.
  const GUARD = 0.002,
    guarded = t => Math.max(0, t - GUARD);
  const mode = preset => (preset === 'remux' ? 'fast' : 'precise');
  const number = v => typeof v === 'number' && Number.isFinite(v);
  // Fast: the file really begins at the keyframe, with no hidden pictures
  // before IN that only some players skip. Precise: jump close, then decode up
  // to the exact point, instead of decoding a long source from its beginning.
  // At a constant rate the length is a whole number of frames: sound included,
  // with the real sound of the last one. FFmpeg counts -t from the first
  // picture, so the frame that begins exactly at the end needs a margin too.
  // WebM recordings carry no rate, only a clock of milliseconds that reads as
  // 1000 pictures per second. Encoding must not take it literally.
  function steadyRate(video) {
    const [a, b] = String(video?.r_frame_rate || '')
      .split('/')
      .map(Number);
    return a / b > 120 ? 30 : null;
  }
  const rateOptions = video => (steadyRate(video) ? ['-r', String(steadyRate(video))] : []);
  function frameLength(video, seconds) {
    const rate = v => {
        const [a, b] = String(v || '')
          .split('/')
          .map(Number);
        return a / b;
      },
      fps = rate(video?.avg_frame_rate);
    return Number.isFinite(fps) && fps >= 1 && fps <= 240 && Math.abs(fps - rate(video.r_frame_rate)) < 0.001
      ? Math.max(1, Math.ceil(seconds * fps - 0.1)) / fps
      : null;
  }
  function arguments_(clip, fast, keyframe = null, video = null) {
    const length = clip.end - clip.start;
    if (fast && number(keyframe))
      return {
        before: ['-ss', keyframe.toFixed(6)],
        after: ['-t', (clip.end - keyframe).toFixed(6)],
        length: clip.end - keyframe
      };
    if (fast) return { before: ['-ss', String(clip.start)], after: ['-t', String(length)], length };
    const whole = video ? frameLength(video, length) : null,
      from = guarded(clip.start),
      jump = Math.max(0, from - PREROLL);
    return {
      before: jump ? ['-ss', jump.toFixed(6)] : [],
      after: [
        '-ss',
        (from - jump).toFixed(6),
        '-t',
        (video ? (whole === null ? Math.max(0.001, length - GUARD) : whole - 0.0001) : length).toFixed(6)
      ],
      length: whole ?? length
    };
  }
  // First keyframe reached by seeking to IN. Times in the container may not
  // start at zero, while -ss counts from the beginning of the file.
  const probeArguments = (src, start, origin = 0) => [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-skip_frame',
    'nokey',
    '-show_entries',
    'frame=pts_time',
    '-read_intervals',
    (start + GUARD + origin).toFixed(6) + '%+#1',
    '-of',
    'csv=p=0',
    src
  ];
  function parseKeyframe(text, start, origin = 0) {
    const value =
      parseFloat(
        String(text)
          .trim()
          .split(/[\r\n,]/)[0]
      ) - origin;
    return Number.isFinite(value) && value >= -0.001 && value <= start + GUARD + 0.001
      ? Math.min(start, Math.max(0, value))
      : null;
  }
  // Did the engine deliver the whole programme instead of the interval?
  function isFull(duration, clip, sourceDuration) {
    if (!number(duration) || !number(sourceDuration) || sourceDuration <= 0) return false;
    return Math.abs(duration - sourceDuration) <= Math.max(2, sourceDuration * 0.02) && duration > clip.end - clip.start + 20;
  }
  // Less than what was asked. Near the end of the programme the declared
  // duration may exceed the pictures by a moment.
  function isShort(duration, clip, sourceDuration) {
    if (!number(duration)) return true;
    const atEnd = number(sourceDuration) && clip.end > sourceDuration - 1.5;
    return duration < clip.end - clip.start - (atEnd ? 1.5 : 0.5);
  }
  // Only failures of the partial transfer itself. Access, protection, missing
  // content, disk and network problems would affect the full video as well.
  function sectionFailure(error) {
    const text = String(error?.message || error),
      at = text.lastIndexOf('ERROR:'),
      tail = at < 0 ? text : text.slice(at);
    if (
      /\bDRM\b|encrypted|private video|sign in|log ?in|not available|unavailable|unsupported url|removed|no space|disk full|ENOSPC|EACCES|permission denied|annullato|failed to resolve|timed? ?out|connection (?:reset|refused|aborted)|network/i.test(
        tail
      )
    )
      return false;
    return /ffmpeg exited with code|ffmpeg (?:error|failed)|conversion failed|(?:section|partial|range)[^\n]{0,60}(?:not supported|unsupported)|(?:not supported|unsupported|does not support)[^\n]{0,60}(?:section|partial|range)/i.test(
      tail
    );
  }
  function assess({ clip, preset, outputDuration, keyframe = null, local = false, full = false }) {
    const requested = clip.end - clip.start,
      m = mode(preset),
      actual = number(outputDuration) ? outputDuration : null;
    return {
      mode: m,
      requested,
      actual,
      delta: actual === null ? null : actual - requested,
      early: local || full ? (m === 'precise' ? 0 : number(keyframe) ? clip.start - keyframe : null) : null,
      origin: local ? 'local' : full ? 'full' : 'remote'
    };
  }
  // One file from many intervals: totals, in the order of the list.
  function assessAll({ clips, preset, outputDuration, early = null, origin }) {
    const requested = clips.reduce((t, c) => t + c.end - c.start, 0),
      actual = number(outputDuration) ? outputDuration : null;
    return {
      mode: mode(preset),
      joined: clips.length,
      requested,
      actual,
      delta: actual === null ? null : actual - requested,
      early: number(early) ? early : null,
      origin
    };
  }
  const seconds = v => decimal(v.toFixed(3)) + ' s',
    signed = v => (v < 0 ? '−' : '+') + seconds(Math.abs(v));
  function lines(cut) {
    if (!cut || !number(cut.requested)) return [];
    const out = [
      ...(cut.joined ? [tr('File unico da {0} intervalli, nell’ordine dell’elenco. Unioni verificate.', cut.joined)] : []),
      tr('Taglio: {0}', cut.mode === 'fast' ? tr('rapido, senza ricodifica') : tr('preciso, con ricodifica quando serve'))
    ];
    out.push(
      tr(
        'Durata richiesta: {0}{1}',
        seconds(cut.requested),
        number(cut.actual)
          ? ' · ' + tr('ottenuta: {0} ({1})', seconds(cut.actual), signed(cut.delta))
          : ' · ' + tr('durata ottenuta non verificabile')
      )
    );
    if (cut.joined) {
      if (cut.mode === 'fast')
        out.push(
          number(cut.early)
            ? tr('Ogni intervallo parte dal fotogramma chiave precedente: in totale {0} in più.', seconds(cut.early))
            : tr('Ogni intervallo può partire prima di IN: scarto non verificabile singolarmente.')
        );
    } else if (number(cut.early))
      out.push(
        cut.early > 0.0005
          ? tr('Inizio: {0} prima di IN, al fotogramma chiave precedente.', seconds(cut.early))
          : tr('Inizio: sul punto IN richiesto.')
      );
    else
      out.push(
        tr(
          'Inizio: scarto da IN non verificabile{0}',
          cut.origin === 'remote' ? tr(', il taglio è avvenuto durante lo scaricamento.') : '.'
        )
      );
    if (cut.origin === 'full') out.push(tr('Il sito ha inviato il video completo: l’estratto è stato ricavato sul PC.'));
    return out;
  }
  const summary = cut =>
    cut && number(cut.actual)
      ? (cut.joined ? tr('File unico di') + ' ' : tr('Estratto di') + ' ') + seconds(cut.actual) + ' (' + signed(cut.delta) + ')'
      : '';
  const section = clip => '*' + guarded(clip.start).toFixed(3) + '-' + guarded(clip.end).toFixed(3);
  return {
    steadyRate,
    rateOptions,
    frameLength,
    FULL_NEEDED,
    GUARD,
    section,
    mode,
    arguments: arguments_,
    probeArguments,
    parseKeyframe,
    isFull,
    isShort,
    sectionFailure,
    assess,
    assessAll,
    lines,
    summary,
    seconds
  };
});
