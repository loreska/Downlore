'use strict';
const { tr } = require('./i18n');
const fs = require('node:fs'),
  { Readable } = require('node:stream');
function byteRange(header, size) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  if (!m || (!m[1] && !m[2]) || size < 1) return false;
  let start, end;
  if (!m[1]) {
    const n = Number(m[2]);
    if (!Number.isSafeInteger(n) || n <= 0) return false;
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= size || end < start) return false;
  return { start, end };
}
function previewResponse(file, request) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    return new Response('Not found', { status: 404 });
  }
  if (!stat.isFile()) return new Response('Not found', { status: 404 });
  const size = stat.size,
    method = (request.method || 'GET').toUpperCase();
  if (!['GET', 'HEAD'].includes(method)) return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  const range = byteRange(request.headers.get('range'), size),
    headers = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (range === false)
    return new Response(null, {
      status: 416,
      headers: { ...headers, 'Content-Range': 'bytes */' + size, 'Content-Length': '0' }
    });
  const start = range?.start ?? 0,
    end = range?.end ?? size - 1,
    length = range ? end - start + 1 : size;
  headers['Content-Length'] = String(length);
  if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
  const body = method === 'HEAD' || length === 0 ? null : Readable.toWeb(fs.createReadStream(file, { start, end }));
  return new Response(body, { status: range ? 206 : 200, headers });
}
function availableHeights(info) {
  const formats = Array.isArray(info.formats) && info.formats.length ? info.formats : [info];
  return [
    ...new Set(formats.filter(f => !f.has_drm && f.vcodec !== 'none' && Number(f.height) > 0).map(f => Number(f.height)))
  ].sort((a, b) => a - b);
}
function downloadFormat(quality) {
  const q = ['2160', '1080', '720', '480'].includes(String(quality)) ? '[height<=' + quality + ']' : '';
  // Prefer resolution before codec. Never select an arbitrary lower AVC stream over higher HEVC/AV1.
  return ['-f', 'bv*' + q + '+ba/b' + q, '-S', 'res,fps', '--format-sort-force'];
}
// Strictly prefer a low rendition. Unknown resolution and a source above
// 480p are legitimate cases: take the smallest available and downscale locally.
function previewFormat() {
  return [
    '-f',
    'bv*[height<=480]+ba/b[height<=480]/bv[height<=480]/bv*[height<=?480]+ba/b[height<=?480]/bv[height<=?480]/bv*+ba/b/bv',
    '-S',
    'res:480,fps',
    '--format-sort-force'
  ];
}
function previewSourceHint(info) {
  const heights = availableHeights(info),
    low = heights.filter(h => h <= 480);
  return low.length
    ? { height: Math.max(...low), mayBeLarge: false }
    : heights.length
      ? { height: Math.min(...heights), mayBeLarge: true }
      : { height: null, mayBeLarge: true };
}
function previewError(error) {
  const msg = String(error?.message || error);
  if (/requested format is not available|no video formats|no formats found/i.test(msg))
    return tr(
      'Nessun formato video utilizzabile individuato. Prova il link della pagina, non il link tecnico del flusso. Il sito potrebbe non offrire una sorgente accessibile.'
    );
  if (/(?:HTTP Error|HTTP)\s*(?:401|403|410)\b/i.test(msg))
    return tr('Risorsa temporanea scaduta o accesso negato. Ricarica la pagina e usa il suo indirizzo originale.');
  if (/DRM|encrypted|cifrato/i.test(msg)) return tr('Contenuto protetto o cifrato: anteprima non disponibile.');
  // Do not display signed resource URLs or HMAC tokens in the UI.
  return msg
    .split(/\r?\n/)
    .filter(Boolean)
    .slice(-3)
    .join(' ')
    .replace(/https?:\/\/[^\s]+/gi, tr('[indirizzo risorsa]'))
    .replace(/(?:\*~)?hmac=[a-z0-9]+/gi, tr('[firma omessa]'))
    .slice(0, 600);
}
function pageMetadataFromInfo(info) {
  const duration = Number(info.duration) > 0 ? Number(info.duration) : null;
  if (info.has_drm === true || (info.formats?.length && info.formats.every(f => f.has_drm === true)))
    return { duration, protected: true };
  const formats = (info.formats?.length ? info.formats : [info]).filter(f => !f.has_drm);
  const video = formats
    .filter(f => f.vcodec !== 'none' && Number(f.height) > 0)
    .sort((a, b) => Number(b.height) - Number(a.height) || (Number(b.tbr) || 0) - (Number(a.tbr) || 0))[0];
  const audio =
    video?.acodec === 'none'
      ? formats
          .filter(f => f.vcodec === 'none' && f.acodec && f.acodec !== 'none')
          .sort((a, b) => (Number(b.abr) || 0) - (Number(a.abr) || 0))[0]
      : null;
  const sizeOf = f =>
    Number(f?.filesize) ||
    Number(f?.filesize_approx) ||
    (duration && Number(f?.tbr) > 0 ? Math.round((duration * Number(f.tbr) * 1000) / 8) : 0);
  const size = video ? sizeOf(video) + (audio ? sizeOf(audio) : 0) : null;
  return {
    duration,
    height: Number(video?.height) || null,
    size: size || null,
    sizeEstimated: Boolean(size),
    title: String(info.title || '').slice(0, 300),
    hasVideo: !!video,
    live: info.is_live === true
  };
}
function parsePreviewDownloadLine(line, duration = null) {
  const marker = /^\s*DL_PREVIEW:([^|]+)\|([^|]+)\|([^|]+)\|([^|]+)\|([^|]+)\|([^|]+)\s*$/.exec(line);
  if (marker) {
    const [, done, total, estimate, eta, fragment, fragments] = marker;
    const quantity = Number(total) > 0 ? Number(total) : Number(estimate) > 0 ? Number(estimate) : 0;
    let percentage =
      quantity && Number(done) >= 0
        ? (Number(done) / quantity) * 100
        : Number(fragments) > 0 && Number(fragment) >= 0
          ? (Number(fragment) / Number(fragments)) * 100
          : null;
    return {
      percent: Number.isFinite(percentage) ? Math.max(0, Math.min(100, percentage)) : null,
      eta: Number.isFinite(Number(eta)) && Number(eta) >= 0 ? Number(eta) : null,
      estimated: !(Number(total) > 0)
    };
  }
  const plain = /\[download\]\s+([\d.]+)%.*?(?:ETA\s+(\d+(?::\d+){1,2}))?\s*$/.exec(line);
  if (!plain) {
    const ff = line.match(/\btime=(\d{1,3}):(\d{2}):(\d{2}(?:\.\d+)?)/);
    if (!ff || !(duration > 0)) return null;
    const seconds = Number(ff[1]) * 3600 + Number(ff[2]) * 60 + Number(ff[3]),
      speed = Number(line.match(/\bspeed=\s*([\d.]+)x/)?.[1]);
    return {
      percent: Math.min(99, (seconds / duration) * 100),
      eta: speed > 0 ? Math.max(0, duration - seconds) / speed : null,
      estimated: true
    };
  }
  const clock = line.match(/ETA\s+(\d+(?::\d+){1,2})/);
  return {
    percent: Math.min(100, Number(plain[1])),
    eta: clock ? clock[1].split(':').reduce((n, v) => n * 60 + Number(v), 0) : null,
    estimated: true
  };
}
function previewConversionProgress(line, duration, elapsed) {
  const m = /^out_time_us=(\d+)$/.exec(line.trim());
  if (!m || !(duration > 0)) return null;
  const percent = Math.max(0, Math.min(99, (Number(m[1]) / 1e6 / duration) * 100));
  return {
    percent,
    eta: percent > 1 && elapsed > 0.5 ? Math.max(0, (elapsed * (100 - percent)) / percent) : null,
    estimated: true
  };
}
function targetHeight(heights, quality) {
  const cap = Number(quality) || Infinity;
  return Math.max(0, ...(heights || []).filter(h => Number(h) <= cap));
}
module.exports = {
  byteRange,
  previewResponse,
  availableHeights,
  downloadFormat,
  targetHeight,
  previewFormat,
  previewSourceHint,
  previewError,
  pageMetadataFromInfo,
  parsePreviewDownloadLine,
  previewConversionProgress
};
