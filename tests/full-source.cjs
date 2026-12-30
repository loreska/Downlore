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
  requests = [],
  behaviour;
const noop = () => {};
const api = {
  language: async () => 'auto',
  settings: async s => (s ? (saved = JSON.parse(JSON.stringify(s))) : saved),
  update: async () => {},
  phase: noop,
  downloadAttempt: noop,
  log: noop,
  engine: noop,
  cancel: async () => {},
  download: async j => {
    requests.push(j);
    return behaviour(j);
  }
};
const ctx = vm.createContext({
  I18n: require('../i18n'),
  tr: require('../i18n').tr,
  setTimeout,
  clearTimeout,
  document: {
    getElementById: id => {
      assert(ids[id], id);
      return ids[id];
    },
    createElement: t => new El(t),
    querySelectorAll: () => []
  },
  window: { ClipCut: require('../clip-cut') },
  api,
  URL,
  crypto: require('node:crypto').webcrypto,
  console,
  Date,
  timecode: t => new Date(t * 1000).toISOString().slice(11, 23)
});
for (const f of ['sources.js', 'download-policy.js', 'public-report.js', 'renderer.js'])
  vm.runInContext(fs.readFileSync(path.join(base, f), 'utf8'), ctx, { filename: f });
const run = c => vm.runInContext(c, ctx),
  refuse = () => {
    throw Error('Error invoking remote method \'download\': Error: DOWNLORE_FULL_NEEDED:{"bytes":891289600}');
  };
const extracts = () =>
  run(
    "add([1,2,3].map(n=>({url:'https://a.test/v',title:'Puntata - 0'+n+(n===2?' - Nome':''),clip:{start:n*10,end:n*10+5},clipPreset:n===3?'remux':'smart',clipQuality:'1080',expectedHeight:1080,sourceDuration:4320})))"
  );
(async () => {
  await tick();
  extracts();
  behaviour = refuse;
  await ids.start.onclick();
  // Refused: nothing else is transferred until the person decides.
  assert.equal(requests.length, 3);
  assert(requests.every(r => r.clip && r.sourceDuration === 4320));
  assert.equal(saved.jobs.length, 3);
  assert(saved.jobs.every(j => j.status === 'Errore' && j.needsFull.bytes === 891289600));
  assert(!ids.fullNotice.hidden);
  assert.match(ids.fullNoticeText.textContent, /circa 850 MB, durata 01:12:00/);
  assert.match(ids.fullNoticeText.textContent, /i 3 estratti/);
  assert.match(ids.status.textContent, /decidi/);
  assert(!ids.jobs.children[0].children[3].children[1].textContent.includes('DOWNLORE_'));
  // One yes: one full transfer, then three local cuts of that file, in order.
  requests = [];
  const seen = [];
  behaviour = async j => {
    seen.push([j.local ? 'locale' : 'rete', j.preset, j.clip?.start]);
    await tick();
    return j.local
      ? {
          path: 'C:/Video/' + j.clip.start + '.mp4',
          cut: require('../clip-cut').assess({
            clip: j.clip,
            preset: j.preset,
            outputDuration: 5.01,
            keyframe: j.clip.start - 1,
            local: true
          })
        }
      : { path: 'C:/Video/intero.mkv' };
  };
  await ids.fullApprove.onclick();
  assert.deepEqual(seen, [
    ['rete', 'original', undefined],
    ['locale', 'smart', 10],
    ['locale', 'smart', 20],
    ['locale', 'remux', 30]
  ]);
  assert.equal(requests[0].title, 'Video completo: Puntata');
  assert.equal(requests[0].quality, '1080');
  assert(requests.slice(1).every(r => r.local === 'C:/Video/intero.mkv' && !r.url));
  assert.equal(new Set(requests.map(r => r.workId)).size, 4);
  assert.equal(saved.jobs.length, 0);
  assert.equal(saved.archive.length, 4);
  assert.match(saved.report.body, /Durata richiesta: 5,000 s · ottenuta: 5,010 s \(\+0,010 s\)/);
  assert.match(saved.report.body, /1,000 s prima di IN/);
  // Full transfer fails: the extracts keep waiting and never start alone.
  extracts();
  behaviour = refuse;
  await ids.start.onclick();
  requests = [];
  behaviour = async () => {
    throw Error('HTTP Error 503');
  };
  await ids.fullApprove.onclick();
  assert.equal(requests.length, 1);
  assert.deepEqual(
    saved.jobs.map(j => j.status),
    ['Errore', 'In attesa', 'In attesa', 'In attesa']
  );
  const fullId = saved.jobs[0].id;
  assert(saved.jobs.slice(1).every(j => j.waitFor === fullId));
  // Started again from the full video: the chain completes.
  behaviour = async j => ({ path: j.local ? 'C:/Video/x' + j.clip.start + '.mp4' : 'C:/Video/intero2.mkv' });
  requests = [];
  await ids.start.onclick();
  assert.equal(requests.length, 4);
  assert.equal(saved.jobs.length, 0);
  // Removing the full video gives the choice back instead of a dead wait.
  extracts();
  behaviour = refuse;
  await ids.start.onclick();
  behaviour = async () => {
    throw Error('no');
  };
  await ids.fullApprove.onclick();
  ids.jobs.children[0].children[2].children[2].onclick();
  assert.equal(saved.jobs.length, 3);
  assert(saved.jobs.every(j => j.status === 'Errore' && j.needsFull && !j.waitFor));
  console.log(
    'PASS: full video only after approval, one transfer for all extracts, order, failure, restart and removal, measured cut in the report'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
