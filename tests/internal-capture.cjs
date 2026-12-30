'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  { EventEmitter } = require('node:events');
const { ID, TITLE, matchWindow, isOwnWindow, findWindow } = require('../internal-capture');
const { installRecorder } = require('../recorder-main');
(async () => {
  const exact = { id: 'window:42:1', name: TITLE },
    wrongHandle = { id: 'window:43:0', name: TITLE },
    wrongTitle = { id: 'window:42:0', name: 'Ordinary window' };
  assert.equal(matchWindow([wrongTitle, wrongHandle, exact], '42'), exact);
  assert.equal(matchWindow([wrongHandle, wrongTitle], '42'), null);
  assert.equal(matchWindow([exact], 'not-an-id'), null);
  assert(isOwnWindow(exact));
  assert(!isOwnWindow(wrongTitle));
  let polls = 0;
  assert.equal(
    await findWindow(
      { getSources: async () => (++polls === 3 ? [exact] : [wrongHandle]) },
      '42',
      () => true,
      async () => {}
    ),
    exact
  );
  await assert.rejects(
    findWindow(
      { getSources: async () => [wrongHandle] },
      '42',
      () => true,
      async () => {}
    ),
    /non ha reso/
  );
  await assert.rejects(
    findWindow(
      { getSources: async () => [exact] },
      '42',
      () => false,
      async () => {}
    ),
    /più disponibile/
  );
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-internal-'));
  try {
    const handlers = new Map(),
      session = {},
      win = new EventEmitter(),
      wc = new EventEmitter(),
      sent = [],
      frame = { processId: 12, routingId: 2 };
    Object.assign(wc, { id: 5, mainFrame: frame, session, isDestroyed: () => false, send: (...x) => sent.push(x) });
    session.setDisplayMediaRequestHandler = fn => (session.grant = fn);
    Object.assign(win, { webContents: wc, isDestroyed: () => false });
    let available = true,
      valid = true,
      callback = null,
      releases = 0,
      opens = 0,
      nativeOptions = null,
      nativeStops = 0,
      guideLocks = 0,
      guideResumes = 0,
      guideRefuse = false;
    const finderCapture = {
      captureAvailable: () => available,
      openCapture: async onInvalid => {
        if (!available) throw Error('Riproduzione protetta');
        opens++;
        valid = true;
        callback = onInvalid;
        return {
          hwnd: '42',
          geometry: { viewport: { x: 10, y: 10, width: 800, height: 450 } },
          valid: () => valid,
          prepareRecord: async () => {
            guideLocks++;
            if (guideRefuse) throw Error('Impossibile nascondere la guida');
          },
          resumeGuide: () => guideResumes++,
          release: async () => {
            releases++;
            valid = false;
          }
        };
      }
    };
    const instance = installRecorder({
      win,
      ipcMain: { handle: (k, v) => handlers.set(k, v), removeHandler: k => handlers.delete(k) },
      desktopCapturer: { getSources: async () => [wrongHandle, exact, { id: 'screen:0:0', name: 'Screen' }] },
      dialog: {},
      app: { getPath: () => dir },
      ffmpeg: () => '',
      platform: 'win32',
      finderCapture,
      nativeFactory: opts => {
        nativeOptions = opts;
        let resolveWait;
        return {
          start: async () => true,
          stop: () => {
            nativeStops++;
            resolveWait?.({ seq: 2, data: Buffer.from([4, 5, 6]) });
          },
          read: () => ({ seq: 1, data: Buffer.from([1, 2, 3]) }),
          waitForFrame: () => new Promise(r => (resolveWait = r))
        };
      }
    });
    const call = (name, ...args) =>
      Promise.resolve().then(() => handlers.get('recorder:' + name)({ sender: wc, senderFrame: frame }, ...args));
    const grant = () => new Promise(resolve => session.grant({ frame, videoRequested: true, audioRequested: true }, resolve));
    let list = await call('sources');
    assert.deepEqual(
      list.map(s => s.id),
      [ID, 'screen:0:0']
    );
    assert(list[0].available);
    await assert.rejects(call('arm', 'window:43:0', true), /non disponibile/);
    available = false;
    list = await call('sources');
    assert(!list[0].available);
    await assert.rejects(call('arm', ID, true), /protetta/);
    assert.equal(opens, 0);
    assert.equal(await grant(), null);
    available = true;
    await call('arm', ID, true);
    const g = await grant();
    assert.equal(g.video.id, exact.id);
    assert.equal(g.audio, 'loopback');
    const n = await call('native-start', true);
    assert.equal(n.cursor, 'never');
    assert.deepEqual(nativeOptions.target, { kind: 'hwnd', handle: '42', own: true });
    assert.equal(nativeOptions.exclude, true);
    assert.equal((await call('native-frame', 0)).seq, 1);
    guideRefuse = true;
    await assert.rejects(call('begin'), /nascondere/);
    assert.equal(guideResumes, 1);
    guideRefuse = false;
    const j = await call('begin');
    assert.equal(guideLocks, 2);
    const block = new Uint8Array([1, 2, 3]).buffer;
    await call('chunk', j.id, 0, block);
    const pendingFrame = call('native-frame', 1, true);
    await new Promise(r => setImmediate(r));
    valid = false;
    callback('protected');
    assert.deepEqual(sent.at(-1), ['recorder:source-invalid', 'protected']);
    assert.equal(await pendingFrame, null);
    await assert.rejects(call('chunk', j.id, 1, block), /non valido/);
    const result = await call('finish', j.id);
    assert.equal(result.bytes, 3);
    assert.equal(result.path, j.path);
    assert(result.warning.includes('parziale'));
    await call('release');
    assert.equal(releases, 1);
    assert.equal(nativeStops, 1);
    await assert.rejects(call('begin'), /anteprima/);
    await call('arm', ID, true);
    valid = false;
    callback('navigation');
    assert.equal(await grant(), null);
    await call('release');
    assert.equal(releases, 2);
    await call('arm', ID, true);
    await instance.cleanup(true);
    assert.equal(releases, 3);
    assert.equal(handlers.size, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(
    'PASS: internal source selection, exact window identity, enumeration retry, protected page denial, revocation before grant and while recording, partial preservation, release and recovery'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
