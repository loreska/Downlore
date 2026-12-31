'use strict';
// The recorder uses only OS-granted sources, including the app-owned browser window.
(() => {
  const el = id => $(id),
    video = el('recVideo'),
    status = s => {
      el('recMessage').textContent = s;
      el('recQuickMessage').textContent = s;
      el('recQuickMessage').title = s;
    };
  let stream = null,
    media = null,
    recId = null,
    starting = false,
    finishing = false,
    finalizing = false,
    clock = 0,
    recordedDuration = 0,
    bytes = 0,
    result = null,
    folder = '',
    markStart = null,
    markEnd = null,
    interval = null,
    ctx = null,
    analyser = null,
    levels = null,
    seq = 0,
    writeChain = Promise.resolve(),
    pending = 0,
    writeError = '',
    blackCount = 0,
    previousFrames = 0,
    lastStats = 0,
    stalled = 0;
  const sources = el('recSource'),
    review = el('recReview'),
    screen = el('recScreen'),
    dockHandle = el('recDockResize'),
    dock = el('recDock');
  let audioTrack = false,
    displayStream = null,
    derivedCanvas = null,
    derivedListener = null,
    derivedTimer = null,
    derivedHold = null,
    derivedGeneration = 0,
    rawVideo = null,
    sourceList = [],
    preferInternal = false,
    sourceRevoked = false,
    refreshPromise = null,
    releasePromise = null,
    updatingFfmpeg = false;
  let bufferMode = false,
    bufferState = null,
    bufferPollBusy = false,
    lastBufferPoll = 0,
    reviewAt = null,
    reviewUrl = '',
    reviewSegment = null,
    reviewWantedTime = 0,
    reviewPlay = false,
    exportBusy = false,
    resultIsExtract = false,
    protectionStop = false,
    protectionSeen = false,
    pairs = [],
    pairOpen = false;
  let dockSize = 200,
    dockSession = null,
    dockBusy = false;
  try {
    const saved = Number(localStorage.getItem('downlore-recorder-dock'));
    if (saved >= 72 && saved <= 2000) dockSize = saved;
  } catch {}
  let guideEnabled = true,
    guidePossible = false,
    guideTimer = null,
    guideRunning = false,
    guideKey = 'null',
    guideLastAt = 0,
    guideClearedAt = -Infinity,
    guideUnavailable = false;
  let browserEdit = null,
    browserEditOpening = false,
    timer = null;
  const editStage = el('recBrowserEditStage'),
    editImage = el('recBrowserEditImage'),
    editFrame = el('recBrowserEditFrame');
  let crop = null,
    cropMode = false,
    cropDrag = null,
    cropTimer = null,
    cropVideoTrack = null,
    detecting = false,
    cropCandidates = [],
    cropEditDirty = false,
    playerRect = null;
  const fmt = t => timecode(t),
    whole = t => timecode(t).slice(0, 8),
    recording = () => media && media.state !== 'inactive';
  const elapsed = () => (clock ? (performance.now() - clock) / 1000 : 0);
  const timerWaiting = () => timer?.phase === 'waiting' || timer?.phase === 'arming';
  function sourceLive() {
    return (
      !!stream &&
      !sourceRevoked &&
      video.readyState >= 2 &&
      video.videoWidth > 0 &&
      stream.getVideoTracks().some(t => t.readyState === 'live')
    );
  }
  function cancelTimer(message) {
    if (!timer) return;
    timer = null;
    el('recTimerState').textContent = message;
    api.recorderTimer(false).catch(e => status(error(e)));
  }
  let clockFrame = null;
  function paintClock() {
    const text =
      timer?.phase === 'waiting'
        ? '−' + fmt(Math.max(0, (timer.startAt - Date.now()) / 1000))
        : fmt(clock ? elapsed() : recordedDuration);
    if (el('recClock').textContent !== text) el('recClock').textContent = text;
    if (el('recQuickClock').textContent !== text) el('recQuickClock').textContent = text;
    const short = text.slice(0, -4);
    if (el('recLiveClock').textContent !== short) el('recLiveClock').textContent = short;
    if (clockFrame === null && (clock || timer?.phase === 'waiting') && typeof requestAnimationFrame === 'function') {
      clockFrame = requestAnimationFrame(() => {
        clockFrame = null;
        paintClock();
      });
    }
  }
  function timerControls() {
    const waiting = timerWaiting();
    el('recTimerStart').disabled = el('recTimerMinutes').disabled = !!timer || !!media || starting || finishing;
    el('recTimerArm').disabled = timer ? timer.phase !== 'waiting' : el('recStart').disabled || !sourceLive();
    el('recTimerArm').textContent = waiting ? tr('Annulla programmazione') : timer ? tr('REC programmato') : tr('Programma REC');
    if (timer?.phase === 'waiting')
      el('recTimerState').textContent = tr(
        'Avvio tra {0} · durata {1} min',
        whole(Math.max(0, Math.ceil((timer.startAt - Date.now()) / 1000))),
        timer.durationMs / 60000
      );
    else if (timer?.phase === 'arming' || timer?.phase === 'starting')
      el('recTimerState').textContent = tr('Preparazione REC programmato…');
    else if (timer?.phase === 'running')
      el('recTimerState').textContent = tr(
        'Arresto tra {0}',
        whole(Math.max(0, Math.ceil((timer.stopMono - performance.now()) / 1000)))
      );
  }
  async function armTimer() {
    if (timer) {
      if (timer.phase === 'waiting') {
        cancelTimer(tr('Programmazione annullata.'));
        status(tr('Programmazione annullata.'));
        controls();
      }
      return;
    }
    if (el('recStart').disabled || !sourceLive()) return;
    try {
      const planned = {
        ...RecorderTimer.plan(el('recTimerStart').value, el('recTimerMinutes').value, Date.now()),
        phase: 'arming',
        source: stream,
        sourceId: sources.value
      };
      timer = planned;
      controls();
      await api.recorderTimer(true);
      if (timer !== planned) return;
      if (!sourceLive() || stream !== planned.source) {
        cancelTimer(tr('Programmazione annullata: sorgente non disponibile.'));
        controls();
        return;
      }
      planned.phase = 'waiting';
      status(tr('REC programmato. Lascia Downlore aperto e il PC attivo.'));
      timerTick();
      controls();
    } catch (e) {
      if (timer) cancelTimer(error(e));
      else el('recTimerState').textContent = error(e);
      status(error(e));
      controls();
    }
  }
  function timerTick() {
    const scheduled = timer;
    if (!scheduled) return;
    const action = RecorderTimer.action(scheduled, Date.now(), performance.now());
    if (action === 'missed') {
      cancelTimer(tr('Avvio mancato: il timer non partirà in ritardo.'));
      status(tr('Registrazione programmata non avviata: orario superato.'));
      return;
    }
    if (action === 'start') {
      if (!sourceLive() || stream !== scheduled.source || sources.value !== scheduled.sourceId || el('recorderPage').hidden) {
        cancelTimer(tr('Avvio annullato: sorgente non disponibile.'));
        status(tr('REC programmato annullato: sorgente non disponibile.'));
        return;
      }
      scheduled.phase = 'starting';
      controls();
      Promise.resolve(begin(false, scheduled))
        .then(() => {
          if (timer === scheduled && scheduled.phase !== 'running') {
            cancelTimer(tr('REC programmato non avviato. Controlla stato e ritaglio.'));
            controls();
          }
        })
        .catch(e => {
          if (timer === scheduled) {
            cancelTimer(error(e));
            status(error(e));
            controls();
          }
        });
    } else if (action === 'stop') {
      cancelTimer(tr('Durata raggiunta: arresto automatico.'));
      stop();
    }
  }
  const error = e => String(e?.message || e).replace(/^Error invoking remote method '[^']+': Error: /, '');
  const diagnostic = (event, data = {}) => {
    try {
      api.diagnosticEvent?.(event, data);
    } catch {}
  };
  const errorMeta = e => ({
    name: typeof e?.name === 'string' ? e.name : 'Error',
    code: typeof e?.code === 'string' ? e.code : 'unknown'
  });
  function rendererError(e) {
    const name =
      String(e?.filename || '')
        .split(/[\\/]/)
        .pop() || '';
    diagnostic('renderer-error', {
      ...errorMeta(e?.error),
      file: name,
      line: Number(e?.lineno) || 0,
      column: Number(e?.colno) || 0
    });
  }
  window.addEventListener?.('error', rendererError);
  window.addEventListener?.('unhandledrejection', e => diagnostic('renderer-rejection', errorMeta(e.reason)));
  async function diagnosticInfo() {
    try {
      const info = await api.diagnosticInfo?.();
      if (!info) return;
      if (!info.enabled) {
        el('recDiagnosticStatus').textContent = tr('Registro non disponibile');
        return;
      }
      const note = info.previousInterrupted ? tr('Rilevata una sessione precedente interrotta.') : tr('Registro locale attivo.');
      el('recDiagnosticStatus').textContent = note;
      el('diagInfo').textContent = tr('{0} Nessun fotogramma, link, titolo o credenziale viene scritto nel log.', note);
    } catch {}
  }
  async function openDiagnostics() {
    try {
      await api.diagnosticOpen?.();
    } catch (e) {
      status(error(e));
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = 32;
  canvas.height = 18;
  const pixels = canvas.getContext('2d', { willReadFrequently: true });
  function controls() {
    const lock =
      !!timer ||
      browserEditOpening ||
      !!browserEdit ||
      starting ||
      finishing ||
      Boolean(media) ||
      !!releasePromise ||
      !!refreshPromise ||
      updatingFfmpeg ||
      dockBusy;
    const isInternal = sources.value === 'internal-browser',
      entry = sourceList.find(s => s.id === sources.value);
    const showBrowser = isInternal && !!(entry?.available || entry?.hasPage) && !el('recorderPage').hidden;
    const isProtected = isInternal && (entry?.reason === 'protected' || protectionSeen);
    el('recProtected').hidden = !isProtected;
    if (isProtected) {
      el('recProtectedTitle').textContent = ProtectionNotice.TITLE + '.';
      el('recProtectedText').textContent = ProtectionNotice.recorderText({
        stopped: protectionStop,
        saving: finishing,
        savedPath: protectionStop ? result?.path || '' : ''
      });
    }
    for (const id of ['recQuickStart', 'recQuickBuffer', 'recStart', 'recStartBuffer'])
      el(id).title = isProtected ? ProtectionNotice.REASON : '';
    if (el('recBrowserPanel').hidden === showBrowser) {
      el('recBrowserPanel').hidden = !showBrowser;
      dockHandle.hidden = !showBrowser;
      el('recorderPage').classList.toggle('rec-integrated', showBrowser);
      if (typeof layoutFinder === 'function') layoutFinder(true);
    }
    el('recBrowserBack').disabled = lock;
    const dockLocked =
      !!timer ||
      browserEditOpening ||
      !!browserEdit ||
      starting ||
      finishing ||
      !!media ||
      detecting ||
      !!releasePromise ||
      !!refreshPromise ||
      updatingFfmpeg;
    dockHandle.setAttribute?.('aria-disabled', String(dockLocked && !dockSession));
    dockHandle.title =
      dockLocked && !dockSession
        ? tr('Ferma registrazione o buffer e attendi la fine delle operazioni.')
        : tr('Trascina per regolare l’altezza · doppio clic per ripristinare');

    el('recBackend').disabled = lock || !!stream;
    el('recUpdateFfmpeg').disabled = lock || !!stream;

    el('recSourceHint').textContent = isInternal
      ? stream
        ? tr('Il browser resta qui. Il Recorder acquisisce solo la sua area.')
        : entry?.available
          ? tr('Usa la pagina già aperta nel Media Finder. Il login rimane invariato.')
          : entry?.reason === 'protected'
            ? ProtectionNotice.TITLE + '. ' + ProtectionNotice.TEXT
            : tr('Apri il video nel Media Finder e attendi il caricamento.')
      : sources.value.startsWith('window:')
        ? tr(
            'Tieni questa finestra visibile. Se Downlore o un’altra finestra la copre del tutto, molti programmi smettono di disegnarla e il video diventa nero. Con uno schermo solo, affiancala a Downlore.'
          )
        : '';
    el('recFinder').hidden = !isInternal || !!stream || lock;
    el('recPreview').title =
      isInternal && !stream && !entry?.available
        ? entry?.reason === 'protected'
          ? ProtectionNotice.REASON
          : tr('Apri prima un video normalmente acquisibile nel Media Finder.')
        : '';
    for (const id of ['recSource', 'recRefresh', 'recAudio', 'recCursor'])
      el(id).disabled = lock || (!!stream && id !== 'recAudio' && id !== 'recCursor');
    el('recFormat').disabled = lock;
    el('recOther').disabled = lock || detecting;
    el('recPreview').disabled = lock || (!sources.value && !stream) || (isInternal && !stream && !entry?.available);
    el('recPreview').textContent = stream ? tr('Chiudi anteprima') : tr('Apri anteprima');
    el('recChooseFolder').disabled = lock || !!bufferState;
    const ready = !!stream || (isInternal && !!entry?.available && !isProtected);
    el('recStart').disabled =
      lock || (sourceRevoked && !!stream) || detecting || cropMode || cropEditDirty || !!bufferState || !ready;
    el('recStartBuffer').disabled =
      lock || (sourceRevoked && !!stream) || detecting || cropMode || cropEditDirty || !!bufferState || !ready;
    el('recBufferMinutes').disabled = lock || !!bufferState;
    el('recClearBuffer').hidden = !bufferState;
    el('recClearBuffer').disabled = !bufferState || bufferState.active || lock || exportBusy;
    el('recStop').disabled = (!recording() && timer?.phase !== 'waiting') || finishing;
    const canMark = (recording() && !bufferMode) || (!!bufferState && bufferState.end > bufferState.start);
    el('recMarkIn').disabled = !canMark;
    el('recMarkOut').disabled = !canMark;
    for (const id of [
      'recCropAuto',
      'recCropManual',
      'recCropReset',
      'recCropCandidates',
      'recCropRatio',
      'recCropX',
      'recCropY',
      'recCropW',
      'recCropH',
      'recCropApply'
    ])
      el(id).disabled = lock || !stream || detecting || reviewAt !== null;
    el('recCropAuto').disabled = lock || !ready || detecting || reviewAt !== null;
    el('recQuickReset').disabled = el('recCropReset').disabled;
    el('recQuickReset').classList.toggle('chosen', !!stream && !crop);
    el('recQuickCrop').classList.toggle('chosen', !!stream && !!playerRect);
    el('recOpen').disabled = !result?.path || lock;
    el('recOpenFolder').disabled = !result?.path;
    el('recIndicator').hidden = !media && !finishing;
    el('recIndicator').textContent = finishing ? tr('SALVATAGGIO') : bufferMode ? '● BUF' : '● REC';
    el('recBadge').textContent = finishing
      ? tr('SALVATAGGIO')
      : timerWaiting()
        ? tr('PROGRAMMATO')
        : media
          ? bufferMode
            ? '● BUFFER'
            : '● REC'
          : stream
            ? tr('ANTEPRIMA')
            : tr('PRONTO');
    el('recBadge').classList.toggle('rec-hot', !!media || finishing);
    el('recorderPage').setAttribute?.(
      'data-state',
      finishing ? 'saving' : media ? (bufferMode ? 'buffer' : 'rec') : stream ? 'preview' : 'ready'
    );
    paintClock();
    paintFile();
    el('recMarkerHelp').textContent =
      pairs.length && !bufferMode
        ? tr(
            '{0} Li ritrovi nel Clip Editor.',
            pairs.length === 1 ? tr('1 intervallo segnato.') : tr('{0} intervalli segnati.', pairs.length)
          )
        : tr('Mentre registri, I e O segnano il tempo corrente.');
    el('recQuickIn').textContent = markStart == null ? 'IN' : 'IN ' + whole(markStart);
    el('recQuickOut').textContent = markEnd == null ? 'OUT' : 'OUT ' + whole(markEnd);
    for (const id of ['recQuickIn', 'recMarkIn'])
      el(id).title = canMark
        ? tr('Segna l’inizio di una parte che ti interessa (I)')
        : tr('Disponibile durante la registrazione o con il buffer');
    for (const id of ['recQuickOut', 'recMarkOut'])
      el(id).title = canMark
        ? markStart == null
          ? tr('Prima segna IN')
          : tr('Segna la fine della parte iniziata con IN (O)')
        : tr('Disponibile durante la registrazione o con il buffer');
    paintPairs();
    el('recOpen').textContent = tr(
      'Apri nel Clip Editor{0}',
      pairs.length && !resultIsExtract && !media
        ? ' ' + tr('con {0}', pairs.length === 1 ? tr('1 intervallo') : tr('{0} intervalli', pairs.length))
        : ''
    );
    el('recInValue').textContent = markStart == null ? '—' : fmt(markStart);
    el('recOutValue').textContent = markEnd == null ? '—' : fmt(markEnd);
    el('recMarkLength').textContent = markStart != null && markEnd > markStart ? fmt(markEnd - markStart) : '—';
    renderBuffer();
    updateCropOutline();
    updateCropFields();
    for (const [quick, full] of [
      ['recQuickCrop', 'recCropAuto'],
      ['recQuickStart', 'recStart'],
      ['recQuickBuffer', 'recStartBuffer'],
      ['recQuickStop', 'recStop'],
      ['recQuickIn', 'recMarkIn'],
      ['recQuickOut', 'recMarkOut']
    ])
      el(quick).disabled = el(full).disabled;
    el('recScrollLeft').disabled = el('recScrollRight').disabled = lock || detecting;
    // With the browser open, the bar above it already has these choices.
    el('recCropAuto').hidden = el('recCropReset').hidden = isInternal;
    el('recCropManual').textContent = isInternal ? tr('Regola qui') : tr('Regola a mano');
    el('recCropGuide').hidden = !isInternal;
    {
      const b = el('recCropGuide');
      b.disabled = lock || detecting || !isInternal || !stream || reviewAt !== null;
      b.textContent = guideEnabled ? tr('Nascondi contorno') : tr('Mostra contorno');
      b.setAttribute?.('aria-pressed', String(guideEnabled));
      b.classList.toggle('guide-on', guideEnabled && !b.disabled);
      b.title = guideEnabled
        ? guideUnavailable
          ? tr('Contorno non disponibile in questa pagina.')
          : tr('Contorno attivo durante la preparazione; nascosto durante registrazione e buffer.')
        : tr('Mostra il contorno del ritaglio direttamente nel browser');
    }

    el('recQuickEdit').disabled =
      lock ||
      detecting ||
      !isInternal ||
      !api.finderCropEdit ||
      reviewAt !== null ||
      (!stream && !entry?.available) ||
      (!!stream && sourceRevoked);
    el('recQuickEdit').title = stream
      ? tr('Modifica il ritaglio su tutta la finestra del browser')
      : tr('Apri l’anteprima e modifica il ritaglio');
    el('recQuickEdit').classList.toggle('guide-on', !!browserEdit);
    el('recQuickEdit').setAttribute?.('aria-pressed', String(!!browserEdit));
    el('recQuickApply').disabled = el('recQuickCancel').disabled = browserEdit?.phase !== 'editing';
    el('recQuickApply').hidden = el('recQuickCancel').hidden = !browserEdit;
    el('recQuickEdit').hidden = !!browserEdit;
    if (browserEdit?.phase === 'editing') paintBrowserEdit();
    timerControls();
    const q = crop && RecorderCrop.pixelsRect(crop, video.videoWidth, video.videoHeight);
    el('recQuickResolution').textContent =
      stream && video.videoWidth
        ? q
          ? tr('{0} × {1} · ritaglio', q.w, q.h)
          : tr('{0} × {1} · sorgente', video.videoWidth, video.videoHeight)
        : '—';
  }
  // The bar under the picture follows the moment: where the file will go, the
  // file being written, the file that is ready. Its height never changes, since
  // the integrated browser is measured above it.
  const baseName = p =>
    String(p || '')
      .split(/[\\/]/)
      .filter(Boolean)
      .pop() || '';
  let freeBytes = null,
    spaceAt = -Infinity,
    livePath = '';
  async function refreshSpace(force = false) {
    if (!api.recorderSpace || (!force && performance.now() - spaceAt < 10000)) return;
    spaceAt = performance.now();
    try {
      const n = await api.recorderSpace();
      freeBytes = Number.isFinite(n) ? n : null;
    } catch {
      freeBytes = null;
    }
    paintFile();
  }
  // An MP4 is completed from the recording: for a moment both are on the disk.
  function spaceText() {
    if (freeBytes === null) return { text: '', low: false };
    const mp4 = el('recFormat').value !== 'webm',
      q = crop && RecorderCrop.pixelsRect(crop, video.videoWidth, video.videoHeight),
      w = q?.w || video.videoWidth || 1920,
      h = q?.h || video.videoHeight || 1080;
    const minutes = (freeBytes * 8) / (mp4 ? 2 * videoRate(w, h) : 8e6) / 60,
      low = minutes < 30;
    return {
      text: tr(
        'Spazio per circa {0}',
        minutes >= 120 ? tr('{0} ore', Math.floor(minutes / 60)) : tr('{0} minuti', Math.max(0, Math.floor(minutes)))
      ),
      low
    };
  }
  function paintFile() {
    const writing = !!media || finishing,
      ready = !!result?.path && !finishing && (!media || resultIsExtract),
      space = spaceText();
    el('recDest').hidden = writing;
    el('recLive').hidden = !writing;
    el('recDone').hidden = !ready;
    el('recSpace').hidden = ready || bufferMode;
    el('recSpace').textContent = space.text;
    el('recSpace').classList.toggle('rec-warning', space.low);
    el('recFolder').textContent = baseName(folder) || folder || tr('Non selezionata');
    el('recFolder').title = folder;
    el('recLiveName').textContent = finishing
      ? tr('Salvataggio…')
      : bufferMode
        ? tr('Buffer temporaneo, non ancora un file')
        : baseName(livePath);
    el('recSize').textContent = bufferMode && bufferState ? formatBytes(bufferState.bytes) : formatBytes(bytes || 0);
    if (ready) {
      el('recResult').textContent = baseName(result.path);
      el('recResult').title = result.path;
      el('recResultInfo').textContent = [
        !resultIsExtract && recordedDuration ? whole(recordedDuration) : '',
        !resultIsExtract && bytes ? formatBytes(bytes) : ''
      ]
        .filter(Boolean)
        .join(', ');
    }
  }
  const videoRate = (w, h) => Math.round(Math.max(8e6, Math.min(4e7, w * h * 30 * 0.16)));
  // One group of options at a time beside the browser; all of them, one under
  // the other, when a screen or a window is recorded.
  const TABS = ['area', 'audio', 'buffer', 'timer', 'more'];
  function showTab(name, focus = false) {
    if (!TABS.includes(name)) return;
    dock.dataset.tab = name;
    for (const t of TABS) {
      const b = el('recTab-' + t),
        on = t === name;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
      if (on && focus) b.focus?.();
    }
    if (name === 'timer') el('recTimer').open = true;
    if (name === 'more') el('recEngine').open = true;
  }
  // Sound and pointer belong to the open source: changing them opens it again
  // and keeps the chosen area.
  async function reopen() {
    if (!stream || media || starting || finishing) return;
    const keep = crop,
      player = playerRect;
    closeTracks();
    if (releasePromise) await releasePromise;
    await preview(true, { detect: false });
    if (stream && keep) {
      crop = keep;
      playerRect = player;
    }
    controls();
  }
  async function otherSource() {
    if (el('recOther').disabled) return;
    if (stream) closeTracks();
    if (releasePromise) await releasePromise;
    await refresh();
    const next = sourceList.find(s => s.type === 'screen') || sourceList.find(s => s.type !== 'internal');
    if (!next) {
      status(tr('Nessuno schermo o finestra rilevati.'));
      return;
    }
    sources.value = next.id;
    sources.onchange();
    status(tr('Scegli lo schermo o la finestra, poi apri l’anteprima.'));
  }
  // Marks leave a visible trace: one label for each part, the open one too.
  let pairsKey = '';
  function paintPairs() {
    const list = bufferState || bufferMode ? [] : pairs.map(p => fmt(p.start).slice(0, 8) + ' – ' + fmt(p.end).slice(0, 8));
    if (pairOpen && !bufferMode && markStart != null) list.push(whole(markStart) + ' – …');
    const key = list.join('|');
    if (key === pairsKey) return;
    pairsKey = key;
    for (const id of ['recPairs', 'recQuickPairs']) {
      const box = el(id);
      box.hidden = !list.length;
      box.replaceChildren();
      const shown = list.length > 4 && id === 'recQuickPairs' ? list.slice(-4) : list;
      for (const text of shown) {
        const n = list.lastIndexOf(text) + 1,
          s = document.createElement('span');
        s.textContent = n + '  ' + text;
        if (text.endsWith('…')) s.className = 'open';
        box.append(s);
      }
    }
  }
  function flash(which) {
    for (const id of which === 'in' ? ['recQuickIn', 'recMarkIn'] : ['recQuickOut', 'recMarkOut']) {
      const b = el(id);
      b.classList.remove('marked');
      void b.offsetWidth;
      b.classList.add('marked');
      setTimeout(() => b.classList.remove('marked'), 700);
    }
  }
  function contentRect() {
    const r = screen.getBoundingClientRect(),
      vw = video.videoWidth,
      vh = video.videoHeight;
    if (!vw || !vh || !r.width || !r.height) return null;
    const scale = Math.min(r.width / vw, r.height / vh),
      w = vw * scale,
      h = vh * scale;
    return {
      left: r.left + (r.width - w) / 2,
      top: r.top + (r.height - h) / 2,
      w,
      h,
      dx: (r.width - w) / 2,
      dy: (r.height - h) / 2
    };
  }
  function desiredBrowserGuide() {
    if (
      browserEdit ||
      !guideEnabled ||
      sources.value !== 'internal-browser' ||
      !stream ||
      starting ||
      media ||
      finishing ||
      detecting ||
      sourceRevoked ||
      reviewAt !== null ||
      el('recorderPage').hidden
    )
      return null;
    // Without a crop the whole page is recorded: that is an area to show too.
    if (!crop) return { x: 0, y: 0, w: 1, h: 1 };
    const w = video.videoWidth,
      h = video.videoHeight,
      q = RecorderCrop.pixelsRect(crop, w, h);
    return q ? { x: q.x / w, y: q.y / h, w: q.w / w, h: q.h / h } : null;
  }
  // Coalesce drag updates and refresh the short-lived guide without queuing
  // hundreds of IPC calls. This only controls the visual marker, not the crop.
  function syncBrowserGuide() {
    if (!api.finderGuide || guideTimer !== null || guideRunning) return;
    const target = desiredBrowserGuide(),
      key = JSON.stringify(target);
    if (!target && !guidePossible) return;
    if (key === guideKey && performance.now() - guideLastAt < 2200) return;
    guideTimer = setTimeout(async () => {
      guideTimer = null;
      const r = desiredBrowserGuide(),
        k = JSON.stringify(r);
      if (!r && !guidePossible) return;
      guideRunning = true;
      guideKey = k;
      guideLastAt = performance.now();
      if (r) guidePossible = true;
      try {
        const ok = await api.finderGuide(r);
        if (r) guideUnavailable = !ok;
        if (ok && !r) {
          guidePossible = false;
          guideClearedAt = performance.now();
        }
      } catch {
        if (r) guideUnavailable = true;
      } finally {
        guideRunning = false;
        if (JSON.stringify(desiredBrowserGuide()) !== k) syncBrowserGuide();
      }
    }, 65);
  }
  async function hideGuideBeforePixels() {
    if (guideTimer !== null) {
      clearTimeout(guideTimer);
      guideTimer = null;
    }
    if (!api.finderGuide || sources.value !== 'internal-browser') return;
    if (!guidePossible && !guideRunning) {
      const ms = 240 - (performance.now() - guideClearedAt);
      if (ms > 0) await new Promise(r => setTimeout(r, ms));
      return;
    }
    // The trusted main process serializes this clear with any pending draw.
    if (!(await api.finderGuide(null))) throw Error(tr('Impossibile nascondere la guida. Premi Nascondi contorno e riprova.'));
    guidePossible = false;
    guideKey = 'null';
    guideLastAt = 0;
    guideClearedAt = performance.now();
    // Allow the normal capture pipeline to receive clean frames before the
    // detector samples pixels or the encoder starts. The guide outline itself
    // is outside the cut, so there is no fill or text burned into that area.
    await new Promise(r => setTimeout(r, 240));
  }
  function editAlive(edit) {
    return browserEdit === edit && stream === edit.source && !sourceRevoked && !el('recorderPage').hidden;
  }
  function hideBrowserSnapshot() {
    editStage.hidden = true;
    editImage.width = 1;
    editImage.height = 1;
  }
  function editFit() {
    return BrowserCrop.fit(editStage.getBoundingClientRect(), editImage.width, editImage.height);
  }
  function paintBrowserEdit() {
    if (!browserEdit || editStage.hidden || !crop) return;
    const f = editFit();
    if (!f) return;
    editFrame.style.left = f.dx + crop.x * f.w + 'px';
    editFrame.style.top = f.dy + crop.y * f.h + 'px';
    editFrame.style.width = crop.w * f.w + 'px';
    editFrame.style.height = crop.h * f.h + 'px';
  }
  function browserEditDraft(edit, r) {
    const next = RecorderCrop.normalizeRect(r);
    if (!next) return false;
    crop = next;
    edit.draft = next;
    paintBrowserEdit();
    updateCropOutline();
    updateCropFields();
    return true;
  }
  function endBrowserEdit(edit, commit, rect, message) {
    if (browserEdit !== edit) return;
    hideBrowserSnapshot();
    browserEdit = null;
    guideClearedAt = performance.now();
    guideKey = 'null';
    guideLastAt = 0;
    if (commit) {
      crop = rect;
      playerRect = null;
      cropCandidates = [];
      showCropCandidates();
      cropEditDirty = false;
      el('recCropRatio').value = 'auto';
    } else {
      crop = edit.original;
      playerRect = edit.player;
    }
    status(message);
    controls();
  }
  async function finishBrowserEdit(apply) {
    const edit = browserEdit;
    if (!edit || edit.phase !== 'editing') return;
    edit.phase = 'closing';
    edit.drag = null;
    const rect = apply ? RecorderCrop.normalizeRect(crop) : null;
    hideBrowserSnapshot();
    controls();
    try {
      const result = await api.finderCropEdit(apply ? 'apply' : 'cancel', rect);
      if (!editAlive(edit)) return;
      if (apply && result?.state === 'applied') {
        const confirmed = RecorderCrop.normalizeRect(result.rect);
        if (!confirmed) throw Error(tr('Area non valida.'));
        endBrowserEdit(edit, true, confirmed, tr('Ritaglio applicato. Browser di nuovo attivo.'));
        return;
      }
      if (result?.state === 'cancelled') {
        endBrowserEdit(edit, false, null, tr('Regolazione annullata.'));
        return;
      }
      throw Error(tr('Ripristino del browser non confermato.'));
    } catch (e) {
      if (!editAlive(edit)) return;
      try {
        const r = await api.finderCropEdit('cancel');
        if (r?.state === 'cancelled') {
          endBrowserEdit(edit, false, null, error(e));
          return;
        }
      } catch {}
      if (editAlive(edit)) {
        closeTracks();
        status(tr('Impossibile ripristinare il browser. Riapri l’anteprima.'));
      }
    }
  }
  async function beginBrowserEdit() {
    if (el('recQuickEdit').disabled || browserEdit || browserEditOpening) return;
    if (!stream) {
      browserEditOpening = true;
      controls();
      try {
        await preview(true);
      } finally {
        browserEditOpening = false;
        controls();
      }
      if (!stream || sourceRevoked || el('recorderPage').hidden) return;
    }
    if (!video.videoWidth || !video.videoHeight || video.readyState < 2) {
      browserEditOpening = true;
      controls();
      status(tr('Attesa del primo fotogramma…'));
      try {
        for (
          let i = 0;
          i < 20 && stream && !sourceRevoked && (!video.videoWidth || !video.videoHeight || video.readyState < 2);
          i++
        )
          await new Promise(r => setTimeout(r, 100));
      } finally {
        browserEditOpening = false;
        controls();
      }
      if (!stream || sourceRevoked || !video.videoWidth || !video.videoHeight || video.readyState < 2) {
        status(tr('Nessun fotogramma disponibile per il ritaglio. Verifica l’anteprima.'));
        return;
      }
    }
    const initial = crop ? { ...crop } : { x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
      edit = { source: stream, original: crop ? { ...crop } : null, player: playerRect, phase: 'opening', drag: null };
    cropMode = false;
    cropDrag = null;
    cropEditDirty = false;
    screen.classList.remove('rec-selecting');
    browserEdit = edit;
    controls();
    status(tr('Preparazione del ritaglio nel browser…'));
    try {
      await hideGuideBeforePixels();
      if (!editAlive(edit)) return;
      // Snapshot the clean viewport before hiding the native browser. The
      // image stays in memory; no page script, request or file is involved.
      editImage.width = video.videoWidth;
      editImage.height = video.videoHeight;
      const context = editImage.getContext('2d');
      if (!context) throw Error(tr('Anteprima non disponibile.'));
      context.drawImage(video, 0, 0, editImage.width, editImage.height);
      const result = await api.finderCropEdit('begin', initial);
      if (!editAlive(edit)) return;
      if (result?.state !== 'editing') throw Error(tr('Editor non disponibile.'));
      edit.phase = 'editing';
      editStage.hidden = false;
      if (!browserEditDraft(edit, result.rect)) throw Error(tr('Area non valida.'));
      controls();
      editStage.focus?.({ preventScroll: true });
      status(tr('Trascina bordi o maniglie. Shift + trascina per un nuovo rettangolo; poi premi Usa quest’area.'));
    } catch (e) {
      if (!editAlive(edit)) return;
      try {
        const r = await api.finderCropEdit('cancel');
        if (r?.state === 'cancelled') {
          endBrowserEdit(edit, false, null, error(e));
          return;
        }
      } catch {}
      if (editAlive(edit)) {
        closeTracks();
        status(tr('Ritaglio interrotto: {0}', error(e)));
      }
    }
  }
  // Local Electron DOM, independent of the page and its input handlers.
  editStage.onpointerdown = e => {
    const edit = browserEdit,
      f = editFit();
    if (edit?.phase !== 'editing' || !f || !crop || (e.button !== undefined && e.button !== 0)) return;
    const p = BrowserCrop.point(f, e.clientX, e.clientY),
      mode = e.shiftKey ? 'new' : BrowserCrop.hitMode(crop, p, f);
    edit.drag = { pointer: e.pointerId, from: p, initial: { ...crop }, mode };
    editStage.style.cursor = mode === 'new' ? 'crosshair' : mode === 'move' ? 'move' : mode + '-resize';
    try {
      editStage.setPointerCapture?.(e.pointerId);
    } catch {}
    e.preventDefault?.();
  };
  editStage.onpointermove = e => {
    const edit = browserEdit,
      f = editFit();
    if (edit?.phase !== 'editing' || !f || !crop) return;
    const p = BrowserCrop.point(f, e.clientX, e.clientY),
      d = edit.drag;
    if (!d) {
      const mode = e.shiftKey ? 'new' : BrowserCrop.hitMode(crop, p, f);
      editStage.style.cursor = mode === 'new' ? 'crosshair' : mode === 'move' ? 'move' : mode + '-resize';
      return;
    }
    if (d.pointer !== e.pointerId) return;
    const next = BrowserCrop.editRect(d.initial, d.mode, d.from, p);
    if (next) browserEditDraft(edit, next);
    e.preventDefault?.();
  };
  editStage.onpointerup = e => {
    if (browserEdit?.drag?.pointer !== e.pointerId) return;
    editStage.onpointermove(e);
    browserEdit.drag = null;
    try {
      editStage.releasePointerCapture?.(e.pointerId);
    } catch {}
    e.preventDefault?.();
  };
  editStage.onpointercancel = editStage.onlostpointercapture = () => {
    if (browserEdit) browserEdit.drag = null;
  };
  editStage.onkeydown = e => {
    if (e.key === 'Escape') {
      e.preventDefault?.();
      e.stopPropagation?.();
      finishBrowserEdit(false);
    } else if (e.key === 'Enter') {
      e.preventDefault?.();
      e.stopPropagation?.();
      finishBrowserEdit(true);
    } else if (browserEdit?.phase === 'editing' && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      const dx = ((e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0) * (e.shiftKey ? 10 : 1)) / editImage.width,
        dy = ((e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0) * (e.shiftKey ? 10 : 1)) / editImage.height;
      browserEditDraft(browserEdit, BrowserCrop.editRect(crop, 'move', { x: 0, y: 0 }, { x: dx, y: dy }));
      e.preventDefault?.();
      e.stopPropagation?.();
    }
  };
  function updateCropOutline() {
    const outline = el('recCropOutline'),
      r = contentRect();
    outline.hidden = !crop || !r || !stream || reviewAt !== null;
    if (!outline.hidden) {
      outline.style.left = r.dx + crop.x * r.w + 'px';
      outline.style.top = r.dy + crop.y * r.h + 'px';
      outline.style.width = crop.w * r.w + 'px';
      outline.style.height = crop.h * r.h + 'px';
    }
    if (crop && video.videoWidth) {
      const q = RecorderCrop.pixelsRect(crop, video.videoWidth, video.videoHeight);
      el('recCropInfo').textContent = q ? tr('{0} × {1} (ritaglio)', q.w, q.h) : tr('Area selezionata');
    } else el('recCropInfo').textContent = tr('Intera finestra');
    syncBrowserGuide();
  }
  function point(e) {
    const r = contentRect();
    if (!r) return null;
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.w)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.h)) };
  }
  screen.addEventListener('pointerdown', e => {
    if (!cropMode || media || !stream || reviewAt !== null) return;
    const p = point(e);
    if (!p) return;
    cropDrag = p;
    screen.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  });
  screen.addEventListener('pointermove', e => {
    if (!cropDrag) return;
    const p = point(e);
    if (!p) return;
    const rect = RecorderCrop.normalizeRect({
      x: Math.min(p.x, cropDrag.x),
      y: Math.min(p.y, cropDrag.y),
      w: Math.abs(p.x - cropDrag.x),
      h: Math.abs(p.y - cropDrag.y)
    });
    if (rect) {
      playerRect = null;
      const r = Number(el('recCropRatio').value);
      crop = r > 0 ? RecorderCrop.expandAspect(rect, video.videoWidth, video.videoHeight, r) || rect : rect;
      cropEditDirty = false;
      updateCropOutline();
      updateCropFields();
    }
  });
  function endDrag() {
    if (!cropDrag) return;
    cropDrag = null;
    cropMode = false;
    cropCandidates = [];
    showCropCandidates();
    cropEditDirty = false;
    screen.classList.remove('rec-selecting');
    status(crop ? tr('Area selezionata: verrà usata nella prossima registrazione.') : tr('Nessuna area selezionata.'));
    controls();
  }
  screen.addEventListener('pointerup', endDrag);
  screen.addEventListener('pointercancel', endDrag);
  function updateCropFields() {
    if (cropEditDirty || !video.videoWidth || !video.videoHeight) return;
    const q = crop
      ? RecorderCrop.pixelsRect(crop, video.videoWidth, video.videoHeight)
      : { x: 0, y: 0, w: video.videoWidth, h: video.videoHeight };
    if (q) {
      for (const [id, value] of [
        ['recCropX', q.x],
        ['recCropY', q.y],
        ['recCropW', q.w],
        ['recCropH', q.h]
      ])
        el(id).value = String(value);
    }
  }
  function showCropCandidates() {
    const select = el('recCropCandidates');
    select.replaceChildren();
    el('recCropOptions').hidden = !cropCandidates.length;
    el('recCropConfidence').textContent = '';
    for (let i = 0; i < cropCandidates.length; i++) {
      const c = cropCandidates[i],
        q = RecorderCrop.pixelsRect(c, video.videoWidth, video.videoHeight),
        o = document.createElement('option');
      o.value = String(i);
      o.textContent =
        i +
        1 +
        ' · ' +
        (q ? q.w + ' × ' + q.h : tr('Area')) +
        ' · ' +
        (c.origin === 'player' ? tr('Bordi del player') : tr(c.confidence));
      select.append(o);
    }
  }
  function selectCropCandidate(i) {
    const c = cropCandidates[i];
    if (!c) return;
    const r = Number(el('recCropRatio').value),
      picked = RecorderCrop.normalizeRect(c);
    const expanded = r > 0 ? RecorderCrop.expandAspect(picked, video.videoWidth, video.videoHeight, r) : picked;
    if (!expanded) {
      status(tr('Il rapporto scelto non può contenere tutta l’area: scegli Proporzioni libere.'));
      return;
    }
    crop = expanded;
    playerRect = c.origin === 'player' ? { ...picked } : null;
    cropEditDirty = false;
    el('recCropCandidates').value = String(i);
    el('recCropConfidence').textContent =
      c.origin === 'player'
        ? tr('Bordi geometrici del player; verifica eventuali sovrapposizioni.')
        : c.ambiguous
          ? tr('Più aree plausibili: confronta le proposte.')
          : tr('Affidabilità stimata: {0}. Verifica il contorno.', tr(c.confidence));
    status(
      c.origin === 'player'
        ? tr('Video trovato: il contorno azzurro indica l’area registrata. Premi Registra.')
        : c.confidence === 'bassa'
          ? tr('Area da verificare: prova le alternative o usa la regolazione precisa.')
          : tr('Area video proposta: verifica il bordo prima di registrare.')
    );
    controls();
  }
  function applyPixelCrop() {
    if (!stream || media || detecting) return;
    const w = video.videoWidth,
      h = video.videoHeight,
      x = Number(el('recCropX').value),
      y = Number(el('recCropY').value),
      rw = Number(el('recCropW').value),
      rh = Number(el('recCropH').value);
    if (
      ![x, y, rw, rh].every(Number.isInteger) ||
      x < 0 ||
      y < 0 ||
      rw < Math.max(2, w * 0.045) ||
      rh < Math.max(2, h * 0.045) ||
      x + rw > w ||
      y + rh > h
    ) {
      status(tr('Coordinate non valide: il rettangolo deve rientrare nella sorgente.'));
      return;
    }
    playerRect = null;
    crop = RecorderCrop.normalizeRect({ x: x / w, y: y / h, w: rw / w, h: rh / h });
    cropMode = false;
    screen.classList.remove('rec-selecting');
    cropCandidates = [];
    showCropCandidates();
    cropEditDirty = false;
    status(tr('Ritaglio impostato con coordinate in pixel.'));
    controls();
  }
  function grayFrame(g, c) {
    const d = g.getImageData(0, 0, c.width, c.height).data,
      gray = new Uint8Array(c.width * c.height);
    for (let n = 0; n < gray.length; n++) gray[n] = Math.round(d[n * 4] * 0.299 + d[n * 4 + 1] * 0.587 + d[n * 4 + 2] * 0.114);
    return gray;
  }
  async function detectCrop() {
    if (browserEdit || !stream || media || detecting || reviewAt !== null || !video.videoWidth) return;
    detecting = true;
    controls();
    diagnostic('crop-detect-start', { width: video.videoWidth, height: video.videoHeight });
    status(tr('Ricerca dei bordi del player e analisi del movimento…'));
    const source = stream,
      c = document.createElement('canvas'),
      vw = video.videoWidth,
      vh = video.videoHeight,
      scale = Math.min(1, 640 / Math.max(vw, vh));
    c.width = Math.max(1, Math.round(vw * scale));
    c.height = Math.max(1, Math.round(vh * scale));
    const g = c.getContext('2d', { willReadFrequently: true }),
      frames = [];
    try {
      await hideGuideBeforePixels();
      if (stream !== source || sourceRevoked) return;
      if (sources.value === 'internal-browser' && api.finderPlayers) {
        try {
          const found = await api.finderPlayers();
          if (stream !== source || sourceRevoked) return;
          if (found?.players?.length) {
            cropCandidates = found.players;
            showCropCandidates();
            selectCropCandidate(0);
            diagnostic('crop-detect-end', { count: cropCandidates.length, ok: true });
            return;
          }
          if (found?.partial) {
            crop = null;
            playerRect = null;
            cropCandidates = [];
            showCropCandidates();
            status(tr('Il player è parzialmente fuori dalla vista. Scorri o usa la modalità teatro del sito, quindi riprova.'));
            return;
          }
        } catch {
          if (stream !== source || sourceRevoked) return;
        }
      }
      for (let i = 0; i < 8; i++) {
        if (stream !== source || video.videoWidth !== vw || video.videoHeight !== vh)
          throw Error(tr('La sorgente è cambiata durante l’analisi'));
        g.drawImage(video, 0, 0, c.width, c.height);
        frames.push(grayFrame(g, c));
        if (i < 7) await new Promise(r => setTimeout(r, 300));
      }
      let proposals = RecorderCrop.detectVideoRects(frames, c.width, c.height);
      if (proposals.length) {
        // Refine boundaries on a single larger image, up to 4K pixels, rather
        // than adding an arbitrary margin around the moving region.
        const native = document.createElement('canvas'),
          nativeScale = Math.min(1, Math.sqrt((3840 * 2160) / (vw * vh)));
        native.width = Math.round(vw * nativeScale);
        native.height = Math.round(vh * nativeScale);
        const nctx = native.getContext('2d', { willReadFrequently: true });
        nctx.drawImage(video, 0, 0, native.width, native.height);
        const gray = grayFrame(nctx, native);
        const radius = Math.max(3, Math.ceil((native.width / c.width) * 2.1));
        proposals = proposals.map(p => RecorderCrop.refineRect(gray, native.width, native.height, p, radius));
        cropCandidates = proposals;
        showCropCandidates();
        selectCropCandidate(0);
        diagnostic('crop-detect-end', { count: proposals.length, ok: true });
      } else {
        cropCandidates = [];
        showCropCandidates();
        diagnostic('crop-detect-end', { count: 0, ok: false });
        status(
          tr('Non ho trovato bordi e movimento sufficientemente affidabili. Mantengo l’area precedente: usa Regola a mano.')
        );
      }
    } catch (e) {
      diagnostic('crop-detect-error', errorMeta(e));
      status(error(e));
    } finally {
      detecting = false;
      controls();
    }
  }
  function stopCrop() {
    derivedListener = null;
    if (cropTimer) {
      clearInterval(cropTimer);
      cropTimer = null;
    }
    if (cropVideoTrack) {
      cropVideoTrack.stop();
      cropVideoTrack = null;
    }
  }
  function captureStream() {
    if (!crop) return stream;
    const initial = RecorderCrop.pixelsRect(crop, video.videoWidth, video.videoHeight);
    if (!initial) throw Error(tr('Area di ritaglio non valida'));
    const canvas = document.createElement('canvas');
    canvas.width = initial.w;
    canvas.height = initial.h;
    const g = canvas.getContext('2d', { alpha: false });
    const rect = { ...crop };
    let draw = () => {
      const q = RecorderCrop.pixelsRect(rect, video.videoWidth, video.videoHeight);
      if (!q) return;
      g.drawImage(video, q.x, q.y, q.w, q.h, 0, 0, canvas.width, canvas.height);
    };
    const out = frameTrack(canvas);
    cropVideoTrack = out.track;
    const next = () => {
      try {
        out.push(draw);
      } catch (e) {
        writeError = tr('Ritaglio interrotto: {0}', error(e));
        stop();
      }
    };
    next();
    // The derived canvas already announces every new picture: cut it there and
    // then. Going through the preview element would sample it a second time.
    if (derivedCanvas) {
      const from = derivedCanvas;
      draw = () => {
        const q = RecorderCrop.pixelsRect(rect, from.width, from.height);
        if (q) g.drawImage(from, q.x, q.y, q.w, q.h, 0, 0, canvas.width, canvas.height);
      };
      derivedListener = next;
    } else cropTimer = eachPicture(video, next);
    return new MediaStream([cropVideoTrack, ...stream.getAudioTracks()]);
  }
  // One picture drawn = one frame in the track. captureStream(30) has its own
  // clock and silently drops pictures that come a few milliseconds early.
  function frameTrack(c) {
    let s = null,
      track = null;
    try {
      s = c.captureStream(0);
      track = s.getVideoTracks()[0];
    } catch {}
    if (typeof track?.requestFrame !== 'function') {
      track?.stop?.();
      s = c.captureStream(30);
      track = s.getVideoTracks()[0];
      return { stream: s, track, push: draw => draw() };
    }
    return {
      stream: s,
      track,
      push: draw => {
        track.requestFrame();
        draw();
      }
    };
  }
  // Looks twice as often as pictures arrive and acts only on new ones.
  function eachPicture(source, act) {
    let seen = -1;
    return setInterval(() => {
      const n = source.getVideoPlaybackQuality?.()?.totalVideoFrames;
      if (Number.isFinite(n)) {
        if (n === seen) return;
        seen = n;
      }
      act();
    }, 1000 / 60);
  }
  function renderBuffer() {
    const b = bufferState,
      available = !!b && b.end > b.start,
      panel = el('recBufferPanel'),
      seek = el('recBufferSeek');
    panel.hidden = !b && !bufferMode;
    el('recBufferState').textContent = exportBusy
      ? tr('Esportazione in corso…')
      : b
        ? b.active
          ? tr('Attivo · {0} disponibili', fmt(Math.max(0, b.end - b.start)))
          : tr('Fermato · {0} disponibili', fmt(Math.max(0, b.end - b.start)))
        : bufferMode
          ? tr('Preparazione…')
          : tr('Non attivo · alternativo alla registrazione');
    el('recMarkerHelp').hidden = !!b || bufferMode;
    if (!b) {
      seek.disabled = true;
      return;
    }
    el('recBufferRange').textContent = available
      ? tr('{0} disponibili · {1}', fmt(b.end - b.start), formatBytes(b.bytes))
      : tr('In attesa dei segmenti…');
    el('recBufferFirst').textContent = fmt(b.start);
    el('recBufferLast').textContent = fmt(b.end);
    el('recBufferPosition').textContent = reviewAt == null ? (b.active ? 'LIVE · ' : '') + fmt(b.end) : fmt(reviewAt);
    seek.min = b.start;
    seek.max = available ? b.end : b.start + 0.04;
    seek.value = reviewAt == null ? b.end : Math.max(b.start, Math.min(b.end, reviewAt));
    seek.disabled = !available;
    el('recReviewAudio').disabled = !available || b.active || recording();
    if (el('recReviewAudio').disabled) review.muted = true;
    el('recBufferPlay').disabled = !available;
    el('recBufferPlay').textContent = reviewPlay ? tr('Pausa') : tr('Riproduci');
    for (const id of ['recBack10', 'recForward10', 'recGoLive']) el(id).disabled = !available;
    el('recGoLive').textContent = b.active ? '● LIVE' : tr('Fine');
    el('recExportRange').disabled =
      !available ||
      exportBusy ||
      markStart == null ||
      markEnd == null ||
      markEnd - markStart < 0.08 ||
      markStart < b.start - 0.02 ||
      markEnd > b.end + 0.02;
    const selection = el('recBufferSelection');
    selection.hidden = !available || markStart == null || markEnd == null || markEnd <= markStart;
    if (!selection.hidden) {
      selection.style.left = Math.max(0, Math.min(100, ((markStart - b.start) / (b.end - b.start)) * 100)) + '%';
      selection.style.width =
        Math.max(0, Math.min(100, ((Math.min(markEnd, b.end) - Math.max(markStart, b.start)) / (b.end - b.start)) * 100)) + '%';
    }
  }
  async function pollBuffer() {
    if (bufferPollBusy || (!bufferMode && !bufferState)) return;
    bufferPollBusy = true;
    lastBufferPoll = performance.now();
    try {
      const b = await api.recorderBufferStatus();
      if (!b) return;
      bufferState = b;
      if (markStart != null && markStart < b.start - 0.02) {
        markStart = markEnd = null;
        status(tr('Il precedente IN è uscito dal buffer. Seleziona un nuovo intervallo.'));
      }
      if (reviewAt != null && reviewAt < b.start) {
        seekBuffer(b.start, false);
      }
      if (b.error && b.active === false && recording() && bufferMode) {
        writeError = b.error;
        stop();
      }
      controls();
    } catch (e) {
      status(error(e));
    } finally {
      bufferPollBusy = false;
    }
  }
  function goLive() {
    reviewPlay = false;
    review.pause();
    review.hidden = true;
    reviewAt = null;
    reviewSegment = null;
    reviewUrl = '';
    review.removeAttribute('src');
    review.load();
    controls();
  }
  function seekBuffer(t, play = false) {
    const b = bufferState;
    if (!b?.segments?.length) return;
    const x = Math.max(b.start, Math.min(b.end, Number(t)));
    if (!Number.isFinite(x)) return;
    const lookup = Math.min(x, b.end - 0.001),
      seg = b.segments.find(s => lookup >= s.start - 0.001 && lookup < s.end) || b.segments.at(-1);
    reviewAt = x;
    reviewSegment = seg;
    reviewWantedTime = Math.max(0, Math.min(seg.end - seg.start - 0.02, x - seg.start));
    reviewPlay = !!play;
    review.hidden = false;
    review.muted = b.active || recording() || !el('recReviewAudio').checked;
    const apply = () => {
      try {
        review.currentTime = Math.max(
          0,
          Math.min(Number.isFinite(review.duration) ? review.duration : reviewWantedTime, reviewWantedTime)
        );
      } catch {}
      if (reviewPlay)
        review.play().catch(() => {
          reviewPlay = false;
          controls();
        });
      else review.pause();
    };
    if (reviewUrl !== seg.url) {
      reviewUrl = seg.url;
      review.onloadedmetadata = apply;
      review.src = seg.url;
      review.load();
    } else if (review.readyState >= 1) apply();
    controls();
  }
  review.ontimeupdate = () => {
    if (reviewSegment && reviewPlay && reviewAt !== null) {
      reviewAt = Math.min(reviewSegment.end, reviewSegment.start + review.currentTime);
      renderBuffer();
    }
  };
  review.onended = () => {
    if (!reviewSegment || !reviewPlay) return;
    const next = bufferState?.segments.find(s => s.start >= reviewSegment.end - 0.02 && s.url !== reviewSegment.url);
    if (next) seekBuffer(next.start, true);
    else {
      reviewPlay = false;
      controls();
    }
  };
  review.onerror = () => {
    if (reviewAt !== null) {
      reviewPlay = false;
      status(tr('Segmento non più riproducibile. Seleziona un altro punto nel buffer.'));
      controls();
    }
  };
  async function exportRange() {
    if (el('recExportRange').disabled) return;
    const a = markStart,
      b = markEnd;
    exportBusy = true;
    controls();
    status(tr('Esportazione dell’intervallo in MP4… La cattura può continuare.'));
    try {
      result = await api.recorderBufferExport(a, b);
      resultIsExtract = true;
      status(tr('Estratto salvato: {0}', baseName(result.path)));
    } catch (e) {
      status(error(e));
    } finally {
      exportBusy = false;
      controls();
    }
  }
  async function clearBuffer() {
    if (el('recClearBuffer').disabled) return;
    if (
      typeof confirm === 'function' &&
      !confirm(tr('Eliminare i segmenti temporanei del buffer? Gli estratti già salvati restano disponibili.'))
    )
      return;
    goLive();
    try {
      await api.recorderBufferClear();
      bufferState = null;
      bufferMode = false;
      markStart = markEnd = null;
      status(tr('Buffer svuotato.'));
    } catch (e) {
      status(error(e));
    }
    controls();
  }
  window.recorderFinderChanged = state => {
    // A page may navigate or change its playback status during preview. Keep
    // its viewport available for ordinary browsing; capture permission remains
    // a separate condition, determined by main.
    const entry = sourceList.find(s => s.id === 'internal-browser');
    if (entry && typeof state.captureReady === 'boolean') {
      entry.available = state.captureReady;
      entry.reason = state.captureReason || null;
      entry.hasPage = !!state.hasPage;
      if (state.captureReady) protectionSeen = protectionStop = false;
      controls();
    }
  };
  async function refresh() {
    if (stream || starting || media) return;
    if (refreshPromise) return refreshPromise;
    refreshPromise = (async () => {
      try {
        if (releasePromise) await releasePromise;
        const id = sources.value,
          list = await api.recorderSources();
        sourceList = list;
        sources.replaceChildren();
        if (!list.length) {
          const o = document.createElement('option');
          o.textContent = tr('Nessuna sorgente');
          o.value = '';
          sources.append(o);
        }
        for (const s of list) {
          const o = document.createElement('option');
          o.value = s.id;
          o.textContent =
            s.type === 'internal'
              ? tr(
                  'Browser integrato{0}',
                  s.available ? '' : s.reason === 'protected' ? ' · ' + tr('sola riproduzione') : ' · ' + tr('apri una pagina')
                )
              : (s.type === 'screen' ? tr('Schermo') + ' · ' : tr('Finestra') + ' · ') + s.name;
          sources.append(o);
        }
        if (preferInternal && list.some(x => x.type === 'internal')) sources.value = 'internal-browser';
        else if (list.some(x => x.id === id)) sources.value = id;
        preferInternal = false;
        status(list.length ? tr('Seleziona una sorgente e apri l’anteprima.') : tr('Nessuna finestra o schermo rilevato.'));
      } catch (e) {
        status(error(e));
      } finally {
        refreshPromise = null;
        controls();
      }
    })();
    controls();
    return refreshPromise;
  }
  // Entering the section and the button of the Media Finder may ask together:
  // a second preview request would close the first.
  let selecting = null;
  window.recorderSelectBrowser = (auto = false) =>
    selecting ||
    (selecting = selectBrowser(auto).finally(() => {
      selecting = null;
    }));
  async function selectBrowser(auto) {
    if (stream || starting || media || finishing) {
      status(tr('Chiudi la sorgente corrente prima di selezionare il browser.'));
      return;
    }
    preferInternal = true;
    await refresh();
    if (!auto || sources.value !== 'internal-browser' || el('recorderPage').hidden) return;
    if (!sourceList.find(s => s.id === 'internal-browser')?.available) {
      status(
        sourceList.find(s => s.id === 'internal-browser')?.reason === 'protected'
          ? tr('Questa sorgente è in sola riproduzione: acquisizione disabilitata.')
          : tr('Apri un video acquisibile nel Media Finder.')
      );
      return;
    }
    try {
      status(tr('Espansione del browser e apertura automatica dell’anteprima…'));
      await api.finderWorkspace?.();
      if (el('recorderPage').hidden || sources.value !== 'internal-browser') return;
      if (typeof layoutFinder === 'function') await layoutFinder(true);
      await preview(true);
    } catch (e) {
      status(tr('Anteprima non avviata: {0} · Premi Trova il video per riprovare.', error(e)));
    }
  }
  // One press: open the page's picture if needed, then look for the player.
  async function findVideo() {
    if (stream) return detectCrop();
    if (sources.value === 'internal-browser') return window.recorderSelectBrowser(true);
  }
  // One press too: with nothing open yet, Registra prepares the area by itself.
  // Without a recognised video it stops there, so that a whole page is never
  // recorded by surprise; the next press is a decision.
  async function record(useBuffer = false) {
    if (!stream && sources.value === 'internal-browser') {
      await window.recorderSelectBrowser(true);
      if (!stream || sourceRevoked || detecting) return;
      if (!crop) {
        status(
          tr('Non ho riconosciuto il video. Usa Regola a mano, oppure premi ancora Registra per riprendere tutta la pagina.')
        );
        return;
      }
    }
    return begin(useBuffer);
  }
  async function getFolder(choose = false) {
    try {
      folder = await api.recorderFolder(choose);
      refreshSpace(true);
    } catch (e) {
      status(error(e));
    }
    controls();
  }
  function resetStats() {
    el('recSignalHint').hidden = true;
    blackCount = stalled = previousFrames = 0;
    lastStats = performance.now();
    el('recSignal').textContent = tr('In attesa di fotogrammi');
    el('recSignal').classList.remove('rec-warning');
    el('recFps').textContent = '—';
    el('recResolution').textContent = '—';
    el('recDropped').textContent = '—';
    el('recCPU').textContent = '—';
    el('recPeak').textContent = '—';
    el('recMeter').value = 0;
  }
  function tick() {
    timerTick();
    controls();
    if (el('recorderPage').hidden) return;
    refreshSpace();
    if ((bufferMode || bufferState) && performance.now() - lastBufferPoll >= 1000) pollBuffer();
    if (!stream) return;
    if (analyser && levels) {
      analyser.getFloatTimeDomainData(levels);
      let peak = 0;
      for (const x of levels) peak = Math.max(peak, Math.abs(x));
      const db = Math.max(-60, 20 * Math.log10(Math.max(peak, 0.001)));
      el('recPeak').textContent = db.toFixed(1) + ' dBFS';
      el('recMeter').value = db + 60;
    }
    const now = performance.now(),
      dt = (now - lastStats) / 1000;
    if (dt >= 1) {
      const q = video.getVideoPlaybackQuality?.(),
        count = q?.totalVideoFrames;
      if (Number.isFinite(count)) {
        const diff = Math.max(0, count - previousFrames);
        el('recFps').textContent = (diff / dt).toFixed(1) + ' fps';
        el('recDropped').textContent = String(q.droppedVideoFrames || 0);
        stalled = diff === 0 ? stalled + 1 : 0;
        previousFrames = count;
      }
      el('recResolution').textContent = video.videoWidth ? video.videoWidth + ' × ' + video.videoHeight : '—';
      lastStats = now;
      api
        .recorderMetrics()
        .then(x => {
          if (stream) el('recCPU').textContent = x.cpu.toFixed(1) + '%';
        })
        .catch(() => {});
    }
    if (!browserEdit && video.readyState >= 2 && video.videoWidth && pixels) {
      try {
        pixels.drawImage(video, 0, 0, 32, 18);
        const d = pixels.getImageData(0, 0, 32, 18).data;
        let dark = 0;
        for (let i = 0; i < d.length; i += 4) if (d[i] < 18 && d[i + 1] < 18 && d[i + 2] < 18) dark++;
        blackCount = dark / (d.length / 4) > 0.98 ? blackCount + 1 : 0;
      } catch {
        blackCount = 0;
      }
    }
    const msg =
      stalled >= 3
        ? tr('Nessun nuovo fotogramma in anteprima')
        : blackCount >= 12
          ? tr('Segnale prevalentemente nero · causa da verificare')
          : video.videoWidth
            ? tr('Segnale video presente')
            : tr('In attesa di fotogrammi');
    el('recSignal').textContent = msg;
    el('recSignalHint').hidden = !(blackCount >= 12);
    el('recSignal').classList.toggle('rec-warning', stalled >= 3 || blackCount >= 12);
  }
  function stopDerived() {
    ++derivedGeneration;
    if (derivedTimer) {
      clearTimeout(derivedTimer);
      clearInterval(derivedTimer);
      derivedTimer = null;
    }
    clearInterval(derivedHold);
    derivedHold = null;
    if (rawVideo) {
      rawVideo.srcObject = null;
      rawVideo = null;
    }
    derivedCanvas = null;
  }
  function closeTracks() {
    if (timer) cancelTimer(tr('Programmazione annullata: anteprima chiusa.'));
    hideBrowserSnapshot();
    browserEdit = null;
    browserEditOpening = false;
    if (guideTimer !== null) {
      clearTimeout(guideTimer);
      guideTimer = null;
    }
    guidePossible = false;
    guideKey = 'null';
    guideLastAt = 0;
    guideClearedAt = -Infinity;
    guideUnavailable = false;
    clearInterval(interval);
    interval = null;
    stopCrop();
    const old = stream;
    stream = null;
    crop = null;
    playerRect = null;
    cropMode = false;
    cropDrag = null;
    cropCandidates = [];
    cropEditDirty = false;
    showCropCandidates();
    screen.classList.remove('rec-selecting');
    stopDerived();
    if (old) {
      diagnostic('preview-closed');
      for (const track of old.getTracks()) track.stop();
    }
    if (displayStream) {
      for (const track of displayStream.getTracks()) track.stop();
      displayStream = null;
    }
    if (ctx) {
      ctx.close().catch(() => {});
      ctx = null;
    }
    analyser = levels = null;
    video.srcObject = null;
    audioTrack = false;
    el('recCursorState').textContent = tr('Da verificare all’apertura dell’anteprima.');
    el('recCursorState').classList.remove('rec-warning');
    el('recAudioState').textContent = tr('Audio non attivo');
    if (!releasePromise) {
      releasePromise = api
        .recorderRelease()
        .catch(e => status(error(e)))
        .finally(() => {
          releasePromise = null;
          controls();
          if (sources.value === 'internal-browser' && sourceRevoked) {
            api
              .recorderSources()
              .then(list => {
                sourceList = list;
                controls();
              })
              .catch(() => {});
          }
        });
    }
    resetStats();
    controls();
  }
  // The browser crop geometry is frozen during recording. While previewing,
  // dragging deliberately releases the old source before modifying the dock.
  // The final layout gets a new preview and a fresh crop, never a stretched
  // recording or an accidental stop of a running REC/Buffer.
  function dockMax() {
    return Math.max(72, Math.floor((window.innerHeight || 850) - 306));
  }
  function clampDock(value) {
    return Math.max(72, Math.min(dockMax(), Math.round(Number(value) || 180)));
  }
  function applyDock(value, save = false) {
    dockSize = clampDock(value);
    const style = el('recorderPage').style;
    if (style.setProperty) style.setProperty('--rec-dock-size', dockSize + 'px');
    else style['--rec-dock-size'] = dockSize + 'px';
    dockHandle.setAttribute?.('aria-valuemax', String(dockMax()));
    dockHandle.setAttribute?.('aria-valuenow', String(dockSize));
    if (save)
      try {
        localStorage.setItem('downlore-recorder-dock', String(dockSize));
      } catch {}
    if (typeof layoutFinder === 'function') return layoutFinder();
  }
  function canAdjustDock() {
    return (
      !timer &&
      !browserEditOpening &&
      !browserEdit &&
      !dockSession &&
      !dockBusy &&
      !starting &&
      !media &&
      !finishing &&
      !detecting &&
      !releasePromise &&
      !refreshPromise &&
      !updatingFfmpeg &&
      !el('recBrowserPanel').hidden
    );
  }
  function startDockSession() {
    if (!canAdjustDock()) return null;
    const h = dock.getBoundingClientRect().height;
    const d = {
      target: clampDock(h > 0 ? h : dockSize),
      initial: clampDock(h > 0 ? h : dockSize),
      reopen: !!stream,
      changed: false,
      ready: false,
      finished: false,
      wait: null
    };
    dockSession = d;
    dockHandle.classList.add('dragging');
    return d;
  }
  function changeDock(d, target) {
    if (!d || d !== dockSession || d.finished) return;
    d.target = clampDock(target);
    if (!d.changed && Math.abs(d.target - d.initial) < 3) return;
    if (!d.changed) {
      d.changed = true;
      dockBusy = true;
      controls();
      if (stream) {
        closeTracks();
        status(tr('Regolazione pannello · l’anteprima ripartirà al rilascio.'));
      }
      const released = releasePromise || Promise.resolve();
      d.wait = released.then(() => {
        d.ready = true;
        if (dockSession === d) applyDock(d.target);
      });
    }
    if (d.ready) applyDock(d.target);
  }
  async function finishDock(d) {
    if (!d || d !== dockSession || d.finished) return;
    d.finished = true;
    dockHandle.classList.remove('dragging');
    if (!d.changed) {
      dockSession = null;
      controls();
      return;
    }
    try {
      await d.wait;
      await applyDock(d.target, true);
      if (typeof layoutFinder === 'function') await layoutFinder(true);
    } catch (e) {
      status(error(e));
    } finally {
      dockSession = null;
      dockBusy = false;
      controls();
    }
    if (
      d.reopen &&
      !sourceRevoked &&
      !el('recorderPage').hidden &&
      sources.value === 'internal-browser' &&
      sourceList.find(x => x.id === 'internal-browser')?.available
    ) {
      await preview(true);
    }
  }
  dockHandle.onpointerdown = e => {
    if (e.button !== undefined && e.button !== 0) return;
    const d = startDockSession();
    if (!d) return;
    d.pointer = e.pointerId;
    d.y = e.clientY;
    dockHandle.setPointerCapture?.(e.pointerId);
    e.preventDefault?.();
  };
  dockHandle.onpointermove = e => {
    const d = dockSession;
    if (d && d.pointer === e.pointerId) changeDock(d, d.initial + d.y - e.clientY);
  };
  dockHandle.onpointerup = e => {
    const d = dockSession;
    if (d && d.pointer === e.pointerId) {
      changeDock(d, d.initial + d.y - e.clientY);
      return finishDock(d);
    }
  };
  dockHandle.onpointercancel = e => {
    const d = dockSession;
    if (d && d.pointer === e.pointerId) return finishDock(d);
  };
  dockHandle.onlostpointercapture = e => {
    const d = dockSession;
    if (d && d.pointer === e.pointerId) return finishDock(d);
  };
  async function setDockByKeyboard(target) {
    const d = startDockSession();
    if (!d) return;
    changeDock(d, target);
    await finishDock(d);
  }
  dockHandle.onkeydown = e => {
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault?.();
    const h = dock.getBoundingClientRect().height || dockSize;
    return setDockByKeyboard(e.key === 'Home' ? 72 : e.key === 'End' ? dockMax() : h + (e.key === 'ArrowUp' ? 24 : -24));
  };
  dockHandle.ondblclick = () => setDockByKeyboard(180);
  // The stored preference is clamped by CSS on smaller screens without
  // overwriting it on every window resize.
  el('recorderPage').style.setProperty?.('--rec-dock-size', dockSize + 'px');
  dockHandle.setAttribute?.('aria-valuenow', String(dockSize));
  function bounded(p, ms, message) {
    let timer;
    return Promise.race([
      p,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error(message)), ms);
      })
    ]).finally(() => clearTimeout(timer));
  }
  async function derivedPreview(raw, geometry, useNative, exclude) {
    const token = ++derivedGeneration,
      alive = () => token === derivedGeneration && !sourceRevoked;
    const c = (derivedCanvas = document.createElement('canvas')),
      g = c.getContext('2d', { alpha: false });
    let out = null;
    let q = null,
      seq = 0,
      last = performance.now(),
      sourceWidth = 0,
      sourceHeight = 0;
    function draw(frame, w, h) {
      if (!alive()) return;
      if (!q) {
        q = CaptureGeometry.rect(geometry, w, h);
        sourceWidth = w;
        sourceHeight = h;
        c.width = q.w;
        c.height = q.h;
        out = frameTrack(c);
      }
      if (w !== sourceWidth || h !== sourceHeight) throw Error(tr('Dimensione sorgente cambiata: riapri l’anteprima.'));
      out.push(() => g.drawImage(frame, q.x, q.y, q.w, q.h, 0, 0, c.width, c.height));
      last = performance.now();
      derivedListener?.();
    }
    // A window that stands still sends no pictures: the last one is repeated, so
    // that the recording keeps its pace and its length.
    function hold() {
      if (!alive() || !q || performance.now() - last < 50) return;
      out.push(() => g.drawImage(c, 0, 0));
      derivedListener?.();
    }
    if (useNative) {
      const native = await api.recorderNativeStart(exclude);
      if (!alive()) throw Error(tr('Sorgente non disponibile.'));
      const packet = await api.recorderNativeFrame(0);
      if (!packet) throw Error(tr('Nessun fotogramma dal motore Windows.'));
      async function render(packet) {
        const bitmap = await createImageBitmap(new Blob([packet.data], { type: 'image/jpeg' }));
        try {
          draw(bitmap, bitmap.width, bitmap.height);
        } finally {
          bitmap.close();
        }
      }
      seq = packet.seq;
      await render(packet);
      if (!q || !alive()) throw Error(tr('Sorgente non disponibile.'));
      // One pending request waits for the next available frame. No empty
      // polling while the native producer is waiting, and no frame backlog.
      // While one picture is being decoded the next one is already on its way:
      // waiting for each in turn costs a frame whenever a decode runs long.
      let decoding = Promise.resolve();
      async function pump() {
        if (!alive()) return;
        try {
          const p = await api.recorderNativeFrame(seq, true);
          if (!alive()) return;
          if (p) {
            seq = p.seq;
            await decoding;
            if (!alive()) return;
            decoding = render(p);
            decoding.catch(e => {
              if (alive()) sourceInvalid('native-error', error(e));
            });
          }
          if (alive()) derivedTimer = setTimeout(pump, p ? 0 : 12);
        } catch (e) {
          if (alive()) sourceInvalid('native-error', error(e));
        }
      }
      derivedTimer = setTimeout(pump, 12);
      derivedHold = setInterval(hold, 1000 / 30);
      // The Chromium video track was necessary for the normal OS audio grant;
      // only the native WGC frames feed the recorded video.
      return { video: out.stream, cursor: native.cursor };
    }
    rawVideo = document.createElement('video');
    rawVideo.muted = true;
    rawVideo.playsInline = true;
    rawVideo.srcObject = raw;
    await bounded(rawVideo.play(), 10000, tr('Nessun fotogramma dalla finestra.'));
    if (!alive()) throw Error(tr('Sorgente non disponibile.'));
    draw(rawVideo, rawVideo.videoWidth, rawVideo.videoHeight);
    derivedTimer = eachPicture(rawVideo, () => {
      if (alive())
        try {
          draw(rawVideo, rawVideo.videoWidth, rawVideo.videoHeight);
        } catch (e) {
          sourceInvalid('layout', error(e));
        }
    });
    return { video: out.stream, cursor: null };
  }
  async function preview(auto = false, { detect = true } = {}) {
    if (timer || browserEdit || starting || media || releasePromise || dockBusy) return;
    if (stream) {
      closeTracks();
      status(tr('Anteprima chiusa.'));
      return;
    }
    if (!sources.value) return;
    sourceRevoked = protectionStop = protectionSeen = false;
    starting = true;
    controls();
    status(tr('Apertura sorgente…'));
    try {
      const want = el('recAudio').checked,
        exclude = el('recCursor').checked,
        backend = el('recBackend').value;
      // Chromium starts sooner but always draws the pointer: it comes first only
      // when the pointer is wanted.
      let useNative = backend === 'native' || (backend === 'auto' && exclude),
        fallback = false;
      if (sources.value === 'internal-browser' && typeof layoutFinder === 'function') await layoutFinder(true);
      diagnostic('preview-request', {
        audio: want,
        source: sources.value === 'internal-browser' ? 'internal' : sources.value.startsWith('screen:') ? 'screen' : 'window',
        wanted: exclude ? 'never' : 'always'
      });
      const info = await api.recorderArm(sources.value, want);
      if (sourceRevoked) throw Error(tr('Sorgente non più disponibile.'));
      const raw = (displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: CaptureCursor.constraints(navigator.mediaDevices, exclude),
        audio: want
      }));
      if (sourceRevoked) throw Error(tr('Sorgente non più disponibile.'));
      const original = raw.getVideoTracks()[0];
      let cursor;
      if (useNative || info?.geometry) {
        status(useNative ? tr('Avvio del motore Windows…') : tr('Preparazione dell’area browser…'));
        let d;
        try {
          d = await derivedPreview(raw, info?.geometry || null, useNative, exclude);
        } catch (e) {
          if (backend !== 'auto' || !useNative || sourceRevoked) throw e;
          diagnostic('preview-fallback', errorMeta(e));
          useNative = false;
          fallback = true;
          stopDerived();
          if (info?.geometry) d = await derivedPreview(raw, info.geometry, false, exclude);
        }
        stream = d ? new MediaStream([...d.video.getVideoTracks(), ...raw.getAudioTracks()]) : raw;
        if (useNative) {
          cursor = {
            wanted: exclude ? 'never' : 'always',
            actual: d.cursor,
            confirmed: d.cursor === (exclude ? 'never' : 'always'),
            supported: true,
            attempted: true
          };
        } else cursor = await CaptureCursor.configure(original, navigator.mediaDevices, exclude);
      } else {
        stream = raw;
        cursor = await CaptureCursor.configure(original, navigator.mediaDevices, exclude);
      }
      if (sourceRevoked) throw Error(tr('Sorgente non più disponibile.'));
      video.srcObject = stream;
      await video.play();
      if (sourceRevoked) throw Error(tr('Sorgente non più disponibile.'));
      audioTrack = stream.getAudioTracks().length > 0;
      diagnostic('cursor-setting', {
        wanted: cursor.wanted,
        cursor: cursor.actual,
        confirmed: cursor.confirmed,
        supported: cursor.supported,
        attempted: cursor.attempted
      });
      const cursorText = el('recCursorState');
      cursorText.textContent = cursor.confirmed
        ? exclude
          ? tr('Puntatore escluso ({0}).', useNative ? tr('opzione Windows attiva') : tr('confermato dal motore'))
          : tr('Puntatore incluso (confermato dal motore).')
        : exclude
          ? fallback
            ? tr('Il motore Windows non ha risposto: con Chromium il puntatore resta visibile.')
            : tr('Con Chromium il puntatore resta visibile: per nasconderlo scegli Automatico.')
          : tr('Inclusione non confermata dal motore.');
      cursorText.classList.toggle('rec-warning', exclude && !cursor.confirmed);
      let trackSettings = {};
      try {
        trackSettings = original.getSettings?.() || {};
      } catch {}
      diagnostic('preview-ready', {
        width: video.videoWidth,
        height: video.videoHeight,
        fps: Number(trackSettings.frameRate) || 0,
        audio: audioTrack,
        cursor: cursor.actual
      });
      original.addEventListener('mute', () => diagnostic('track-muted'));
      original.addEventListener('unmute', () => diagnostic('track-unmuted'));
      if (audioTrack) {
        try {
          ctx = new AudioContext();
          analyser = ctx.createAnalyser();
          analyser.fftSize = 2048;
          levels = new Float32Array(analyser.fftSize);
          ctx.createMediaStreamSource(stream).connect(analyser);
          await ctx.resume();
        } catch {
          analyser = null;
        }
      }
      el('recAudioState').textContent = audioTrack
        ? tr('Audio di sistema presente')
        : want
          ? tr('Nessuna traccia audio restituita')
          : tr('Solo video');
      original.addEventListener(
        'ended',
        () => {
          diagnostic('track-ended');
          sourceInvalid('source');
        },
        { once: true }
      );
      if (sourceRevoked || el('recorderPage').hidden) {
        closeTracks();
        return;
      }
      resetStats();
      interval = setInterval(tick, 250);
      status(
        want && !audioTrack
          ? tr('Anteprima video attiva, ma audio di sistema non disponibile.')
          : fallback && !cursor.confirmed
            ? tr('Anteprima attiva con Chromium: il puntatore del mouse sarà visibile.')
            : tr('Anteprima attiva. Premi Registra per iniziare.')
      );
    } catch (e) {
      diagnostic('preview-error', errorMeta(e));
      closeTracks();
      status(auto ? tr('Anteprima automatica non riuscita: {0} · Premi Apri anteprima per riprovare.', error(e)) : error(e));
    } finally {
      starting = false;
      controls();
    }
    if (detect && stream && sources.value === 'internal-browser' && api.finderPlayers && !sourceRevoked) await detectCrop();
  }
  function data(event) {
    const blob = event.data;
    if (!blob?.size) return;
    if (writeError) return;
    pending += blob.size;
    if (pending > 64 * 1024 * 1024) {
      writeError = tr('Coda di scrittura troppo grande');
      diagnostic('record-error', { phase: 'backpressure', pending });
      pending -= blob.size;
      stop();
      return;
    }
    writeChain = writeChain
      .then(async () => {
        if (writeError) return;
        const buf = await blob.arrayBuffer();
        bytes = await api.recorderChunk(recId, seq++, buf);
      })
      .catch(e => {
        writeError = error(e);
        diagnostic('record-error', { phase: 'chunk', ...errorMeta(e) });
        stop();
      })
      .finally(() => {
        pending -= blob.size;
      });
  }
  async function begin(useBuffer = false, scheduled = null) {
    if (
      (timer && timer !== scheduled) ||
      (scheduled && timer !== scheduled) ||
      browserEditOpening ||
      browserEdit ||
      dockBusy ||
      sourceRevoked ||
      !stream ||
      media ||
      starting ||
      finishing ||
      detecting ||
      cropMode ||
      cropEditDirty ||
      bufferState
    )
      return;
    if (playerRect && sources.value === 'internal-browser' && api.finderPlayers) {
      starting = true;
      controls();
      const original = { ...playerRect };
      let unchanged = false;
      try {
        const found = await api.finderPlayers();
        unchanged = found.players?.some(p =>
          ['x', 'y', 'w', 'h'].every(
            k => Math.abs(p[k] - original[k]) <= 4 / (['x', 'w'].includes(k) ? video.videoWidth : video.videoHeight)
          )
        );
      } catch {}
      starting = false;
      controls();
      if (sourceRevoked || !stream || (scheduled && timer !== scheduled)) return;
      if (!unchanged) {
        crop = null;
        playerRect = null;
        cropCandidates = [];
        showCropCandidates();
        await detectCrop();
        status(tr('La posizione del player è cambiata. Controlla il ritaglio e premi di nuovo Registra o Buffer.'));
        return;
      }
    }
    starting = true;
    bufferMode = useBuffer;
    goLive();
    controls();
    result = null;
    resultIsExtract = false;
    pairs = [];
    pairOpen = false;
    livePath = '';
    bytes = 0;
    clock = 0;
    recordedDuration = 0;
    markStart = markEnd = null;
    writeChain = Promise.resolve();
    writeError = '';
    seq = pending = 0;
    try {
      await hideGuideBeforePixels();
      if (sourceRevoked || !stream) throw Error(tr('Sorgente non più disponibile.'));
      // H.264 is encoded by the graphics card where there is one, and costs far
      // less than VP8 anyway: at equal load VP8 loses pictures. The rolling
      // buffer keeps WebM, on which its segments depend.
      const H264 = 'video/x-matroska;codecs=avc1,opus',
        wantH264 = !useBuffer && el('recFormat').value !== 'webm' && MediaRecorder.isTypeSupported(H264);
      const mime = wantH264
        ? H264
        : ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm'].find(x => MediaRecorder.isTypeSupported(x));
      if (!mime) throw Error(tr('Registrazione non supportata'));
      const q = crop ? RecorderCrop.pixelsRect(crop, video.videoWidth, video.videoHeight) : null;
      diagnostic('capture-plan', {
        mode: useBuffer ? 'buffer' : 'rec',
        width: video.videoWidth,
        height: video.videoHeight,
        cropped: !!q,
        cropWidth: q?.w || 0,
        cropHeight: q?.h || 0,
        audio: audioTrack
      });
      const captured = captureStream(),
        size = q || { w: video.videoWidth, h: video.videoHeight },
        options = {
          mimeType: mime,
          videoBitsPerSecond: wantH264 ? videoRate(size.w, size.h) : 8000000,
          audioBitsPerSecond: 160000
        };
      try {
        media = new MediaRecorder(
          captured,
          useBuffer || wantH264 ? { ...options, videoKeyFrameIntervalDuration: 1800 } : options
        );
      } catch (e) {
        if (!useBuffer && !wantH264) throw e;
        media = new MediaRecorder(captured, options);
      }
      const info = useBuffer
        ? await api.recorderBufferBegin(Number(el('recBufferMinutes').value))
        : await api.recorderBegin(wantH264 ? 'h264' : 'webm');
      recId = info.id;
      if (sourceRevoked) throw Error(tr('La sorgente non è più disponibile.'));
      livePath = useBuffer ? '' : info.path;
      if (useBuffer) showTab('buffer');
      media.ondataavailable = data;
      media.onstop = finalize;
      media.onerror = e => {
        writeError = error(e.error || tr('Errore MediaRecorder'));
        if (wantH264) {
          el('recFormat').value = 'webm';
          writeError += ' · ' + tr('Il formato è passato a WebM: riprova.');
        }
        diagnostic('record-error', { phase: 'encoder', ...errorMeta(e.error) });
        stop();
      };
      media.start(1000);
      clock = performance.now();
      if (scheduled && timer === scheduled) {
        scheduled.phase = 'running';
        scheduled.stopAt = Date.now() + scheduled.durationMs;
        scheduled.stopMono = performance.now() + scheduled.durationMs;
      }
      status(
        useBuffer
          ? tr('Buffer in corso: attendi i primi segmenti, poi usa la timeline.')
          : tr('Registrazione in corso. Usa I e O per segnare i tempi. Dopo aver premuto Ferma, apri il file nel Clip Editor.')
      );
      if (useBuffer) pollBuffer();
    } catch (e) {
      diagnostic('record-error', { phase: 'start', ...errorMeta(e) });
      if (recId) {
        try {
          const done = await api.recorderFinish(recId);
          if (done?.buffer) bufferState = done.state;
          else if (done?.path) {
            result = done;
          }
        } catch {}
        recId = null;
      }
      media = null;
      stopCrop();
      if (!bufferState) bufferMode = false;
      if (sourceRevoked) closeTracks();
      status(error(e));
    } finally {
      starting = false;
      controls();
    }
  }
  function stop() {
    if (timer?.phase === 'waiting') {
      cancelTimer(tr('Programmazione annullata.'));
      status(tr('Programmazione annullata.'));
      controls();
      return;
    }
    if (!recording() || finishing) return;
    if (timer) cancelTimer(tr('REC programmato fermato manualmente.'));
    recordedDuration = elapsed();
    clock = 0;
    finishing = true;
    status(tr('Salvataggio della registrazione…'));
    try {
      media.stop();
    } catch (e) {
      writeError = error(e);
      finalize();
    }
    controls();
  }
  async function finalize() {
    if (!recId || finalizing) return;
    finalizing = true;
    if (clock) {
      recordedDuration = elapsed();
      clock = 0;
    }
    finishing = true;
    controls();
    const id = recId;
    // Wait for the final dataavailable chunk before closing the file.
    try {
      await writeChain;
      const done = await api.recorderFinish(id);
      if (done.buffer) {
        bufferState = done.state;
        status(
          [writeError, done.warning, tr('Buffer fermato: puoi ancora selezionare e salvare estratti.')]
            .filter(Boolean)
            .join(' · ')
        );
      } else {
        result = done;
        resultIsExtract = false;
        bytes = done?.bytes || bytes;
        status(
          [
            writeError,
            done?.warning,
            done?.path
              ? tr(
                  'Registrazione salvata{0}.{1}',
                  Number.isFinite(done.fps) ? tr(', {0} fotogrammi al secondo in media', I18n.decimal(done.fps)) : '',
                  pairs.length ? ' ' + tr('Apri nel Clip Editor per ritrovare gli intervalli segnati.') : ''
                )
              : tr('Nessun file utilizzabile.')
          ]
            .filter(Boolean)
            .join(' · ')
        );
      }
    } catch (e) {
      diagnostic('record-error', { phase: 'finish', ...errorMeta(e) });
      status(tr('Salvataggio non riuscito: {0} · verifica il file parziale nella destinazione.', error(e)));
    } finally {
      if (timer) cancelTimer(tr('REC programmato terminato.'));
      media = null;
      recId = null;
      clock = 0;
      finishing = false;
      finalizing = false;
      stopCrop();
      refreshSpace(true);
      controls();
      if (sourceRevoked || stream?.getVideoTracks().every(t => t.readyState === 'ended')) closeTracks();
    }
  }
  function mark(which) {
    const buffered = !!bufferState && bufferState.end > bufferState.start;
    if (!buffered && !recording()) return;
    const t = buffered ? (reviewAt ?? bufferState.end) : elapsed();
    if (which === 'in') {
      markStart = t;
      if (!buffered) pairOpen = true;
      if (markEnd != null && markEnd <= t) markEnd = null;
      flash('in');
      status(tr('IN segnato a {0}. La registrazione continua: premi OUT alla fine della parte che ti interessa.', fmt(t)));
    } else if (markStart == null || t <= markStart) {
      status(
        markStart == null
          ? tr('Prima premi IN all’inizio della parte che ti interessa, poi OUT alla fine.')
          : tr('OUT deve venire dopo IN.')
      );
      return;
    } else {
      markEnd = t;
      // A second OUT corrects the pair just closed, a new IN opens another one.
      if (!buffered) {
        const pair = { start: markStart, end: t };
        if (pairOpen || !pairs.length) pairs.push(pair);
        else pairs[pairs.length - 1] = pair;
        pairOpen = false;
      }
      flash('out');
      status(
        buffered
          ? tr('OUT segnato a {0}, durata {1}. Premi Salva estratto.', fmt(t), fmt(t - markStart))
          : tr(
              'Intervallo {0} segnato, durata {1}. Lo ritrovi nel Clip Editor dopo Ferma. Un nuovo IN ne inizia un altro.',
              pairs.length,
              fmt(t - markStart)
            )
      );
    }
    controls();
  }
  el('recFinder').onclick = () => page('finder');
  function sourceInvalid(reason, detail = '') {
    if (sourceRevoked) return;
    sourceRevoked = true;
    if (reason === 'protected') {
      protectionSeen = true;
      protectionStop = !!recording() || finishing;
    }
    if (timer) cancelTimer(tr('Programmazione interrotta: sorgente non disponibile.'));
    const message =
      detail ||
      (reason === 'protected'
        ? tr('Riproduzione protetta rilevata: acquisizione interrotta.')
        : reason === 'layout'
          ? tr('Area browser modificata: acquisizione interrotta. Riapri l’anteprima.')
          : reason === 'navigation'
            ? tr('Pagina cambiata: continua a navigare e apri una nuova anteprima per acquisirla.')
            : reason === 'native-error'
              ? tr('Il motore Windows ha interrotto la cattura.')
              : tr('La sorgente è cambiata o è stata chiusa. Acquisizione interrotta.'));
    if (recording()) {
      writeError = message;
      stopDerived();
      stop();
      for (const t of stream?.getTracks() || []) t.stop();
      status(tr('{0} Salvataggio dei dati precedenti…', message));
    } else if (!starting && !finishing) {
      closeTracks();
      status(message);
    } else status(message);
    controls();
  }
  api.recorderSourceInvalid?.(sourceInvalid);
  el('recBrowserBack').onclick = async () => {
    if (timer || browserEdit || media || starting || finishing || dockBusy) return;
    if (stream) closeTracks();
    if (releasePromise) await releasePromise;
    page('finder');
  };
  for (const [quick, full] of [
    ['recQuickCrop', 'recCropAuto'],
    ['recQuickReset', 'recCropReset'],
    ['recQuickStart', 'recStart'],
    ['recQuickBuffer', 'recStartBuffer'],
    ['recQuickStop', 'recStop'],
    ['recQuickIn', 'recMarkIn'],
    ['recQuickOut', 'recMarkOut']
  ])
    el(quick).onclick = () => {
      if (!el(full).disabled) return el(full).onclick();
    };
  for (const [id, d] of [
    ['recScrollLeft', -1],
    ['recScrollRight', 1]
  ])
    el(id).onclick = async () => {
      if (browserEdit || media || starting || finishing || detecting || !api.finderScroll) return;
      try {
        const moved = await api.finderScroll(d);
        if (moved && stream) {
          crop = null;
          playerRect = null;
          cropCandidates = [];
          showCropCandidates();
          await detectCrop();
        } else if (!moved) status(tr('La pagina non può scorrere oltre in questa direzione.'));
      } catch (e) {
        status(error(e));
      }
    };

  el('recQuickEdit').onclick = beginBrowserEdit;
  el('recQuickApply').onclick = () => finishBrowserEdit(true);
  el('recQuickCancel').onclick = () => finishBrowserEdit(false);
  el('recCropGuide').onclick = () => {
    if (el('recCropGuide').disabled) return;
    guideEnabled = !guideEnabled;
    controls();
  };
  el('recCropRatio').onchange = () => {
    const r = Number(el('recCropRatio').value);
    if (crop && r > 0) {
      const next = RecorderCrop.expandAspect(crop, video.videoWidth, video.videoHeight, r);
      if (next) crop = next;
      else status(tr('Rapporto non applicabile senza tagliare l’area. Scegli Proporzioni libere.'));
    }
    controls();
  };
  el('recUpdateFfmpeg').onclick = async () => {
    if (updatingFfmpeg || stream || media || !api.recorderUpdateFfmpeg) return;
    updatingFfmpeg = true;
    controls();
    status(tr('Aggiornamento FFmpeg (download e verifica del pacchetto)…'));
    try {
      await api.recorderUpdateFfmpeg();
      status(tr('FFmpeg aggiornato. Riapri l’anteprima con Windows Graphics Capture.'));
    } catch (e) {
      status(error(e));
    } finally {
      updatingFfmpeg = false;
      controls();
    }
  };

  el('recRefresh').onclick = refresh;
  el('recChooseFolder').onclick = () => getFolder(true);
  el('recPreview').onclick = () => preview(false);
  el('recTimerArm').onclick = armTimer;
  el('recStart').onclick = () => record(false);
  el('recStartBuffer').onclick = () => record(true);
  el('recStop').onclick = stop;
  el('recCropAuto').onclick = findVideo;
  el('recCropManual').onclick = () => {
    cropMode = true;
    screen.classList.add('rec-selecting');
    status(tr('Trascina un rettangolo sull’anteprima video.'));
    controls();
  };
  el('recCropReset').onclick = () => {
    crop = null;
    playerRect = null;
    cropMode = false;
    cropCandidates = [];
    cropEditDirty = false;
    showCropCandidates();
    screen.classList.remove('rec-selecting');
    status(tr('Verrà registrata l’intera sorgente.'));
    controls();
  };
  el('recCropCandidates').onchange = e => selectCropCandidate(Number(e.target.value));
  for (const id of ['recCropX', 'recCropY', 'recCropW', 'recCropH'])
    el(id).oninput = () => {
      cropEditDirty = true;
      controls();
    };
  el('recCropApply').onclick = applyPixelCrop;
  el('recBufferSeek').oninput = e => seekBuffer(Number(e.target.value));
  el('recBufferPlay').onclick = () => {
    if (reviewPlay) {
      reviewPlay = false;
      review.pause();
      controls();
    } else seekBuffer(reviewAt ?? Math.max(bufferState.start, bufferState.end - 10), true);
  };
  el('recBack10').onclick = () => seekBuffer((reviewAt ?? bufferState.end) - 10);
  el('recForward10').onclick = () => seekBuffer((reviewAt ?? bufferState.end) + 10);
  el('recGoLive').onclick = () => (bufferState?.active ? goLive() : seekBuffer(bufferState.end));
  el('recReviewAudio').onchange = () => {
    review.muted = !el('recReviewAudio').checked || bufferState?.active || recording();
  };
  el('recExportRange').onclick = exportRange;
  el('recClearBuffer').onclick = clearBuffer;
  el('recMarkIn').onclick = () => mark('in');
  el('recMarkOut').onclick = () => mark('out');
  sources.onchange = () => {
    controls();
    if (typeof layoutFinder === 'function') layoutFinder(true);
    if (sources.value === 'internal-browser' && sourceList.find(s => s.id === 'internal-browser')?.available)
      return window.recorderSelectBrowser(true);
  };
  el('recAudio').onchange = el('recCursor').onchange = reopen;
  el('recOther').onclick = otherSource;
  el('recFormat').onchange = () => {
    try {
      localStorage.setItem('downlore-recorder-format', el('recFormat').value);
    } catch {}
    paintFile();
  };
  for (const t of TABS) {
    const b = el('recTab-' + t);
    b.onclick = () => showTab(t);
    b.onkeydown = e => {
      const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
      if (step) {
        e.preventDefault();
        showTab(TABS[(TABS.indexOf(t) + step + TABS.length) % TABS.length], true);
      }
    };
  }
  el('recOpenFolder').onclick = () => api.openFolder(result.path, true).catch(e => status(error(e)));
  el('recOpen').onclick = async () => {
    if (!result?.path || running || busy) return;
    const src = result.path,
      a = resultIsExtract ? null : markStart,
      b = resultIsExtract ? null : markEnd,
      marked = resultIsExtract ? [] : [...pairs];
    await openClip(src);
    if (clipSource === src) {
      if (a != null && a < clipDuration) markIn = Math.max(0, a);
      if (b != null && b > inAt()) markOut = Math.min(clipDuration, b);
      seekTo(inAt());
      refreshClip();
      if (marked.length && typeof importSegments === 'function') importSegments(marked);
    }
  };
  document.addEventListener('keydown', e => {
    if (browserEdit && e.key === 'Escape') {
      e.preventDefault();
      finishBrowserEdit(false);
      return;
    }
    if (
      el('recorderPage').hidden ||
      (!recording() && !bufferState) ||
      e.ctrlKey ||
      e.altKey ||
      e.metaKey ||
      e.repeat ||
      (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target?.tagName) && e.target?.id !== 'recBufferSeek')
    )
      return;
    const k = e.key.toLowerCase();
    if (k === 'i' || k === 'o') {
      mark(k === 'i' ? 'in' : 'out');
      e.preventDefault();
    }
  });
  api.recorderCloseRequest(() => {
    page('recorder');
    if (timerWaiting()) {
      status(tr('Per chiudere Downlore, annulla la registrazione programmata.'));
      return;
    }
    status(tr('Per chiudere Downlore, ferma la cattura, attendi le esportazioni e salva gli estratti desiderati.'));
  });
  window.recorderCanNavigate = name => {
    if (name !== 'recorder' && timer) {
      status(tr('Ferma o annulla il REC programmato prima di cambiare sezione.'));
      return false;
    }
    if (
      name !== 'recorder' &&
      sources.value === 'internal-browser' &&
      (browserEditOpening || browserEdit || starting || media || finishing || dockBusy)
    ) {
      status(
        browserEdit
          ? tr('Conferma o annulla il ritaglio prima di passare a un’altra sezione.')
          : tr('Ferma la cattura dal browser prima di passare a un’altra sezione.')
      );
      return false;
    }
    return true;
  };
  window.recorderPageChange = name => {
    if (name === 'recorder') {
      if (!stream && !media && !starting)
        refresh().then(() => {
          if (
            !stream &&
            !starting &&
            !media &&
            !el('recorderPage').hidden &&
            sources.value === 'internal-browser' &&
            sourceList.find(s => s.id === 'internal-browser')?.available
          )
            return window.recorderSelectBrowser(true);
        });
      if (stream) {
        previousFrames = video.getVideoPlaybackQuality?.().totalVideoFrames || 0;
        blackCount = stalled = 0;
        lastStats = performance.now();
      }
      getFolder();
      if (bufferMode || bufferState) pollBuffer();
      controls();
    } else {
      if (reviewPlay) {
        reviewPlay = false;
        review.pause();
      }
      if (stream && !media && !starting) closeTracks();
    }
  };
  el('recDiagnostics').onclick = openDiagnostics;
  el('diagOpen').onclick = openDiagnostics;
  diagnosticInfo();
  try {
    if (localStorage.getItem('downlore-recorder-format') === 'webm') el('recFormat').value = 'webm';
  } catch {}
  resetStats();
  controls();
})();
