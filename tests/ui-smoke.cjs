const vm = require('vm'),
  fs = require('fs'),
  assert = require('assert'),
  path = require('path');
const base = require('path').join(__dirname, '..') + '/';
class El {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.value = '';
    this.children = [];
    this.dataset = {};
    this.style = { setProperty() {} };
    this.classList = { toggle() {}, add() {}, remove() {} };
    this.hidden = false;
    this.checked = false;
    this.paused = true;
    this.currentTime = 0;
  }
  append(...xs) {
    this.children.push(...xs);
  }
  replaceChildren() {
    this.children = [];
  }
  get firstChild() {
    return { remove() {} };
  }
  getBoundingClientRect() {
    return { left: 220, top: 200, right: 800, bottom: 750 };
  }
  blur() {}
  setAttribute() {}
  removeAttribute() {}
  load() {}
  pause() {
    this.paused = true;
  }
  play() {
    this.paused = false;
    return Promise.resolve();
  }
  showModal() {}
  close() {}
}
const html = fs.readFileSync(base + 'index.html', 'utf8'),
  ids = {};
for (const m of html.matchAll(/<([\w-]+)[^>]*\bid="([^"]+)"[^>]*>/g)) {
  const e = (ids[m[2]] = new El(m[1]));
  e.hidden = /\bhidden\b/.test(m[0]);
  e.type = m[0].match(/type="([^"]+)"/)?.[1];
}
for (const [id, value] of Object.entries({
  preset: 'smart',
  quality: 'best',
  retries: '2',
  parallel: '2',
  channel: 'nightly',
  clipPreset: 'smart',
  clipQuality: 'best',
  archiveFilter: ''
}))
  ids[id].value = value;
let saved = {
    dir: 'C:/Video',
    auto: false,
    jobs: [
      ...Array.from({ length: 47 }, (_, i) => ({
        id: 'old' + i,
        title: 'Video archiviato ' + i,
        url: 'https://example.com/v/' + i,
        status: 'Completato',
        result: 'C:/Video/' + i + '.mp4'
      })),
      {
        id: 'p',
        title: 'Documentario in attesa',
        url: 'https://example.com/pending',
        status: 'In corso',
        lastProgress: { phase: 'download', pct: 57 }
      },
      {
        id: 'fail',
        title: 'Intervista da riprovare',
        url: 'https://example.com/failed',
        status: 'Errore',
        error: 'Errore simulato'
      }
    ],
    history: [],
    report: { summary: '47 completati', body: 'Rapporto precedente' }
  },
  phase,
  log,
  engine;
let focusCalls = [],
  addressCalls = [],
  rejectAddress = false;
let noticeReviews = 0,
  calls = [],
  openedFolders = [],
  keyboard,
  timerFn = null,
  clock = 0,
  finderCallback,
  finderBounds = [],
  navCalls = [],
  photoCalls = [],
  previewCallback,
  downloadAttemptCallback,
  autoTimers = [];
const api = {
  language: async () => 'auto',
  downloadAttempt: fn => (downloadAttemptCallback = fn),
  finderAddress: async action => {
    addressCalls.push(action);
    return action === true && !rejectAddress ? true : action === true ? false : true;
  },
  showDisclaimer: async () => {
    noticeReviews++;
  },
  previewProgress: fn => (previewCallback = fn),
  finderAnalyze: async (...a) => {
    photoCalls.push(a);
    if (a[2])
      finderCallback({
        pageMetadata: { checked: true },
        items: [{ id: 'm1', kind: 'mp4', label: 'MP4', host: 'cdn.example', name: 'video.mp4', manifest: false, analyzed: true }]
      });
  },
  settings: async s => (s ? (saved = JSON.parse(JSON.stringify(s))) : saved),
  phase: f => (phase = f),
  log: f => (log = f),
  engine: f => (engine = f),
  update: async () => engine('yt-dlp pronto'),
  rollback: async () => 'OK',
  folder: async () => 'C:/Video',
  openFolder: async (target, fromFile = false) => {
    openedFolders.push({ target, fromFile });
  },
  local: async () => [],
  import: async () => '',
  inspect: async u => [{ url: u, title: 'Clip analizzata' }],
  download: async j => {
    calls.push(j);
    phase(j.id, 'download', 50);
    phase(j.id, 'conversion', 80);
    return 'C:/Video/out.mp4';
  },
  cancel: async () => {},
  onlinePreview: async (url, temp) =>
    temp
      ? (previewCallback({ phase: 'download', percent: 30, eta: 45, detail: 'Scaricamento' }),
        assert.equal(ids.clipProgressPct.textContent, '30%'),
        assert(ids.clipProgressEta.textContent.includes('00:45')),
        previewCallback({ phase: 'complete', percent: 100, eta: 0, detail: 'Anteprima pronta' }),
        { url: 'downlore://id/preview.mp4', duration: 60, fps: 25, title: 'Online', mode: 'proxy', heights: [480, 1080] })
      : { needsProxy: true, duration: 60, title: 'Online', heights: [480, 1080] },
  clipPreview: async () => ({ url: '', duration: 60, fps: 25 }),
  finderState: fn => (finderCallback = fn),
  finderBounds: async b => finderBounds.push(b),
  finderNav: async (a, u) => navCalls.push({ a, u }),
  finderUse: async id => ({ url: 'https://cdn.example/video.mp4', title: 'Video rilevato', source: 'MP4' })
};
const ctx = vm.createContext({
  I18n: require('../i18n'),
  tr: require('../i18n').tr,
  document: {
    getElementById: id => {
      if (!ids[id]) throw Error('Missing id ' + id);
      return ids[id];
    },
    createElement: t => new El(t),
    querySelectorAll: () => [],
    addEventListener(name, fn) {
      if (name === 'keydown') keyboard = fn;
    }
  },
  window: { scrollTo() {}, addEventListener() {}, innerWidth: 1180, innerHeight: 850 },
  requestAnimationFrame: fn => fn(),
  navigator: { clipboard: { writeText: async () => {} } },
  api,
  URL,
  crypto: require('crypto').webcrypto,
  console,
  Date,
  performance: { now: () => clock },
  setInterval: fn => {
    timerFn = fn;
    return 1;
  },
  clearInterval: () => {
    timerFn = null;
  },
  clearTimeout() {},
  setTimeout: fn => {
    autoTimers.push(fn);
    return autoTimers.length;
  }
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
  'clip.js',
  'finder-ui.js'
])
  vm.runInContext(fs.readFileSync(base + f, 'utf8'), ctx, { filename: f });
const tick = () => new Promise(r => setImmediate(r));
function key(k, target = { tagName: 'INPUT', type: 'range' }, repeat = false) {
  let prevented = false;
  keyboard({
    key: k,
    target,
    repeat,
    preventDefault() {
      prevented = true;
    }
  });
  return prevented;
}
(async () => {
  await tick();
  assert(!ids.rights && !ids.clipRights && !ids.finderRights && !ids.recRights && !ids.recQuickRights);
  await ids.reviewDisclaimer.onclick();
  assert.equal(noticeReviews, 1);
  assert.equal(saved.archive.length, 47);
  assert.equal(saved.jobs.length, 2);
  assert.equal(saved.jobs[0].status, 'Interrotto');
  assert.equal(ids.jobs.children[0].children[1].children[2].value, 57);
  assert(ids.jobs.children[0].children[1].children[1].children[0].children[1].textContent.includes('Riprendi'));
  assert(ids.archivePage.hidden);
  assert(ids.resultBanner.hidden);
  await ids.openDestination.onclick();
  assert.deepEqual(openedFolders.at(-1), { target: 'C:/Video', fromFile: false });
  vm.runInContext("page('archive')", ctx);
  assert.equal(ids.archiveList.children.length, 20);
  ids.archiveNext.onclick();
  assert(ids.archivePageLabel.textContent.endsWith('2 / 3'));
  ids.archiveSearch.value = 'Video archiviato 46';
  ids.archiveSearch.oninput();
  assert.equal(ids.archiveList.children.length, 1);
  await ids.archiveList.children[0].children[1].children[2].onclick();
  assert.deepEqual(openedFolders.at(-1), { target: 'C:/Video/46.mp4', fromFile: true });
  ids.archiveList.children[0].children[1].children[1].onclick();
  assert.equal(saved.jobs.length, 3);
  await ids.start.onclick();
  assert.equal(saved.archive.length, 49);
  assert.equal(saved.jobs.length, 0);
  assert(!ids.resultBanner.hidden);
  assert(ids.reportSummary.textContent.includes('3 completati'));
  await ids.openBatchFolder.onclick();
  assert.deepEqual(openedFolders.at(-1), { target: 'C:/Video', fromFile: false });
  ids.urls.value = 'https://vimeo.com/123';
  ids.add.onclick();
  assert.equal(saved.jobs.length, 1);
  let id = saved.jobs[0].id;
  await vm.runInContext("openOnline('https://vimeo.com/123',false,'" + id + "')", ctx);
  assert(!ids.proxyOnline.hidden);
  await ids.proxyOnline.onclick();
  assert.equal(ids.clipProgressPct.textContent, '100%');
  assert(ids.clipProgressPanel.hidden);
  assert(ids.clipQualityInfo.textContent.includes('1080p'));
  ids.clipSeek.onpointerdown();
  ids.clipSeek.value = 24;
  ids.clipSeek.oninput();
  ids.clipSeek.onpointerup();
  assert.equal(ids.clipPlayer.currentTime, 24);
  ids.clipPlayer.onseeked();
  ids.clipPlayer.currentTime = 7;
  assert(key('i'));
  assert.equal(ids.inTime.textContent, '00:00:07.000');
  ids.clipPlayer.currentTime = 17;
  assert(key('o'));
  assert.equal(ids.outTime.textContent, '00:00:17.040', 'the frame seen at OUT is included');
  assert(!key('j', { tagName: 'INPUT', type: 'text' }));
  assert(key('l'));
  assert.equal(ids.clipPlayer.playbackRate, 1);
  assert(key('l'));
  assert.equal(ids.clipPlayer.playbackRate, 2);
  assert(key('k'));
  assert(ids.clipPlayer.paused);
  assert(key('j'));
  assert.equal(ids.playbackSpeed.textContent, '−1×');
  clock = 100;
  timerFn();
  assert(Math.abs(ids.clipPlayer.currentTime - 16.9) < 0.001);
  assert(key('j'));
  assert.equal(ids.playbackSpeed.textContent, '−2×');
  clock = 200;
  timerFn();
  assert(Math.abs(ids.clipPlayer.currentTime - 16.7) < 0.001);
  assert(key('k'));
  assert.equal(timerFn, null);
  ids.clipPlayer.currentTime = 7;
  ids.timelineIn.onclick();
  ids.clipPlayer.currentTime = 17;
  ids.timelineOut.onclick();
  ids.zoomIn.onclick();
  assert.equal(ids.zoomValue.textContent, '2×');
  assert.equal(ids.clipSeek.max - ids.clipSeek.min, 30);
  ids.zoomFit.onclick();
  assert.equal(ids.zoomValue.textContent, '1×');
  ids.inEdit.value = '00:00:07.500';
  ids.inEdit.onchange();
  assert.equal(ids.inTime.textContent, '00:00:07.500');
  ids.inEdit.value = '00:00:07.000';
  ids.inEdit.onchange();
  ids.outEdit.value = '00:00:17.000';
  ids.outEdit.onchange();
  ids.playheadEdit.value = '00:00:12.250';
  ids.playheadEdit.onchange();
  assert.equal(ids.clipPlayer.currentTime, 12.25);
  ids.queueClip.onclick();
  assert.equal(saved.jobs.length, 1);
  assert.equal(saved.jobs[0].url, 'https://vimeo.com/123');
  assert.equal(saved.jobs[0].clip.start, 7);
  assert.equal(saved.jobs[0].clipQuality, 'best');
  assert.equal(saved.jobs[0].expectedHeight, 1080);
  assert.equal(saved.jobs[0].clip.end, 17);
  assert(!saved.jobs[0].local);
  await ids.start.onclick();
  assert.equal(calls.at(-1).clip.start, 7);
  assert.equal(calls.at(-1).quality, 'best');
  assert.equal(calls.at(-1).expectedHeight, 1080);
  assert.equal(calls.at(-1).clip.end, 17);
  assert.equal(saved.jobs.length, 0);
  vm.runInContext("page('finder')", ctx);
  assert(finderBounds.at(-1).visible);
  ids.finderUrl.value = 'example.com/video';
  ids.finderGo.onclick();
  assert.equal(navCalls.at(-1).u, 'https://example.com/video');
  finderCallback({
    url: 'https://example.com/video',
    title: 'Pagina video',
    items: [{ id: 'm1', kind: 'mp4', label: 'MP4', host: 'cdn.example', name: 'video.mp4', manifest: false }],
    loading: false
  });
  assert.equal(ids.finderList.children.length, 1);
  assert.equal(ids.finderEngine.textContent, 'Browser integrato');
  await ids.finderAnalyze.onclick();
  assert.equal(photoCalls.length, 1);
  assert.equal(photoCalls[0][1], true);
  autoTimers.length = 0;
  ids.finderAuto.checked = true;
  ids.finderAuto.onchange();
  assert(autoTimers.length);
  await autoTimers.shift()();
  assert.equal(photoCalls.length, 2);
  assert.equal(photoCalls[1][2], true);
  ids.finderPageQueue.onclick();
  assert.equal(saved.jobs.length, 1);
  await ids.finderList.children[0].children[3].children[0].onclick();
  assert.equal(saved.jobs.length, 2);
  vm.runInContext("page('download')", ctx);
  const times = calls.length,
    selected = saved.jobs[1].url,
    other = saved.jobs[0].url;
  await ids.jobs.children[1].children[2].children[0].onclick();
  assert.equal(calls.length, times + 1);
  assert.equal(calls.at(-1).url, selected);
  assert.equal(saved.jobs.length, 1);
  assert.equal(saved.jobs[0].url, other);
  assert(ids.reportSummary.textContent.includes('1 completati'));
  assert.equal(finderBounds.at(-1).visible, false);
  vm.runInContext("page('finder')", ctx);
  ids.finderUrl.focus = () => {
    focusCalls.push('input');
    ids.finderUrl.onfocus();
  };
  ids.finderUrl.select = () => focusCalls.push('select');
  vm.runInContext("page('recorder')", ctx);
  vm.runInContext("page('finder')", ctx);
  rejectAddress = true;
  assert.equal(await ids.finderUrl.onpointerdown(), false);
  rejectAddress = false;
  assert.equal(await ids.finderUrl.onpointerdown(), true);
  assert.deepEqual(addressCalls.slice(-4), [true, false, true, 'commit']);
  assert.equal(finderBounds.at(-1).kind, 'finder');
  ids.finderUrl.value = 'example.org/new';
  ids.finderUrl.oninput();
  finderCallback({ url: 'https://example.com/unchanged' });
  assert.equal(ids.finderUrl.value, 'example.org/new');
  await vm.runInContext('startAddress(true)', ctx);
  assert.equal(focusCalls.at(-1), 'select');
  vm.runInContext("page('recorder')", ctx);
  assert.equal(addressCalls.at(-1), false);
  vm.runInContext("page('finder')", ctx);
  assert.equal(await ids.finderUrl.onpointerdown(), true);
  assert.equal(addressCalls.at(-1), 'commit');
  ids.finderUrl.onkeydown({ key: 'Enter' });
  assert.equal(navCalls.at(-1).u, 'https://example.org/new');
  assert.equal(addressCalls.at(-1), false);
  // Per-job overrides persist and take precedence over defaults. Priority
  // affects dispatch order, retry touches only the failed row with the same ID.
  vm.runInContext("page('download')", ctx);
  ids.clear.onclick();
  vm.runInContext(
    "add([{url:'https://example.com/normal',title:'Normal'},{url:'https://example.com/priority',title:'Priority'}])",
    ctx
  );
  const priorityId = saved.jobs[1].id;
  ids.jobs.children[1].children[1].children[0].onclick();
  assert.equal(ids.jobOptionsTitle.textContent, 'Priority');
  assert(!ids.jobInspector.hidden);
  ids.jobPreset.value = 'remux';
  ids.jobQuality.value = '720';
  ids.jobSubs.value = 'no';
  ids.jobPriority.value = 'high';
  ids.jobPriority.onchange();
  const oldFolder = api.folder;
  api.folder = async () => 'D:/Special';
  await ids.jobFolder.onclick();
  api.folder = oldFolder;
  assert.deepEqual(saved.jobs[1].overrides, {
    preset: 'remux',
    quality: '720',
    subs: false,
    dir: 'D:/Special',
    priority: 'high'
  });
  ids.parallel.value = '1';
  ids.subs.checked = true;
  let failOnce = true,
    attempted = [],
    retryVisible = false;
  const oldDownload = api.download;
  api.download = async j => {
    attempted.push(j);
    if (j.url.endsWith('/priority') && failOnce) {
      downloadAttemptCallback(j.id, { attempt: 2, maxAttempts: 3, delayMs: 15000, kind: 'dns' });
      retryVisible =
        ids.jobs.children[1].children[1].children[1].children[0].children[1].textContent.includes('Attesa rete 15 s');
      downloadAttemptCallback(j.id, { attempt: 2 });
      failOnce = false;
      throw Error('getaddrinfo failed');
    }
    return {
      path: j.dir + '/out.mp4',
      width: 1280,
      height: 720,
      outputBytes: 1048576,
      outputDuration: 3.125,
      operation: 'remux',
      container: 'MP4',
      videoCodec: 'h264',
      attempts: 1
    };
  };
  await ids.start.onclick();
  assert.equal(attempted[0].url, 'https://example.com/priority');
  assert.equal(attempted[0].preset, 'remux');
  assert.equal(attempted[0].quality, '720');
  assert.equal(attempted[0].dir, 'D:/Special');
  assert.equal(attempted[0].subs, false);
  assert.equal(attempted[1].subs, true);
  assert(retryVisible);
  assert.equal(saved.jobs.length, 1);
  assert.equal(saved.jobs[0].id, priorityId);
  assert.equal(saved.jobs[0].status, 'Errore');
  assert.equal(saved.jobs[0].attempts, 2);
  assert(ids.jobs.children[0].children[3].children[1].textContent.includes('Risoluzione DNS'));
  assert(ids.jobs.children[0].children[3].children[1].textContent.includes('getaddrinfo failed'));
  assert.equal(ids.jobs.children[0].children[2].children[0].textContent, '↻');
  await ids.jobs.children[0].children[2].children[0].onclick();
  assert.equal(attempted.length, 3);
  assert.equal(attempted[2].url, attempted[0].url);
  assert.equal(attempted[2].dir, 'D:/Special');
  assert.notEqual(attempted[0].id, attempted[2].id);
  assert.equal(attempted[0].workId, attempted[2].workId);
  assert(attempted[0].workId);
  assert.equal(saved.jobs.length, 0);
  assert.equal(saved.archive[0].id, priorityId);
  assert(ids.reportBody.textContent.includes('00:00:03.125'));
  assert(ids.reportBody.textContent.includes('1.00 MiB'));
  assert(ids.reportBody.textContent.includes('Remux senza ricodifica finale'));
  api.download = oldDownload;
  // The main process may cancel during a graceful close without renderer STOP.
  vm.runInContext("add([{url:'https://example.test/interrupt',title:'Interruzione'}])", ctx);
  api.download = async j => {
    const row = () => ids.jobs.children[0].children[1],
      status = () => row().children[1].children[0].children[1].textContent;
    assert(status().includes('Connessione in corso'));
    downloadAttemptCallback(j.id, { attempt: 1 });
    phase(j.id, 'connecting', 0);
    log(j.id, '[youtube] Downloading webpage');
    assert(status().includes('Connessione in corso'));
    phase(j.id, 'download', 42);
    assert(status().includes('Scaricamento'));
    assert.equal(row().children[2].value, 42);
    downloadAttemptCallback(j.id, { waitingNetwork: true, kind: 'dns', elapsedMs: 5000, maxWaitMs: 1800000 });
    assert(ids.jobs.children[0].children[1].children[1].children[0].children[1].textContent.includes('In attesa di connessione'));
    assert.equal(ids.jobs.children[0].children[1].children[2].value, 42);
    downloadAttemptCallback(j.id, { networkRecovered: true, attempt: 2 });
    downloadAttemptCallback(j.id, { attempt: 2 });
    phase(j.id, 'connecting', 0);
    assert(status().includes('Connessione in corso'));
    assert.equal(row().children[2].value, 42);
    log(j.id, '[download] 0.0%');
    assert(status().includes('Connessione in corso'));
    assert.equal(row().children[2].value, 42);
    phase(j.id, 'download', 42.5);
    assert(status().includes('Scaricamento'));
    assert.equal(row().children[2].value, 42.5);
    throw Error("Error invoking remote method 'download': Error: DOWNLORE_INTERRUPTED: Elaborazione interrotta");
  };
  await ids.start.onclick();
  assert.equal(saved.jobs[0].status, 'Interrotto');
  assert.equal(saved.jobs[0].lastProgress.pct, 42.5);
  assert.equal(saved.jobs[0].error, '');
  assert(ids.reportSummary.textContent.includes('1 interrotti'));
  assert(ids.reportBody.textContent.includes('Ultima traccia 43%'));
  api.download = oldDownload;
  console.log(
    'PASS: per-element overrides, persisted priority, retry feedback, failed-only retry, stable archive identity and media report'
  );
  console.log('PASS: Finder address retry, ordered layout, commit, selection, draft preservation and Recorder round-trip');
  console.log(
    'PASS: migration, pagination, search, restore, batch & report, remote preview fallback, IN/OUT queue replacing full video, remote clip export request, folder actions, timeline I/O, JKL speeds, reverse seeking, timeline zoom, editable timecodes, Finder queue integration without repeated rights boxes; single job download, preview progress and photo analysis and disclaimer review'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
