const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  { EventEmitter } = require('node:events');
const { installRecorder, remuxWebm } = require('../recorder-main');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-recorder-'));
(async () => {
  const handlers = new Map(),
    session = {},
    win = new EventEmitter(),
    wc = new EventEmitter(),
    sent = [];
  const frame = { processId: 12, routingId: 2 };
  Object.assign(wc, { id: 5, mainFrame: frame, session, isDestroyed: () => false, send: (...x) => sent.push(x) });
  session.setDisplayMediaRequestHandler = fn => (session.grant = fn);
  Object.assign(win, { webContents: wc, isDestroyed: () => false });
  let failRemux = false;
  const instance = installRecorder({
    win,
    ipcMain: { handle: (k, v) => handlers.set(k, v), removeHandler: k => handlers.delete(k) },
    desktopCapturer: {
      getSources: async opt => {
        assert.equal(opt.thumbnailSize.width, 0);
        return [
          { id: 'screen:0:0', name: 'Display' },
          { id: 'window:1:0', name: 'Video locale' },
          { id: 'window:2:0', name: 'Downlore' }
        ];
      }
    },
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [dir] }) },
    app: { getPath: () => dir, getAppMetrics: () => [{ cpu: { percentCPUUsage: 2.5 } }] },
    ffmpeg: () => '/not/used',
    remux: async (_ff, input, out) => {
      if (failRemux) throw Error('test');
      fs.copyFileSync(input, out);
    },
    platform: 'win32'
  });
  const call = (name, ...args) =>
    Promise.resolve().then(() => handlers.get('recorder:' + name)({ sender: wc, senderFrame: frame }, ...args));
  const grant = (f = frame, a = true) =>
    new Promise(resolve => session.grant({ frame: f, videoRequested: true, audioRequested: a }, resolve));
  assert.equal(await grant(), null);
  assert.equal((await call('sources')).length, 2);
  await assert.rejects(call('arm', 'window:2:0', true), /non disponibile/);
  await assert.rejects(call('begin'), /anteprima/);
  await assert.rejects(call('timer', true), /sorgente/);
  await assert.rejects(
    Promise.resolve().then(() => handlers.get('recorder:sources')({ sender: { id: 99 }, senderFrame: frame })),
    /autorizzata/
  );
  await call('arm', 'window:1:0', true);
  assert.equal(await grant({ processId: 9, routingId: 2 }), null);
  await call('arm', 'window:1:0', true);
  const permit = await grant();
  assert.equal(permit.video.id, 'window:1:0');
  assert.equal(permit.audio, 'loopback');
  assert.equal(await grant(), null);
  assert(await call('timer', true));
  let timerClose = false;
  win.emit('close', {
    preventDefault() {
      timerClose = true;
    }
  });
  assert(timerClose);
  assert.equal(sent.at(-1)[0], 'recorder:close-request');
  assert(await call('timer', false));
  timerClose = false;
  win.emit('close', {
    preventDefault() {
      timerClose = true;
    }
  });
  assert(!timerClose);
  const j = await call('begin');
  assert(fs.existsSync(j.path));
  await assert.rejects(call('begin'), /anteprima/);
  assert.equal(await call('folder', false), dir);
  // The chosen folder is remembered by the next start, and only if it exists.
  {
    assert((await call('space')) > 0);
    const start = () => {
      const h = new Map(),
        w = new EventEmitter();
      Object.assign(w, {
        webContents: Object.assign(new EventEmitter(), {
          id: 5,
          mainFrame: frame,
          session: { setDisplayMediaRequestHandler() {} },
          isDestroyed: () => false,
          send() {}
        }),
        isDestroyed: () => false
      });
      installRecorder({
        win: w,
        ipcMain: { handle: (k, v) => h.set(k, v), removeHandler() {} },
        desktopCapturer: {},
        dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [chosen] }) },
        app: { getPath: n => (n === 'userData' ? profile : dir), getAppMetrics: () => [] },
        ffmpeg: () => '',
        platform: 'win32'
      });
      return choose => h.get('recorder:folder')({ sender: w.webContents, senderFrame: frame }, choose);
    };
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-profile-')),
      chosen = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-scelta-'));
    assert.equal(await start()(false), dir);
    assert.equal(await start()(true), chosen);
    assert.equal(await start()(false), chosen);
    fs.rmdirSync(chosen);
    assert.equal(await start()(false), dir);
    fs.writeFileSync(path.join(profile, 'recorder.json'), '{"folder":"relativa"}');
    assert.equal(await start()(false), dir);
  }
  const block = new Uint8Array([1, 2, 3]).buffer;
  await assert.rejects(call('chunk', j.id, 1, block), /non valido/);
  assert.equal(await call('chunk', j.id, 0, block), 3);
  assert.equal(await call('chunk', j.id, 1, new Uint8Array([4, 5]).buffer), 5);
  let prevented = false;
  win.emit('close', {
    preventDefault() {
      prevented = true;
    }
  });
  assert(prevented);
  assert.equal(sent.at(-1)[0], 'recorder:close-request');
  const result = await call('finish', j.id);
  assert.equal(result.bytes, 5);
  assert(!result.warning);
  assert.deepEqual([...fs.readFileSync(result.path)], [1, 2, 3, 4, 5]);
  assert(!fs.existsSync(j.path));
  failRemux = true;
  const j2 = await call('begin');
  await call('chunk', j2.id, 0, block);
  const r = await call('finish', j2.id);
  assert.equal(r.path, j2.path);
  assert(fs.existsSync(r.path));
  assert(r.warning.includes('originale conservato'));
  const j3 = await call('begin');
  const empty = await call('finish', j3.id);
  assert(!empty.path);
  assert(!fs.existsSync(j3.path));
  assert.equal((await call('metrics')).cpu, 2.5);
  await call('release');
  await assert.rejects(call('begin'), /anteprima/);
  await call('arm', 'window:1:0', true);
  await grant();
  const interrupted = await call('begin');
  await call('chunk', interrupted.id, 0, block);
  const cleanup = instance.cleanup(true);
  assert.equal(instance.cleanup(true), cleanup);
  await cleanup;
  assert.equal(handlers.size, 0);
  assert.equal(session.grant, null);
  assert(fs.existsSync(interrupted.path));
  assert.deepEqual([...fs.readFileSync(interrupted.path)], [1, 2, 3]);
  console.log(
    'PASS: capture permission scope, one-shot source choice, audio grant, recording sequence and disk writes, close protection, finalization and raw-file fallback'
  );
})()
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
