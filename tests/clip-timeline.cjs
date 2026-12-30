'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm');
const base = path.join(__dirname, '..'),
  html = fs.readFileSync(path.join(base, 'index.html'), 'utf8'),
  ids = {};
let drawn = [],
  timers = new Map(),
  timerId = 0;
const g2d = new Proxy(
  {},
  {
    get: (t, k) =>
      k in t
        ? t[k]
        : (...a) => {
            if (k === 'drawImage') drawn.push(a[0]);
          },
    set: (t, k, v) => {
      t[k] = v;
      return true;
    }
  }
);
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
    this.paused = true;
    this.currentTime = 0;
    this.clientWidth = 1000;
    this.clientHeight = 92;
  }
  append(...x) {
    this.children.push(...x);
  }
  replaceChildren() {
    this.children = [];
  }
  setAttribute() {}
  removeAttribute() {}
  addEventListener() {}
  focus() {}
  blur() {}
  load() {}
  pause() {
    this.paused = true;
  }
  play() {
    return Promise.resolve();
  }
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 1000, height: 92 };
  }
  setPointerCapture() {}
}
for (const m of html.matchAll(/<([\w-]+)[^>]*\bid="([^"]+)"[^>]*>/g)) {
  const e = (ids[m[2]] = new El(m[1]));
  e.id = m[2];
  e.hidden = /\shidden(?=[\s>])/.test(m[0]);
  if (m[1] === 'canvas') e.getContext = () => g2d;
}
ids.clipPreset.value = 'smart';
ids.quality.value = 'best';
ids.clipQuality.value = 'best';
let mode = 'proxy',
  waves = [],
  asked = [],
  cancels = 0,
  url = 'downlore://one/preview.mp4';
const noop = () => {};
const api = {
  language: async () => 'auto',
  settings: async () => ({ dir: 'C:/V', auto: true }),
  update: async () => {},
  phase: noop,
  log: noop,
  engine: noop,
  clipPreview: async () => ({ url, duration: 120, fps: 25 }),
  onlinePreview: async () => ({
    url: mode === 'proxy' ? url : 'https://cdn.test/v.mp4',
    duration: 120,
    fps: 25,
    title: 'Online',
    mode,
    heights: [1080]
  }),
  timelineCancel: async () => {
    cancels++;
  },
  timelineWaveform: u => new Promise((ok, fail) => waves.push({ u, ok, fail })),
  timelineThumb: (u, t) => new Promise((ok, fail) => asked.push({ u, t, ok, fail }))
};
const ctx = vm.createContext({
  I18n: require('../i18n'),
  tr: require('../i18n').tr,
  document: { getElementById: i => ids[i], createElement: t => new El(t), querySelectorAll: () => [], addEventListener: noop },
  window: { innerWidth: 1200, innerHeight: 800, scrollTo() {}, addEventListener() {} },
  api,
  URL,
  Blob,
  crypto: require('node:crypto').webcrypto,
  console,
  Date,
  performance: { now: () => 0 },
  createImageBitmap: async () => ({
    width: 160,
    height: 90,
    close() {
      this.closed = true;
    }
  }),
  requestAnimationFrame: f => f(),
  setInterval: () => 1,
  clearInterval: noop,
  setTimeout: f => {
    timers.set(++timerId, f);
    return timerId;
  },
  clearTimeout: i => timers.delete(i)
});
for (const f of [
  'sources.js',
  'download-policy.js',
  'public-report.js',
  'protection-notice.js',
  'renderer.js',
  'clip-model.js',
  'clip-segments.js',
  'clip-timeline.js',
  'clip.js'
])
  vm.runInContext(fs.readFileSync(path.join(base, f), 'utf8'), ctx, { filename: f });
const run = c => vm.runInContext(c, ctx),
  tick = async () => {
    for (let i = 0; i < 4; i++) await new Promise(r => setImmediate(r));
  },
  fire = () => {
    const all = [...timers.values()];
    timers.clear();
    for (const f of all) f();
  };
(async () => {
  await tick();
  await run("openClip('C:/a.mp4')");
  // The editor is usable at once, while nothing has been analysed yet.
  assert.equal(waves.length, 1);
  assert(!ids.timelineIn.disabled);
  assert.match(ids.timelineNote.textContent, /Preparazione/);
  assert.equal(drawn.length, 0);
  fire();
  assert.equal(asked.length, 2, 'at most two images at a time');
  asked[0].ok(new Uint8Array([1]));
  await tick();
  assert(drawn.length > 0);
  assert.equal(asked.length, 3);
  waves[0].ok({ audio: true, perSecond: 100, peaks: new Uint8Array(12000).fill(90) });
  await tick();
  assert(ids.timelineNote.hidden);
  // Another source: late answers belong to the old one and are dropped.
  url = 'downlore://two/preview.mp4';
  const late = asked.slice(1);
  const c = cancels;
  await run("openClip('C:/b.mp4')");
  assert(cancels > c);
  for (const a of late) a.ok(new Uint8Array([1]));
  await tick();
  assert.equal(run('thumbs.size'), 0);
  waves[1].ok({ audio: false });
  await tick();
  assert.equal(ids.timelineNote.textContent, 'Nessuna traccia audio');
  fire();
  for (let i = 0; i < 8; i++) {
    for (const a of asked) a.fail(Error('x'));
    await tick();
  }
  const n = asked.length;
  await tick();
  assert.equal(asked.length, n, 'a broken file does not loop');
  assert(!ids.timelineIn.disabled);
  // A direct web stream is never analysed: no second transfer behind the scenes.
  mode = 'direct';
  const w = waves.length,
    k = asked.length;
  await run("openOnline('https://a.test/v')");
  fire();
  await tick();
  assert.equal(waves.length, w);
  assert.equal(asked.length, k);
  assert.match(ids.timelineNote.textContent, /anteprima temporanea/);
  assert(!ids.proxyOnline.hidden);
  // Grid: the same instants return while scrolling, so the cache is reused.
  const A = [...run('thumbTimes(0,60,5)')],
    B = [...run('thumbTimes(12,72,5)')];
  assert.deepEqual(
    A.filter(t => t >= 15),
    B.filter(t => t >= 15 && t < 60)
  );
  assert(run('thumbStep(3600,1000,80)') >= 288);
  // Handles: one drag, one undo; edges never cross.
  run('markIn=20;markOut=40;resetHistory();refreshClip()');
  const ev = (type, x) => ({ type, button: 0, pointerId: 1, clientX: x, preventDefault() {} }),
    px = t => (t / 120) * 1000;
  ids.handleIn.onpointerdown(ev('pointerdown', px(20)));
  for (const t of [22, 25, 30]) ids.handleIn.onpointermove(ev('pointermove', px(t)));
  ids.handleIn.onpointerup(ev('pointerup', px(30)));
  assert(Math.abs(run('markIn') - 30) < 0.01);
  assert.equal(run('undoStack.length'), 1);
  ids.handleIn.onpointerdown(ev('pointerdown', px(30)));
  ids.handleIn.onpointerup(ev('pointerup', px(90)));
  assert(run('markIn<markOut'));
  assert.equal(run('markOut'), 40);
  run('undoClip();undoClip()');
  assert.equal(run('markIn'), 20);
  ids.handleOut.onpointerdown(ev('pointerdown', px(40)));
  ids.handleOut.onpointerup(ev('pointerup', px(500)));
  assert.equal(run('markOut'), 120);
  // Right click on a handle, and elsewhere on the timeline.
  run('markIn=20;markOut=40;resetHistory();refreshClip()');
  const menu = x => {
    ids.timelineBox.oncontextmenu(ev('contextmenu', px(x)));
    return ids.markMenu.children.map(b => b.textContent);
  };
  assert.deepEqual(menu(20.3), ['Vai a IN', 'Elimina IN', 'Elimina IN e OUT']);
  ids.markMenu.children[1].onclick();
  assert.deepEqual([run('markIn'), run('markOut')], [null, 40]);
  assert(ids.markMenu.hidden && ids.handleIn.hidden);
  assert.deepEqual(menu(90), ['Elimina OUT']);
  run('undoClip()');
  assert.equal(run('markIn'), 20);
  assert.deepEqual(menu(90), ['Elimina IN', 'Elimina OUT', 'Elimina IN e OUT']);
  ids.markMenu.children[2].onclick();
  assert.deepEqual([run('markIn'), run('markOut')], [null, null]);
  assert(ids.selection.hidden);
  run('closeMarkMenu()');
  menu(50);
  assert(ids.markMenu.hidden, 'nothing to delete, no menu');
  // With only one point its handle still moves within the video.
  run('markIn=20;refreshClip()');
  ids.handleIn.onpointerdown(ev('pointerdown', px(20)));
  ids.handleIn.onpointerup(ev('pointerup', px(100)));
  assert(Math.abs(run('markIn') - 100) < 0.05);
  console.log(
    'PASS: timeline drawing never blocks editing, stale answers dropped, no hidden transfer for direct streams, bounded retries, stable grid, edge handles with single undo'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
