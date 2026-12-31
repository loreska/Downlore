'use strict';
// The line that announces a new version, and its choices in Settings.
(() => {
  const at = id => document.getElementById(id);
  function show(info) {
    at('appUpdate').hidden = !info.available;
    at('appUpdateText').textContent = info.available
      ? tr('È disponibile Downlore {0}. Tu hai la {1}.', info.available, info.version)
      : '';
    at('appUpdateAuto').checked = info.auto;
    return info;
  }
  const say = text => (at('appUpdateStatus').textContent = text);
  const run = (action, value) => api.appUpdate(action, value).then(show);
  const current = info => say(tr('Versione installata: {0}.', info.version));
  at('appUpdateOpen').onclick = () => run('open').catch(e => (at('status').textContent = e.message));
  at('appUpdateIgnore').onclick = () => run('ignore').catch(() => {});
  at('appUpdateAuto').onchange = e => run('auto', e.target.checked).catch(() => {});
  at('appUpdateCheck').onclick = async () => {
    at('appUpdateCheck').disabled = true;
    say(tr('Controllo in corso…'));
    try {
      const info = await run('check', true);
      say(
        info.available
          ? tr('È disponibile Downlore {0}. Tu hai la {1}.', info.available, info.version)
          : tr('Hai già l’ultima versione: {0}.', info.version)
      );
    } catch (e) {
      say(e.message.replace(/^.*?Error: /, ''));
    } finally {
      at('appUpdateCheck').disabled = false;
    }
  };
  // The page for donations, always the same address.
  for (const id of ['support', 'supportFoot'])
    at(id).onclick = () => api.support().catch(e => (at('status').textContent = e.message));
  run('info')
    .then(current)
    .catch(() => {});
  // Not while the program is starting; then for those who never close it.
  const quiet = () => run('check').catch(() => {});
  setTimeout(quiet, 6000);
  setInterval(quiet, 6 * 60 * 60 * 1000);
})();
