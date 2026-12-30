'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path'),
  vm = require('node:vm');
const { EventEmitter } = require('node:events'),
  { PassThrough } = require('node:stream'),
  Module = require('node:module');
const { createRenderingPreference, validateMode } = require('../browser-rendering');
const { createNativeFinder } = require('../native-finder');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-rendering-'));
const tick = () => new Promise(r => setImmediate(r));
function nativeHost({ mode = 'software', ack = true, close = true, reported = mode } = {}) {
  const win = new EventEmitter();
  Object.assign(win, {
    isDestroyed: () => false,
    isMinimized: () => false,
    getContentBounds: () => ({ x: 0, y: 0, width: 900, height: 700 }),
    getNativeWindowHandle: () => Buffer.from([42, 0, 0, 0, 0, 0, 0, 0])
  });
  let proc;
  const calls = [];
  const browser = createNativeFinder({
    win,
    renderingMode: mode,
    restartTimeout: 35,
    build: async () => 'host.exe',
    spawnProcess: (exe, args) => {
      assert.equal(exe, 'host.exe');
      assert.deepEqual(args, ['--finder', '42', ...(mode === 'software' ? ['--rendering-software'] : [])]);
      proc = new EventEmitter();
      proc.stdin = new PassThrough();
      proc.stdout = new PassThrough();
      proc.stderr = new PassThrough();
      proc.kill = () => {
        proc.killed = true;
      };
      proc.stdin.on('data', d => calls.push(JSON.parse(d.toString())));
      setImmediate(() => emit({ type: 'ready', docked: true, renderingMode: reported, runtime: 'test' }));
      return proc;
    }
  });
  function emit(m) {
    proc.stdout.write(JSON.stringify(m) + '\n');
  }
  return {
    browser,
    win,
    calls,
    get proc() {
      return proc;
    },
    emit,
    finish() {
      if (ack !== null) emit({ type: 'restartClosed', released: ack });
      if (close) {
        proc.emit('exit', 0);
        proc.emit('close', 0);
      }
    }
  };
}
function mockFinder(preference) {
  const handlers = new Map(),
    states = [],
    win = new EventEmitter(),
    wc = { id: 1, mainFrame: { routingId: 2, processId: 3 }, send: (event, state) => states.push(state), getZoomFactor: () => 1 };
  Object.assign(win, {
    webContents: wc,
    isDestroyed: () => false,
    getContentBounds: () => ({ width: 900, height: 700 }),
    getBounds: () => ({ width: 900, height: 700 }),
    getNativeWindowHandle: () => Buffer.from([42, 0, 0, 0, 0, 0, 0, 0])
  });
  const views = [];
  let allow = true,
    failMode = '',
    failShutdown = false,
    delayRestart = null;
  const eLoad = Module._load;
  Module._load = function (name, ...args) {
    if (name === 'electron')
      return { ipcMain: { handle: (k, v) => handlers.set(k, v), removeHandler: k => handlers.delete(k) }, shell: {} };
    return eLoad.call(this, name, ...args);
  };
  const { installFinder } = require('../finder-main');
  Module._load = eLoad;
  function factory(mode) {
    const w = new EventEmitter();
    let dead = false,
      confirmed = false,
      visible = false;
    const view = {
      mode,
      native: true,
      webContents: w,
      loaded: [],
      isDocked: () => true,
      renderingStatus: () => ({ confirmedMode: confirmed && !dead ? mode : null, runtime: 'test' }),
      setBackgroundColor() {},
      setBounds() {},
      show() {
        visible = true;
      },
      hide() {
        visible = false;
      },
      get visible() {
        return visible;
      },
      async prepareRecorder() {},
      async shutdownForRestart() {
        if (delayRestart) await delayRestart;
        dead = true;
        if (failShutdown) throw Error('Profilo occupato');
      }
    };
    Object.assign(w, {
      isDestroyed: () => dead,
      navigationHistory: { canGoBack: () => false, canGoForward: () => false },
      setWindowOpenHandler() {},
      setAudioMuted() {},
      executeJavaScript: async () => null,
      close() {
        dead = true;
      },
      async loadURL(url) {
        if (mode === failMode) {
          dead = true;
          throw Error('Avvio simulato non riuscito');
        }
        confirmed = true;
        view.loaded.push(url);
        w.emit('did-start-navigation', { isMainFrame: true, url });
        w.emit('did-start-loading');
        w.emit('did-navigate', {}, url);
        w.emit('did-stop-loading');
      }
    });
    views.push(view);
    return view;
  }
  const finder = installFinder(win, undefined, undefined, undefined, factory, { rendering: preference, canSwitch: () => allow });
  const call = (name, ...args) => handlers.get('finder:' + name)({ sender: wc, senderFrame: wc.mainFrame }, ...args);
  return {
    finder,
    call,
    states,
    views,
    win,
    handlers,
    setAllow: v => (allow = v),
    setFail: v => (failMode = v),
    setFailShutdown: v => (failShutdown = v),
    delay: p => (delayRestart = p)
  };
}
(async () => {
  let pref = createRenderingPreference(root);
  assert.equal(pref.get(), 'auto');
  assert.throws(() => validateMode('--arbitrary'), /non valida/);
  pref.set('software');
  assert.equal(createRenderingPreference(root).get(), 'software');
  fs.writeFileSync(path.join(root, 'browser-rendering.json'), 'broken');
  pref = createRenderingPreference(root);
  assert.equal(pref.get(), 'auto');
  // Actual child-process protocol: only explicit diagnostic mode changes launch arguments;
  // wait for both the release acknowledgement and process close, not just its exit.
  const host = nativeHost();
  await host.browser.webContents.loadURL('https://example.com/');
  assert.equal(host.browser.renderingStatus().confirmedMode, 'software');
  let complete = false;
  const stopped = host.browser.shutdownForRestart().then(() => (complete = true));
  await tick();
  assert.equal(host.calls.at(-1).action, 'restart');
  host.emit({ type: 'restartClosed', released: true });
  host.proc.emit('exit', 0);
  await tick();
  assert(!complete);
  host.proc.emit('close', 0);
  await stopped;
  assert(complete);
  assert(!host.proc.killed);
  assert(host.browser.webContents.isDestroyed());
  const bad = nativeHost({ ack: false });
  await bad.browser.webContents.loadURL('https://example.com/');
  const notReleased = bad.browser.shutdownForRestart();
  const rejected = assert.rejects(notReleased, /profilo WebView2/);
  await tick();
  bad.finish();
  await rejected;
  const timed = nativeHost({ ack: null, close: false });
  await timed.browser.webContents.loadURL('https://example.com/');
  await assert.rejects(timed.browser.shutdownForRestart(), /non ha rilasciato/);
  assert(timed.proc.killed);
  const wrong = nativeHost({ reported: 'auto' });
  await assert.rejects(wrong.browser.webContents.loadURL('https://example.com/'), /modalità non confermata/);
  // Switching before the first navigation is lazy; settings are independent of queue/history.
  const f = mockFinder(pref);
  const { call, views, finder } = f;
  assert.equal((await call('rendering-status')).mode, 'auto');
  await assert.rejects(call('rendering-set', 'arbitrary'), /non valida/);
  await assert.rejects(f.handlers.get('finder:rendering-set')({ sender: { id: 99 } }, 'software'), /non autorizzata/);
  await call('rendering-set', 'software');
  assert.equal(views.length, 0);
  assert.equal(pref.get(), 'software');
  await call('rendering-set', 'auto');
  const url = 'https://example.com/test';
  const bounds = { visible: true, kind: 'recorder', x: 10, y: 15, width: 800, height: 450 };
  await call('bounds', bounds);
  await call('nav', 'go', url);
  assert(finder.captureAvailable());
  const lease = await finder.openCapture(() => {});
  await assert.rejects(call('rendering-set', 'software'), /Chiudi l’anteprima/);
  assert(lease.valid());
  await lease.release();
  f.setAllow(false);
  await assert.rejects(call('rendering-set', 'software'), /Chiudi l’anteprima/);
  f.setAllow(true);
  let release;
  f.delay(new Promise(r => (release = r)));
  const changing = call('rendering-set', 'software');
  await tick();
  assert.equal((await call('rendering-status')).restarting, true);
  assert(!finder.captureAvailable());
  await assert.rejects(call('nav', 'reload'), /riavvio/);
  await call('bounds', bounds);
  assert.equal(views.length, 1);
  release();
  await changing;
  f.delay(null);
  assert.equal(views.length, 2);
  assert.equal(views[1].mode, 'software');
  assert.deepEqual(views[1].loaded, [url]);
  assert(views[1].visible);
  assert.equal(pref.get(), 'software');
  assert.equal((await call('rendering-status')).confirmedMode, 'software');
  assert(finder.captureAvailable());
  views[1].webContents.emit('finder-protected');
  assert(!finder.captureAvailable());
  assert(!views[1].visible);
  await call('bounds', bounds);
  assert(!views[1].visible);
  await assert.rejects(call('analyze', null, true), /disabilitata/);
  await call('rendering-set', 'auto');
  assert.equal(pref.get(), 'auto');
  assert.deepEqual(views.at(-1).loaded, [url]);
  views.at(-1).webContents.emit('finder-protected');
  await assert.rejects(call('rendering-set', 'software'), /non protetta/);
  await call('nav', 'go', url);
  f.setFail('software');
  await assert.rejects(call('rendering-set', 'software'), /Cambio rendering non riuscito/);
  assert.equal(pref.get(), 'auto');
  assert.equal(views.at(-1).mode, 'auto');
  assert.deepEqual(views.at(-1).loaded, [url]);
  f.setFail('');
  const count = views.length;
  f.setFailShutdown(true);
  await assert.rejects(call('rendering-set', 'software'), /Profilo occupato/);
  assert.equal(views.length, count);
  assert.equal(pref.get(), 'auto');
  f.win.emit('closed');
  // Renderer panel: no forced GPU claim, pending state, error and rollback.
  const elements = Object.fromEntries(
    ['browserRenderingMode', 'browserRenderingApply', 'browserRenderingStatus'].map(id => [
      id,
      { value: '', disabled: false, textContent: '' }
    ])
  );
  let request,
    mode = 'auto';
  const info = () => ({ supported: true, mode, confirmedMode: mode, runtime: 'test', restarting: false });
  const ctx = vm.createContext({
    I18n: require('../i18n'),
    tr: require('../i18n').tr,
    $: id => elements[id],
    running: false,
    busy: false,
    api: {
      finderRenderingStatus: async () => info(),
      finderRenderingSet: async m => {
        request = m;
        mode = m;
        return info();
      }
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../browser-rendering-ui.js'), 'utf8'), ctx);
  await tick();
  assert(elements.browserRenderingApply.disabled);
  elements.browserRenderingMode.value = 'software';
  elements.browserRenderingMode.onchange();
  assert(!elements.browserRenderingApply.disabled);
  await elements.browserRenderingApply.onclick();
  assert.equal(request, 'software');
  assert(elements.browserRenderingStatus.textContent.includes('non certificato'));
  ctx.api.finderRenderingSet = async () => {
    throw Error('Profilo occupato');
  };
  elements.browserRenderingMode.value = 'auto';
  elements.browserRenderingMode.onchange();
  await elements.browserRenderingApply.onclick();
  assert(elements.browserRenderingStatus.textContent.includes('Profilo occupato'));
  assert.equal(elements.browserRenderingMode.value, 'software');
  console.log(
    'PASS: rendering preference validation and persistence, native launch and release handshake/timeout, restart and page restore, active capture and protected-page refusal, rollback, profile-in-use and settings UI'
  );
})()
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(root, { recursive: true, force: true }));
