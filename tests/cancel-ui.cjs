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
const row = i => ids.jobs.children[i],
  remove = i => row(i).children[2].children[2],
  pct = i => row(i).children[1].children[1].children[1].textContent;
(async () => {
  await tick();
  ids.urls.value = 'https://example.test/a\nhttps://example.test/b\nhttps://example.test/c';
  ids.add.onclick();
  ids.filterEmpty.hidden = true;
  const batch = ids.start.onclick();
  await tick();
  assert.equal(requests.length, 2);
  const [a, b] = requests;
  // The engine corrects its estimate: the figure must not swing.
  for (const [v, w] of [
    [17.2, '17%'],
    [16.1, '17%'],
    [17.4, '17%'],
    [16.4, '17%'],
    [18, '18%'],
    [2, '2%']
  ]) {
    phase(b.id, 'download', v);
    assert.equal(pct(1), w);
  }
  // × on a running download: cancelled, still listed, the others go on.
  assert.match(remove(0).title, /^Annulla/);
  assert(!remove(0).disabled);
  remove(0).onclick();
  await tick();
  await tick();
  assert.equal(saved.jobs.length, 3);
  assert.equal(saved.jobs[0].status, 'Annullato');
  assert.equal(saved.jobs[0].url, 'https://example.test/a');
  assert(held.has(b.id));
  assert.equal(requests.length, 3, 'its place goes to the next one');
  assert(remove(0).disabled, 'removal waits for the end of the batch');
  complete(b);
  complete(requests[2]);
  await batch;
  assert.equal(saved.jobs.length, 1);
  assert(saved.report.summary.includes('1 annullati'));
  // It never restarts by itself, only on request, with the same partial data.
  const n = requests.length;
  await ids.start.onclick();
  assert.equal(requests.length, n);
  assert.match(ids.status.textContent, /annullati/);
  const again = action(0).onclick();
  await tick();
  assert.equal(requests.length, n + 1);
  assert.equal(requests.at(-1).workId, a.workId);
  remove(0).onclick();
  await again;
  assert.equal(saved.jobs[0].status, 'Annullato');
  // The second × removes it, and it can come back.
  assert.equal(remove(0).title, 'Rimuovi dalla coda');
  remove(0).onclick();
  assert.equal(saved.jobs.length, 0);
  assert.match(ids.status.textContent, /Annulla rimozione/);
  ids.undo.onclick();
  assert.equal(saved.jobs[0].url, 'https://example.test/a');
  console.log('PASS: steady percentage, cancelled downloads stay listed, explicit resume or removal, link never lost');
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
