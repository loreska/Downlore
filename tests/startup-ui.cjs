'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm');
const base = path.join(__dirname, '..'),
  html = fs.readFileSync(path.join(base, 'index.html'), 'utf8');
class El {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.value = '';
    this.children = [];
    this.dataset = {};
    this.style = { setProperty() {} };
    this.classList = { toggle() {} };
    this.hidden = false;
    this.checked = false;
    this.disabled = false;
    this.selectionStart = this.selectionEnd = 0;
  }
  append(...xs) {
    this.children.push(...xs);
  }
  replaceChildren() {
    this.children = [];
  }
  setAttribute() {}
  setSelectionRange(a, b) {
    this.selectionStart = a;
    this.selectionEnd = b;
  }
}
function deferred() {
  let resolve, reject;
  const promise = new Promise((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}
const tick = () => new Promise(r => setImmediate(r));
function setup() {
  const ids = {};
  for (const m of html.matchAll(/<([\w-]+)[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const el = (ids[m[2]] = new El(m[1]));
    el.hidden = /\bhidden\b/.test(m[0]);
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
  const initial = deferred(),
    motor = deferred(),
    saves = [],
    updates = [],
    refreshed = [];
  const api = {
    language: async () => 'auto',
    settings: s => (s ? (saves.push(JSON.parse(JSON.stringify(s))), Promise.resolve()) : initial.promise),
    update: (...a) => (updates.push(a), motor.promise),
    refreshEngine: c => {
      refreshed.push(c);
      return new Promise(() => {});
    },
    phase() {},
    downloadAttempt() {},
    log() {},
    engine() {}
  };
  const doc = {
    getElementById: id => {
      if (!ids[id]) throw Error('Missing id ' + id);
      return ids[id];
    },
    createElement: t => new El(t),
    querySelectorAll: () => [],
    activeElement: ids.urls
  };
  const ctx = vm.createContext({
    I18n: require('../i18n'),
    tr: require('../i18n').tr,
    setTimeout,
    clearTimeout,
    document: doc,
    window: {},
    api,
    URL,
    crypto: require('node:crypto').webcrypto,
    console,
    Date
  });
  for (const f of ['sources.js', 'download-policy.js', 'public-report.js', 'renderer.js'])
    vm.runInContext(fs.readFileSync(path.join(base, f), 'utf8'), ctx, { filename: f });
  return { ids, initial, motor, saves, updates, refreshed };
}
(async () => {
  // Before the settings IPC resolves, the field accepts input but queue
  // mutation is not allowed, so a saved draft cannot be overwritten.
  const { ids, initial, motor, saves, updates, refreshed } = setup();
  assert.equal(ids.urls.disabled, false);
  assert.equal(ids.add.disabled, true);
  assert.equal(ids.start.disabled, true);
  assert.equal(ids.startupHint.hidden, false);
  const fresh = 'https://example.test/early',
    old = 'https://example.test/saved';
  ids.urls.value = fresh;
  ids.urls.selectionStart = ids.urls.selectionEnd = fresh.length;
  ids.urls.oninput();
  ids.add.onclick();
  assert.equal(saves.length, 0);
  assert.equal(ids.urls.value, fresh);
  initial.resolve({
    dir: 'C:/Video',
    auto: true,
    draft: old,
    jobs: [{ id: 'existing', url: 'https://example.test/existing', status: 'In attesa' }],
    archive: [],
    history: [old]
  });
  await tick();
  assert.equal(ids.urls.disabled, false);
  assert.equal(ids.add.disabled, false);
  assert.equal(ids.start.disabled, true);
  assert.equal(ids.inspect.disabled, true);
  assert.equal(ids.urls.value, old + '\n' + fresh);
  assert.equal(ids.urls.selectionStart, ids.urls.value.length);
  assert.equal(saves.at(-1).draft, ids.urls.value);
  assert(saves.at(-1).history.includes(fresh));
  assert.equal(updates.length, 1);
  assert.equal(updates[0][1], false, 'an engine already installed is not held back by the search for news');
  assert.equal(refreshed.length, 0);
  ids.add.onclick();
  await tick();
  assert.equal(saves.at(-1).jobs.length, 3);
  assert.equal(saves.at(-1).draft, '');
  assert.equal(ids.urls.disabled, false);
  ids.urls.value = 'https://example.test/while-updating';
  ids.urls.oninput();
  await tick();
  assert.equal(saves.at(-1).draft, ids.urls.value);
  await ids.start.onclick();
  assert.equal(updates.length, 1);
  assert.equal(saves.at(-1).jobs.length, 3);
  motor.resolve();
  await tick();
  assert.equal(ids.startupHint.hidden, true);
  assert.equal(ids.engine.textContent, 'Motore pronto');
  assert.equal(ids.start.disabled, false);
  assert.equal(ids.urls.value, 'https://example.test/while-updating');
  assert.deepEqual(refreshed, ['nightly'], 'news are looked for afterwards, without locking the queue');
  // Motor failure still preserves queue/draft and releases the editor.
  const second = setup();
  second.initial.resolve({ dir: 'C:/Video', auto: true, jobs: [], archive: [], history: [] });
  await tick();
  second.ids.urls.value = fresh;
  second.ids.urls.oninput();
  second.ids.add.onclick();
  second.motor.reject(Error('Rete non disponibile'));
  await tick();
  assert.equal(second.saves.at(-1).jobs.length, 1);
  assert.equal(second.ids.urls.disabled, false);
  assert.equal(second.ids.add.disabled, false);
  assert.equal(second.ids.start.disabled, false);
  assert(second.ids.status.textContent.includes('Rete non disponibile'));
  // Failed settings recovery never writes a replacement profile or loses
  // typed input; the user can still copy it, while queue actions stay locked.
  const third = setup();
  third.ids.urls.value = fresh;
  third.ids.urls.oninput();
  third.initial.reject(Error('registro non leggibile'));
  await tick();
  assert.equal(third.ids.urls.value, fresh);
  assert.equal(third.ids.urls.disabled, false);
  assert.equal(third.ids.add.disabled, true);
  assert.equal(third.ids.start.disabled, true);
  assert.equal(third.saves.length, 0);
  assert.equal(third.updates.length, 0);
  assert(third.ids.status.textContent.includes('registro non leggibile'));
  console.log(
    'PASS: startup draft editable during recovery, merge without loss, queue during engine update, guarded engine actions, startup failure preservation'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
