'use strict';
const { tr } = require('./i18n');
// Match only the app-owned window returned by the browser host. Never fall
// back to a similarly named window or to a monitor.
// Also written in viewer/FinderWindow.cs: the same in every language.
const ID = 'internal-browser';
const TITLE = 'Downlore — Browser Live';
function matchWindow(sources, hwnd) {
  if (typeof hwnd !== 'string' || !/^\d{1,20}$/.test(hwnd) || BigInt(hwnd) <= 0n) return null;
  return (
    sources.find(s => {
      const m = /^window:(\d+):[01]$/.exec(s.id);
      return m && BigInt(m[1]) === BigInt(hwnd) && s.name === TITLE;
    }) || null
  );
}
function isOwnWindow(s) {
  return s.id === ID || /^downlore(?:$|\s*[—–-])/i.test(String(s.name).trim()) || /^lore download$/i.test(String(s.name).trim());
}
function matchOwnWindow(sources, hwnd) {
  if (typeof hwnd !== 'string' || !/^\d{1,20}$/.test(hwnd) || BigInt(hwnd) <= 0n) return null;
  return (
    sources.find(s => {
      const m = /^window:(\d+):1$/.exec(s.id);
      return m && BigInt(m[1]) === BigInt(hwnd);
    }) || null
  );
}
async function findWindow(
  desktopCapturer,
  hwnd,
  valid,
  delay = ms => new Promise(r => setTimeout(r, ms)),
  matcher = matchWindow
) {
  for (let i = 0; i < 12; i++) {
    if (!valid()) throw Error(tr('Il browser non è più disponibile per la cattura.'));
    const list = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: 0, height: 0 },
      fetchWindowIcons: false
    });
    if (!valid()) throw Error(tr('Il browser non è più disponibile per la cattura.'));
    const source = matcher(list, hwnd);
    if (source) return source;
    await delay(200);
  }
  throw Error(tr('Windows non ha reso disponibile la finestra del browser integrato. Chiudi l’anteprima e riprova.'));
}
module.exports = { ID, TITLE, matchWindow, matchOwnWindow, isOwnWindow, findWindow };
