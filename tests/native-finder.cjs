const assert = require('node:assert/strict'),
  { EventEmitter } = require('node:events'),
  { PassThrough } = require('node:stream');
const { createNativeFinder } = require('../native-finder');
(async () => {
  const win = new EventEmitter();
  let minimized = false;
  Object.assign(win, {
    getContentBounds: () => ({ x: 40, y: 70, width: 1180, height: 850 }),
    getNativeWindowHandle: () => Buffer.from([42, 0, 0, 0, 0, 0, 0, 0]),
    isMinimized: () => minimized,
    isDestroyed: () => false
  });
  let builds = 0,
    commands = [],
    child,
    received = [],
    events = [],
    reports = [];
  const view = createNativeFinder({
    win,
    screen: {
      dipToScreenRect: (owner, r) => {
        assert.equal(owner, win);
        return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v * 2]));
      }
    },
    build: async () => {
      builds++;
      return 'host.exe';
    },
    report: s => reports.push(s),
    spawnProcess: (exe, args) => {
      assert.equal(exe, 'host.exe');
      assert.deepEqual(args, ['--finder', '42']);
      child = new EventEmitter();
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => {};
      child.stdin.on('data', d => commands.push(JSON.parse(d.toString())));
      setImmediate(() => emit({ type: 'ready', docked: true }));
      return child;
    }
  });
  function emit(m) {
    child.stdout.write(JSON.stringify(m) + '\n');
  }
  const wc = view.webContents;
  wc.on('finder-media', m => received.push(m));
  wc.on('finder-protected', () => events.push('protected'));
  wc.on('did-start-navigation', () => events.push('nav'));
  wc.on('did-stop-loading', () => events.push('loaded'));
  view.show();
  view.setBounds({ x: 100, y: 120, width: 600, height: 400 });
  assert.equal(builds, 0);
  await wc.loadURL('https://example.com/film');
  assert.equal(builds, 1);
  assert.equal(commands.at(-1).action, 'navigate');
  assert(commands.some(c => c.action === 'bounds' && c.visible && c.x === 100));
  assert(reports.at(-1).includes('pronto'));
  const firstBounds = commands.find(c => c.action === 'bounds' && c.visible && c.x === 100);
  assert.deepEqual(firstBounds.screenRect, { x: 280, y: 380, width: 1200, height: 800 });
  view.setBounds({ x: 8, y: 50, width: 1164, height: 560 }, 'recorder');
  assert.equal(commands.at(-1).kind, 'recorder');
  assert.deepEqual(commands.at(-1).screenRect, { x: 96, y: 240, width: 2328, height: 1120 });
  for (const [command, promise] of [
    ['addressFocus', () => view.addressEditing(true)],
    ['addressRelease', () => view.addressEditing(false)],
    ['recorderReady', () => view.prepareRecorder()],
    ['browserFocus', () => view.focusBrowser()]
  ]) {
    const done = promise(),
      last = commands.at(-1);
    assert.equal(last.action, command);
    emit({ type: 'result', id: last.id, value: true });
    await done;
  }
  emit({ type: 'navStart', navigation: 1, url: 'https://example.com/film' });
  emit({ type: 'navStart', navigation: 1, url: 'https://example.com/redirect' });
  assert.deepEqual(events, ['nav']);
  emit({ type: 'media', navigation: 0, url: 'https://example.com/old.mp4' });
  assert.equal(received.length, 0);
  emit({ type: 'media', navigation: 1, url: 'https://example.com/clear.mp4' });
  assert.equal(received.length, 1);
  emit({ type: 'navComplete', navigation: 1, url: 'https://example.com/redirect', success: true });
  assert.equal(events.at(-1), 'loaded');
  emit({ type: 'state', navigation: 1, url: 'https://example.com/redirect', back: true });
  assert(wc.navigationHistory.canGoBack());
  const resultPromise = wc.executeJavaScript('1+1');
  const script = commands.at(-1);
  assert.equal(script.action, 'script');
  emit({ type: 'result', id: script.id, value: 2 });
  assert.equal(await resultPromise, 2);
  emit({ type: 'protected', navigation: 1 });
  emit({ type: 'media', navigation: 1, url: 'https://example.com/other.mp4' });
  assert.equal(events.at(-1), 'protected');
  assert.equal(received.length, 1);
  assert.equal(await wc.executeJavaScript('1'), null);
  emit({ type: 'navStart', navigation: 2, url: 'https://example.com/clear' });
  emit({ type: 'media', navigation: 2, url: 'https://example.com/new.mp4' });
  assert.equal(received.length, 2);
  minimized = true;
  win.emit('minimize');
  assert.equal(commands.at(-2).visible, false);
  minimized = false;
  win.emit('restore');
  assert.equal(commands.at(-2).visible, true);
  // The same WebView2 host enters and exits its managed capture window.
  const op = view.openCapture();
  const open = commands.at(-1);
  assert.equal(open.action, 'captureOpen');
  emit({ type: 'result', id: open.id, value: { hwnd: '65020' } });
  assert.equal(await op, '65020');
  const before = commands.length;
  view.hide();
  win.emit('resize');
  wc.setAudioMuted(true);
  assert.equal(commands.length, before);
  let invalid;
  wc.on('finder-capture-invalid', reason => (invalid = reason));
  emit({ type: 'captureInvalid', reason: 'protected' });
  assert.equal(invalid, 'protected');
  const cp = view.closeCapture();
  const close = commands.at(-1);
  assert.equal(close.action, 'captureClose');
  emit({ type: 'result', id: close.id, value: true });
  await cp;
  assert.equal(commands.at(-2).visible, false);
  view.hide();
  assert.equal(commands.at(-2).visible, false);
  const clear = view.clearData();
  await new Promise(r => setImmediate(r));
  assert.equal(commands.at(-1).action, 'clearData');
  emit({ type: 'cleared' });
  await clear;
  wc.close();
  assert(wc.isDestroyed());
  assert.equal(commands.at(-1).action, 'close');
  assert.equal(win.listenerCount('resize'), 0);
  assert.equal(win.listenerCount('move'), 0);
  console.log(
    'PASS: native host lazy start, HWND, physical screen bounds, address hand-off, recorder input and visibility, navigation generations, redirects, clear media events, protected-page lock, script response, data cleanup and shutdown'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
