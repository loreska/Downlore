'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  { EventEmitter } = require('node:events'),
  { PassThrough } = require('node:stream');
const { screenLabel } = require('../recorder-main'),
  { createNativeFinder } = require('../native-finder');
(async () => {
  const displays = [
    { id: 11, label: 'DELL U2720Q', size: { width: 2560, height: 1440 }, scaleFactor: 1.5 },
    { id: 22, label: '', size: { width: 1920, height: 1080 }, scaleFactor: 1 }
  ];
  const api = { getAllDisplays: () => displays, getPrimaryDisplay: () => displays[0] };
  assert.equal(screenLabel({ name: 'Screen 1', display_id: '11' }, api), 'Screen 1 · DELL U2720Q · 3840 × 2160 (principale)');
  assert.equal(screenLabel({ name: 'Screen 2', display_id: '22' }, api), 'Screen 2 · 1920 × 1080');
  assert.equal(screenLabel({ name: 'Screen 3', display_id: '' }, api), 'Screen 3');
  assert.equal(screenLabel({ name: 'Screen 1', display_id: '11' }, { getAllDisplays: () => [displays[0]] }), 'Screen 1');
  assert.equal(
    screenLabel(
      { name: 'Screen 1', display_id: '11' },
      {
        getAllDisplays() {
          throw Error('x');
        }
      }
    ),
    'Screen 1'
  );
  assert.equal(screenLabel({ name: 'Screen 1' }, null), 'Screen 1');
  // The DPI mode must be set before any monitor is looked up.
  const program = fs.readFileSync(path.join(__dirname, '../viewer/Program.cs'), 'utf8');
  assert(program.indexOf('ApplicationConfiguration.Initialize();') < program.indexOf('var h=MonitorFromPoint('));
  assert.equal(program.split('ApplicationConfiguration.Initialize();').length, 2);
  // Scale settles only after the last move: the browser must follow anyway.
  let scale = 1.5;
  const commands = [],
    win = new EventEmitter();
  let child;
  Object.assign(win, {
    getContentBounds: () => ({ x: -1900, y: 20, width: 1200, height: 800 }),
    getNativeWindowHandle: () => Buffer.from([42, 0, 0, 0, 0, 0, 0, 0]),
    isMinimized: () => false,
    isDestroyed: () => false
  });
  const view = createNativeFinder({
    win,
    screen: { dipToScreenRect: (_w, r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v * scale])) },
    build: async () => 'host.exe',
    spawnProcess: () => {
      child = new EventEmitter();
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => {};
      child.stdin.on('data', d => {
        for (const l of d.toString().trim().split('\n')) commands.push(JSON.parse(l));
      });
      setImmediate(() => child.stdout.write('{"type":"ready","docked":true}\n'));
      return child;
    }
  });
  view.show();
  view.setBounds({ x: 100, y: 100, width: 600, height: 400 });
  await view.webContents.loadURL('https://example.com/');
  const last = () => commands.filter(c => c.action === 'bounds').at(-1).screenRect;
  win.emit('move');
  assert.equal(last().width, 900);
  assert.equal(last().x, -2700);
  scale = 1;
  await new Promise(r => setTimeout(r, 350));
  assert.deepEqual(last(), { x: -1800, y: 120, width: 600, height: 400 });
  const n = commands.length;
  win.emit('move');
  await new Promise(r => setTimeout(r, 350));
  assert.equal(commands.length, n);
  view.webContents.close();
  console.log('PASS: screen names, DPI mode before monitor lookup, browser realigned after a scale change, negative coordinates');
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
