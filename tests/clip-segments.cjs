'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  vm = require('node:vm');
const base = path.join(__dirname, '..'),
  html = fs.readFileSync(path.join(base, 'index.html'), 'utf8'),
  ids = {};
let active = null;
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
  focus() {
    active = this;
  }
  blur() {
    active = null;
  }
  load() {}
  pause() {
    this.paused = true;
  }
  play() {
    this.paused = false;
    return Promise.resolve();
  }
}
for (const m of html.matchAll(/<([\w-]+)[^>]*\bid="([^"]+)"[^>]*>/g)) {
  const e = (ids[m[2]] = new El(m[1]));
  e.id = m[2];
  e.hidden = /\shidden(?=[\s>])/.test(m[0]);
  e.type = m[0].match(/type="([^"]+)"/)?.[1] || (m[1] === 'input' ? 'text' : '');
}
Object.assign(ids.preset, { value: 'smart' });
ids.quality.value = 'best';
ids.clipPreset.value = 'smart';
ids.clipQuality.value = 'best';
ids.retries.value = '2';
ids.parallel.value = '2';
ids.archiveFilter.value = '';
let saved = { dir: 'C:/V', auto: true, jobs: [{ id: 'full', title: 'Completo', url: 'https://a.test/v', status: 'In attesa' }] },
  keyboard,
  capture,
  asked = 0,
  answer = false;
const noop = () => {},
  api = {
    language: async () => 'auto',
    settings: async s => (s ? (saved = JSON.parse(JSON.stringify(s))) : saved),
    update: async () => {},
    phase: noop,
    log: noop,
    engine: noop,
    clipPreview: async () => ({ url: 'x', duration: 120, fps: 25 }),
    onlinePreview: async () => ({ url: 'x', duration: 120, fps: 25, title: 'Online', mode: 'proxy', heights: [1080] })
  };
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
    get activeElement() {
      return active;
    },
    addEventListener: (n, f, c) => {
      if (n === 'keydown') {
        keyboard = f;
        capture = c;
      }
    }
  },
  window: { scrollTo() {}, addEventListener() {} },
  confirm: () => {
    asked++;
    return answer;
  },
  api,
  URL,
  crypto: require('node:crypto').webcrypto,
  console,
  Date,
  performance: { now: () => 0 },
  setInterval: () => 1,
  clearInterval: noop,
  setTimeout: () => 1,
  clearTimeout: noop,
  requestAnimationFrame: f => f()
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
  tick = () => new Promise(r => setImmediate(r)),
  rows = () => ids.segmentList.children;
const press = (key, target) => {
  let stopped = false;
  keyboard({
    key,
    target,
    preventDefault() {
      stopped = true;
    },
    stopPropagation() {}
  });
  return stopped;
};
const range = (a, b) => run(`markIn=null;markOut=${b};markIn=${a};refreshClip()`);
(async () => {
  await tick();
  await tick();
  assert.equal(capture, true, 'before the native player and focused buttons');
  await run("openOnline('https://a.test/v',false,'full')");
  assert.equal(active, ids.clipStage, 'shortcuts ready after opening');
  assert(!ids.keepFullRow.hidden);
  // A video opens without any point: nothing is selected nor exportable.
  assert.deepEqual([run('markIn'), run('markOut')], [null, null]);
  assert.equal(ids.inEdit.value, '');
  assert(ids.selection.hidden && ids.handleIn.hidden && ids.handleOut.hidden);
  assert(ids.queueClip.disabled && ids.segmentAdd.disabled && ids.goIn.disabled);
  press('a', ids.clipStage);
  assert.equal(rows().length, 0);
  ids.clipPlayer.currentTime = 30;
  press('i', ids.clipStage);
  assert.deepEqual([run('markIn'), run('markOut')], [30, null]);
  assert(ids.queueClip.disabled && ids.segmentAdd.disabled && !ids.goIn.disabled);
  range(45, 57.5);
  ids.segmentAdd.onclick();
  assert(ids.segmentAdd.disabled, 'same range not added twice');
  range(12, 26);
  ids.segmentAdd.onclick();
  range(20, 30);
  assert(press('Enter', ids.clipStage));
  assert.equal(rows().length, 3);
  assert.equal(ids.queueClip.textContent, 'Aggiungi 3 estratti alla coda');
  assert(ids.segmentTotal.textContent.includes('00:36.500'));
  assert.equal(ids.segmentLane.children.length, 3);
  // Reorder, rename, revisit and correct an interval.
  rows()[1].children[2].onclick();
  rows()[0].children[1].children[0].value = 'Intervento';
  rows()[0].children[1].children[0].onchange();
  rows()[0].children[1].children[1].onclick();
  assert.equal(run('markIn'), 12);
  assert.equal(run('markOut'), 26);
  assert(ids.segmentUpdate.hidden);
  range(13, 26);
  assert(!ids.segmentUpdate.hidden);
  ids.segmentUpdate.onclick();
  assert.equal(run('clipSegments[0].inMs'), 13000);
  // Keys: timecode fields and menus must not swallow the shortcuts; names do.
  ids.clipPlayer.onseeked();
  ids.clipPlayer.currentTime = 50;
  assert(press('o', ids.inEdit));
  assert.equal(run('markOut'), 50.04);
  assert.equal(active, ids.clipStage);
  ids.clipPlayer.currentTime = 48;
  assert(press('I', ids.clipPreset));
  assert.equal(run('markIn'), 48);
  assert(!press('ArrowDown', ids.clipPreset));
  assert(!press('l', ids.clipName));
  assert(press('l', ids.clipStage));
  assert.equal(run('speed'), 1);
  assert(press('k', ids.pausePlay));
  assert.equal(run('speed'), 0);
  assert(press('j', ids.clipSeek));
  assert.equal(run('speed'), -1);
  press('k', ids.clipStage);
  // Reported bug: after adding, IN beyond the previous OUT is where the cursor is.
  const at = t => {
      ids.clipPlayer.onseeked();
      ids.clipPlayer.currentTime = t;
    },
    key = (k, x = {}, target = ids.clipStage) => {
      let used = false;
      keyboard({
        key: k,
        target,
        preventDefault() {
          used = true;
        },
        stopPropagation() {},
        ...x
      });
      return used;
    },
    marks = () => [run('markIn'), run('markOut')],
    near = w => marks().forEach((v, i) => assert(w[i] === null ? v === null : Math.abs(v - w[i]) < 1e-6, marks() + ' / ' + w)),
    undo = x => key('z', { ctrlKey: true, ...x });
  run('pickSegment(clipSegments[1])');
  const kept = run('JSON.stringify(clipSegments)'),
    start = marks();
  at(70);
  key('i');
  assert.deepEqual(marks(), [70, null]);
  at(80);
  key('o');
  near([70, 80.04]);
  key('a');
  assert.equal(rows().length, 4);
  at(95);
  key('i');
  assert.deepEqual(marks(), [95, null], 'not pulled back to 80');
  at(100);
  key('o');
  key('a');
  assert.equal(rows().length, 5);
  assert.equal(run('clipSegments[4].inMs'), 95000);
  at(10);
  key('o');
  near([null, 10.04]);
  // Ctrl+Z walks back one action at a time, Ctrl+Y and Ctrl+Shift+Z forward.
  assert(undo());
  near([95, 100.04]);
  undo();
  assert.equal(rows().length, 4);
  undo();
  assert.deepEqual(marks(), [95, null]);
  undo();
  near([70, 80.04]);
  key('y', { ctrlKey: true });
  assert.deepEqual(marks(), [95, null]);
  undo({ shiftKey: true });
  near([95, 100.04]);
  undo();
  undo();
  undo();
  assert.equal(rows().length, 3);
  assert.equal(run('JSON.stringify(clipSegments)'), kept);
  undo();
  undo();
  assert.deepEqual(marks(), start);
  // Text keeps its own undo; an untouched timecode uses the editor history.
  assert(!undo({ target: ids.clipName }));
  ids.inEdit.value = '00:00:0';
  assert(!undo({ target: ids.inEdit }));
  ids.inEdit.value = ids.inTime.textContent;
  assert(undo({ target: ids.inEdit }));
  key('y', { ctrlKey: true });
  rows()[2].children[4].onclick();
  assert.equal(rows().length, 2);
  undo();
  assert.equal(rows().length, 3, 'a removed interval comes back');
  // The player reports which frame is on screen: marks follow it, not the clock.
  {
    run('clipFPS=30000/1001');
    const f = 1001 / 30000;
    ids.clipPlayer.paused = false;
    run('shownFrame=' + 100 * f);
    at(101.7 * f);
    key('o');
    assert(Math.abs(run('markOut') - 101 * f) < 1e-6);
    ids.clipPlayer.paused = true;
    run('shownFrame=' + 99 * f);
    at(100 * f);
    key('i');
    assert(Math.abs(run('markIn') - 99 * f) < 1e-6);
    run('shownFrame=5');
    at(60 * f);
    key('i');
    assert(Math.abs(run('markIn') - 60 * f) < 1e-6, 'a stale report is not used');
    undo();
    undo();
    undo();
    run('clipFPS=25;shownFrame=null');
  }
  // Another video must not silently discard the list.
  await run("openClip('C:/altro.mp4')");
  assert.equal(asked, 1);
  assert.equal(rows().length, 3);
  // A temporary preview of the same source keeps it, without asking.
  await run("openOnline('https://a.test/v',true,'full')");
  assert.equal(asked, 1);
  assert.equal(rows().length, 3);
  // One invalid interval: nothing is queued, the full download remains.
  run('clipSegments[2].outMs=999999');
  ids.queueClip.onclick();
  assert.equal(saved.jobs.length, 1);
  assert.equal(saved.jobs[0].id, 'full');
  assert.equal(rows().length, 3);
  run('clipSegments[2].outMs=30000');
  ids.clipName.value = 'Puntata';
  ids.queueClip.onclick();
  assert.deepEqual(
    saved.jobs.map(j => [j.title, j.clip.start, j.clip.end]),
    [
      ['Puntata - 01 - Intervento', 13, 26],
      ['Puntata - 02', 45, 57.5],
      ['Puntata - 03', 20, 30]
    ]
  );
  assert(saved.jobs.every(j => j.url === 'https://a.test/v' && j.clipPreset === 'smart' && j.expectedHeight === 1080));
  assert.equal(new Set(saved.jobs.map(j => j.id)).size, 3);
  assert.equal(saved.trash.length, 1);
  // The list stays open after the export, and no question is asked for it.
  assert.equal(rows().length, 3);
  assert(!ids.replaceQueuedRow.hidden && ids.replaceQueued.checked);
  // The number is the place in the list; the color belongs to the interval.
  const colors = () => rows().map(r => r.children[0].style.background),
    numbers = () =>
      rows()
        .map(r => r.children[0].textContent)
        .join();
  const look = colors,
    first = look();
  assert.equal(new Set(first).size, 3);
  run('editSegments(l=>clipModel.moveTo(l,l[2].id,0))');
  assert.deepEqual(look(), [first[2], first[0], first[1]]);
  assert.equal(numbers(), '1,2,3');
  assert.equal(rows()[0].children[1].children[0].placeholder, 'Intervallo 1');
  // Removing the second: the third becomes the second, with its own color. A
  // new interval takes the free color, never one already in use.
  {
    const c = colors();
    rows()[1].children[4].onclick();
    assert.equal(numbers(), '1,2');
    assert.deepEqual(colors(), [c[0], c[2]]);
    const m = [run('markIn'), run('markOut')];
    range(100, 101);
    ids.segmentAdd.onclick();
    assert.equal(numbers(), '1,2,3');
    assert.equal(new Set(colors()).size, 3);
    assert.match(ids.clipStatus.textContent, /Intervallo 3/);
    undo();
    undo();
    assert.deepEqual(colors(), c);
  }

  // Exported again after a correction: the new version replaces the old one.
  ids.queueClip.onclick();
  assert.deepEqual(
    saved.jobs.map(j => j.title),
    ['Puntata - 01', 'Puntata - 02 - Intervento', 'Puntata - 03']
  );
  // The same list as one file is another export, and both remain.
  ids.exportJoined.onclick();
  assert(!ids.replaceQueued.checked);
  assert.match(ids.exportOrder.textContent, /con 3 intervalli/);
  ids.queueClip.onclick();
  assert.equal(saved.jobs.length, 4);
  ids.exportSeparate.onclick();
  // Reopened from a queued extract, even after another video.
  asked = 0;
  await run("openOnline('https://z.test/v')");
  assert.equal(asked, 0);
  assert.equal(rows().length, 0);
  await run('restoreEdit(jobs[1])');
  assert.equal(run('clipSource'), 'https://a.test/v');
  assert.deepEqual(look(), [first[2], first[0], first[1]]);
  assert.equal(ids.clipName.value, 'Puntata');
  assert.equal(run('markIn'), 20);
  run('markIn=21;markOut=30;refreshClip()');
  ids.segmentUpdate.onclick();
  ids.queueClip.onclick();
  assert.equal(saved.jobs.length, 4);
  assert(saved.jobs.some(j => j.clip?.start === 21) && !saved.jobs.some(j => j.clip?.start === 20));
  // Reported case: three pairs of IN and OUT, never pressing A, one file.
  run('jobs=[]');
  await run("openOnline('https://m.test/v')");
  for (const [a, b] of [
    [2, 5],
    [10, 14],
    [30, 36]
  ]) {
    at(a);
    key('i');
    at(b);
    key('o');
  }
  assert.equal(rows().length, 2);
  assert.match(ids.queueClip.textContent, /3 estratti/);
  assert(!ids.exportJoined.disabled);
  ids.exportJoined.onclick();
  assert.match(ids.exportOrder.textContent, /con 3 intervalli/);
  ids.queueClip.onclick();
  assert.equal(rows().length, 3);
  assert.deepEqual(
    saved.jobs.map(j => j.clips.map(c => c.start)),
    [[2, 10, 30]]
  );
  // Reported case: the same, going back in the video for every part.
  run('jobs=[]');
  await run("openOnline('https://back.test/v')");
  for (const [a, b] of [
    [70, 75],
    [40, 46],
    [10, 14]
  ]) {
    at(a);
    key('i');
    at(b);
    key('o');
  }
  assert.match(ids.queueClip.textContent, /file unico/);
  ids.queueClip.onclick();
  assert.deepEqual(
    saved.jobs.map(j => j.clips.map(c => c.start)),
    [[70, 40, 10]]
  );
  assert.match(ids.clipStatus.textContent, /3 intervalli/);
  // Mixed order, a point refined before its partner, OUT marked first.
  run('jobs=[]');
  await run("openOnline('https://mix.test/v')");
  at(40);
  key('i');
  at(46);
  key('o');
  at(70);
  key('i');
  at(75);
  key('o');
  at(11);
  key('i');
  at(10);
  key('i');
  at(14);
  key('o');
  at(9);
  key('o');
  at(5);
  key('i');
  ids.queueClip.onclick();
  assert.deepEqual(
    saved.jobs[0].clips.map(c => c.start),
    [40, 70, 10, 5]
  );
  // Corrections of one pair never add another one; Ctrl+Z still goes back.
  run('jobs=[]');
  await run("openOnline('https://fix.test/v')");
  at(20);
  key('i');
  at(30);
  key('o');
  at(15);
  key('i');
  at(35);
  key('o');
  at(18);
  key('i');
  at(25);
  key('o');
  assert.equal(rows().length, 0);
  assert.equal(run('markIn'), 18);
  at(2);
  key('i');
  at(4);
  key('o');
  assert.equal(rows().length, 1);
  undo();
  assert.equal(rows().length, 0);
  assert.equal(run('markIn'), 2);
  undo();
  assert.equal(run('markIn'), 18);
  // Typed timecodes behave like the keys.
  ids.inEdit.value = '00:00:03.000';
  ids.inEdit.onchange();
  ids.outEdit.value = '00:00:05.000';
  ids.outEdit.onchange();
  assert.equal(rows().length, 1);
  assert.equal(run('clipSegments[0].inMs+":"+markIn'), '18000:3');
  run('jobs=[];resetSegments()');
  await run("openOnline('https://m.test/v')");
  for (const [a, b] of [
    [2, 5],
    [10, 14],
    [30, 36]
  ]) {
    at(a);
    key('i');
    at(b);
    key('o');
  }
  ids.queueClip.onclick();
  // A small correction updates the interval, a distant pair is a new one.
  run('pickSegment(clipSegments[0])');
  at(3);
  key('i');
  ids.queueClip.onclick();
  assert.deepEqual(
    saved.jobs.map(j => j.clips.map(c => c.start)),
    [[3, 10, 30]]
  );
  // Single extracts of one video, one after the other: none replaces another.
  run('jobs=[]');
  await run("openOnline('https://s.test/v')");
  range(1, 2);
  ids.queueClip.onclick();
  range(5, 6);
  assert(ids.replaceQueuedRow.hidden);
  ids.queueClip.onclick();
  assert.equal(saved.jobs.length, 2);
  await run('restoreEdit(jobs[0])');
  assert.deepEqual([run('markIn'), run('markOut')], [1, 2]);
  // Explicit choice to keep the full video as well.
  run("jobs=[];add([{url:'https://b.test/v',title:'Altro'}])");
  const id = saved.jobs[0].id;
  await run("openOnline('https://b.test/v',false,'" + id + "')");
  range(1, 2);
  ids.keepFull.checked = true;
  ids.queueClip.onclick();
  assert.equal(saved.jobs.length, 2);
  // One file: a single job with the ordered list, only when it makes sense.
  run("jobs=[];openOnline('https://c.test/v')");
  await tick();
  ids.exportJoined.onclick();
  range(50, 60);
  ids.segmentAdd.onclick();
  assert(ids.exportJoined.disabled);
  assert.equal(ids.queueClip.textContent, 'Aggiungi 1 estratto alla coda');
  range(10, 20);
  ids.segmentAdd.onclick();
  assert(!ids.exportJoined.disabled);
  assert.equal(ids.queueClip.textContent, 'Aggiungi file unico alla coda');
  ids.clipName.value = 'Storia - estratto';
  ids.queueClip.onclick();
  assert.equal(saved.jobs.length, 1);
  assert.deepEqual(saved.jobs[0].clips, [
    { start: 50, end: 60 },
    { start: 10, end: 20 }
  ]);
  assert(!saved.jobs[0].clip);
  assert.equal(saved.jobs[0].title, 'Storia - montaggio');
  assert.equal(saved.jobs[0].sourceDuration, 120);
  // Pairs marked in the Recorder arrive as intervals, with one undo.
  run('resetSegments();refreshClip()');
  assert.equal(run('importSegments([{start:1,end:2},{start:5,end:9},{start:5,end:9},{start:300,end:400}])'), 2);
  assert.equal(rows().length, 2);
  undo();
  assert.equal(rows().length, 0);
  console.log(
    'PASS: multiple intervals to separate jobs, order, names, atomic queueing, full download replaced or kept, no silent loss, IN past the previous OUT, undo and redo, shortcuts from fields, menus and buttons'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
