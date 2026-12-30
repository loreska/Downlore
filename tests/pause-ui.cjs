'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm');
const base = path.join(__dirname, '..'),
  html = fs.readFileSync(path.join(base, 'index.html'), 'utf8');
class El {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.value = '';
    this.children = [];
    this.dataset = {};
    this.style = { setProperty() {} };
    this.classList = { toggle() {} };
    this.hidden = false;
    this.checked = false;
    this.disabled = false;
  }
  append(...xs) {
    this.children.push(...xs);
  }
  replaceChildren() {
    this.children = [];
  }
  setAttribute() {}
}
const tick = () => new Promise(r => setImmediate(r)),
  ids = {};
for (const m of html.matchAll(/<([\w-]+)[^>]*\bid="([^"]+)"/g)) {
  const el = (ids[m[2]] = new El(m[1]));
  el.hidden = /\bhidden\b/.test(html.slice(m.index, html.indexOf('>', m.index)));
  el.type = m[0].match(/type="([^"]+)"/)?.[1];
}
for (const [id, value] of Object.entries({
  preset: 'smart',
  quality: 'best',
  retries: '2',
  parallel: '2',
  channel: 'nightly',
  networkWait: '30'
}))
  ids[id].value = value;
let saved = { dir: 'C:/Video', jobs: [], archive: [], history: [], auto: false },
  phase,
  attempt,
  requests = [],
  held = new Map();
const api = {
  language: async () => 'auto',
  settings: async s => (s ? (saved = JSON.parse(JSON.stringify(s))) : saved),
  update: async () => {},
  phase: f => (phase = f),
  downloadAttempt: f => (attempt = f),
  log() {},
  engine() {},
  download: j => {
    requests.push(j);
    attempt(j.id, { attempt: 1 });
    phase(j.id, 'download', 37.5);
    return new Promise((resolve, reject) => held.set(j.id, { resolve, reject }));
  },
  pauseDownload: async id => {
    held.get(id).reject(Error('DOWNLORE_PAUSED: Download in pausa. Dati di lavoro conservati.'));
    held.delete(id);
    return true;
  },
  cancel: async id => {
    held.get(id)?.reject(Error('DOWNLORE_INTERRUPTED: Interrotto'));
    held.delete(id);
  }
};
const ctx = vm.createContext({
  I18n: require('../i18n'),
  tr: require('../i18n').tr,
  setTimeout,
  clearTimeout,
  document: { getElementById: id => ids[id], createElement: t => new El(t), querySelectorAll: () => [] },
  window: {},
  api,
  URL,
  crypto: require('node:crypto').webcrypto,
  console,
  Date
});
for (const f of ['sources.js', 'download-policy.js', 'public-report.js', 'renderer.js'])
  vm.runInContext(fs.readFileSync(path.join(base, f), 'utf8'), ctx, { filename: f });
const action = i => ids.jobs.children[i].children[2].children[0],
  bar = i => ids.jobs.children[i].children[1].children[2];
function complete(j) {
  held.get(j.id).resolve({ path: 'C:/Video/' + j.id + '.mp4' });
  held.delete(j.id);
}
(async () => {
  await tick();
  ids.urls.value = 'https://example.test/a\nhttps://example.test/b';
  ids.add.onclick();
  const batch = ids.start.onclick();
  await tick();
  assert.equal(requests.length, 2);
  assert.equal(action(0).dataset.icon, 'pause');
  assert.equal(action(0).textContent, '');
  assert.equal(action(0).title, 'Metti in pausa questo download');
  assert(!action(0).disabled);
  const a = requests[0],
    b = requests[1];
  await action(0).onclick();
  await tick();
  assert.equal(saved.jobs[0].status, 'In pausa');
  assert.equal(saved.jobs[0].lastProgress.pct, 37.5);
  assert.equal(bar(0).value, 37.5);
  assert.equal(action(0).textContent, '▶');
  assert.equal(action(0).dataset.icon, '');
  assert(!action(0).disabled);
  assert(held.has(b.id));
  await action(0).onclick();
  await tick();
  assert.equal(requests.length, 3);
  const resumed = requests[2];
  assert.equal(resumed.workId, a.workId);
  assert.notEqual(resumed.id, a.id);
  assert(held.has(b.id));
  assert.equal(action(0).dataset.icon, 'pause');
  assert.equal(action(0).textContent, '');
  assert.equal(action(0).title, 'Metti in pausa questo download');
  const warning = require('../resume-diagnostics').message;
  const notice = ids.jobs.children[0].children[1].children[3];
  assert(notice.hidden);
  attempt(resumed.id, { resumeWarning: warning });
  assert(!notice.hidden);
  assert(notice.textContent.includes(warning));
  assert.equal(bar(0).value, 37.5);
  assert(!action(0).disabled);
  phase(resumed.id, 'download', 0);
  assert.equal(bar(0).value, 0);
  assert(ids.jobs.children[1].children[1].children[3].hidden);
  phase(resumed.id, 'conversion', 25);
  assert(action(0).disabled);
  complete(resumed);
  complete(b);
  await batch;
  assert.equal(saved.jobs.length, 0);
  assert.equal(saved.archive.length, 2);
  assert.equal(saved.archive.filter(j => j.resumeWarning === warning).length, 1);
  assert(saved.report.body.includes(warning));
  // Single paused job stays paused after batch ends and is excluded from
  // a generic Start batch. Manual resume works; report has its own count.
  ids.urls.value = 'https://example.test/c';
  ids.add.onclick();
  const one = ids.start.onclick();
  await tick();
  assert.equal(action(0).dataset.icon, 'pause');
  assert.equal(action(0).textContent, '');
  assert.equal(action(0).title, 'Metti in pausa questo download');
  await action(0).onclick();
  await one;
  assert.equal(saved.jobs[0].status, 'In pausa');
  assert(saved.report.summary.includes('1 in pausa'));
  assert.equal(action(0).textContent, '▶');
  assert.equal(action(0).dataset.icon, '');
  const before = requests.length;
  await ids.start.onclick();
  assert.equal(requests.length, before);
  const workId = saved.jobs[0].workId,
    manual = action(0).onclick();
  await tick();
  assert.equal(requests.length, before + 1);
  assert.equal(requests.at(-1).workId, workId);
  complete(requests.at(-1));
  await manual;
  assert.equal(saved.jobs.length, 0);
  console.log(
    'PASS: pause/resume UI, concurrent slot reuse, preserved progress, conversion guard, paused report and explicit resume'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
