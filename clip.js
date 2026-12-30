let remote = false,
  remoteInput = '',
  replaceId = null,
  clipSource = '',
  clipDuration = 0,
  clipFPS = 25,
  markIn = null,
  markOut = null,
  previewBusy = false;
// A point not chosen is null, never a silent start or end of the video.
const inAt = () => markIn ?? 0,
  outAt = () => markOut ?? clipDuration,
  hasRange = () => markIn !== null && markOut !== null && markOut > markIn,
  pointText = t => (t === null ? '' : timecode(t));
const player = $('clipPlayer'),
  seek = $('clipSeek');
let clipHeights = [],
  previewMode = '',
  clipOriginalTitle = '',
  scrubActive = false,
  scrubTarget = null,
  lastScrub = 0;
let speed = 0,
  reverseTimer = null,
  reverseClock = 0,
  reverseTarget = 0;
const rateSteps = [1, 2, 4, 8];
let previewProgressStarted = 0;
function previewEta(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  let n = Math.round(seconds);
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .map(x => String(x).padStart(2, '0'))
    .slice(n >= 3600 ? 0 : 1)
    .join(':');
}
function showPreviewProgress(p) {
  if (!previewBusy || (p.token && p.token !== previewToken)) return;
  const bar = $('clipProgressBar'),
    stage = $('clipProgressStage'),
    pct = $('clipProgressPct'),
    eta = $('clipProgressEta');
  $('clipProgressPanel').hidden = false;
  stage.textContent = p.detail || tr('Preparazione anteprima…');
  const known = typeof p.percent === 'number' && Number.isFinite(p.percent);
  if (known) {
    bar.value = Math.max(0, Math.min(100, p.percent));
    pct.textContent = Math.round(bar.value) + '%';
  } else {
    bar.removeAttribute('value');
    pct.textContent = '';
  }
  bar.style.setProperty(
    '--bar',
    p.phase === 'conversion' ? 'var(--violet)' : p.phase === 'complete' ? 'var(--green)' : 'var(--blue)'
  );
  const remaining = previewEta(p.eta),
    elapsed = previewEta((Date.now() - previewProgressStarted) / 1000);
  eta.textContent =
    p.phase === 'complete'
      ? tr('Anteprima pronta')
      : (remaining ? tr('Tempo residuo stimato: {0}', remaining) : tr('Tempo residuo non ancora disponibile')) +
        (elapsed ? ' · ' + tr('trascorso {0}', elapsed) : '');
}
let stopPreviewLines = null;
function beginPreviewProgress() {
  stopPreviewLines?.();
  stopPreviewLines = window.WaitingLines?.start($('clipProgressLine'));
  previewProgressStarted = Date.now();
  showPreviewProgress({ phase: 'inspect', detail: tr('Preparazione anteprima…'), percent: null, eta: null });
}
function finishPreviewProgress() {
  stopPreviewLines?.();
  stopPreviewLines = null;
  $('clipProgressPanel').hidden = true;
}
// Every request has its own token: an answer or a progress event that belongs
// to a cancelled or replaced preview is ignored wherever it arrives.
let previewToken = null,
  openPreview = null,
  beforePreview = null;
const ownsPreview = token => token !== null && token === previewToken;
const previewMessage = e => String(e?.message || e).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '');
function startPreview(source, status) {
  beforePreview = openPreview && clipSource === source ? { ...openPreview, markIn, markOut, at: displayPosition() } : null;
  const token = (previewToken = crypto.randomUUID());
  previewBusy = true;
  busy = true;
  clipSource = '';
  shownFrame = null;
  openPreview = null;
  resetAnalysis();
  clearScrub();
  clipHeights = [];
  previewMode = '';
  $('clipQualityInfo').hidden = true;
  $('clipQualityLabel').hidden = !remote;
  $('proxyOnline').hidden = true;
  beginPreviewProgress();
  syncControls();
  stopTransport();
  player.removeAttribute('src');
  player.load();
  $('clipStatus').textContent = status;
  refreshClip();
  return token;
}
function endPreview() {
  previewToken = null;
  previewBusy = false;
  busy = false;
  finishPreviewProgress();
  syncControls();
  refreshClip();
  showCutHint();
  if (clipSource) {
    startAnalysis(openPreview?.data.url || '');
    focusClip();
  }
}
// Reopening the same video, for instance as a temporary preview, keeps the
// points already chosen.
function showPreview(source, data, previous) {
  clipDuration = Number(data.duration) || 0;
  clipFPS = data.fps;
  const keep = previous && (previous.markOut ?? 0) <= clipDuration + 0.05 && (previous.markIn ?? 0) < clipDuration;
  markIn = keep ? previous.markIn : null;
  markOut = keep && previous.markOut !== null ? Math.min(previous.markOut, clipDuration) : null;
  resetHistory();
  resetTimeline();
  clearScrub();
  seek.max = clipDuration;
  seek.step = 1 / clipFPS;
  clipSource = source;
  openPreview = { data, source };
  player.src = data.url;
  if (keep && previous.at > 0) scrubTarget = Math.min(previous.at, clipDuration);
  applyPendingEdit(source);
}
function cancelPreview() {
  if (!previewToken) return;
  const token = previewToken,
    previous = beforePreview;
  api.previewCancel?.(token)?.catch?.(() => {});
  if (previous) {
    if (remote) {
      clipHeights = previous.data.heights || [];
      previewMode = previous.data.mode || 'direct';
    }
    showPreview(previous.source, previous.data, previous);
  }
  if (remote) $('proxyOnline').hidden = !!previous && previous.data.mode === 'proxy';
  $('clipStatus').textContent = previous
    ? tr('Preparazione annullata. È di nuovo aperta l’anteprima precedente.')
    : tr('Preparazione annullata.');
  endPreview();
  if (remote && previous) showClipQuality();
}
$('clipProgressCancel').onclick = cancelPreview;
if (api.previewProgress) api.previewProgress(showPreviewProgress);
function clearReverse() {
  if (reverseTimer !== null) {
    clearInterval(reverseTimer);
    reverseTimer = null;
  }
}
function paintTransport() {
  const available = Boolean(clipSource) && !previewBusy;
  for (const id of [
    'timelineIn',
    'timelineOut',
    'prevFrame',
    'nextFrame',
    'goIn',
    'goOut',
    'reversePlay',
    'pausePlay',
    'forwardPlay'
  ])
    $(id).disabled = !available;
  seek.disabled = !available;
  if (markIn === null) $('goIn').disabled = true;
  if (markOut === null) $('goOut').disabled = true;
  $('playbackSpeed').textContent = speed === 0 ? tr('Pausa') : (speed < 0 ? '−' : '') + Math.abs(speed) + '×';
  $('reversePlay').classList.toggle('active', speed < 0);
  $('pausePlay').classList.toggle('active', speed === 0);
  $('forwardPlay').classList.toggle('active', speed > 0);
}
function stopTransport() {
  clearReverse();
  speed = 0;
  player.pause();
  player.playbackRate = 1;
  paintTransport();
}
function changeSpeed(direction) {
  if (!clipSource || previewBusy) return;
  clearScrub();
  const current = Math.abs(speed);
  const next = Math.sign(speed) === direction ? rateSteps.find(r => r > current) || rateSteps.at(-1) : 1;
  clearReverse();
  speed = direction * next;
  if (direction > 0) {
    player.playbackRate = next;
    player.play().catch(e => {
      if (speed > 0) {
        stopTransport();
        $('clipStatus').textContent = tr('Riproduzione non disponibile: {0}', e.message);
      }
    });
  } else {
    player.pause();
    player.playbackRate = 1;
    reverseTarget = player.currentTime || 0;
    reverseClock = performance.now();
    reverseTimer = setInterval(reverseTick, 100);
  }
  paintTransport();
}
function reverseTick() {
  if (speed >= 0 || !clipSource || $('clipPage').hidden) {
    stopTransport();
    return;
  }
  const now = performance.now(),
    delta = Math.max(0, Math.min(0.5, (now - reverseClock) / 1000));
  reverseClock = now;
  if (player.seeking) return;
  const loop = $('loopClip').checked && hasRange(),
    lower = loop ? markIn : 0;
  let next = reverseTarget + delta * speed;
  if (next <= lower) {
    if (loop) {
      next = Math.max(markIn, markOut - 1 / clipFPS);
    } else {
      player.currentTime = 0;
      stopTransport();
      refreshClip();
      return;
    }
  }
  reverseTarget = Math.min(clipDuration, Math.max(lower, next));
  player.currentTime = reverseTarget;
  refreshClip();
}
function displayPosition() {
  return scrubTarget ?? player.currentTime ?? 0;
}
function seekTo(t) {
  if (!clipSource || !Number.isFinite(t)) return;
  const target = Math.max(0, Math.min(clipDuration, t));
  scrubTarget = target;
  reverseTarget = target;
  followPlayhead = true;
  if (!player.seeking && Math.abs(player.currentTime - target) < 0.0001) {
    scrubTarget = null;
    refreshClip();
    return;
  }
  try {
    player.currentTime = target;
  } catch (e) {
    $('clipStatus').textContent = tr('Attendi il caricamento del video.');
  }
  refreshClip();
}
function beginScrub() {
  if (!clipSource) return;
  scrubActive = true;
  stopTransport();
  lastScrub = -1000;
}
function scrubInput() {
  const t = Number(seek.value);
  if (!clipSource || !Number.isFinite(t)) return;
  scrubTarget = t;
  reverseTarget = t;
  followPlayhead = false;
  const now = performance.now();
  if (!scrubActive || now - lastScrub >= 90) {
    lastScrub = now;
    try {
      player.currentTime = t;
    } catch {}
  }
  refreshClip();
}
function endScrub() {
  if (!scrubActive) return;
  const t = scrubTarget ?? Number(seek.value);
  scrubActive = false;
  seekTo(t);
}
function clearScrub() {
  scrubActive = false;
  scrubTarget = null;
}
player.onseeked = () => {
  if (!scrubActive) {
    const desired = scrubTarget;
    scrubTarget = null;
    if (desired !== null && Math.abs(player.currentTime - desired) > 1 && previewMode === 'direct') {
      $('clipStatus').textContent = tr('Il flusso diretto non supporta la ricerca precisa: usa l’anteprima temporanea.');
      $('proxyOnline').hidden = false;
    }
  }
  refreshClip();
};
player.onloadedmetadata = () => {
  if (remote && previewMode === 'direct' && Number.isFinite(player.duration) && player.duration > 0 && !clipDuration) {
    clipDuration = player.duration;
    seek.max = clipDuration;
    resetTimeline();
  }
  if (scrubTarget !== null && !scrubActive)
    try {
      player.currentTime = scrubTarget;
    } catch {}
  refreshClip();
};
$('reversePlay').onclick = () => changeSpeed(-1);
$('pausePlay').onclick = stopTransport;
$('forwardPlay').onclick = () => changeSpeed(1);
player.onplay = () => {
  clearReverse();
  if (speed <= 0) speed = player.playbackRate || 1;
  paintTransport();
};
player.onpause = () => {
  if (speed > 0) {
    speed = 0;
    player.playbackRate = 1;
    paintTransport();
  }
};
player.onended = () => {
  if ($('loopClip').checked && speed > 0) {
    seekTo(inAt());
    player.play().catch(() => stopTransport());
  } else stopTransport();
};

function page(name) {
  if (window.recorderCanNavigate && !window.recorderCanNavigate(name)) return;
  const pages = {
    download: 'downloadPage',
    clip: 'clipPage',
    finder: 'finderPage',
    recorder: 'recorderPage',
    archive: 'archivePage',
    reports: 'reportsPage',
    settings: 'settingsPage'
  };
  if (!pages[name]) return;
  for (let [n, id] of Object.entries(pages)) $(id).hidden = n !== name;
  document
    .querySelectorAll('nav [data-page]')
    .forEach(b => b.classList.toggle('selected', b.dataset.page === (name === 'reports' ? 'archive' : name)));
  if (name === 'archive') renderArchive();
  if (name === 'settings') paintPreviewCache();
  if (name !== 'clip') stopTransport();
  else requestAnimationFrame?.(() => drawStrip());
  if (typeof window.recorderPageChange === 'function') window.recorderPageChange(name);
  window.scrollTo(0, 0);
  if (typeof layoutFinder === 'function') {
    layoutFinder(true);
    if (name === 'finder') requestAnimationFrame(() => layoutFinder());
  }
}
document.querySelectorAll('[data-page]').forEach(b => (b.onclick = () => page(b.dataset.page)));
function timecode(t) {
  let n = Math.max(0, Math.round(t * 1000));
  return (
    [Math.floor(n / 3600000), Math.floor(n / 60000) % 60, Math.floor(n / 1000) % 60]
      .map(x => String(x).padStart(2, '0'))
      .join(':') +
    '.' +
    String(n % 1000).padStart(3, '0')
  );
}
let timelineZoom = 1,
  timelineStart = 0,
  followPlayhead = true,
  tickKey = '';
function parseTimecode(value) {
  const str = String(value).trim().replace(',', '.');
  if (!str) throw Error(tr('Timecode vuoto'));
  if (/^\d+(?:\.\d{1,3})?$/.test(str)) return Number(str);
  const parts = str.split(':');
  if (
    parts.length < 2 ||
    parts.length > 3 ||
    !parts.slice(0, -1).every(v => /^\d+$/.test(v)) ||
    !/^\d{1,2}(?:\.\d{1,3})?$/.test(parts.at(-1))
  )
    throw Error(tr('Usa HH:MM:SS.mmm o secondi'));
  const nums = parts.map(Number);
  if (nums.at(-1) >= 60 || (nums.length === 3 && nums[1] >= 60)) throw Error(tr('Timecode non valido'));
  return nums.reduce((a, n) => a * 60 + n, 0);
}
function resetTimeline() {
  timelineZoom = 1;
  timelineStart = 0;
  followPlayhead = true;
  tickKey = '';
}
function timelineRange() {
  const span = clipDuration > 0 ? clipDuration / timelineZoom : 1;
  timelineStart = Math.max(0, Math.min(Math.max(0, clipDuration - span), timelineStart));
  let t = displayPosition();
  if (followPlayhead && (t < timelineStart || t > timelineStart + span)) {
    timelineStart = Math.max(0, Math.min(clipDuration - span, t - span / 2));
  }
  return [timelineStart, timelineStart + span, span];
}
function setZoom(factor) {
  if (!clipSource) return;
  const max = Math.max(
    1,
    Math.min(64, 2 ** Math.max(0, Math.floor(Math.log2(Math.max(1, clipDuration / Math.max(1, 4 / clipFPS))))))
  );
  timelineZoom = Math.max(1, Math.min(max, factor));
  timelineStart = (player.currentTime || 0) - clipDuration / timelineZoom / 2;
  followPlayhead = true;
  refreshClip();
}
function updateTimeline() {
  const [left, right, span] = timelineRange(),
    position = displayPosition();
  if (!scrubActive) {
    seek.min = left;
    seek.max = right;
    seek.value = Math.max(left, Math.min(right, position));
    seek.step = 'any';
  }
  const a = Math.max(left, Math.min(right, inAt())),
    b = Math.max(left, Math.min(right, outAt()));
  $('selection').hidden = !hasRange();
  $('selection').style.left = ((a - left) / span) * 100 + '%';
  $('selection').style.width = (Math.max(0, b - a) / span) * 100 + '%';
  $('timelinePan').max = Math.max(0, clipDuration - span);
  $('timelinePan').value = left;
  $('timelinePan').disabled = !clipSource || timelineZoom <= 1;
  $('zoomValue').textContent = timelineZoom + '×';
  $('zoomIn').disabled = !clipSource || timelineZoom >= 64 || span <= 1;
  $('zoomOut').disabled = $('zoomFit').disabled = !clipSource || timelineZoom <= 1;
  placeHandles(markIn, markOut, left, span);
  drawStrip();
  $('timelineWindow').textContent = timecode(left) + ' — ' + timecode(right);
  renderLane(left, right);
  const key = left.toFixed(3) + ':' + right.toFixed(3);
  if (key !== tickKey) {
    tickKey = key;
    const ticks = $('timelineTicks');
    ticks.replaceChildren();
    for (let i = 0; i < 5; i++) {
      let el = document.createElement('span');
      el.textContent = timecode(left + (span * i) / 4).slice(0, 8);
      ticks.append(el);
    }
  }
}
function updateEdit(id, t) {
  const input = $(id);
  if (document.activeElement !== input) input.value = pointText(t);
  input.disabled = !clipSource || previewBusy;
}
function refreshClip() {
  $('clipTime').textContent = timecode(displayPosition());
  $('inTime').textContent = pointText(markIn);
  $('outTime').textContent = pointText(markOut);
  $('clipLength').textContent = hasRange() ? timecode(markOut - markIn) : '—';
  updateTimeline();
  updateEdit('inEdit', markIn);
  updateEdit('outEdit', markOut);
  updateEdit('playheadEdit', displayPosition());
  $('queueClip').disabled = !clipSource || previewBusy || running || busy || (!hasRange() && !clipSegments.length);
  renderSegments();
  checkCutPoint();
  paintTransport();
}
$('zoomIn').onclick = () => setZoom(timelineZoom * 2);
$('zoomOut').onclick = () => setZoom(timelineZoom / 2);
$('zoomFit').onclick = () => setZoom(1);
$('timelinePan').oninput = () => {
  timelineStart = Number($('timelinePan').value);
  followPlayhead = false;
  refreshClip();
};
function bindTimecode(id, fn, current, clear = null) {
  const input = $(id);
  const commit = () => {
    if (!clipSource) return;
    if (clear && !input.value.trim()) {
      clear();
      return;
    }
    try {
      const value = parseTimecode(input.value);
      if (!Number.isFinite(value) || value < 0 || value > clipDuration + 0.001) throw Error(tr('Timecode fuori dal video'));
      withHistory(() => fn(Math.min(clipDuration, value)));
      input.value = pointText(current());
    } catch (e) {
      $('clipStatus').textContent = e.message;
      input.value = pointText(current());
    }
    refreshClip();
  };
  input.onchange = commit;
  input.onkeydown = e => {
    if (e.key === 'Enter') {
      commit();
      e.preventDefault();
      input.blur();
    } else if (e.key === 'Escape') {
      input.value = pointText(current());
      input.blur();
    }
  };
}
const typedMark = (which, change) => {
  const kept = keepReplacedPair(which, change);
  if (kept) $('clipStatus').textContent = tr('{0}IN e OUT indicano ora una nuova parte.', kept);
};
bindTimecode(
  'inEdit',
  t => {
    if (t >= outAt()) throw Error(tr('IN deve precedere OUT'));
    typedMark('in', () => {
      markIn = t;
    });
  },
  () => markIn,
  () => clearMarks('in')
);
bindTimecode(
  'outEdit',
  t => {
    if (t <= inAt()) throw Error(tr('OUT deve seguire IN'));
    typedMark('out', () => {
      markOut = t;
    });
  },
  () => markOut,
  () => clearMarks('out')
);
bindTimecode(
  'playheadEdit',
  t => {
    stopTransport();
    seekTo(t);
  },
  () => displayPosition()
);
async function openClip(src) {
  if (running || busy || previewBusy || !canLeaveSegments(src)) return;
  page('clip');
  segmentsFor(src);
  remote = false;
  replaceId = null;
  remoteInput = '';
  const token = startPreview(src, tr('Preparazione anteprima locale…'));
  try {
    const data = await api.clipPreview(src, token);
    if (!ownsPreview(token)) return;
    showPreview(src, data, beforePreview);
    $('clipName').value = tr(
      '{0} - estratto',
      src
        .split(/[\\/]/)
        .pop()
        .replace(/\.[^.]+$/, '')
    );
    $('clipStatus').textContent = src;
  } catch (e) {
    if (ownsPreview(token)) $('clipStatus').textContent = previewMessage(e);
  } finally {
    if (ownsPreview(token)) endPreview();
  }
}
$('openClip').onclick = async () => {
  let [src] = await api.local();
  if (src) openClip(src);
};
player.ontimeupdate = () => {
  if (!scrubActive && scrubTarget === null && speed > 0 && $('loopClip').checked && hasRange() && player.currentTime >= markOut)
    seekTo(markIn);
  refreshClip();
};
player.onerror = () => {
  stopTransport();
  if (remote && remoteInput) {
    clipSource = '';
    $('clipStatus').textContent = tr('Riproduzione diretta non disponibile. Puoi provare l’anteprima temporanea.');
    $('proxyOnline').hidden = false;
    refreshClip();
  } else $('clipStatus').textContent = tr('Impossibile riprodurre anteprima');
};
seek.onpointerdown = beginScrub;
seek.oninput = scrubInput;
seek.onchange = () => {
  if (scrubActive) endScrub();
  else seekTo(Number(seek.value));
};
seek.onpointerup = endScrub;
seek.onpointercancel = endScrub;
window.addEventListener('pointerup', endScrub);
function chosenHeight() {
  const cap = Number($('clipQuality').value) || Infinity;
  return Math.max(0, ...clipHeights.filter(h => h <= cap));
}
function showClipQuality() {
  if (!remote) return;
  const max = Math.max(0, ...clipHeights),
    target = chosenHeight();
  const text = [
    previewMode === 'proxy'
      ? tr('Anteprima: max 480p')
      : previewMode === 'direct'
        ? tr('Anteprima: diretta')
        : tr('Anteprima separata'),
    max ? tr('Sorgente: fino a {0}p', max) : tr('Risoluzione sorgente non nota'),
    target ? tr('Esportazione prevista: {0}p', target) : tr('Esportazione: massima disponibile')
  ];
  $('clipQualityInfo').textContent =
    text.join(' · ') +
    (max && max <= 480 ? ' — ' + tr('Seleziona una sorgente master o il link della pagina per cercare qualità maggiori.') : '');
  $('clipQualityInfo').hidden = false;
}
$('clipQuality').onchange = showClipQuality;
// The two modes are explicit. Fast exists only as a direct copy to MP4: the
// format menu shows it and comes back as it was with the precise cut.
let preciseFormat = 'smart',
  cutTimer = null,
  cutRequest = 0,
  cutAsked = '';
function setCut(fast) {
  const menu = $('clipPreset');
  if (fast && menu.value !== 'remux') {
    preciseFormat = menu.value || 'smart';
    menu.value = 'remux';
  } else if (!fast && menu.value === 'remux') menu.value = preciseFormat;
  showCutHint();
  if (clipSource) focusClip();
}
function showCutHint() {
  const p = $('clipPreset').value,
    fast = p === 'remux';
  $('clipPreset').disabled = fast;
  for (const [id, on] of [
    ['cutPrecise', !fast],
    ['cutFast', fast]
  ]) {
    $(id).classList.toggle('on', on);
    $(id).setAttribute('aria-pressed', String(on));
  }
  cutAsked = '';
  $('clipCutHint').textContent = !fast
    ? p === 'wav'
      ? tr('Solo audio, 48 kHz, sul punto esatto.')
      : tr('Esatto al fotogramma, con ricodifica.')
    : remote
      ? tr('Veloce, qualità originale. Lo scarto dipende dal sito: trovi la durata reale nel rapporto.')
      : tr('Veloce, qualità originale. Non è esatto: può partire prima di IN e finire qualche fotogramma dopo OUT.');
  checkCutPoint();
}
// Local files: say now how early the fast cut would begin.
function checkCutPoint() {
  if ($('clipPreset').value !== 'remux' || remote || !clipSource || previewBusy || !api.cutPoint) return;
  const key = clipSource + '|' + markIn;
  if (key === cutAsked) return;
  cutAsked = key;
  clearTimeout(cutTimer);
  const request = ++cutRequest,
    start = inAt();
  cutTimer = setTimeout(
    () =>
      api
        .cutPoint(clipSource, start)
        .then(at => {
          if (request !== cutRequest || $('clipPreset').value !== 'remux') return;
          const early = at === null ? null : start - at;
          $('clipCutHint').textContent =
            early === null
              ? tr('Veloce, qualità originale. Punto di partenza non verificabile in questo file.')
              : early < 0.0005
                ? tr('Veloce, qualità originale. Parte esattamente da IN.')
                : tr('Veloce, qualità originale. Partirà {0} s prima di IN.', I18n.decimal(early.toFixed(2)));
        })
        .catch(() => {}),
    250
  );
}
$('cutPrecise').onclick = () => setCut(false);
$('cutFast').onclick = () => setCut(true);
$('clipPreset').onchange = showCutHint;
showCutHint();
// The frame on screen, as reported by the player itself. While playing, the
// clock runs ahead of the picture: a mark must follow the eyes, not the clock.
let shownFrame = null;
function watchFrames() {
  if (!player.requestVideoFrameCallback) return;
  player.requestVideoFrameCallback((_, data) => {
    shownFrame = data.mediaTime;
    watchFrames();
  });
}
watchFrames();
const STEP_IN = 0.0004; // just inside a frame: never on the border of two
function currentFrame() {
  const at = displayPosition(),
    frame = 1 / clipFPS,
    late = player.paused ? 1.5 * frame : Math.max(0.25, 3 * frame);
  if (shownFrame !== null && shownFrame <= at + frame / 2 && at - shownFrame <= late) return shownFrame;
  return Math.max(0, Math.floor(at * clipFPS + 0.02) / clipFPS);
}
// Rule: the first exported frame is the one seen at IN, the last one is the
// one seen at OUT. OUT is therefore stored as the end of that frame.
// A new IN past the old OUT starts a new selection, instead of being pulled
// back to it: the old OUT goes away. The reverse is true for OUT before IN.
function mark(which) {
  if (!clipSource) return;
  const frame = 1 / clipFPS,
    start = currentFrame(),
    end = Math.min(clipDuration, start + frame);
  let note = '';
  withHistory(() => {
    const kept = keepReplacedPair(which, () => {
      if (which === 'in') {
        if (markOut !== null && start >= markOut - frame / 2) {
          note = tr('{0}IN impostato. Ora segna il nuovo OUT.', collectSelection());
          activeSegment = null;
          markOut = null;
        }
        markIn = Math.max(0, Math.min(start, outAt() - frame));
      } else {
        if (markIn !== null && end <= markIn + frame / 2) {
          note = tr('{0}OUT impostato. Ora segna il nuovo IN.', collectSelection());
          activeSegment = null;
          markIn = null;
        }
        markOut = Math.max(end, inAt() + Math.min(frame, clipDuration - inAt()));
      }
    });
    if (kept) note = tr('{0}IN e OUT indicano ora una nuova parte.', kept);
  });
  if (note) $('clipStatus').textContent = note;
  refreshClip();
}
function stepFrame(direction) {
  if (!clipSource) return;
  const from = currentFrame();
  stopTransport();
  seekTo(Math.max(0, from + direction / clipFPS) + STEP_IN);
}
const lastFrame = () => Math.max(inAt(), outAt() - 0.5 / clipFPS);
// Take a point away. The intervals already in the list are not touched.
function clearMarks(which) {
  if (!clipSource || previewBusy) return;
  withHistory(() => {
    if (which !== 'out') markIn = null;
    if (which !== 'in') markOut = null;
  });
  $('clipStatus').textContent = tr(
    '{0} Ctrl+Z per ripristinare.',
    which === 'in' ? tr('IN eliminato.') : which === 'out' ? tr('OUT eliminato.') : tr('IN e OUT eliminati.')
  );
  refreshClip();
  focusClip();
}
$('timelineIn').onclick = () => mark('in');
$('timelineOut').onclick = () => mark('out');
$('goIn').onclick = () => seekTo(inAt() + STEP_IN);
$('goOut').onclick = () => seekTo(lastFrame());
$('prevFrame').onclick = () => stepFrame(-1);
$('nextFrame').onclick = () => stepFrame(1);
let remoteHint = null;
async function openOnline(url, temporary = false, jobId = null, hint = null) {
  if (running || busy || previewBusy) return;
  page('clip');
  $('clipUrl').value = url || '';
  try {
    url = valid(url);
  } catch (e) {
    $('clipStatus').textContent = tr('Inserisci un URL HTTP/HTTPS valido');
    return;
  }
  if (!canLeaveSegments(url)) {
    $('clipUrl').value = segmentSource;
    return;
  }
  segmentsFor(url);
  remote = true;
  if (hint) remoteHint = hint;
  else if (remoteInput !== url) remoteHint = null;
  remoteInput = url;
  replaceId = jobId || replaceId;
  const token = startPreview(
    url,
    temporary ? tr('Preparazione dell’anteprima temporanea (uscita max 480p)…') : tr('Ricerca di un flusso riproducibile…')
  );
  try {
    const data = await api.onlinePreview(url, temporary, remoteHint?.duration ? { duration: remoteHint.duration } : null, token);
    if (!ownsPreview(token)) return;
    clipHeights = data.heights?.length ? data.heights : remoteHint?.expectedHeight ? [remoteHint.expectedHeight] : [];
    clipOriginalTitle = remoteHint?.title || data.title || tr('Video');
    if (data.needsProxy) {
      showClipQuality();
      const large = data.previewSource?.mayBeLarge;
      $('proxyOnline').hidden = false;
      $('proxyOnline').textContent = large
        ? tr('Crea anteprima 480p (sorgente più grande o non nota)')
        : tr('Crea anteprima temporanea (max 480p)');
      $('clipStatus').textContent = tr(
        'Nessun flusso diretto compatibile. Puoi creare una copia temporanea a 480p.{0}',
        large ? ' ' + tr('Potrebbe essere necessario trasferire una sorgente di risoluzione superiore.') : ''
      );
      return;
    }
    const name = beforePreview ? $('clipName').value : '';
    showPreview(url, data, beforePreview);
    previewMode = data.mode || 'direct';
    $('clipName').value = name || tr('{0} - estratto', clipOriginalTitle || tr('Video'));
    showClipQuality();
    $('clipStatus').textContent =
      data.mode !== 'proxy'
        ? tr('Anteprima diretta · seleziona IN e OUT')
        : data.cached
          ? tr('Anteprima temporanea già pronta')
          : tr('Anteprima temporanea pronta');
    if (data.mode !== 'proxy') {
      $('proxyOnline').textContent = tr('Crea anteprima temporanea (max 480p)');
      $('proxyOnline').hidden = false;
    }
  } catch (e) {
    if (ownsPreview(token)) {
      $('clipStatus').textContent = previewMessage(e);
      $('proxyOnline').hidden = false;
    }
  } finally {
    if (ownsPreview(token)) endPreview();
  }
}
$('openOnline').onclick = () => openOnline($('clipUrl').value, false, replaceId);
$('proxyOnline').onclick = () => openOnline(remoteInput, true, replaceId);
$('clipUrl').oninput = () => {
  replaceId = null;
};
$('queueClip').onclick = () => {
  if (!clipSource || running || busy || (!hasRange() && !clipSegments.length)) return;
  try {
    queueSegments();
  } catch (e) {
    $('clipStatus').textContent = e.message;
  }
};
// Shortcuts must survive ordinary use of the panel. Letters stay text only in
// real text fields: a timecode never contains them, and a closed menu does
// not need them once the choice is made.
function focusClip() {
  const stage = $('clipStage');
  stage.focus?.({ preventScroll: true });
}
for (const id of ['clipPreset', 'clipQuality']) $(id).addEventListener?.('change', focusClip);
$('clipName').onkeydown = e => {
  if (e.key === 'Enter' || e.key === 'Escape') {
    e.preventDefault();
    focusClip();
  }
};
$('clipUrl').onkeydown = e => {
  if (e.key === 'Enter' && !$('openOnline').disabled) {
    e.preventDefault();
    $('openOnline').onclick();
  }
};
function clipKey(e) {
  if (!$('markMenu').hidden) return;
  if (previewBusy && e.key === 'Escape' && !$('clipPage').hidden) {
    e.preventDefault();
    cancelPreview();
    return;
  }
  if (!$('clipPage').hidden && clipSource && !previewBusy && undoKey(e)) {
    e.preventDefault();
    e.stopPropagation?.();
    return;
  }
  if ($('clipPage').hidden || !clipSource || previewBusy || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
  const target = e.target,
    tag = target?.tagName || '',
    type = target?.type || '',
    k = String(e.key).toLowerCase(),
    letter = ['i', 'o', 'j', 'k', 'l', 'a'].includes(k);
  const timecodeField = tag === 'INPUT' && ['inEdit', 'outEdit', 'playheadEdit'].includes(target?.id);
  if (timecodeField && letter) {
    target.blur?.();
    focusClip();
  } else if (tag === 'SELECT') {
    if (!letter) return;
    focusClip();
  } else if (
    target?.isContentEditable ||
    tag === 'TEXTAREA' ||
    (tag === 'INPUT' && !['range', 'checkbox', 'button'].includes(type))
  )
    return;
  if (k === 'i') mark('in');
  else if (k === 'o') mark('out');
  else if (k === 'j') {
    if (!e.repeat) changeSpeed(-1);
  } else if (k === 'k') stopTransport();
  else if (k === 'l') {
    if (!e.repeat) changeSpeed(1);
  } else if (k === 'a') {
    if (!e.repeat) addSegment();
  } else if (k === 'enter') {
    if (tag === 'BUTTON' || type === 'checkbox') return;
    addSegment();
  } else if (k === ' ') {
    if (tag === 'BUTTON' || type === 'checkbox') return;
    if (speed !== 0 || !player.paused) stopTransport();
    else changeSpeed(1);
  } else if (k === 'arrowleft') $('prevFrame').onclick();
  else if (k === 'arrowright') $('nextFrame').onclick();
  else return;
  e.preventDefault();
  e.stopPropagation?.();
}
// Capture phase: the native video controls and focused buttons cannot
// consume the key first.
document.addEventListener('keydown', clipKey, true);
// Settings: space used by the previews of this session.
async function paintPreviewCache(change) {
  if (!api.previewCacheInfo) return;
  const label = $('previewCacheInfo'),
    button = $('previewCacheClear');
  button.disabled = true;
  try {
    const i = await (change || api.previewCacheInfo());
    label.textContent = i.bytes
      ? tr('{0} MB occupati dalle anteprime.', i.bytes / 1048576 < 1 ? tr('Meno di 1') : Math.round(i.bytes / 1048576))
      : tr('Nessuna anteprima in memoria.');
    button.disabled = !i.bytes || busy;
  } catch (e) {
    label.textContent = previewMessage(e);
  }
}
$('previewCacheClear').onclick = () => {
  if (!busy) paintPreviewCache(api.previewCacheClear(openPreview?.data.url || ''));
};
refreshClip();
