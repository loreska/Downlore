'use strict';
const sourcesI18n = typeof module !== 'undefined' ? require('./i18n') : I18n;
function valid(url) {
  const u = new URL(url);
  if (!['http:', 'https:'].includes(u.protocol) || !u.hostname || u.username || u.password)
    throw Error(sourcesI18n.tr('URL HTTP/HTTPS non valido'));
  return u.href;
}
function extract(text) {
  return [
    ...new Set(
      (text.match(/https?:\/\/[^\s"<>]+/gi) || [])
        .map(s => s.replace(/[;,]+$/, ''))
        .flatMap(s => {
          try {
            return [valid(s)];
          } catch {
            return [];
          }
        })
    )
  ];
}
function entries(j, input) {
  const list = Array.isArray(j.entries) ? j.entries : [j];
  return list.filter(Boolean).flatMap(e => {
    if (Array.isArray(e.entries)) return entries(e, input);
    let url;
    for (const candidate of [e.webpage_url, e.original_url, e.url]) {
      try {
        url = valid(candidate);
        break;
      } catch {}
    }
    if (!url && /^(youtube|youtube:tab)$/i.test(e.ie_key || e.extractor_key || '') && /^[\w-]{11}$/.test(e.id || ''))
      url = 'https://www.youtube.com/watch?v=' + e.id;
    if (!url && list.length === 1 && !j.entries) url = valid(input);
    if (!url) return [];
    return [
      {
        url,
        title: e.title,
        duration: e.duration,
        thumbnail: e.thumbnail || e.thumbnails?.at(-1)?.url,
        source: e.extractor_key || e.ie_key || e.extractor || new URL(url).hostname
      }
    ];
  });
}
if (typeof module !== 'undefined') module.exports = { valid, extract, entries };
