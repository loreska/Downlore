'use strict';
const assert = require('node:assert/strict'),
  { EventEmitter } = require('node:events'),
  { PassThrough } = require('node:stream');
const { captureArgs, JpegFrames, NativeCapture, supportsWgc } = require('../native-capture');
const { rect } = require('../capture-geometry');
const { youtubePage } = require('../youtube-page');
(async () => {
  assert.equal(
    youtubePage('https://www.youtube.com/watch?v=abcdefghijk&list=ignored'),
    'https://www.youtube.com/watch?v=abcdefghijk'
  );
  assert.equal(youtubePage('https://m.youtube.com/shorts/abcdefghijk'), 'https://www.youtube.com/watch?v=abcdefghijk');
  assert.equal(youtubePage('https://youtu.be/abcdefghijk?t=10'), 'https://www.youtube.com/watch?v=abcdefghijk');
  assert.equal(youtubePage('https://youtube.com/live/abcdefghijk'), 'https://www.youtube.com/watch?v=abcdefghijk');
  for (const url of [
    'https://youtube.com/',
    'https://youtube.com/playlist?list=hello',
    'https://youtube.com.evil.example/watch?v=abcdefghijk',
    'https://example.com/watch?v=abcdefghijk'
  ])
    assert.equal(youtubePage(url), null);
  const geometry = {
    viewport: { x: 120, y: 80, width: 640, height: 360 },
    content: { x: 8, y: 38, width: 1000, height: 700 },
    outer: { x: 0, y: 0, width: 1016, height: 746 }
  };
  assert.deepEqual(rect(geometry, 1500, 1050), { x: 180, y: 120, w: 960, h: 540 });
  assert.deepEqual(rect(geometry, 1016, 746), { x: 128, y: 118, w: 640, h: 360 });
  assert.throws(() => rect(geometry, 1920, 1080), /Geometria/);
  assert.throws(() => rect({ ...geometry, viewport: { x: 999, y: 10, width: 100, height: 100 } }, 1500, 1050), /fuori/);
  const cmd = captureArgs({ kind: 'hwnd', handle: '42' }, true),
    filter = cmd[cmd.indexOf('-filter_complex') + 1];
  assert(filter.includes('hwnd=42:capture_cursor=0'));
  assert(filter.includes('display_border=1'));
  assert(
    captureArgs({ kind: 'hwnd', handle: '42', own: true }, true).join(' ').includes('display_border=0'),
    'no system border around Downlore itself'
  );
  // 30 as a cap would skip pictures on a 60 Hz screen: cap high, then an even 30.
  assert(/max_framerate=120:/.test(filter) && /,fps=30,hwdownload/.test(filter) && filter.includes('resize_mode=scale_aspect'));
  assert(captureArgs({ kind: 'hmonitor', handle: '99' }, false).some(x => x.includes('hmonitor=99:capture_cursor=1')));
  assert.throws(() => captureArgs({ kind: 'hwnd', handle: '1:bad=2' }, true), /non valida/);
  const j = new JpegFrames(),
    first = Buffer.from([255, 216, 1, 2, 255, 217]),
    second = Buffer.from([255, 216, 4, 255, 217]);
  j.push(first.subarray(0, 3));
  assert.equal(j.read(), null);
  j.push(Buffer.concat([first.subarray(3), second]));
  assert.equal(j.read(0).seq, 2);
  assert.deepEqual(j.read(0).data, second);
  assert.equal(j.read(2), null);
  const processes = [];
  function spawnMock(_, args) {
    const p = new EventEmitter();
    p.stdout = new PassThrough();
    p.stderr = new PassThrough();
    p.kill = () => {
      p.killed = true;
    };
    processes.push(p);
    setImmediate(() => {
      if (args.includes('-h')) {
        p.stdout.write('gfxcapture hwnd hmonitor capture_cursor');
        p.emit('close', 0);
      } else p.stdout.write(first);
    });
    return p;
  }
  const events = [];
  const native = new NativeCapture({
    ffmpeg: 'ffmpeg.exe',
    target: { kind: 'hwnd', handle: '42' },
    exclude: true,
    spawnProcess: spawnMock,
    onEnded: e => events.push(e)
  });
  await native.start();
  assert.equal(native.read(0).seq, 1);
  const pending = native.waitForFrame(1, 100);
  assert(native.waiter);
  assert.equal(await native.waitForFrame(1, 100), null);
  processes[1].stdout.write(second);
  const delivered = await pending;
  assert.equal(delivered.seq, 2);
  assert.deepEqual(delivered.data, second);
  assert.equal(native.waiter, null);
  assert.equal(native.read(1).seq, 2);
  assert.equal(await native.waitForFrame(2, 5), null);
  assert.equal(native.waiter, null);
  const pendingStop = native.waitForFrame(2, 100);
  processes[1].emit('close', 1);
  assert.equal(await pendingStop, null);
  assert.equal(native.waiter, null);
  assert.deepEqual(events, ['native-error']);
  assert.equal(native.read(0), null);
  assert.equal(
    await supportsWgc('old.exe', () => {
      const p = new EventEmitter();
      p.stdout = new PassThrough();
      p.stderr = new PassThrough();
      setImmediate(() => p.emit('close', 0));
      return p;
    }),
    false
  );
  {
    const pf = new EventEmitter(),
      got = [];
    let c;
    Object.assign(pf, {});
    const { createNativeFinder } = require('../native-finder');
    const win = new EventEmitter();
    Object.assign(win, {
      getContentBounds: () => ({ x: 0, y: 0, width: 100, height: 100 }),
      getNativeWindowHandle: () => Buffer.alloc(8, 1),
      isMinimized: () => false,
      isDestroyed: () => false
    });
    const view = createNativeFinder({
      win,
      build: async () => 'x',
      spawnProcess: () => {
        c = new EventEmitter();
        c.stdin = new PassThrough();
        c.stdout = new PassThrough();
        c.stderr = new PassThrough();
        c.kill = () => {};
        setImmediate(() => c.stdout.write('{"type":"ready"}\n'));
        return c;
      }
    });
    view.webContents.on('finder-page-focus', () => got.push(1));
    await view.webContents.loadURL('https://example.com/');
    c.stdout.write('{"type":"pageFocus"}\n');
    await new Promise(r => setImmediate(r));
    assert.equal(got.length, 1);
    view.webContents.close();
  }
  console.log(
    'PASS: canonical YouTube pages, generic geometry, Windows cursor-off capture options, exact monitor/window parameters, bounded latest-frame JPEG parser, native start/termination and unsupported filter'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
