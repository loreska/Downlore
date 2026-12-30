'use strict';
let finder = { url: '', title: '', items: [], back: false, forward: false, loading: false, error: '' },
  finderChecking = '',
  finderRect = '',
  finderAnalysis = false,
  finderAuto = false,
  finderAutoTimer = null,
  addressEditing = false,
  addressDraft = false,
  addressPending = null,
  addressSequence = 0,
  addressSelect = false;
const finderProtected = () => window.ProtectionNotice.active(finder);
const finderStatus = s => ($('finderMessage').textContent = s);
function layoutFinder(force = false) {
  if ($('finderPage').hidden) endAddress();
  const internal = !$('recorderPage').hidden && !$('recBrowserPanel').hidden;
  const el = internal ? $('recBrowserViewport') : $('finderViewport');
  if ($('finderPage').hidden && !internal) {
    if (finderRect !== 'hidden' || force) {
      finderRect = 'hidden';
      api.finderBounds({ visible: false }).catch(e => finderStatus(e.message));
    }
    return;
  }
  const r = el.getBoundingClientRect(),
    x = Math.max(0, Math.ceil(r.left)),
    y = Math.max(0, Math.ceil(r.top)),
    right = Math.min(window.innerWidth, Math.floor(r.right)),
    bottom = Math.min(window.innerHeight, Math.floor(r.bottom));
  // Wait for layout before placing native view; no surface over other pages.
  const b = {
    kind: internal ? 'recorder' : 'finder',
    visible: right - x > 20 && bottom - y > 20,
    x,
    y,
    width: Math.max(0, right - x),
    height: Math.max(0, bottom - y)
  };
  const key = JSON.stringify(b);
  if (force || key !== finderRect) {
    finderRect = key;
    const pending = api.finderBounds(b).catch(e => finderStatus(e.message));
    scheduleAuto();
    return pending;
  }
  scheduleAuto();
}
function canAnalyzeFinder() {
  if (finder.protectedPage || finder.pageMetadata?.protected) {
    finderStatus(tr('Riproduzione protetta: analisi dei fotogrammi non disponibile.'));
    return false;
  }
  if (running || busy || !ready) {
    finderStatus(tr('Attendi la fine dell’elaborazione.'));
    return false;
  }
  return true;
}
function canUseFinder() {
  if (running || busy || !ready) {
    finderStatus(tr('Attendi la fine dell’elaborazione.'));
    return false;
  }
  return true;
}
function finderQueue(job) {
  add([job]);
  finderStatus(tr('Aggiunto alla coda.'));
}
function finderClip(job) {
  replaceId = null;
  return openOnline(job.url, false, null, job);
}
function finderUsePage(clip) {
  if (!canUseFinder() || !finder.url || finder.pageMetadata?.protected) return;
  const p = finder.items.find(i => i.pageCandidate),
    url = p?.url || finder.url;
  if (clip) {
    if ($('finderQuality').value) $('clipQuality').value = $('finderQuality').value;
    finderClip({ url, title: p?.title || finder.title, duration: p?.duration || finder.pageMetadata?.duration || null });
  } else
    finderQueue({
      url,
      title: p?.title || finder.title || url,
      source: new URL(url).hostname,
      ...($('finderQuality').value ? { overrides: { quality: $('finderQuality').value } } : {})
    });
}
async function finderSelect(id, clip) {
  if (!canUseFinder() || finderChecking || finder.pageMetadata?.protected) return;
  finderChecking = id;
  renderFinder();
  try {
    const original = finder.items.find(x => x.id === id);
    finderStatus(original?.manifest ? tr('Verifica manifest e ricerca sorgente master…') : tr('Preparazione risorsa…'));
    const job = await api.finderUse(id);
    if (finder.protectedPage || finder.pageMetadata?.protected || running || busy || !ready) {
      finderStatus(tr('Operazione sospesa.'));
      return;
    }
    if (clip) await finderClip(job);
    else finderQueue(job);
  } catch (e) {
    finderStatus(e.message);
  } finally {
    finderChecking = '';
    renderFinder();
  }
}
function formatBytes(n) {
  if (!n) return '—';
  return n >= 1024 * 1024 * 1024
    ? (n / 1024 / 1024 / 1024).toFixed(2) + ' GB'
    : n >= 1024 * 1024
      ? Math.round(n / 1024 / 1024) + ' MB'
      : Math.round(n / 1024) + ' KB';
}
function finderDuration(n) {
  if (!Number.isFinite(n) || n <= 0) return '—';
  let t = Math.round(n);
  return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map(x => String(x).padStart(2, '0')).join(':');
}
async function analyzeFinder(id, frame = false) {
  if (!canAnalyzeFinder() || finderAnalysis || finderChecking || finderAuto) return;
  finderAnalysis = true;
  finderStatus(frame ? tr('Estrazione del fotogramma…') : tr('Analisi metadati in corso…'));
  renderFinder();
  try {
    await api.finderAnalyze(id, frame || !id);
    finderStatus(tr('Analisi terminata. I dati non disponibili sono indicati con —.'));
  } catch (e) {
    finderStatus(e.message);
  } finally {
    finderAnalysis = false;
    renderFinder();
    scheduleAuto();
  }
}
function scheduleAuto() {
  if (
    finder.captureActive ||
    typeof setTimeout === 'undefined' ||
    !api.finderAnalyze ||
    finderAuto ||
    finderAnalysis ||
    finderChecking ||
    !$('finderAuto').checked ||
    $('finderPage').hidden ||
    running ||
    busy ||
    !ready ||
    finder.loading ||
    finder.error ||
    finder.protectedPage ||
    finder.pageMetadata?.protected
  )
    return;
  if (
    (!finder.url || finder.loading || finder.pageMetadata?.checked) &&
    !finder.items.some(i => !i.analyzed && !i.analyzing && !i.parentId && !i.adHint)
  )
    return;
  if (finderAutoTimer !== null) return;
  finderAutoTimer = setTimeout(async () => {
    finderAutoTimer = null;
    if (
      finder.captureActive ||
      !$('finderAuto').checked ||
      $('finderPage').hidden ||
      finderAuto ||
      finderAnalysis ||
      finderChecking ||
      running ||
      busy ||
      !ready ||
      finder.loading ||
      finder.error ||
      finder.protectedPage ||
      finder.pageMetadata?.protected
    )
      return;
    finderAuto = true;
    try {
      await api.finderAnalyze(null, true, true);
    } catch (e) {
      finderStatus(String(e.message).replace(/^Error invoking remote method '[^']+': Error: /, ''));
    } finally {
      finderAuto = false;
      renderFinder();
      scheduleAuto();
    }
  }, 450);
}
function displayTitle(item) {
  if (item.pageCandidate) return item.title || tr('Video nella pagina');
  if (item.adHint) return tr('Probabile pubblicità');
  if (item.category === 'main') return item.title || finder.title || tr('Possibile contenuto principale');
  if (item.category === 'short') return tr('Video breve');
  if (item.category === 'long') return tr('Video lungo');
  return 'Media ' + item.label + (item.height ? ' · ' + item.height + 'p' : '');
}
function renderFinder() {
  $('finderBack').disabled = !finder.back;
  $('finderForward').disabled = !finder.forward;
  $('finderReload').disabled = !finder.url;
  $('finderReload').textContent = finder.loading ? '■' : '↻';
  $('finderStateText').textContent = finder.loading
    ? tr('Caricamento…')
    : finder.protectedPage
      ? tr('Solo riproduzione')
      : finder.error
        ? 'Errore'
        : tr('Browser pronto');
  $('finderTitle').textContent = finder.title || tr('Browser');
  try {
    $('finderPageHost').textContent = finder.url ? new URL(finder.url).hostname : '';
  } catch {
    $('finderPageHost').textContent = '';
  }
  $('finderRecorder').disabled =
    !finder.captureActive &&
    (!finder.url || finder.loading || !!finder.error || !!finder.protectedPage || !!finder.pageMetadata?.protected);
  $('finderRecorder').title =
    finder.captureReason === 'protected' ? tr('Sorgente in sola riproduzione: acquisizione disabilitata.') : finder.error || '';
  $('finderRecorder').textContent = finder.captureActive ? tr('Torna al Recorder') : tr('Registra questa pagina');
  if (finder.captureActive) {
    $('finderPlaceholderTitle').textContent = tr('Browser in uso nel Recorder');
    $('finderPlaceholderText').textContent = tr('La pagina è visibile nel pannello del Recorder.');
    $('finderStateText').textContent = tr('Browser in uso nel Recorder');
    $('finderGo').disabled = $('finderBack').disabled = $('finderForward').disabled = $('finderReload').disabled = true;
  } else if (finder.rendering?.restarting) {
    $('finderPlaceholderTitle').textContent = tr('Riavvio del browser');
    $('finderPlaceholderText').textContent = tr('Attendi il rilascio del profilo WebView2.');
    $('finderStateText').textContent = tr('Cambio rendering in corso');
    $('finderGo').disabled = $('finderBack').disabled = $('finderForward').disabled = $('finderReload').disabled = true;
  } else if (finder.rendering?.mode === 'software' && finder.protectedPage) {
    $('finderPlaceholderTitle').textContent = tr('Riproduzione protetta');
    $('finderPlaceholderText').textContent = tr('Torna al rendering automatico nelle Impostazioni per la visione.');
    $('finderGo').disabled = false;
  } else {
    $('finderPlaceholderTitle').textContent = tr('Apri una pagina web');
    $('finderPlaceholderText').textContent = tr('Il browser è separato dal resto dell’applicazione.');
    $('finderGo').disabled = false;
  }
  const locked = finderProtected();
  $('finderProtected').hidden = !locked;
  if (locked) {
    $('finderProtectedTitle').textContent = ProtectionNotice.TITLE + '.';
    $('finderProtectedText').textContent = ProtectionNotice.TEXT;
    $('finderRecorder').disabled = !finder.captureActive;
    $('finderRecorder').title = ProtectionNotice.REASON;
  }
  const ads = finder.items.filter(i => i.adHint).length;
  const priority = i =>
    i.adHint ? 100 : i.category === 'main' ? 0 : i.category === 'long' ? 5 : i.manifest ? 10 : i.category === 'short' ? 30 : 20;
  const listItems = finder.items
    .filter(i => (!i.parentId || $('finderVariants').checked) && (!i.adHint || $('finderAds').checked))
    .sort(
      (a, b) =>
        priority(a) - priority(b) ||
        Number(!!b.master) - Number(!!a.master) ||
        Number(!!b.preferred) - Number(!!a.preferred) ||
        (b.height || 0) - (a.height || 0) ||
        (b.bandwidth || 0) - (a.bandwidth || 0) ||
        (b.duration || 0) - (a.duration || 0)
    );
  $('finderAdsCount').textContent = ads ? ' (' + ads + ')' : ' (0)';
  const pm = finder.pageMetadata || {};
  $('finderExternal').disabled = !finder.url || finder.captureActive;
  $('finderClearSession').disabled = !finder.url || finder.captureActive;
  $('finderMetadata').textContent = pm.protected
    ? finder.rendering?.mode === 'software'
      ? tr('DRM: torna al rendering automatico')
      : tr('DRM: solo riproduzione, acquisizione non disponibile')
    : pm.analyzing
      ? tr('Analisi del link della pagina…')
      : pm.duration
        ? [
            tr('Programma: {0}', finderDuration(pm.duration)),
            pm.height ? pm.height + 'p' : '',
            pm.size ? tr('Peso sorgente ≈ {0}', formatBytes(pm.size)) : ''
          ]
            .filter(Boolean)
            .join(' · ')
        : pm.activeDuration
          ? tr('Player corrente: {0} (potrebbe essere un preroll)', finderDuration(pm.activeDuration))
          : tr('Durata della pagina non disponibile');
  $('finderAutoStatus').textContent = pm.protected
    ? tr('Analisi sospesa: DRM')
    : finderAuto
      ? tr('Analisi automatica…')
      : $('finderAuto').checked
        ? tr('Analisi automatica attiva')
        : tr('Analisi automatica sospesa');
  $('finderCount').textContent =
    listItems.length === finder.items.length ? listItems.length : tr('{0} di {1}', listItems.length, finder.items.length);
  $('finderPageQueue').disabled =
    $('finderPageClip').disabled =
    $('finderQuality').disabled =
      !finder.url || locked || finder.captureActive;
  $('finderPageQueue').title = $('finderPageClip').title = $('finderAnalyze').title = locked ? ProtectionNotice.REASON : '';
  $('finderAnalyze').disabled =
    (!finder.items.length && (!finder.url || pm.checked)) ||
    finderAnalysis ||
    finderAuto ||
    Boolean(finderChecking) ||
    !!pm.protected ||
    finder.captureActive;
  if (!addressEditing && !addressDraft && document.activeElement !== $('finderUrl') && finder.url)
    $('finderUrl').value = finder.url;
  $('finderTitle').title = finder.title || '';
  $('recBrowserTitle').textContent = finder.title || tr('Browser integrato');
  $('recBrowserTitle').title = finder.title || tr('Browser integrato');
  $('finderEngine').textContent =
    (finder.engine || tr('Browser integrato')) + (finder.rendering?.mode === 'software' ? ' · ' + tr('software (test)') : '');
  if (finder.rendering && typeof renderBrowserRendering === 'function') renderBrowserRendering(finder.rendering);
  if (finder.error) finderStatus(finder.error);
  const list = $('finderList');
  list.replaceChildren();
  if (!listItems.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = locked
      ? finder.rendering?.mode === 'software'
        ? tr('Riproduzione protetta: torna al rendering automatico nelle Impostazioni per la visione.')
        : tr('I media di questa pagina sono protetti e non vengono elencati. Il player resta utilizzabile per la visione.')
      : ads
        ? tr('Sono state rilevate solo probabili pubblicità. Avvia il contenuto principale o mostra le pubblicità.')
        : tr('Nessuna risorsa rilevata. Avvia la riproduzione nella pagina.');
    list.append(empty);
    return;
  }
  for (const item of listItems) {
    const card = document.createElement('div');
    card.className = 'finder-item';
    const title = document.createElement('div');
    title.className = 'jobtitle';
    title.textContent = displayTitle(item);
    title.title = item.name || item.label;
    if (item.adHint) card.className += ' finder-ad';
    if (item.category === 'main') card.className += ' finder-main';
    const meta = document.createElement('small');
    meta.className = 'finder-meta';
    meta.textContent = [
      item.label,
      item.pageCandidate
        ? item.verified
          ? tr('Link verificato')
          : tr('Link pagina · da verificare')
        : item.master
          ? tr('Master · massima qualità')
          : item.preferred
            ? tr('Variante a risoluzione più alta')
            : item.parentId
              ? tr('Variante raggruppata')
              : item.manifest
                ? tr('Flusso singolo (qualità limitata se è una variante)')
                : tr('File video'),
      item.height ? item.height + 'p' : tr('Risoluzione —'),
      item.duration
        ? tr('Durata {0}', finderDuration(item.duration))
        : item.windowDuration
          ? tr('Finestra {0} (non durata totale)', finderDuration(item.windowDuration))
          : tr('Durata —'),
      tr('Peso {0}{1}', item.sizeEstimated ? '≈ ' : '', formatBytes(item.size))
    ]
      .filter(Boolean)
      .join(' · ');
    const indicator = document.createElement('small');
    indicator.className = 'finder-indicator';
    indicator.textContent = item.analyzing
      ? tr('Analisi in corso…')
      : item.pageCandidate
        ? item.verified
          ? tr('Video identificato dal motore')
          : tr('Il motore verificherà la pagina, non i singoli frammenti')
        : item.analysisError
          ? item.analysisError
          : item.adHint
            ? item.adHint
            : item.manifest
              ? item.checked
                ? tr('Manifest verificato{0}', item.variantCount ? ' · ' + tr('{0} varianti', item.variantCount) : '')
                : tr('Manifest da verificare')
              : tr('Risorsa video rilevata');
    const actions = document.createElement('div');
    actions.className = 'inline';
    const queue = button(tr('In coda'), () => finderSelect(item.id, false));
    const clip = button(tr('Ritaglia'), () => finderSelect(item.id, true));
    const analyze = button(
      item.pageCandidate ? tr('Verifica link') : item.frame ? tr('Aggiorna foto') : tr('Analizza / foto'),
      () => analyzeFinder(item.id, true)
    );
    queue.disabled = clip.disabled = Boolean(finderChecking) || finderAnalysis || !!pm.protected || finder.captureActive;
    analyze.disabled = queue.disabled || finderAuto;
    actions.append(queue, clip, analyze);
    card.append(title, meta, indicator, actions);
    const context = document.createElement('small');
    context.className = 'finder-context';
    context.textContent = item.pageCandidate
      ? tr('Pagina video · non è un file individuato nella rete')
      : item.category === 'main'
        ? tr('Durata compatibile con il programma (stima)')
        : item.adHint
          ? tr('Risorsa pubblicitaria probabile')
          : item.playerMatched
            ? tr('Associato al player')
            : tr('Identità del video da confermare');
    card.append(context);
    const technical = document.createElement('small');
    technical.className = 'finder-technical';
    technical.textContent = item.name + ' · ' + item.host;
    technical.title = item.name;
    card.append(technical);
    if (item.frame && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(item.frame)) {
      const img = document.createElement('img');
      img.className = 'finder-thumb';
      img.src = item.frame;
      img.alt = tr('Fotogramma del media');
      card.append(img);
    } else if (item.poster) {
      const img = document.createElement('img');
      img.className = 'finder-thumb';
      img.src = item.poster;
      img.alt = tr('Poster del player');
      card.append(img);
    }
    if (item.metadataNote) {
      const note = document.createElement('small');
      note.textContent = item.metadataNote;
      card.append(note);
    }
    if (item.analysisNote) {
      const note = document.createElement('small');
      note.textContent = item.analysisNote;
      card.append(note);
    }
    const highlight = document.createElement('small');
    highlight.className = 'finder-match';
    card.append(highlight);
    card.onmouseenter = async () => {
      if (!api.finderHover) return;
      card.classList?.add('finder-hover');
      try {
        const result = await api.finderHover(item.id);
        if (card.isConnected !== false)
          highlight.textContent = result?.matched
            ? tr('Player associato')
            : result?.likely
              ? tr('Possibile player associato')
              : tr('Player non identificato');
      } catch {}
    };
    card.onmouseleave = () => {
      card.classList?.remove('finder-hover');
      highlight.textContent = '';
      api.finderHover?.(null).catch(() => {});
    };
    list.append(card);
  }
}
$('finderAnalyze').onclick = () => analyzeFinder(null);
$('finderVariants').onchange = renderFinder;
$('finderAds').onchange = renderFinder;
$('finderAuto').onchange = () => {
  renderFinder();
  scheduleAuto();
};
async function finderNavigate(action, input) {
  endAddress();
  try {
    if (action === 'go') finderStatus('');
    await api.finderNav(action, input);
  } catch (e) {
    finderStatus(e.message);
  }
}
$('finderGo').onclick = () => {
  let value = $('finderUrl').value.trim();
  if (!value) return;
  if (!value.includes('://') && !/^(?:javascript|file|data|blob|about|chrome):/i.test(value)) value = 'https://' + value;
  try {
    value = valid(value);
  } catch (e) {
    finderStatus(tr('Inserisci un indirizzo HTTP o HTTPS valido.'));
    return;
  }
  addressDraft = false;
  endAddress();
  finderNavigate('go', value);
};
// Update the dock before requesting focus, especially immediately after
// leaving the Recorder. Keep the native hand-off active until the local
// input has acquired DOM focus; never permanently latch a failed request.
function startAddress(select = false) {
  if ($('finderPage').hidden) return Promise.resolve(false);
  if (select === true) addressSelect = true;
  if (addressPending) return addressPending;
  const token = ++addressSequence,
    input = $('finderUrl');
  addressEditing = true;
  let success = false;
  const current = () => token === addressSequence && !$('finderPage').hidden;
  addressPending = (async () => {
    try {
      await layoutFinder(true);
      if (!current()) return false;
      if ((await api.finderAddress?.(true)) === false) return false;
      if (!current()) return false;
      input.focus?.();
      // Allow Chromium to apply focus before reenabling the native host.
      await new Promise(resolve => requestAnimationFrame(resolve));
      if (!current()) return false;
      if ((await api.finderAddress?.('commit')) === false) return false;
      if (!current()) return false;
      input.focus?.();
      if (addressSelect) input.select?.();
      success = true;
      return true;
    } catch (e) {
      if (current()) finderStatus(e.message);
      return false;
    } finally {
      if (token === addressSequence) {
        addressPending = null;
        addressSelect = false;
        if (!success) {
          addressEditing = false;
          api.finderAddress?.(false)?.catch(() => {});
        }
      }
    }
  })();
  return addressPending;
}
function endAddress() {
  if (!addressEditing && !addressPending) return;
  ++addressSequence;
  addressEditing = false;
  addressPending = null;
  addressSelect = false;
  api.finderAddress?.(false)?.catch(() => {});
}
$('finderUrl').onpointerdown = () => startAddress();
$('finderUrl').onfocus = () => {
  if (!addressEditing) startAddress();
};
$('finderUrl').onblur = () => {
  if (!addressPending) endAddress();
};
document.addEventListener(
  'pointerdown',
  e => {
    if (e.target !== $('finderUrl')) endAddress();
  },
  true
);
// A click in the page takes the keys away from Downlore without any event
// here: drop the caret, so that only one of the two fields looks active.
api.finderPageFocus?.(() => {
  if ($('finderPage').hidden) return;
  endAddress();
  if (document.activeElement === $('finderUrl')) $('finderUrl').blur?.();
});
$('finderUrl').oninput = () => {
  addressDraft = true;
};
$('finderUrl').onkeydown = e => {
  if (e.key === 'Enter') $('finderGo').onclick();
  else if (e.key === 'Escape') {
    addressDraft = false;
    $('finderUrl').value = finder.url;
    endAddress();
    $('finderUrl').blur?.();
  }
};
window.addEventListener('keydown', e => {
  if (!$('finderPage').hidden && e.ctrlKey && String(e.key).toLowerCase() === 'l') {
    e.preventDefault();
    startAddress(true);
  }
});
$('finderBack').onclick = () => finderNavigate('back');
$('finderForward').onclick = () => finderNavigate('forward');
$('finderReload').onclick = () => finderNavigate(finder.loading ? 'stop' : 'reload');
$('finderClear').onclick = () => finderNavigate('clear');
if (api.viewerStatus) api.viewerStatus(finderStatus);
$('finderExternal').onclick = () => finderNavigate('external');
$('finderClearSession').onclick = () => {
  if (
    typeof confirm === 'function' &&
    confirm(tr('Cancellare cookie e dati di tutti i siti nel browser integrato? Dovrai ripetere i login.'))
  )
    finderNavigate('clear-session');
};
$('finderRecorder').onclick = () => {
  if (!$('finderRecorder').disabled) {
    endAddress();
    page('recorder');
    if (!finder.captureActive) window.recorderSelectBrowser?.(true);
  }
};
$('finderPageQueue').onclick = () => finderUsePage(false);
$('finderPageClip').onclick = () => finderUsePage(true);
api.finderState(s => {
  api.finderHover?.(null).catch(() => {});
  finder = { ...finder, ...s };
  renderFinder();
  window.recorderFinderChanged?.(finder);
  scheduleAuto();
});
if (typeof ResizeObserver !== 'undefined') {
  const ro = new ResizeObserver(() => layoutFinder());
  ro.observe($('finderViewport'));
  ro.observe($('finderTitle'));
  ro.observe($('recBrowserViewport'));
}
window.addEventListener('resize', () => layoutFinder());
window.addEventListener('scroll', () => layoutFinder(), { passive: true });
renderFinder();
