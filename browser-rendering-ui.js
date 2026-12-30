'use strict';
let browserRenderingInfo = null,
  browserRenderingBusy = false,
  browserRenderingError = '';
function drawBrowserRendering() {
  const info = browserRenderingInfo,
    select = $('browserRenderingMode'),
    apply = $('browserRenderingApply');
  const waiting = browserRenderingBusy || !!info?.restarting;
  select.disabled = !info?.supported || waiting;
  apply.disabled = select.disabled || select.value === info.mode;
  const status = !info
    ? tr('Verifica disponibilità…')
    : !info.supported
      ? tr('Impostazione disponibile solo per il browser integrato WebView2 su Windows.')
      : waiting
        ? tr('Riavvio del browser e rilascio del profilo in corso…')
        : info.confirmedMode === info.mode
          ? tr(
              'Configurazione accettata da WebView2{0}. {1}',
              info.runtime ? ' (' + info.runtime + ')' : '',
              info.mode === 'software'
                ? tr('Modalità software sperimentale: percorso GPU effettivo non certificato.')
                : tr('Hardware se disponibile.')
            )
          : tr('Modalità salvata. Sarà applicata alla prossima apertura del browser.');
  $('browserRenderingStatus').textContent = browserRenderingError || status;
}
function renderBrowserRendering(info) {
  if (!info) return;
  const changed = browserRenderingInfo?.mode !== info.mode;
  browserRenderingInfo = info;
  if (changed || browserRenderingBusy) $('browserRenderingMode').value = info.mode;
  drawBrowserRendering();
}
$('browserRenderingMode').onchange = () => {
  browserRenderingError = '';
  drawBrowserRendering();
};
$('browserRenderingApply').onclick = async () => {
  if (browserRenderingBusy || $('browserRenderingApply').disabled || !browserRenderingInfo?.supported) return;
  if (running || busy) {
    browserRenderingError = tr('Attendi la fine dell’elaborazione.');
    drawBrowserRendering();
    return;
  }
  const next = $('browserRenderingMode').value;
  browserRenderingBusy = true;
  browserRenderingError = '';
  drawBrowserRendering();
  try {
    renderBrowserRendering(await api.finderRenderingSet(next));
  } catch (e) {
    browserRenderingError = String(e.message || e).replace(/^Error invoking remote method '[^']+': Error: /, '');
    try {
      renderBrowserRendering(await api.finderRenderingStatus());
    } catch {}
  } finally {
    browserRenderingBusy = false;
    drawBrowserRendering();
  }
};
if (api.finderRenderingStatus)
  api
    .finderRenderingStatus()
    .then(renderBrowserRendering)
    .catch(e => {
      browserRenderingError = e.message;
      drawBrowserRendering();
    });
