'use strict';
const { tr } = require('./i18n');
const { valid } = require('./sources');
const TYPES = { hls: 'HLS', dash: 'DASH', mp4: 'MP4', webm: 'WebM', mov: 'MOV', mkv: 'Matroska' };
function header(headers, name) {
  const pair = Object.entries(headers || {}).find(([key]) => key.toLowerCase() === name);
  return pair ? String(Array.isArray(pair[1]) ? pair[1][0] : pair[1]) : '';
}
function adHint(input) {
  let u;
  try {
    u = new URL(input);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase(),
    path = u.pathname.toLowerCase();
  if (
    /(^|\.)(doubleclick\.net|googlesyndication\.com|adnxs\.com|2mdn\.net|freewheel\.tv|fwmrm\.net|adform\.net|adservice\.google\.com)$/.test(
      host
    ) ||
    /(^|[.-])(adserver|adservice|ads|preroll|vast|vpaid)([.-]|$)/.test(host)
  )
    return tr('Dominio pubblicitario');
  if (
    /(?:^|\/)(?:ads?|advertisements?|adverts?|prerolls?|vast|vpaid|commercials?|spot-pubblicitari)(?:[\/._-]|$)/.test(path) ||
    /(?:^|[\/_.-])(?:preroll|midroll|postroll)(?:[\/_.-]|$)/.test(path) ||
    /([?&])(?:ad_type|adtag|adunit|vasturl)=/i.test(u.search)
  )
    return tr('Indizio pubblicitario nell’indirizzo');
  return null;
}
function classifyMedia(item, pageDuration = null) {
  if (item.adHint) return 'ad';
  if (item.duration > 0 && item.duration <= 60) return 'short';
  if (pageDuration > 90 && item.duration > 0 && Math.abs(item.duration - pageDuration) <= Math.max(3, pageDuration * 0.04))
    return 'main';
  if (item.duration >= 180) return 'long';
  return 'unknown';
}
function identifyMedia(d) {
  if (!d || !['GET', 'HEAD'].includes(d.method || 'GET') || (d.statusCode && ![200, 206].includes(d.statusCode))) return null;
  let url;
  try {
    url = valid(d.url);
  } catch {
    return null;
  }
  const u = new URL(url),
    p = u.pathname.toLowerCase(),
    mime = header(d.responseHeaders, 'content-type').split(';')[0].trim().toLowerCase();
  // Exclude audio, individual segments, obvious license/DRM paths and non-media payloads.
  if (
    /\.(m4s|cmfv|cmfa|ts|aac|mp3|m4a|vtt|srt|key|jpg|jpeg|png|gif|webp)$/.test(p) ||
    /(^|\/)(license|widevine|playready|fairplay|drm)([\/. _-]|$)/i.test(p) ||
    (/^audio\//.test(mime) && mime !== 'audio/mpegurl') ||
    /^(text\/html|application\/json|text\/javascript|application\/javascript)/.test(mime)
  )
    return null;
  let kind = '';
  if (p.endsWith('.m3u8') || ['application/vnd.apple.mpegurl', 'application/x-mpegurl', 'audio/mpegurl'].includes(mime))
    kind = 'hls';
  else if (p.endsWith('.mpd') || mime === 'application/dash+xml') kind = 'dash';
  else if (p.endsWith('.mp4') || mime === 'video/mp4') kind = 'mp4';
  else if (p.endsWith('.webm') || mime === 'video/webm') kind = 'webm';
  else if (p.endsWith('.mov') || mime === 'video/quicktime') kind = 'mov';
  else if (p.endsWith('.mkv') || mime === 'video/x-matroska') kind = 'mkv';
  if (!kind) return null;
  // Don't present initialization blobs or named segments as whole files.
  if (/(?:^|\/)(?:init(?:ialization)?|segment[-_]?\d+|chunk[-_]?\d+|frag[-_]?\d+)\./i.test(p)) return null;
  let name;
  try {
    name = decodeURIComponent(u.pathname.split('/').pop() || tr('Risorsa video'));
  } catch {
    name = tr('Risorsa video');
  }
  name = name.replace(/(?:\*~)?hmac=[a-z0-9]+/gi, tr('firma temporanea'));
  const range = header(d.responseHeaders, 'content-range'),
    size =
      Number(range.match(/\/(\d+)$/)?.[1] || (d.statusCode === 206 ? '' : header(d.responseHeaders, 'content-length'))) || null;
  return {
    url,
    kind,
    label: TYPES[kind],
    name: name.slice(0, 180),
    host: u.hostname,
    size: kind === 'hls' || kind === 'dash' ? null : size,
    manifest: kind === 'hls' || kind === 'dash',
    adHint: adHint(url)
  };
}
// Conservative manifest check: detect encryption indications, never fetch keys or licenses.
function parseManifest(kind, body, base) {
  if (typeof body !== 'string') throw Error(tr('Manifest non leggibile'));
  if (kind === 'dash') {
    if (!/<(?:\w+:)?MPD\b/i.test(body)) throw Error(tr('Manifest DASH non valido'));
    if (/<\s*(?:[\w.-]+:)?ContentProtection\b|\bcenc:|\bwidevine\b|\bplayready\b|\bfairplay\b|\bxlink:/i.test(body))
      throw Error(tr('Manifest DASH con protezioni o riferimenti non verificabili'));
    return [];
  }
  if (!/^\s*#EXTM3U\b/.test(body)) throw Error(tr('Manifest HLS non valido'));
  if (/^\s*#EXT-X-(?:SESSION-)?KEY\s*:(?!\s*METHOD=NONE(?:\s|,|$))/im.test(body))
    throw Error(tr('Manifest HLS cifrato: acquisizione non disponibile'));
  if (/#EXT-X-DEFINE|\{\$/.test(body)) throw Error(tr('Manifest HLS con variabili non verificabili'));
  let links = [],
    next = false,
    master = false;
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^#EXT-X-STREAM-INF:/i.test(line)) {
      next = true;
      master = true;
      continue;
    }
    if (/^#EXT-X-(?:MEDIA|I-FRAME-STREAM-INF):/i.test(line)) {
      master = true;
      const m = line.match(/(?:^|[:,])URI="([^"]+)"/i);
      if (m) links.push(valid(new URL(m[1], base).href));
      continue;
    }
    if (!line.startsWith('#') && next) {
      links.push(valid(new URL(line, base).href));
      next = false;
    }
  }
  if (next || (master && !links.length)) throw Error(tr('Manifest HLS incompleto'));
  return [...new Set(links)];
}
function hlsAttrs(line) {
  const attrs = {};
  for (const m of line.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/gi)) attrs[m[1].toUpperCase()] = m[2].replace(/^"|"$/g, '');
  return attrs;
}
function parseHlsDetails(body, base) {
  const variants = [];
  let pending = null,
    seconds = 0,
    bytes = 0,
    segments = 0,
    ranges = 0;
  for (const raw of body.split(/\r?\n/)) {
    const l = raw.trim();
    if (/^#EXT-X-STREAM-INF:/i.test(l)) {
      pending = hlsAttrs(l);
      continue;
    }
    if (/^#EXTINF:/i.test(l)) {
      const n = Number(l.split(':')[1].split(',')[0]);
      if (Number.isFinite(n) && n >= 0) {
        seconds += n;
        segments++;
      }
      continue;
    }
    if (/^#EXT-X-BYTERANGE:/i.test(l)) {
      const n = Number(l.split(':')[1].split('@')[0]);
      if (Number.isFinite(n) && n > 0) {
        bytes += n;
        ranges++;
      }
      continue;
    }
    if (pending && l && !l.startsWith('#')) {
      const [width, height] = (pending.RESOLUTION || '').split('x').map(Number);
      variants.push({
        url: valid(new URL(l, base).href),
        width: width || null,
        height: height || null,
        bandwidth: Number(pending['AVERAGE-BANDWIDTH'] || pending.BANDWIDTH) || null,
        average: Boolean(pending['AVERAGE-BANDWIDTH'])
      });
      pending = null;
    }
  }
  const duration = /#EXT-X-ENDLIST(?:\s|$)/i.test(body) && seconds > 0 ? seconds : null;
  const bitrateHint = Number(new URL(base).pathname.match(/(?:^|[\/_-])(?:b|bitrate[_-]?)(\d{4,9})(?:[_\.-]|$)/i)?.[1]) || null;
  return {
    duration,
    windowDuration: seconds || null,
    variants,
    bandwidth: bitrateHint,
    size:
      duration && ranges === segments && ranges > 0
        ? bytes
        : duration && bitrateHint
          ? Math.round((duration * bitrateHint) / 8)
          : null,
    sizeEstimated: Boolean(duration && bitrateHint && ranges !== segments),
    master: variants.length > 0
  };
}
function isoDuration(s) {
  const m = /^P(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec(s || '');
  if (!m) return null;
  return Number(m[1] || 0) * 86400 + Number(m[2] || 0) * 3600 + Number(m[3] || 0) * 60 + Number(m[4] || 0) || null;
}
function parseDashDetails(body) {
  const duration = isoDuration(body.match(/mediaPresentationDuration=["']([^"']+)["']/i)?.[1]),
    reps = [];
  for (const m of body.matchAll(/<(?:(?:\w+):)?Representation\b([^>]*)>/gi)) {
    let attr = {};
    for (const x of m[1].matchAll(/([\w:-]+)=["']([^"']+)["']/g)) attr[x[1].toLowerCase()] = x[2];
    if (Number(attr.height) > 0)
      reps.push({ height: Number(attr.height), width: Number(attr.width) || null, bandwidth: Number(attr.bandwidth) || null });
  }
  const best = reps.sort((a, b) => b.height - a.height || (b.bandwidth || 0) - (a.bandwidth || 0))[0] || {};
  return {
    duration,
    variants: [],
    master: reps.length > 1,
    height: best.height || null,
    width: best.width || null,
    bandwidth: best.bandwidth || null,
    size: duration && best.bandwidth ? Math.round((duration * best.bandwidth) / 8) : null,
    sizeEstimated: Boolean(duration && best.bandwidth)
  };
}
function rankVariants(a, b) {
  return (Number(b.height) || 0) - (Number(a.height) || 0) || (Number(b.bandwidth) || 0) - (Number(a.bandwidth) || 0);
}
function preferredVariant(variants) {
  return [...(variants || [])].sort(rankVariants)[0] || null;
}
async function inspectManifestMetadata(item, readText) {
  const root = await readText(item.url),
    base = root.url || item.url;
  parseManifest(item.kind, root.text, base);
  const top = item.kind === 'hls' ? parseHlsDetails(root.text, base) : parseDashDetails(root.text);
  if (!top.variants.length) return top;
  const sorted = [...top.variants].sort(rankVariants);
  const best = sorted[0];
  let sample = null,
    metadataNote = '';
  for (const v of sorted.filter(v => new URL(v.url).origin === new URL(item.url).origin).slice(0, 2)) {
    try {
      const child = await readText(v.url);
      parseManifest(item.kind, child.text, child.url || v.url);
      const d = parseHlsDetails(child.text, child.url || v.url);
      if (d.duration) {
        sample = d;
        break;
      }
    } catch (e) {
      metadataNote = tr('Alcune varianti non accessibili per i metadati');
    }
  }
  const duration = sample?.duration || null;
  // A duration read from a rendition is indicative of the parent, not a byte-accurate total.
  return {
    ...top,
    duration,
    height: best.height,
    width: best.width,
    bandwidth: best.bandwidth,
    size: duration && best.bandwidth ? Math.round((duration * best.bandwidth) / 8) : null,
    sizeEstimated: Boolean(duration && best.bandwidth),
    metadataNote: metadataNote || (!duration ? tr('Durata VOD non disponibile nel manifest') : '')
  };
}
async function inspectManifest(item, readText) {
  const seen = new Map(),
    pending = [item.url];
  while (pending.length) {
    const u = pending.shift();
    if (seen.has(u)) continue;
    if (seen.size >= 16) throw Error(tr('Troppe varianti: verifica non completata'));
    const { text, url } = await readText(u);
    const base = url || u;
    const children = parseManifest(item.kind, text, base);
    const detail = item.kind === 'hls' ? parseHlsDetails(text, base) : parseDashDetails(text);
    seen.set(u, detail);
    for (const child of children) {
      if (new URL(child).origin !== new URL(item.url).origin)
        throw Error(tr('Varianti su un altro dominio: usa il link della pagina'));
      if (!seen.has(child)) pending.push(child);
    }
    if (pending.length + seen.size > 32) throw Error(tr('Troppe varianti: verifica non completata'));
  }
  const top = seen.get(item.url);
  if (!top) throw Error(tr('Manifest non leggibile'));
  if (top.variants.length) {
    const variants = top.variants.map(v => {
      const d = seen.get(v.url) || {};
      const duration = d.duration || null;
      return {
        ...v,
        duration,
        size: duration && v.bandwidth ? Math.round((duration * v.bandwidth) / 8) : d.size || null,
        sizeEstimated: Boolean(duration && v.bandwidth) || d.sizeEstimated
      };
    });
    const best = preferredVariant(variants);
    return {
      ...top,
      ...(best
        ? {
            duration: best.duration,
            height: best.height,
            width: best.width,
            bandwidth: best.bandwidth,
            size: best.size,
            sizeEstimated: best.sizeEstimated
          }
        : {}),
      variants,
      checked: true
    };
  }
  return { ...top, checked: true };
}
async function checkManifest(item, readText) {
  await inspectManifest(item, readText);
  return true;
}
module.exports = {
  identifyMedia,
  parseManifest,
  checkManifest,
  inspectManifest,
  inspectManifestMetadata,
  parseHlsDetails,
  parseDashDetails,
  adHint,
  classifyMedia,
  rankVariants,
  preferredVariant
};
