'use strict';
// Filmstrip, waveform and edge handles. Everything is drawn on one canvas
// under the existing seek control: the player and the shortcuts never wait.
const TIMELINE_STEPS = [
  0.04, 0.08, 0.12, 0.2, 0.3, 0.4, 0.6, 0.8, 1, 1.5, 2, 3, 4, 5, 6, 8, 10, 12, 15, 20, 30, 40, 60, 90, 120, 180, 240, 300, 450,
  600, 900, 1200, 1800, 3600
];
const THUMB_CACHE = 400;
let analysisUrl = '',
  analysisToken = 0,
  thumbs = new Map(),
  thumbsBusy = 0,
  thumbsTimer = null,
  thumbsWanted = [],
  thumbsFailed = 0,
  wave = null,
  waveState = 'none',
  stripKey = '',
  stripDirty = true;
const analysisReady = () => !!analysisUrl && !!clipSource && !previewBusy;
function resetAnalysis() {
  analysisToken++;
  analysisUrl = '';
  thumbsWanted = [];
  thumbsFailed = 0;
  clearTimeout(thumbsTimer);
  thumbsTimer = null;
  for (const t of thumbs.values()) t?.close?.();
  thumbs = new Map();
  wave = null;
  waveState = 'none';
  stripDirty = true;
  api.timelineCancel?.()?.catch?.(() => {});
}
// Only an app-owned preview file can be analysed. A direct web stream would
// need a second, hidden transfer: it gets an explanation instead.
function startAnalysis(url) {
  resetAnalysis();
  if (!/^downlore:\/\//.test(url) || !api.timelineWaveform) {
    waveState = 'direct';
    drawStrip(true);
    return;
  }
  analysisUrl = url;
  const token = analysisToken;
  waveState = 'loading';
  drawStrip(true);
  api
    .timelineWaveform(url, clipDuration)
    .then(r => {
      if (token !== analysisToken) return;
      wave = r.audio ? r : null;
      waveState = r.audio ? 'ready' : 'silent';
      drawStrip(true);
    })
    .catch(() => {
      if (token === analysisToken) {
        waveState = 'failed';
        drawStrip(true);
      }
    });
}
function thumbStep(span, width, tile) {
  return TIMELINE_STEPS.find(s => (s / span) * width >= tile) || span;
}
function thumbTimes(left, right, step) {
  const out = [];
  for (let i = Math.floor(left / step + 1e-6); i * step < right - 1e-6; i++) out.push(Math.round(i * step * 1000) / 1000);
  return out;
}
function nearestThumb(t, step) {
  let best = null,
    distance = Infinity;
  for (const [time, image] of thumbs) {
    if (!image) continue;
    const d = Math.abs(time - t);
    if (d < distance) {
      distance = d;
      best = image;
    }
  }
  return distance <= step * 4 ? best : null;
}
function queueThumbs(times) {
  thumbsWanted = times.filter(t => !thumbs.has(t));
  clearTimeout(thumbsTimer);
  if (thumbsWanted.length && analysisReady()) thumbsTimer = setTimeout(pumpThumbs, 120);
}
function pumpThumbs() {
  while (analysisReady() && thumbsBusy < 2 && thumbsWanted.length && thumbsFailed < 5) loadThumb(thumbsWanted.shift());
}
async function loadThumb(time) {
  const token = analysisToken;
  thumbsBusy++;
  try {
    const data = await api.timelineThumb(analysisUrl, Math.max(0, Math.min(time, clipDuration - 0.1)));
    if (token !== analysisToken) return;
    const image = data ? await createImageBitmap(new Blob([data], { type: 'image/jpeg' })) : null;
    if (token !== analysisToken) {
      image?.close();
      return;
    }
    thumbs.set(time, image);
    thumbsFailed = 0;
    // Drop the oldest images, but never one that is on screen.
    if (thumbs.size > THUMB_CACHE)
      for (const [t, old] of thumbs) {
        if (thumbs.size <= THUMB_CACHE) break;
        if (!stripTimes.includes(t)) {
          old?.close();
          thumbs.delete(t);
        }
      }
    drawStrip(true);
  } catch {
    if (token === analysisToken) thumbsFailed++;
  } finally {
    thumbsBusy--;
    pumpThumbs();
  }
}
let stripTimes = [];
function drawStrip(force = false) {
  const canvas = $('timelineCanvas');
  if (!canvas?.getContext || $('clipPage').hidden) return;
  const width = canvas.clientWidth,
    height = canvas.clientHeight,
    ratio = window.devicePixelRatio || 1;
  if (!width || !height) return;
  const [left, right, span] = timelineRange(),
    key = [left.toFixed(3), right.toFixed(3), width, height, ratio].join(':');
  if (!force && !stripDirty && key === stripKey) return;
  stripKey = key;
  stripDirty = false;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const g = canvas.getContext('2d');
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, width, height);
  const strip = Math.round(height * 0.58);
  let note = '';
  if (analysisReady()) {
    const aspect = player.videoWidth && player.videoHeight ? player.videoWidth / player.videoHeight : 16 / 9,
      step = thumbStep(span, width, Math.max(40, strip * aspect * 0.8));
    stripTimes = thumbTimes(left, right, step);
    queueThumbs(stripTimes);
    for (const t of stripTimes) {
      const x = ((t - left) / span) * width,
        w = (Math.min(step, clipDuration - t) / span) * width,
        image = thumbs.get(t) || nearestThumb(t, step);
      g.fillStyle = '#2b2636';
      g.fillRect(x, 0, Math.max(1, w - 1), strip);
      if (!image) continue;
      // Repeat rather than stretch when a tile is wider than one frame.
      const natural = (strip * image.width) / image.height;
      g.save();
      g.beginPath();
      g.rect(x, 0, Math.max(1, w - 1), strip);
      g.clip();
      if (w <= natural * 1.6) {
        const scale = Math.max(1, w / natural),
          dw = natural * scale,
          dh = strip * scale;
        g.drawImage(image, x + (w - dw) / 2, (strip - dh) / 2, dw, dh);
      } else for (let dx = 0; dx < w; dx += natural) g.drawImage(image, x + dx, 0, natural, strip);
      g.restore();
    }
  } else {
    stripTimes = [];
    thumbsWanted = [];
  }
  const top = strip + 3,
    middle = top + (height - top) / 2,
    half = (height - top) / 2 - 1;
  if (wave?.peaks) {
    g.fillStyle = '#8d84a3';
    const n = wave.peaks.length,
      rate = wave.perSecond;
    for (let x = 0; x < width; x++) {
      const from = (left + (x / width) * span) * rate,
        to = (left + ((x + 1) / width) * span) * rate;
      let peak = 0;
      if (to - from < 1) {
        const i = Math.floor(from),
          f = from - i;
        peak = (wave.peaks[i] || 0) * (1 - f) + (wave.peaks[Math.min(n - 1, i + 1)] || 0) * f;
      } else
        for (let i = Math.floor(from), end = Math.min(n, Math.ceil(to)); i < end; i++)
          if (wave.peaks[i] > peak) peak = wave.peaks[i];
      const h = Math.max(0.5, (peak / 255) * half);
      g.fillRect(x, middle - h, 1, h * 2);
    }
  }
  if (clipSource && !previewBusy)
    note =
      waveState === 'loading'
        ? tr('Preparazione forma d’onda…')
        : waveState === 'silent'
          ? tr('Nessuna traccia audio')
          : waveState === 'failed'
            ? tr('Forma d’onda non disponibile')
            : waveState === 'direct'
              ? tr('Miniature e forma d’onda richiedono l’anteprima temporanea')
              : '';
  $('timelineNote').textContent = note;
  $('timelineNote').hidden = !note;
}
// Edge handles: one drag is one step for Ctrl+Z, and the picture follows.
function placeHandles(a, b, left, span) {
  for (const [id, t] of [
    ['handleIn', a],
    ['handleOut', b]
  ]) {
    const h = $(id),
      visible = !!clipSource && !previewBusy && t !== null && t >= left - 1e-6 && t <= left + span + 1e-6;
    h.hidden = !visible;
    if (visible) h.style.left = ((t - left) / span) * 100 + '%';
  }
}
let edgeDrag = null;
// Edges fall between two frames, on the grid of the frame last shown.
function snapEdge(t) {
  const base = shownFrame || 0;
  return Math.max(0, base + Math.round((t - base) * clipFPS) / clipFPS);
}
function edgeTime(e) {
  const r = $('timelineCanvas').getBoundingClientRect(),
    [left, , span] = timelineRange();
  return Math.max(0, Math.min(clipDuration, left + ((e.clientX - r.left) / r.width) * span));
}
function startEdge(which, e) {
  if (e.button || !clipSource || previewBusy) return;
  stopTransport();
  edgeDrag = {
    which,
    pointer: e.pointerId,
    before: clipSnapshot(),
    shift: edgeTime(e) - (which === 'in' ? markIn : markOut),
    last: -1000
  };
  $(which === 'in' ? 'handleIn' : 'handleOut').setPointerCapture?.(e.pointerId);
  e.preventDefault?.();
}
function moveEdge(e, final = false) {
  const d = edgeDrag;
  if (!d || d.pointer !== e.pointerId) return;
  const frame = 1 / clipFPS,
    t = snapEdge(edgeTime(e) - d.shift);
  if (d.which === 'in') markIn = Math.max(0, Math.min(t, outAt() - frame));
  else markOut = Math.min(clipDuration, Math.max(t, inAt() + frame));
  const at = d.which === 'in' ? markIn + STEP_IN : lastFrame(),
    now = performance.now();
  followPlayhead = false;
  scrubTarget = at;
  if (final || now - d.last >= 90) {
    d.last = now;
    try {
      player.currentTime = at;
    } catch {}
  }
  refreshClip();
}
function endEdge(e) {
  const d = edgeDrag;
  if (!d || d.pointer !== e.pointerId) return;
  if (e.type === 'pointerup') moveEdge(e, true);
  edgeDrag = null;
  recordHistory(d.before);
  if (Math.abs(player.currentTime - (scrubTarget ?? player.currentTime)) < 0.001) scrubTarget = null;
  refreshClip();
  focusClip();
}
for (const [id, which] of [
  ['handleIn', 'in'],
  ['handleOut', 'out']
]) {
  const h = $(id);
  h.onpointerdown = e => startEdge(which, e);
  h.onpointermove = e => moveEdge(e);
  h.onpointerup = h.onpointercancel = h.onlostpointercapture = endEdge;
}
// Right click: take away IN, OUT or both. On a handle the menu is about that
// point, elsewhere on the timeline about whatever is set.
function closeMarkMenu() {
  const m = $('markMenu');
  if (m.hidden) return;
  m.hidden = true;
  m.replaceChildren();
}
function openMarkMenu(e) {
  e.preventDefault?.();
  closeMarkMenu();
  if (!clipSource || previewBusy || (markIn === null && markOut === null)) return;
  const r = $('timelineCanvas').getBoundingClientRect(),
    [left, , span] = timelineRange(),
    far = t => (t === null ? Infinity : Math.abs(r.left + ((t - left) / span) * r.width - e.clientX)),
    a = far(markIn),
    b = far(markOut),
    near = Math.min(a, b) <= 12 ? (a < b ? 'in' : 'out') : null;
  const menu = $('markMenu'),
    item = (text, fn) => {
      const x = button(text, () => {
        closeMarkMenu();
        fn();
      });
      x.setAttribute('role', 'menuitem');
      menu.append(x);
    };
  for (const which of near ? [near] : ['in', 'out']) {
    if ((which === 'in' ? markIn : markOut) === null) continue;
    const name = which.toUpperCase();
    if (near) item(tr('Vai a {0}', name), () => $(which === 'in' ? 'goIn' : 'goOut').onclick());
    item(tr('Elimina {0}', name), () => clearMarks(which));
  }
  if (markIn !== null && markOut !== null) item(tr('Elimina IN e OUT'), () => clearMarks('both'));
  menu.hidden = false;
  const w = menu.offsetWidth || 0,
    h = menu.offsetHeight || 0;
  menu.style.left = Math.max(4, Math.min(e.clientX, window.innerWidth - w - 8)) + 'px';
  menu.style.top = Math.max(4, Math.min(e.clientY, window.innerHeight - h - 8)) + 'px';
  menu.firstElementChild?.focus?.();
}
$('timelineBox').oncontextmenu = openMarkMenu;
document.addEventListener(
  'pointerdown',
  e => {
    if (!$('markMenu').hidden && !$('markMenu').contains?.(e.target)) closeMarkMenu();
  },
  true
);
window.addEventListener('blur', closeMarkMenu);
$('markMenu').onkeydown = e => {
  const items = [...$('markMenu').children],
    i = items.indexOf(document.activeElement);
  if (e.key === 'Escape') {
    closeMarkMenu();
    focusClip();
  } else if (e.key === 'ArrowDown') items[(i + 1) % items.length]?.focus();
  else if (e.key === 'ArrowUp') items[(i - 1 + items.length) % items.length]?.focus();
  else return;
  e.preventDefault?.();
  e.stopPropagation?.();
};
// Wheel: scroll a zoomed timeline. With Ctrl, zoom around the pointer.
let wheelZoom = 0;
$('timelineBox').onwheel = e => {
  if (!clipSource || previewBusy || edgeDrag) return;
  e.preventDefault?.();
  const [left, , span] = timelineRange();
  if (e.ctrlKey) {
    wheelZoom += e.deltaY;
    if (Math.abs(wheelZoom) < 60) return;
    const at = edgeTime(e),
      share = (at - left) / span,
      factor = wheelZoom < 0 ? 2 : 0.5;
    wheelZoom = 0;
    setZoom(timelineZoom * factor);
    timelineStart = at - share * (clipDuration / timelineZoom);
    followPlayhead = false;
    refreshClip();
    return;
  }
  if (timelineZoom <= 1) return;
  const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
  timelineStart = left + ((Math.sign(delta) * Math.min(Math.abs(delta), 200)) / 1000) * span;
  followPlayhead = false;
  refreshClip();
};
if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => drawStrip()).observe($('timelineCanvas'));
