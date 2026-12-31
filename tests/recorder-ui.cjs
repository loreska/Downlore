const assert = require('node:assert/strict'),
  vm = require('node:vm'),
  fs = require('node:fs'),
  path = require('node:path');
const ProtectionNotice = require('../protection-notice');
const base = path.join(__dirname, '..'),
  html = fs.readFileSync(path.join(base, 'index.html'), 'utf8'),
  ids = {};
class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.value = '';
    this.textContent = '';
    this.children = [];
    this.options = this.children;
    this.disabled = false;
    this.checked = false;
    this.hidden = false;
    this.style = {};
    this.dataset = {};
    const c = new Set();
    this.classList = {
      toggle: (k, on = !c.has(k)) => {
        on ? c.add(k) : c.delete(k);
      },
      remove: k => c.delete(k),
      add: k => c.add(k),
      contains: k => c.has(k)
    };
  }
  setAttribute(k, v) {
    this[k] = v;
  }
  addEventListener() {}
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 640, height: 360 };
  }
  pause() {}
  load() {}
  removeAttribute() {}
  play() {
    return Promise.resolve();
  }
  replaceChildren() {
    this.children.length = 0;
    this.value = '';
  }
  append(o) {
    this.children.push(o);
    if (this.tagName === 'SELECT' && !this.value) this.value = o.value;
  }
}
for (const match of html.matchAll(/<([\w-]+)[^>]*\bid="([^"]+)"[^>]*>/g)) ids[match[2]] = new El(match[1]);
ids.recBrowserEditStage.hidden = true;
ids.recBrowserEditImage.getContext = () => ({ drawImage() {} });
let wall = new Date(2027, 0, 1, 12, 0, 0).getTime(),
  timerArmed = false;
let guideVisible = null,
  guideCalls = [],
  savedDock = '',
  now = 1000,
  frames = 1,
  black = false,
  interval = null,
  recorder = null,
  chunks = [],
  opened = '',
  trackStopped = false,
  release = 0,
  closeHandler,
  bufferTest = false,
  internalMode = false,
  invalidHandler = null,
  nativeMode = false,
  nativeStarts = 0,
  nativeFails = false,
  shownCursor = 'never',
  lastDraw = null,
  webmOnly = false,
  formats = [];
const wait = () => new Promise(r => setImmediate(r));
const stream = { getAudioTracks: () => [], getVideoTracks: () => [track], getTracks: () => [track] };
const track = {
  readyState: 'live',
  getSettings: () => ({ cursor: shownCursor, frameRate: 30 }),
  stop() {
    trackStopped = true;
    this.readyState = 'ended';
  },
  addEventListener() {}
};
Object.assign(ids.recVideo, {
  readyState: 2,
  videoWidth: 1920,
  videoHeight: 1080,
  play: async () => {},
  getVideoPlaybackQuality: () => ({ totalVideoFrames: frames, droppedVideoFrames: 2 })
});
class Recorder {
  constructor(_, opts) {
    formats.push(opts.mimeType);
    this.state = 'inactive';
    recorder = this;
  }
  start() {
    this.state = 'recording';
  }
  emit() {
    const arr = new Uint8Array([1, 2, 3]).buffer;
    this.ondataavailable({ data: { size: 3, arrayBuffer: async () => arr } });
  }
  stop() {
    this.state = 'inactive';
    this.emit();
    Promise.resolve().then(() => this.onstop());
  }
  static isTypeSupported(t) {
    return !webmOnly || t.includes('webm');
  }
}
const ctx = vm.createContext({
  I18n: require('../i18n'),
  tr: require('../i18n').tr,
  console,
  Date: class extends Date {
    static now() {
      return wall;
    }
  },
  RecorderTimer: require('../recorder-timer'),
  ProtectionNotice: require('../protection-notice'),
  $: id => ids[id],
  BrowserCrop: require('../browser-crop-editor'),
  RecorderCrop: require('../crop-core'),
  CaptureCursor: require('../capture-cursor'),
  CaptureGeometry: require('../capture-geometry'),
  Blob,
  createImageBitmap: async () => ({ width: 1000, height: 700, close() {} }),
  MediaStream: class {
    constructor(tracks) {
      this.tracks = tracks;
    }
    getTracks() {
      return this.tracks;
    }
    getVideoTracks() {
      return this.tracks;
    }
    getAudioTracks() {
      return [];
    }
  },
  setTimeout,
  clearTimeout,
  window: { innerHeight: 1000 },
  localStorage: {
    getItem: () => null,
    setItem: (k, v) => {
      savedDock = v;
    }
  },
  document: {
    createElement: tag =>
      tag === 'canvas'
        ? {
            captureStream: () => {
              const t = {
                readyState: 'live',
                stop() {
                  this.readyState = 'ended';
                }
              };
              return { getVideoTracks: () => [t], getAudioTracks: () => [], getTracks: () => [t] };
            },
            getContext: () => ({
              drawImage(...args) {
                if (args.length === 9) lastDraw = args.slice(1);
              },
              getImageData() {
                const data = new Uint8ClampedArray(32 * 18 * 4).fill(black ? 0 : 170);
                return { data };
              }
            })
          }
        : Object.assign(new El(tag), tag === 'video' ? { videoWidth: 1000, videoHeight: 700 } : {}),
    addEventListener() {}
  },
  navigator: {
    mediaDevices: {
      getSupportedConstraints: () => ({ cursor: true }),
      getDisplayMedia: async a => {
        assert.equal(a.audio, false);
        assert.equal(a.video.cursor, ids.recCursor.checked ? 'never' : 'always');
        return stream;
      }
    }
  },
  MediaRecorder: Recorder,
  performance: { now: () => now },
  setInterval: fn => {
    interval = fn;
    return 99;
  },
  clearInterval: () => {
    interval = null;
  },
  timecode: t => new Date(t * 1000).toISOString().slice(11, 23),
  formatBytes: n => n + ' B',
  api: {
    recorderTimer: async enabled => {
      assert.equal(typeof enabled, 'boolean');
      timerArmed = enabled;
      return true;
    },
    recorderSources: async () => [
      ...(internalMode
        ? [{ id: 'internal-browser', name: 'Browser integrato', type: 'internal', available: true, hasPage: true }]
        : []),
      { id: 'window:1:0', name: 'Test', type: 'window' }
    ],
    recorderFolder: async () => '/video',
    recorderArm: async (id, a) => {
      assert.equal(id, internalMode ? 'internal-browser' : 'window:1:0');
      assert.equal(a, false);
      if (nativeMode)
        return {
          geometry: {
            viewport: { x: 120, y: 80, width: 640, height: 360 },
            content: { x: 0, y: 0, width: 1000, height: 700 },
            outer: { x: 0, y: 0, width: 1000, height: 700 }
          }
        };
    },
    recorderNativeStart: async exclude => {
      nativeStarts++;
      if (nativeFails) throw Error('Nessun fotogramma dal motore Windows.');
      assert(exclude);
      return { cursor: 'never' };
    },
    recorderNativeFrame: async after => (after ? null : { seq: 1, data: new Uint8Array([255, 216, 255, 217]) }),
    recorderRelease: async () => {
      release++;
      guideVisible = null;
    },
    recorderMetrics: async () => ({ cpu: 2 }),
    recorderBegin: async () => ({ id: 'job', path: '/video/raw.webm' }),
    recorderBufferBegin: async () => {
      bufferTest = true;
      chunks = [];
      return { id: 'job', path: '/video/buffer' };
    },
    recorderBufferStatus: async () =>
      bufferTest
        ? {
            active: true,
            start: 10,
            end: 30,
            bytes: 1024,
            segments: [
              { start: 10, end: 20, url: 'file:///test1.webm' },
              { start: 20, end: 30, url: 'file:///test2.webm' }
            ]
          }
        : null,
    recorderBufferExport: async (a, b) => {
      assert.equal(a, 12);
      assert.equal(b, 18);
      return { path: '/video/section.mp4', bytes: 100 };
    },
    recorderBufferClear: async () => {
      bufferTest = false;
    },
    recorderChunk: async (id, seq, data) => {
      assert.equal(id, 'job');
      assert.equal(seq, chunks.length);
      chunks.push(data.byteLength);
      return chunks.length * 3;
    },
    recorderFinish: async () =>
      bufferTest
        ? {
            buffer: true,
            state: {
              active: false,
              start: 10,
              end: 30,
              bytes: 1024,
              segments: [
                { start: 10, end: 20, url: 'file:///test1.webm' },
                { start: 20, end: 30, url: 'file:///test2.webm' }
              ]
            }
          }
        : { path: '/video/clip.webm', bytes: chunks.length * 3, warning: '' },
    recorderSourceInvalid: fn => (invalidHandler = fn),
    recorderCloseRequest: fn => (closeHandler = fn),
    openFolder: async () => {}
  },
  running: false,
  busy: false,
  clipSource: '',
  markIn: null,
  markOut: null,
  inAt: () => ctx.markIn ?? 0,
  clipDuration: 60,
  openClip: async src => {
    opened = src;
    ctx.clipSource = src;
    return null;
  },
  seekTo() {},
  refreshClip() {},
  page() {}
});
(async () => {
  vm.runInContext(fs.readFileSync(path.join(base, 'recorder-ui.js'), 'utf8'), ctx);
  ctx.window.recorderPageChange('recorder');
  await wait();
  assert.equal(ids.recSource.value, 'window:1:0');
  assert.equal(ids.recFolder.textContent, 'video');
  assert.equal(ids.recFolder.title, '/video');
  assert(ids.recDone.hidden && ids.recLive.hidden && !ids.recDest.hidden);
  ids.recCursor.checked = true;
  await ids.recPreview.onclick();
  assert.equal(ids.recBadge.textContent, 'ANTEPRIMA');
  assert.match(ids.recCursorState.textContent, /escluso/);
  assert(!ids.recStart.disabled);
  assert(interval);
  assert(!ids.recRights && !ids.recQuickRights);
  ids.recCropX.value = '103';
  ids.recCropX.oninput();
  ids.recCropY.value = '67';
  ids.recCropW.value = '1280';
  ids.recCropH.value = '720';
  assert(ids.recStart.disabled);
  ids.recCropApply.onclick();
  assert.match(ids.recCropInfo.textContent, /1280 × 720/);
  assert(!ids.recStart.disabled);
  ids.recCropX.value = '1900';
  ids.recCropX.oninput();
  ids.recCropApply.onclick();
  assert.match(ids.recMessage.textContent, /Coordinate non valide/);
  assert(ids.recStart.disabled);
  ids.recCropReset.onclick();
  assert.equal(ids.recCropInfo.textContent, 'Intera finestra');
  await ids.recStart.onclick();
  assert(!ids.recStop.disabled);
  assert.equal(ids.recIndicator.hidden, false);
  assert(ids.recDone.hidden && !ids.recLive.hidden && ids.recDest.hidden, 'the bar shows the file being written');
  assert(ids.recAudio.disabled && ids.recCursor.disabled);
  now += 1137;
  interval();
  assert.equal(ids.recClock.textContent, '00:00:01.137');
  assert.equal(ids.recQuickClock.textContent, '00:00:01.137');
  ids.recMarkIn.onclick();
  assert.equal(ids.recInValue.textContent, '00:00:01.137');
  now += 1163;
  ids.recMarkOut.onclick();
  recorder.emit();
  await wait();
  assert.equal(chunks.length, 1);
  ids.recStop.onclick();
  await wait();
  await wait();
  assert.equal(chunks.length, 2);
  assert.equal(ids.recResult.textContent, 'clip.webm');
  assert.equal(ids.recResult.title, '/video/clip.webm');
  assert(!ids.recDone.hidden && ids.recLive.hidden && !ids.recDest.hidden);
  assert.match(ids.recResultInfo.textContent, /^00:00:02, /);
  assert.equal(ids.recIndicator.hidden, true);
  black = true;
  for (let i = 0; i < 13; i++) {
    now += 250;
    frames += 7;
    interval();
  }
  assert.match(ids.recSignal.textContent, /prevalentemente nero/);
  assert(!ids.recSignalHint.hidden);
  assert(ids.recProtected.hidden, 'black signal is not DRM');
  await ids.recOpen.onclick();
  assert.equal(opened, '/video/clip.webm');
  assert(Math.abs(ctx.markIn - 1.137) < 0.01);
  assert(Math.abs(ctx.markOut - 2.3) < 0.01);
  // Several pairs in one recording; a second OUT corrects the last one.
  {
    let imported = null;
    ctx.importSegments = p => {
      imported = JSON.parse(JSON.stringify(p));
      return p.length;
    };
    chunks = [];
    await ids.recStart.onclick();
    for (const [dt, b] of [
      [1000, 'recMarkIn'],
      [1000, 'recMarkOut'],
      [1000, 'recMarkOut'],
      [1000, 'recMarkIn'],
      [2000, 'recMarkOut'],
      [500, 'recMarkIn']
    ]) {
      now += dt;
      ids[b].onclick();
    }
    assert.match(ids.recMarkerHelp.textContent, /2 intervalli segnati/);
    assert.deepEqual(
      ids.recPairs.children.map(c => c.className || 'closed'),
      ['closed', 'closed', 'open']
    );
    assert.match(ids.recQuickIn.textContent, /^IN \d/);
    ids.recStop.onclick();
    await wait();
    await wait();
    await ids.recOpen.onclick();
    assert.deepEqual(
      imported.map(p => [Math.round(p.start), Math.round(p.end)]),
      [
        [1, 3],
        [4, 6]
      ]
    );
    chunks = [];
    await ids.recStart.onclick();
    assert.match(ids.recMarkerHelp.textContent, /Mentre registri/);
    ids.recStop.onclick();
    await wait();
    await wait();
    now += 1000;
  }
  // One group of options at a time; arrows move between tabs.
  {
    assert.equal(ids.recDock.dataset.tab ?? 'area', 'area');
    ids['recTab-timer'].onclick();
    assert.equal(ids.recDock.dataset.tab, 'timer');
    assert.equal(ids['recTab-timer']['aria-selected'], 'true');
    assert.equal(ids['recTab-area']['aria-selected'], 'false');
    assert(ids.recTimer.open);
    ids['recTab-timer'].onkeydown({ key: 'ArrowRight', preventDefault() {} });
    assert.equal(ids.recDock.dataset.tab, 'more');
    ids['recTab-more'].onkeydown({ key: 'ArrowRight', preventDefault() {} });
    assert.equal(ids.recDock.dataset.tab, 'area');
  }
  // Free space as time, counting the copy needed to finish an MP4.
  {
    ctx.api.recorderSpace = async () => 40e9;
    ids.recFormat.value = 'webm';
    now += 11000;
    interval();
    await wait();
    ids.recPreview.onclick();
    await wait();
    assert.equal(ids.recSpace.textContent, 'Spazio per circa 11 ore');
    ids.recFormat.value = 'mp4';
    ctx.api.recorderSpace = async () => 2e9;
    now += 11000;
    await ids.recPreview.onclick();
    await wait();
    track.readyState = 'live';
    trackStopped = false;
    now += 11000;
    interval();
    await wait();
    assert.match(ids.recSpace.textContent, /^Spazio per circa 1\d minuti$/);
    assert(ids.recSpace.classList.contains('rec-warning'));
  }
  // Sound and pointer can be changed with the preview open: it opens again and
  // the chosen area stays.
  {
    ids.recCropX.value = '100';
    ids.recCropX.oninput();
    ids.recCropY.value = '60';
    ids.recCropW.value = '1280';
    ids.recCropH.value = '720';
    ids.recCropApply.onclick();
    assert(!ids.recAudio.disabled && !ids.recCursor.disabled);
    const before = release;
    track.readyState = 'live';
    const reopening = ids.recCursor.onchange();
    track.readyState = 'live';
    await reopening;
    track.readyState = 'live';
    trackStopped = false;
    assert(release > before);
    assert.equal(ids.recBadge.textContent, 'ANTEPRIMA');
    assert.match(ids.recCropInfo.textContent, /1280 × 720/);
    ids.recCropReset.onclick();
  }
  // A timer never arms a different source, and a missed start is discarded.
  ids.recTimerMinutes.value = '0';
  await ids.recTimerArm.onclick();
  assert.match(ids.recTimerState.textContent, /durata/);
  assert(!timerArmed);
  ids.recTimerMinutes.value = '1';
  ids.recTimerStart.value = '2027-01-01T12:01';
  await ids.recTimerArm.onclick();
  assert(timerArmed);
  assert.equal(ids.recBadge.textContent, 'PROGRAMMATO');
  assert(ids.recStart.disabled);
  assert(ids.recStartBuffer.disabled);
  assert(!ctx.window.recorderCanNavigate('finder'));
  closeHandler();
  assert.match(ids.recMessage.textContent, /annulla/);
  await ids.recTimerArm.onclick();
  assert(!timerArmed);
  assert(!ids.recStart.disabled);
  await ids.recTimerArm.onclick();
  assert(timerArmed);
  wall += 71000;
  now += 71000;
  interval();
  assert(!timerArmed);
  assert.match(ids.recTimerState.textContent, /Avvio mancato/);
  assert.equal(recorder.state, 'inactive');
  ids.recTimerStart.value = '2027-01-01T12:02';
  await ids.recTimerArm.onclick();
  assert(timerArmed);
  wall += 48000;
  now += 48000;
  interval();
  assert.equal(recorder.state, 'inactive');
  chunks = [];
  wall += 1000;
  now += 1000;
  interval();
  await wait();
  await wait();
  assert.equal(recorder.state, 'recording');
  assert.match(ids.recTimerState.textContent, /Arresto tra/);
  assert.equal(ids.recBadge.textContent, '● REC');
  wall += 59999;
  now += 59999;
  wall += 3600000;
  interval();
  assert.equal(recorder.state, 'recording');
  wall -= 3600000;
  wall += 1;
  now += 1;
  interval();
  await wait();
  await wait();
  assert(!timerArmed);
  assert.equal(recorder.state, 'inactive');
  assert.match(ids.recTimerState.textContent, /arresto automatico/);
  assert.equal(ids.recResult.textContent, 'clip.webm');
  assert.equal(ids.recResult.title, '/video/clip.webm');
  assert(!ids.recDone.hidden && ids.recLive.hidden && !ids.recDest.hidden);
  // Empty start field means immediate timed recording. STOP remains available.
  ids.recTimerStart.value = '';
  chunks = [];
  await ids.recTimerArm.onclick();
  await wait();
  await wait();
  assert(timerArmed);
  assert.equal(recorder.state, 'recording');
  ids.recStop.onclick();
  await wait();
  await wait();
  assert(!timerArmed);
  assert.equal(recorder.state, 'inactive');
  console.log(
    'PASS: Recorder timer validation, cancellation, navigation/close guard, missed start, automatic stop and immediate timed REC'
  );

  assert(formats.length > 3 && formats.every(f => f.includes('avc1')), 'ordinary recordings are H.264');
  formats.length = 0;
  ids.recBufferMinutes.value = '15';
  await ids.recStartBuffer.onclick();
  assert(formats[0].includes('vp8'), 'the buffer keeps WebM');
  await wait();
  assert.equal(ids.recBadge.textContent, '● BUFFER');
  assert(!ids.recBufferPanel.hidden);
  ids.recBufferSeek.oninput({ target: { value: '12' } });
  ids.recMarkIn.onclick();
  ids.recBufferSeek.oninput({ target: { value: '18' } });
  ids.recMarkOut.onclick();
  assert(!ids.recExportRange.disabled);
  await ids.recExportRange.onclick();
  assert.equal(ids.recResult.title, '/video/section.mp4');
  assert.equal(ids.recBadge.textContent, '● BUFFER');
  ids.recStop.onclick();
  await wait();
  await wait();
  assert(!ids.recClearBuffer.disabled);
  await ids.recClearBuffer.onclick();
  assert(ids.recBufferPanel.hidden);
  ctx.window.recorderPageChange('clip');
  assert(trackStopped);
  assert(release > 0);
  await wait();
  internalMode = true;
  track.readyState = 'live';
  trackStopped = false;
  ctx.api.finderGuide = async r => {
    guideVisible = r;
    guideCalls.push(r);
    return true;
  };
  let maxed = 0;
  ctx.api.finderWorkspace = async () => {
    maxed++;
  };
  ctx.api.finderPlayers = async () => ({
    players: [{ x: 0.1, y: 0.1, w: 0.8, h: 0.8, origin: 'player', confidence: 'player' }],
    partial: 0
  });
  await ctx.window.recorderSelectBrowser(true);
  assert.equal(ids.recSource.value, 'internal-browser');
  assert.equal(maxed, 1);
  assert.equal(ids.recBadge.textContent, 'ANTEPRIMA');
  assert.match(ids.recQuickResolution.textContent, /1536 × 864/);
  assert.match(ids.recQuickMessage.textContent, /Video trovato/);
  const pause = () => new Promise(r => setTimeout(r, 100));
  await pause();
  assert.deepEqual(JSON.parse(JSON.stringify(guideVisible)), { x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
  assert.equal(ids.recCropGuide['aria-pressed'], 'true');
  ids.recCropGuide.onclick();
  await pause();
  assert.equal(guideVisible, null);
  assert.equal(ids.recCropGuide['aria-pressed'], 'false');
  ids.recCropGuide.onclick();
  await pause();
  assert(guideVisible);
  assert.equal(ids.recCropGuide.textContent, 'Nascondi contorno');
  ids.recCropReset.onclick();
  now += 3000;
  await pause();
  assert(!ids.recCropGuide.disabled);
  assert.deepEqual(JSON.parse(JSON.stringify(guideVisible)), { x: 0, y: 0, w: 1, h: 1 });
  await ids.recCropAuto.onclick();
  now += 3000;
  await pause();
  ids.recCropGuide.onclick();
  ids.recCropGuide.onclick();
  await pause();
  await pause();
  assert.equal(guideVisible?.x, 0.1);
  // Interactive editing keeps the layout stable, blocks REC and allows cancellation.
  let editorOpen = false,
    appliedRect = null;
  ctx.api.finderCropEdit = async (action, r) => {
    if (action === 'begin') {
      assert.equal(guideVisible, null);
      editorOpen = true;
      return { state: 'editing', rect: r };
    }
    if (action === 'apply') {
      editorOpen = false;
      appliedRect = r;
      return { state: 'applied', rect: r };
    }
    if (action === 'cancel') {
      editorOpen = false;
      return { state: 'cancelled' };
    }
  };
  // controls rerun on the next metrics tick after API setup in this mock.
  interval();
  await ids.recQuickEdit.onclick();
  assert(editorOpen);
  assert(ids.recStart.disabled);
  assert(ids.recStartBuffer.disabled);
  assert(!ids.recQuickApply.disabled);
  assert(!ids.recQuickCancel.disabled);
  await ids.recQuickCancel.onclick();
  assert(!editorOpen);
  assert.match(ids.recCropInfo.textContent, /1536 × 864/);
  assert(!ids.recStart.disabled);
  await ids.recQuickEdit.onclick();
  assert(editorOpen);
  assert(!ids.recBrowserEditStage.hidden);
  const drag = (x, y) => ({ button: 0, pointerId: 1, clientX: x, clientY: y, preventDefault() {} });
  ids.recBrowserEditStage.onpointerdown(drag(64, 36));
  ids.recBrowserEditStage.onpointermove(drag(128, 72));
  ids.recBrowserEditStage.onpointerup(drag(128, 72));
  assert.match(ids.recCropInfo.textContent, /1344 × 756/);
  ids.recBrowserEditStage.onpointerdown(drag(576, 324));
  ids.recBrowserEditStage.onpointermove(drag(512, 288));
  ids.recBrowserEditStage.onpointerup(drag(512, 288));
  await ids.recQuickApply.onclick();
  assert(!editorOpen);
  assert(ids.recBrowserEditStage.hidden);
  assert.match(ids.recCropInfo.textContent, /1152 × 648/);
  assert(Math.abs(appliedRect.w - 0.6) < 1e-8);
  assert.equal(ids.recCropRatio.value, 'auto');
  assert(!ids.recStart.disabled);
  // Restore the auto-detected crop for subsequent dock tests.
  await ids.recCropAuto.onclick();
  assert.match(ids.recCropInfo.textContent, /1536 × 864/);

  // Drag with active preview: the old source is released before new bounds,
  // the preference is persisted, then a new preview is opened automatically.
  ids.recDock.getBoundingClientRect = () => ({ height: 180 });
  let beforeRelease = release,
    arms = 0;
  const arm = ctx.api.recorderArm;
  ctx.api.recorderArm = async (...a) => {
    arms++;
    assert(release > beforeRelease);
    track.readyState = 'live';
    trackStopped = false;
    return arm(...a);
  };
  const ev = y => ({ button: 0, pointerId: 1, clientY: y, preventDefault() {} });
  ids.recDockResize.onpointerdown(ev(820));
  ids.recDockResize.onpointermove(ev(660));
  await ids.recDockResize.onpointerup(ev(660));
  assert.equal(ids.recorderPage.style['--rec-dock-size'], '340px');
  assert.equal(savedDock, '340');
  assert.equal(arms, 1);
  assert.equal(ids.recBadge.textContent, 'ANTEPRIMA');
  assert.match(ids.recCropInfo.textContent, /1536 × 864/);
  ctx.api.recorderArm = arm;
  // Recording and Buffer must not be changed by drag or keys.
  await pause();
  assert(guideVisible);
  const recBegin = ctx.api.recorderBegin;
  ctx.api.recorderBegin = async () => {
    assert.equal(guideVisible, null);
    return recBegin();
  };
  await ids.recStart.onclick();
  assert.equal(ids.recBadge.textContent, '● REC');
  assert(ids.recCropGuide.disabled);
  assert.equal(guideVisible, null);
  ids.recDockResize.onpointerdown(ev(660));
  ids.recDockResize.onpointermove(ev(600));
  await ids.recDockResize.onpointerup(ev(600));
  assert.equal(ids.recorderPage.style['--rec-dock-size'], '340px');
  assert.equal(ids.recBadge.textContent, '● REC');
  ids.recStop.onclick();
  await wait();
  await wait();
  await pause();
  assert(guideVisible);
  const bufBegin = ctx.api.recorderBufferBegin;
  ctx.api.recorderBufferBegin = async m => {
    assert.equal(guideVisible, null);
    return bufBegin(m);
  };
  await ids.recStartBuffer.onclick();
  await wait();
  assert.equal(ids.recBadge.textContent, '● BUFFER');
  assert(ids.recCropGuide.disabled);
  assert.equal(guideVisible, null);
  await ids.recDockResize.onkeydown({ key: 'ArrowUp', preventDefault() {} });
  assert.equal(ids.recorderPage.style['--rec-dock-size'], '340px');
  assert.equal(ids.recBadge.textContent, '● BUFFER');
  ids.recStop.onclick();
  await wait();
  await wait();
  await ids.recClearBuffer.onclick();
  // One press on Registra, with nothing open: preview, area found, recording.
  await ids.recPreview.onclick();
  await wait();
  track.readyState = 'live';
  trackStopped = false;
  assert.equal(ids.recBadge.textContent, 'PRONTO');
  assert(!ids.recQuickStart.disabled && !ids.recQuickCrop.disabled && ids.recQuickApply.hidden && !ids.recQuickEdit.hidden);
  await ids.recQuickStart.onclick();
  assert.equal(ids.recBadge.textContent, '● REC');
  assert.match(ids.recCropInfo.textContent, /ritaglio/);
  ids.recStop.onclick();
  await wait();
  await wait();
  // No video recognised: it asks instead of taking the whole page.
  await ids.recPreview.onclick();
  await wait();
  track.readyState = 'live';
  trackStopped = false;
  {
    const found = ctx.api.finderPlayers;
    ctx.api.finderPlayers = async () => ({ players: [], partial: 1 });
    await ids.recQuickStart.onclick();
    assert.equal(ids.recBadge.textContent, 'ANTEPRIMA');
    assert.match(ids.recMessage.textContent, /Non ho riconosciuto/);
    await ids.recQuickStart.onclick();
    assert.equal(ids.recBadge.textContent, '● REC');
    ids.recStop.onclick();
    await wait();
    await wait();
    ctx.api.finderPlayers = found;
  }
  // The section itself opens it, once, even if two requests arrive together.
  await ids.recPreview.onclick();
  await wait();
  track.readyState = 'live';
  trackStopped = false;
  ctx.window.recorderPageChange('recorder');
  await ctx.window.recorderSelectBrowser(true);
  await wait();
  await wait();
  assert.equal(ids.recBadge.textContent, 'ANTEPRIMA');
  // Keyboard resize, clamping and persistence with preview closed.
  await ids.recPreview.onclick();
  await wait();
  track.readyState = 'live';
  trackStopped = false;
  assert(!ids.recQuickEdit.disabled, 'edit must work with preview closed');
  await ids.recQuickEdit.onclick();
  assert(editorOpen);
  assert.equal(ids.recBadge.textContent, 'ANTEPRIMA');
  await ids.recQuickCancel.onclick();
  await ids.recPreview.onclick();
  await wait();
  ids.recDock.getBoundingClientRect = () => ({ height: 340 });
  await ids.recDockResize.onkeydown({ key: 'Home', preventDefault() {} });
  assert.equal(savedDock, '72');
  await ids.recDockResize.onkeydown({ key: 'End', preventDefault() {} });
  assert.equal(savedDock, '694');
  await ids.recDockResize.ondblclick();
  assert.equal(savedDock, '180');
  track.readyState = 'live';
  trackStopped = false;
  await ids.recPreview.onclick();
  delete ctx.api.finderPlayers;
  assert.match(ids.recSourceHint.textContent, /browser resta qui/);
  ids.recTimerStart.value = '2027-01-01T12:05';
  await ids.recTimerArm.onclick();
  assert(timerArmed);
  ctx.window.recorderFinderChanged({ captureReady: false, hasPage: true });
  assert(!ids.recBrowserPanel.hidden);
  invalidHandler('protected');
  await wait();
  assert(!timerArmed);
  assert(trackStopped);
  assert.match(ids.recMessage.textContent, /protetta/);
  assert(ids.recStart.disabled);
  assert.equal(ids.recBadge.textContent, 'PRONTO');
  assert(!ids.recProtected.hidden);
  assert.equal(ids.recProtectedText.textContent, ProtectionNotice.TEXT);
  ctx.window.recorderFinderChanged({ captureReady: true, hasPage: true });
  assert(ids.recProtected.hidden);
  track.readyState = 'live';
  trackStopped = false;
  await ids.recPreview.onclick();
  chunks = [];
  await ids.recStart.onclick();
  assert.equal(ids.recorderPage['data-state'], 'rec');
  invalidHandler('protected');
  assert.match(ids.recProtectedText.textContent, /in corso/);
  await wait();
  await wait();
  await wait();
  assert(!ids.recProtected.hidden);
  assert.match(ids.recProtectedText.textContent, /clip\.webm$/);
  assert(ids.recStart.disabled);
  await wait();
  ctx.window.recorderFinderChanged({ captureReady: true, hasPage: true });
  nativeMode = true;
  ids.recBackend.value = 'native';
  ids.recCursor.checked = true;
  track.readyState = 'live';
  trackStopped = false;
  await ids.recPreview.onclick();
  assert.equal(ids.recBadge.textContent, 'ANTEPRIMA');
  assert.match(ids.recCursorState.textContent, /Windows attiva/);
  assert.deepEqual(lastDraw, [120, 80, 640, 360, 0, 0, 640, 360]);
  await ids.recPreview.onclick();
  await wait();
  assert(trackStopped);
  assert.equal(ids.recBadge.textContent, 'PRONTO');
  // Automatic: Windows to hide the pointer, Chromium when it does not answer.
  ids.recBackend.value = 'auto';
  track.readyState = 'live';
  nativeStarts = 0;
  await ids.recPreview.onclick();
  assert.equal(nativeStarts, 1);
  assert.match(ids.recCursorState.textContent, /Windows attiva/);
  await ids.recPreview.onclick();
  await wait();
  track.readyState = 'live';
  nativeFails = true;
  shownCursor = 'always';
  await ids.recPreview.onclick();
  assert.equal(nativeStarts, 2);
  assert.equal(ids.recBadge.textContent, 'ANTEPRIMA', 'the preview opens all the same');
  assert.match(ids.recCursorState.textContent, /non ha risposto: con Chromium il puntatore resta visibile/);
  await ids.recPreview.onclick();
  await wait();
  // Chosen by hand it does not change behind your back.
  track.readyState = 'live';
  ids.recBackend.value = 'native';
  await ids.recPreview.onclick();
  assert.equal(nativeStarts, 3);
  assert.equal(ids.recBadge.textContent, 'PRONTO');
  // With the pointer in view Chromium is enough.
  track.readyState = 'live';
  ids.recBackend.value = 'auto';
  ids.recCursor.checked = false;
  await ids.recPreview.onclick();
  assert.equal(nativeStarts, 3);
  assert.equal(ids.recBadge.textContent, 'ANTEPRIMA');
  await ids.recPreview.onclick();
  await wait();
  assert.equal(typeof closeHandler, 'function');
  console.log(
    'PASS: recorder UI flow, dock resize releases and reopens preview, REC lock, browser focus and page persistence, interactive browser crop apply/cancel, synchronized guide and automatic removal before REC/Buffer, start/stop, chunks, IN/OUT handoff, black-frame diagnostic, source release (mock)'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
