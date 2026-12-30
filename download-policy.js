'use strict';
// Shared queue settings, independent from the renderer and Electron.
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else window.DownloadPolicy = factory();
})(() => {
  const tr = typeof module === 'object' && module.exports ? require('./i18n').tr : globalThis.tr;
  const PRESETS = ['smart', 'remux', 'original', 'mp4', 'prores', 'proxy', 'dnx', 'wav', 'mp3'];
  const QUALITIES = ['best', '2160', '1080', '720', '480'];
  const PRIORITIES = ['high', 'normal', 'low'];
  const labels = {
    smart: tr('MP4 intelligente'),
    remux: tr('MP4 senza ricodifica'),
    original: tr('Originale'),
    mp4: 'MP4 H.264',
    prores: 'ProRes 422',
    proxy: 'ProRes Proxy',
    dnx: 'DNxHR HQ',
    wav: 'WAV',
    mp3: 'MP3'
  };
  function normalize(input) {
    const v = input && typeof input === 'object' ? input : {},
      out = {};
    if (PRESETS.includes(v.preset)) out.preset = v.preset;
    if (QUALITIES.includes(v.quality)) out.quality = v.quality;
    if (typeof v.subs === 'boolean') out.subs = v.subs;
    if (typeof v.dir === 'string' && v.dir.trim() && v.dir.length <= 4096) out.dir = v.dir;
    if (PRIORITIES.includes(v.priority) && v.priority !== 'normal') out.priority = v.priority;
    return out;
  }
  function resolve(config, j) {
    const o = normalize(j.overrides),
      preset = o.preset || j.clipPreset || config.preset,
      quality = o.quality || j.clipQuality || config.quality;
    return {
      ...config,
      dir: o.dir || config.dir,
      preset,
      quality,
      subs: o.subs ?? config.subs,
      expectedHeight: ((j.clip || j.clips) && quality === j.clipQuality) || quality === 'best' ? j.expectedHeight : undefined
    };
  }
  function ordered(jobs) {
    const rank = { high: 0, normal: 1, low: 2 };
    return [...jobs].sort(
      (a, b) => rank[normalize(a.overrides).priority || 'normal'] - rank[normalize(b.overrides).priority || 'normal']
    );
  }
  function countRetries(value) {
    const n = Number(value);
    return Number.isInteger(n) && n >= 0 && n <= 3 ? n : 2;
  }
  function networkWait(value) {
    const s = String(value ?? '');
    return ['0', '5', '30', '60', 'unlimited'].includes(s) ? s : '30';
  }
  function networkWaitMs(value) {
    const v = networkWait(value);
    return v === 'unlimited' ? Infinity : Number(v) * 60000;
  }
  return { PRESETS, QUALITIES, PRIORITIES, labels, normalize, resolve, ordered, countRetries, networkWait, networkWaitMs };
});
