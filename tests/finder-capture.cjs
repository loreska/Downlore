'use strict';
const assert = require('node:assert/strict'),
  { EventEmitter } = require('node:events'),
  Module = require('node:module');
const handlers = new Map(),
  sent = [],
  host = new EventEmitter(),
  wc = { id: 1, mainFrame: { processId: 1, routingId: 2 }, getZoomFactor: () => 1, send: (name, state) => sent.push(state) };
Object.assign(host, {
  webContents: wc,
  isDestroyed: () => false,
  getContentBounds: () => ({ x: 10, y: 40, width: 1100, height: 800 }),
  getBounds: () => ({ x: 0, y: 0, width: 1120, height: 850 }),
  getNativeWindowHandle: () => Buffer.from([42, 0, 0, 0, 0, 0, 0, 0]),
  contentView: {}
});
const browserWC = new EventEmitter();
let visible = false,
  muted = false,
  opened = 0,
  closed = 0,
  aborted = 0,
  dead = false,
  prepared = 0,
  focused = 0;
const address = [],
  boundCalls = [],
  guideScripts = [],
  focusEvents = [];
host.focus = () => focusEvents.push('window');
wc.focus = () => focusEvents.push('contents');
let delayedAddress = null,
  delayAddress = false;
let delayGuide = false,
  releaseGuideDraw = null,
  failGuideClear = false,
  failRestore = false,
  delayEditor = false,
  releaseEditor = null;
Object.assign(browserWC, {
  id: -7,
  isDestroyed: () => dead,
  navigationHistory: { canGoBack: () => false, canGoForward: () => false },
  setWindowOpenHandler() {},
  setAudioMuted: v => (muted = v),
  async loadURL(url) {
    this.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url });
    this.emit('did-start-loading');
    this.emit('did-navigate', {}, url);
    this.emit('did-stop-loading');
  },
  close: () => {
    dead = true;
  },
  executeJavaScript: async script => {
    if (script.includes('downlore-recorder-guide-')) {
      guideScripts.push(script);
      if (delayGuide && !script.endsWith(',null)')) {
        await new Promise(r => (releaseGuideDraw = r));
      }
      if (failGuideClear && script.endsWith(',null)')) return false;
      return true;
    }
    return {};
  }
});
const native = {
  native: true,
  webContents: browserWC,
  setBackgroundColor() {},
  setBounds(r, k) {
    boundCalls.push(['bounds', k, r]);
  },
  show() {
    boundCalls.push(['show']);
    visible = true;
  },
  hide() {
    visible = false;
  },
  async addressEditing(v) {
    address.push(v);
    if (v && delayAddress) await new Promise(r => (delayedAddress = r));
  },
  async prepareRecorder() {
    prepared++;
    if (delayEditor) await new Promise(r => (releaseEditor = r));
    if (failRestore) throw Error('Ripristino simulato non riuscito');
  },
  async focusBrowser() {
    focused++;
    return true;
  },
  async openCapture() {
    opened++;
    return '42';
  },
  async closeCapture() {
    closed++;
  },
  abortCapture() {
    aborted++;
  }
};
const original = Module._load;
Module._load = function (name, ...args) {
  if (name === 'electron')
    return { ipcMain: { handle: (k, fn) => handlers.set(k, fn), removeHandler: k => handlers.delete(k) }, shell: {} };
  return original.call(this, name, ...args);
};
const { installFinder } = require('../finder-main');
Module._load = original;
const finder = installFinder(
  host,
  undefined,
  async url =>
    url.includes('generic')
      ? { hasVideo: true, title: 'Generic video', duration: 50, height: 1080 }
      : url.includes('blocked')
        ? { protected: true }
        : {},
  undefined,
  () => native
);
const invoke = (name, ...args) => handlers.get('finder:' + name)({ sender: wc, senderFrame: wc.mainFrame }, ...args);
(async () => {
  assert(!finder.captureAvailable());
  await assert.rejects(
    finder.openCapture(() => {}),
    /Apri una pagina/
  );
  await invoke('bounds', { visible: true, x: 10, y: 20, width: 800, height: 450 });
  await invoke('nav', 'go', 'https://example.com/clear');
  assert(visible);
  assert(!muted);
  assert(finder.captureAvailable());
  assert(finder.hasPage());
  assert.equal(await invoke('address', true), true);
  assert.deepEqual(address, [true]);
  assert.deepEqual(focusEvents, ['window', 'contents']);
  assert.equal(await invoke('address', 'commit'), true);
  assert.deepEqual(address, [true, false]);
  assert.deepEqual(focusEvents, ['window', 'contents', 'window', 'contents']);
  await assert.rejects(
    finder.openCapture(() => {}),
    /visibile nel pannello/
  );
  const recRect = { kind: 'recorder', visible: true, x: 10, y: 20, width: 800, height: 450 };
  await invoke('bounds', recRect);
  assert.equal(boundCalls.at(-2)[1], 'recorder');
  assert.equal(boundCalls.at(-1)[0], 'show');
  const reasons = [];
  let lease = await finder.openCapture(r => reasons.push(r));
  assert.equal(opened, 0);
  assert.equal(prepared, 1);
  assert.equal(lease.hwnd, '42');
  assert(lease.valid());
  assert.deepEqual(lease.geometry.viewport, { x: 10, y: 20, width: 800, height: 450 });
  assert(sent.at(-1).captureActive);
  assert.equal(await invoke('address', true), false);
  await invoke('address', false);
  assert.equal(address.at(-1), false);
  assert.equal(await invoke('interact'), true);
  assert.equal(focused, 1);
  assert(lease.valid());
  const guide = { x: 0.1, y: 0.2, w: 0.7, h: 0.6 };
  assert(await invoke('crop-guide', guide));
  assert(guideScripts.at(-1).endsWith(JSON.stringify(guide) + ')'));
  await assert.rejects(invoke('crop-guide', { ...guide, x: 2 }), /non valido/);
  // A delayed guide request cannot race past the record-start hide.
  delayGuide = true;
  const draw = invoke('crop-guide', guide);
  await new Promise(r => setImmediate(r));
  assert(releaseGuideDraw);
  const locked = lease.prepareRecord();
  assert.equal(await invoke('crop-guide', guide), false);
  releaseGuideDraw();
  await draw;
  await locked;
  assert(guideScripts.at(-1).endsWith(',null)'));
  assert.equal(await invoke('crop-guide', guide), false);
  lease.resumeGuide();
  delayGuide = false;
  assert(await invoke('crop-guide', guide));
  failGuideClear = true;
  await assert.rejects(lease.prepareRecord(), /nascondere/);
  assert.equal(await invoke('crop-guide', guide), false);
  failGuideClear = false;
  await lease.prepareRecord();
  lease.resumeGuide();
  // Local editor suspends only the owned browser surface, not the lease.
  assert.equal((await invoke('crop-edit', 'begin', guide)).state, 'editing');
  assert(!visible);
  assert(muted);
  assert(lease.valid());
  assert.equal(await invoke('crop-guide', guide), false);
  await assert.rejects(lease.prepareRecord(), /Conferma/);
  await invoke('bounds', recRect);
  assert(!visible, 'same bounds must not reveal the browser during edit');
  assert.equal(await invoke('interact'), false);
  const edited = { x: 0.2, y: 0.3, w: 0.6, h: 0.5 };
  assert.deepEqual((await invoke('crop-edit', 'apply', edited)).rect, edited);
  assert(visible);
  assert(!muted);
  await lease.prepareRecord();
  await assert.rejects(invoke('crop-edit', 'begin', guide), /non è disponibile/);
  lease.resumeGuide();
  await invoke('crop-edit', 'begin', guide);
  failRestore = true;
  await assert.rejects(invoke('crop-edit', 'cancel'), /Ripristino/);
  await assert.rejects(lease.prepareRecord(), /Conferma/);
  failRestore = false;
  assert.equal((await invoke('crop-edit', 'cancel')).state, 'cancelled');
  await lease.prepareRecord();
  lease.resumeGuide();
  // A late hide after lease release must not keep the browser suspended.
  delayEditor = true;
  const late = invoke('crop-edit', 'begin', guide);
  const rejected = assert.rejects(late, /Sorgente non più disponibile/);
  await new Promise(r => setImmediate(r));
  assert(releaseEditor);
  await lease.release();
  releaseEditor();
  await rejected;
  delayEditor = false;
  lease = await finder.openCapture(r => reasons.push(r));
  assert(visible);
  await invoke('bounds', recRect);
  assert(lease.valid());
  assert(visible);
  await assert.rejects(invoke('nav', 'reload'), /Chiudi la sorgente/);
  await lease.release();
  assert(visible);
  assert(!muted);
  assert(!sent.at(-1).captureActive);
  assert.equal(closed, 0);
  // Recorder -> Finder: reuse the same browser and recover input; a late
  // handshake cannot force keyboard ownership after another mode switch.
  const finderRect = { ...recRect, kind: 'finder' };
  await invoke('bounds', finderRect);
  assert.equal(await invoke('address', true), true);
  assert.equal(address.at(-1), true);
  assert.equal(await invoke('address', 'commit'), true);
  assert.equal(address.at(-1), false);
  const before = focusEvents.length;
  delayAddress = true;
  const pendingAddress = invoke('address', true);
  await new Promise(r => setImmediate(r));
  assert(delayedAddress);
  await invoke('bounds', recRect);
  const cancelAddress = invoke('address', false);
  delayedAddress();
  delayAddress = false;
  assert.equal(await pendingAddress, false);
  assert.equal(await cancelAddress, true);
  assert.equal(focusEvents.length, before);
  assert.equal(address.at(-1), false);
  await invoke('bounds', finderRect);
  assert.equal(await invoke('address', true), true);
  assert.equal(await invoke('address', 'commit'), true);
  assert.equal(await invoke('address', false), true);
  await invoke('bounds', recRect);

  lease = await finder.openCapture(r => reasons.push(r));
  browserWC.emit('finder-protected');
  assert(!lease.valid());
  assert(!visible);
  assert(muted);
  assert.deepEqual(reasons, ['protected']);
  await lease.release();
  assert(!finder.captureAvailable());
  assert(finder.hasPage());
  assert(sent.at(-1).hasPage);
  await assert.rejects(
    finder.openCapture(() => {}),
    /protetta/
  );
  await invoke('nav', 'go', 'https://example.com/another');
  assert(finder.captureAvailable());
  await invoke('bounds', recRect);
  lease = await finder.openCapture(r => reasons.push(r));
  browserWC.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url: 'https://example.com/third' });
  assert(!lease.valid());
  assert.equal(reasons.at(-1), 'navigation');
  await lease.release();
  await invoke('nav', 'go', 'https://example.com/another');
  await invoke('bounds', recRect);
  lease = await finder.openCapture(r => reasons.push(r));
  await invoke('bounds', { ...recRect, width: 700 });
  assert(!lease.valid());
  assert.equal(reasons.at(-1), 'layout');
  await lease.release();
  await invoke('nav', 'go', 'https://mediasetinfinity.mediaset.it/');
  assert(!finder.captureAvailable());
  assert.equal(finder.captureReason(), 'protected');
  await assert.rejects(invoke('crop-edit', 'begin', guide), /non è disponibile/);
  await assert.rejects(
    finder.openCapture(() => {}),
    /protetta/
  );
  await invoke('nav', 'go', 'https://www.youtube.com/watch?v=abcdefghijk&list=abc');
  let candidate = sent.at(-1).items.find(x => x.pageCandidate);
  assert(candidate);
  assert.equal(candidate.url, 'https://www.youtube.com/watch?v=abcdefghijk');
  assert(!candidate.verified);
  assert.equal((await invoke('use', candidate.id)).url, candidate.url);
  const oldId = candidate.id;
  browserWC.emit('did-navigate-in-page', {}, 'https://www.youtube.com/shorts/zzzzzzzzzzz', true);
  candidate = sent.at(-1).items.find(x => x.pageCandidate);
  assert.equal(candidate.url, 'https://www.youtube.com/watch?v=zzzzzzzzzzz');
  assert.notEqual(candidate.id, oldId);
  await assert.rejects(invoke('use', oldId), /non è più disponibile/);
  await invoke('nav', 'go', 'https://example.com/generic');
  await invoke('analyze', null, false, true);
  candidate = sent.at(-1).items.find(x => x.pageCandidate);
  assert(candidate.verified);
  assert.equal(candidate.title, 'Generic video');
  assert.equal(candidate.height, 1080);
  assert.equal((await invoke('use', candidate.id)).url, 'https://example.com/generic');
  await invoke('nav', 'go', 'https://example.com/blocked');
  await invoke('analyze', null, false, true);
  assert(!sent.at(-1).items.some(x => x.pageCandidate));
  assert(sent.at(-1).protectedPage);
  host.emit('closed');
  assert.equal(handlers.size, 0);
  console.log(
    'PASS: Finder same-view capture lease, input release while captured, native preparation and focus, serialized guide/editor and recording lock, same-window geometry and layout invalidation, protected and navigation invalidation, playback-only site denial, YouTube SPA and verified generic page candidates, cleanup'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
