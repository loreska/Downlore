'use strict';
// Single source for the wording shown when a page uses DRM. This module only
// explains the restriction: detection and blocking stay in the main process.
(function (factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else window.ProtectionNotice = factory();
})(() => {
  const tr = typeof module === 'object' && module.exports ? require('./i18n').tr : globalThis.tr;
  const title = () => tr('Contenuto protetto da DRM');
  const text = () => tr('Puoi guardarlo, ma Downlore non può scaricarlo né registrarlo.');
  const reason = () => tr('Non disponibile: contenuto protetto da DRM.');
  function active(state) {
    return !!(state && (state.protectedPage || state.pageMetadata?.protected || state.captureReason === 'protected'));
  }
  // savedPath is known only once the file has really been closed.
  function recorderText({ stopped = false, saving = false, savedPath = '' } = {}) {
    if (!stopped) return text();
    if (saving) return tr('Registrazione fermata: è comparsa una protezione DRM. Salvataggio della parte precedente in corso…');
    return savedPath
      ? tr('Registrazione fermata: è comparsa una protezione DRM. La parte precedente è in {0}', savedPath)
      : tr(
          'Registrazione fermata: è comparsa una protezione DRM. Nessun file utilizzabile confermato: controlla la cartella di destinazione.'
        );
  }
  return {
    get TITLE() {
      return title();
    },
    get TEXT() {
      return text();
    },
    get REASON() {
      return reason();
    },
    active,
    recorderText
  };
});
