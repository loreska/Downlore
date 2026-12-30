'use strict';
// Local wall clock, single explicitly authorized session. No persistence,
// automatic acquisition of new sources or restart after sleep/exit.
(factory => {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else window.RecorderTimer = factory();
})(() => {
  const tr = typeof module === 'object' && module.exports ? require('./i18n').tr : globalThis.tr;
  const DAY = 24 * 60 * 60 * 1000,
    GRACE = 10000;
  function plan(value, minutes, now = Date.now()) {
    const m = String(minutes).trim(),
      duration = Number(m);
    if (!m || !Number.isInteger(duration) || duration < 1 || duration > 720)
      throw Error(tr('Indica una durata da 1 a 720 minuti.'));
    let startAt = now;
    if (value) {
      const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
      if (!parts) throw Error(tr('Data o ora di avvio non valida.'));
      const [, yy, mm, dd, hh, mi] = parts.map(Number),
        d = new Date(yy, mm - 1, dd, hh, mi);
      if (d.getFullYear() !== yy || d.getMonth() !== mm - 1 || d.getDate() !== dd || d.getHours() !== hh || d.getMinutes() !== mi)
        throw Error(tr('Data o ora di avvio non valida.'));
      startAt = d.getTime();
      if (startAt < now || startAt - now > DAY) throw Error(tr('Scegli un orario futuro entro le prossime 24 ore.'));
    }
    return { startAt, durationMs: duration * 60000 };
  }
  function action(timer, now = Date.now(), mono = null) {
    if (!timer) return 'none';
    if (timer.phase === 'waiting') return now < timer.startAt ? 'wait' : now - timer.startAt > GRACE ? 'missed' : 'start';
    if (
      timer.phase === 'running' &&
      (Number.isFinite(timer.stopMono) && Number.isFinite(mono) ? mono >= timer.stopMono : now >= timer.stopAt)
    )
      return 'stop';
    return 'none';
  }
  return { plan, action, GRACE };
});
