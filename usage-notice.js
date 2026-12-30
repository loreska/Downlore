'use strict';
const { tr } = require('./i18n');
// A versioned, local acknowledgement, separate from job history and settings.
// It records only the displayed notice version, not URLs or activity.
const fs = require('node:fs'),
  path = require('node:path');
const VERSION = 1;
const message = () => tr('Utilizzo responsabile di Downlore');
const detail = () =>
  tr(
    'Downlore è uno strumento di acquisizione, conversione ed elaborazione di contenuti audiovisivi.\n\nUtilizza il programma esclusivamente per finalità consentite, nel rispetto del diritto d’autore, delle condizioni di utilizzo dei servizi e delle normative applicabili.\n\nLa presa visione non costituisce un’autorizzazione ad acquisire contenuti di terzi e non modifica i limiti relativi alle sorgenti protette.'
  );
function acknowledged(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'usage-notice.json'), 'utf8')).version === VERSION;
  } catch {
    return false;
  }
}
function saveAcknowledgement(root) {
  fs.mkdirSync(root, { recursive: true });
  const file = path.join(root, 'usage-notice.json'),
    temp = file + '.tmp';
  try {
    fs.writeFileSync(temp, JSON.stringify({ version: VERSION }), 'utf8');
    fs.renameSync(temp, file);
  } finally {
    try {
      fs.rmSync(temp, { force: true });
    } catch {}
  }
}
async function ensureUsageNotice({ dialog, root }) {
  if (acknowledged(root)) return true;
  const result = await dialog.showMessageBox({
    type: 'info',
    title: 'Downlore',
    message: message(),
    detail: detail(),
    buttons: [tr('Ho compreso'), tr('Esci')],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  });
  if (result.response !== 0) return false;
  try {
    saveAcknowledgement(root);
  } catch {
    await dialog.showMessageBox({
      type: 'warning',
      title: 'Downlore',
      message: tr('Impossibile memorizzare la presa visione.'),
      detail: tr('Potrai usare Downlore in questa sessione. Alla prossima apertura verrà mostrato di nuovo il disclaimer.'),
      buttons: ['OK']
    });
  }
  return true;
}
async function reviewUsageNotice(dialog, win) {
  await dialog.showMessageBox(win, {
    type: 'info',
    title: tr('Downlore — Informazioni'),
    message: message(),
    detail: detail(),
    buttons: [tr('Chiudi')],
    noLink: true
  });
}
module.exports = { VERSION, acknowledged, ensureUsageNotice, reviewUsageNotice };
