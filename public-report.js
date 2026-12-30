'use strict';
(factory => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else window.PublicReport = factory();
})(() => {
  const tr = typeof module === 'object' && module.exports ? require('./i18n').tr : globalThis.tr;
  function safeUrl(value) {
    try {
      const u = new URL(String(value));
      if (!['http:', 'https:'].includes(u.protocol)) return String(value);
      const v = u.searchParams.get('v'),
        host = u.hostname.toLowerCase();
      u.username = '';
      u.password = '';
      u.search = '';
      u.hash = '';
      if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host) && /^[A-Za-z0-9_-]{11}$/.test(v || ''))
        u.searchParams.set('v', v);
      return u.href;
    } catch {
      return String(value);
    }
  }
  function redact(value) {
    return String(value ?? '')
      .replace(/https?:\/\/[^\s<>"']+/gi, x => safeUrl(x))
      .replace(/^\s*(authorization|cookie|set-cookie|proxy-authorization)\s*:[^\r\n]*/gim, '$1: ' + tr('[omesso]'));
  }
  function csvCell(value) {
    let text = redact(value);
    if (/^[\t\r\n]|^\s*[=+\-@]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }
  return { safeUrl, redact, csvCell };
});
