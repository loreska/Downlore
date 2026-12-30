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
let calls = [],
  stopped = [],
  progress;
const noop = () => {};
const request =
  kind =>
  (...a) =>
    new Promise((ok, fail) => calls.push({ kind, token: a.at(-1), args: a, ok, fail }));
const api = {
  language: async () => 'auto',
  settings: async () => ({ dir: 'C:/V', auto: true }),
  update: async () => {},
  phase: noop,
  log: noop,
  engine: noop,
  previewProgress: f => (progress = f),
  clipPreview: request('local'),
  onlinePreview: request('online'),
  previewCancel: async t => {
    stopped.push(t);
    return true;
  },
  timelineCancel: async () => {},
  timelineWaveform: () => new Promise(noop),
  timelineThumb: () => new Promise(noop),
  previewCacheInfo: async () => ({ bytes: 5e6, count: 1 }),
  previewCacheClear: async () => ({ bytes: 0, count: 0 })
};
let keyboard;
const ctx = vm.createContext({
  I18n: require('../i18n'),
  tr: require('../i18n').tr,
  document: {
    getElementById: i => {
      assert(ids[i], 'id ' + i);
      return ids[i];
    },
    createElement: t => new El(t),
    querySelectorAll: () => [],
    addEventListener: (n, f) => {
      if (n === 'keydown') keyboard = f;
    }
  },
  window: { scrollTo() {}, addEventListener() {} },
  api,
  URL,
  Blob,
  crypto: require('node:crypto').webcrypto,
  console,
  Date,
  performance: { now: () => 0 },
  createImageBitmap: async () => ({}),
  requestAnimationFrame: f => f(),
  setInterval: () => 1,
  clearInterval: noop,
  setTimeout: () => 1,
  clearTimeout: noop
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
  };
const direct = { url: 'https://cdn.test/v.mp4', duration: 120, fps: 25, title: 'Online', mode: 'direct', heights: [1080] },
  proxy = { ...direct, url: 'downlore://p/preview.mp4', mode: 'proxy' };
(async () => {
  await tick();
  // Cancel frees the editor at once; the late answer must not open anything.
  run("openClip('C:/a.mp4')");
  assert(run('busy'));
  assert(!ids.clipProgressPanel.hidden);
  progress({ token: calls[0].token, phase: 'conversion', percent: 30 });
  assert.equal(ids.clipProgressPct.textContent, '30%');
  ids.clipProgressCancel.onclick();
  assert.deepEqual(stopped, [calls[0].token]);
  assert(!run('busy'));
  assert(ids.clipProgressPanel.hidden);
  assert(!ids.openClip.disabled);
  run("openClip('C:/b.mp4')");
  progress({ token: calls[0].token, phase: 'conversion', percent: 99 });
  assert.notEqual(ids.clipProgressPct.textContent, '99%');
  calls[0].ok({ url: 'downlore://a/preview.mp4', duration: 10, fps: 25 });
  await tick();
  assert.equal(run('clipSource'), '');
  assert(run('busy'));
  calls[1].ok({ url: 'downlore://b/preview.mp4', duration: 60, fps: 25 });
  await tick();
  assert.equal(run('clipSource'), 'C:/b.mp4');
  assert.equal(run('clipDuration'), 60);
  assert(!run('busy'));
  assert(ids.clipProgressPanel.hidden, 'the finished panel does not stay open');
  // Direct preview, then a temporary one: Esc returns to where one was.
  run("openOnline('https://a.test/v')");
  calls[2].ok(direct);
  await tick();
  run('markIn=20;markOut=30;addSegment()');
  ids.clipName.value = 'Mio nome';
  ids.clipPlayer.currentTime = 25;
  ids.proxyOnline.onclick();
  assert.equal(calls[3].args[1], true);
  keyboard({ key: 'Escape', target: ids.clipStage, preventDefault() {}, stopPropagation() {} });
  assert.equal(stopped.length, 2);
  assert.equal(ids.clipPlayer.src, direct.url);
  assert.deepEqual([run('markIn'), run('markOut'), run('clipSegments.length')], [20, 30, 1]);
  assert(!ids.proxyOnline.hidden);
  assert(!run('busy'));
  calls[3].fail(Error('DOWNLORE_PREVIEW_CANCELLED'));
  await tick();
  assert(!ids.clipStatus.textContent.includes('DOWNLORE'));
  // Completed: same points and name, and the export still uses the original.
  ids.proxyOnline.onclick();
  calls[4].ok(proxy);
  await tick();
  assert.equal(ids.clipPlayer.src, proxy.url);
  assert.deepEqual([run('markIn'), run('markOut'), run('clipSegments.length')], [20, 30, 1]);
  assert.equal(ids.clipName.value, 'Mio nome');
  ids.queueClip.onclick();
  const job = run('jobs[0]');
  assert.equal(job.url, 'https://a.test/v');
  assert(!JSON.stringify([job.url, job.local]).includes('downlore:'));
  assert.equal(job.expectedHeight, 1080);
  // Shorter result than expected: points outside the video are not kept.
  run("openOnline('https://a.test/v')");
  calls[5].ok({ ...proxy, duration: 15 });
  await tick();
  assert.deepEqual([run('markIn'), run('markOut')], [null, null]);
  run("page('settings')");
  await tick();
  assert.match(ids.previewCacheInfo.textContent, /5 MB/);
  assert(!ids.previewCacheClear.disabled);
  ids.previewCacheClear.onclick();
  await tick();
  assert.match(ids.previewCacheInfo.textContent, /Nessuna/);
  console.log(
    'PASS: preview cancel button and Esc, stale answers and progress ignored, previous preview restored, points kept across previews, export never from the preview, cache controls'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
