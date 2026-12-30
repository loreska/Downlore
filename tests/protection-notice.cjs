'use strict';
// DRM wording: shown when protection is detected, never on ordinary sources,
// and never as an explanation for a merely black signal.
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm');
const base = path.join(__dirname, '..'),
  N = require('../protection-notice'),
  html = fs.readFileSync(path.join(base, 'index.html'), 'utf8');
for (const s of [{ protectedPage: true }, { pageMetadata: { protected: true } }, { captureReason: 'protected' }])
  assert.equal(N.active(s), true);
for (const s of [
  null,
  undefined,
  {},
  { captureReason: 'loading' },
  { captureReason: null, pageMetadata: { checked: true } },
  { error: 'HTTP 403' }
])
  assert.equal(N.active(s), false);
assert.match(N.TITLE, /DRM/);
assert.match(N.TEXT, /scaricarlo né registrarlo/);
assert.equal(N.recorderText(), N.TEXT);
assert.match(N.recorderText({ stopped: true, saving: true, savedPath: 'C:/a.webm' }), /in corso/);
assert(N.recorderText({ stopped: true, savedPath: 'C:/a.webm' }).endsWith('C:/a.webm'));
assert.match(N.recorderText({ stopped: true }), /Nessun file utilizzabile/);
class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.value = '';
    this.textContent = '';
    this.children = [];
    this.dataset = {};
    this.style = { setProperty() {} };
    this.classList = { toggle() {}, add() {}, remove() {} };
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
  }
  append(...x) {
    this.children.push(...x);
  }
  replaceChildren() {
    this.children = [];
  }
  setAttribute() {}
  getBoundingClientRect() {
    return { left: 0, top: 0, right: 800, bottom: 600 };
  }
}
const ids = {};
for (const m of html.matchAll(/<([\w-]+)[^>]*\bid="([^"]+)"[^>]*>/g)) {
  ids[m[2]] = new El(m[1]);
  ids[m[2]].hidden = /\shidden(?=[\s>])/.test(m[0]);
}
let state,
  queued = [];
const ctx = vm.createContext({
  I18n: require('../i18n'),
  tr: require('../i18n').tr,
  $: id => ids[id],
  window: { addEventListener() {}, ProtectionNotice: N },
  ProtectionNotice: N,
  document: { createElement: t => new El(t), addEventListener() {} },
  URL,
  console,
  api: { finderState: fn => (state = fn), finderHover: async () => {}, finderBounds: async () => {} },
  running: false,
  busy: false,
  ready: true,
  add: x => queued.push(...x),
  button: t => {
    const b = new El('button');
    b.textContent = t;
    return b;
  }
});
vm.runInContext(fs.readFileSync(path.join(base, 'finder-ui.js'), 'utf8'), ctx);
assert(ids.finderProtected.hidden);
state({
  url: 'https://free.test/v',
  title: 'Libero',
  captureReason: null,
  protectedPage: false,
  pageMetadata: { checked: true },
  items: []
});
assert(ids.finderProtected.hidden);
assert(!ids.finderPageQueue.disabled);
assert(!ids.finderRecorder.disabled);
ids.finderQuality.value = '1080';
ids.finderPageQueue.onclick();
assert.equal(queued.length, 1);
assert.equal(queued[0].overrides.quality, '1080');
state({
  url: 'https://locked.test/v',
  captureReason: 'protected',
  protectedPage: true,
  pageMetadata: { protected: true, checked: true },
  items: []
});
assert(!ids.finderProtected.hidden);
assert.equal(ids.finderProtectedText.textContent, N.TEXT);
for (const id of ['finderPageQueue', 'finderPageClip', 'finderRecorder', 'finderAnalyze']) {
  assert(ids[id].disabled, id);
  assert.equal(ids[id].title, N.REASON);
}
ids.finderPageQueue.onclick();
assert.equal(queued.length, 1);
state({ url: 'https://free.test/2', captureReason: null, protectedPage: false, pageMetadata: { checked: true }, items: [] });
assert(ids.finderProtected.hidden);
assert(!ids.finderPageQueue.disabled);
assert.equal(ids.finderPageQueue.title, '');
console.log(
  'PASS: DRM notice shown before any capture attempt, reasons on disabled actions, saved part wording and no false notice on ordinary pages'
);
