'use strict';
// Interval list of the Clip Editor: pure data, integer milliseconds, no DOM.
// Seconds appear only at the border with the 0.8 queue contract
// clip:{start,end}, whose meaning is unchanged.
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else window.ClipModel = factory();
})(() => {
  const tr = typeof module === 'object' && module.exports ? require('./i18n').tr : globalThis.tr;
  const MAX = 100,
    LABEL = 40;
  const ms = seconds => Math.round(seconds * 1000);
  function range(start, end, duration) {
    if (![start, end, duration].every(v => typeof v === 'number' && Number.isFinite(v)))
      throw Error(tr('Intervallo non valido: durata o timecode non disponibili.'));
    const limit = Math.floor(duration * 1000),
      inMs = ms(start),
      outMs = Math.min(ms(end), limit);
    if (limit <= 0 || inMs < 0 || ms(end) > limit + 1) throw Error(tr('Intervallo fuori dal video.'));
    if (outMs <= inMs) throw Error(tr('OUT deve seguire IN.'));
    return { inMs, outMs };
  }
  const text = v =>
    String(v ?? '')
      .replace(/[\x00-\x1f]/g, ' ')
      .trim()
      .slice(0, LABEL);
  function add(list, id, start, end, duration) {
    if (list.length >= MAX) throw Error(tr('Puoi preparare al massimo {0} intervalli alla volta.', MAX));
    const r = range(start, end, duration);
    if (list.some(s => s.inMs === r.inMs && s.outMs === r.outMs)) throw Error(tr('Questo intervallo è già in elenco.'));
    // n is only the color, and stays with the interval. The number shown to the
    // person is its place in the list. A new one takes the first free color.
    let n = 1;
    while (list.some(s => s.n === n)) n++;
    return [...list, { id, ...r, label: '', n }];
  }
  function update(list, id, start, end, duration) {
    const r = range(start, end, duration);
    return list.map(s => (s.id === id ? { ...s, ...r } : s));
  }
  const rename = (list, id, label) => list.map(s => (s.id === id ? { ...s, label: text(label) } : s));
  const remove = (list, id) => list.filter(s => s.id !== id);
  function move(list, id, step) {
    const from = list.findIndex(s => s.id === id),
      to = from + step;
    if (from < 0 || to < 0 || to >= list.length) return list;
    const next = [...list];
    [next[from], next[to]] = [next[to], next[from]];
    return next;
  }
  // index: position in the resulting list.
  function moveTo(list, id, index) {
    const from = list.findIndex(s => s.id === id),
      to = Math.max(0, Math.min(list.length - 1, index));
    if (from < 0 || !Number.isInteger(index) || from === to) return list;
    const next = [...list],
      [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    return next;
  }
  // Overlaps are intentional and counted twice, as in the exported files.
  const total = list => list.reduce((sum, s) => sum + s.outMs - s.inMs, 0);
  // The number stays inside the 70 characters kept by the exporter, so two
  // intervals never lose what distinguishes them.
  function title(base, index, label) {
    const head = (String(base || '').trim() || tr('Estratto')).slice(0, label ? 32 : 56).trim(),
      tail = text(label).slice(0, 28);
    return head + ' - ' + String(index + 1).padStart(2, '0') + (tail ? ' - ' + tail : '');
  }
  const jobs = (list, base) =>
    list.map((s, i) => ({ title: title(base, i, s.label), clip: { start: s.inMs / 1000, end: s.outMs / 1000 } }));
  return { MAX, range, add, update, rename, remove, move, moveTo, total, title, jobs };
});
