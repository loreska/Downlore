'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  { EventEmitter } = require('node:events');
const { installRecorder } = require('../recorder-main');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-recorder-reliability-')),
  frame = { processId: 12, routingId: 2 };
let remuxCalls = 0;
function install() {
  const handlers = new Map(),
    session = {},
    win = new EventEmitter(),
    wc = new EventEmitter();
  Object.assign(wc, { id: 5, mainFrame: frame, session, isDestroyed: () => false, send() {} });
  session.setDisplayMediaRequestHandler = fn => (session.grant = fn);
  Object.assign(win, { webContents: wc, isDestroyed: () => false });
  const instance = installRecorder({
    win,
    ipcMain: { handle: (k, v) => handlers.set(k, v), removeHandler: k => handlers.delete(k) },
    desktopCapturer: { getSources: async () => [{ id: 'window:1:0', name: 'Video locale' }] },
    dialog: {},
    app: { getPath: () => dir, getAppMetrics: () => [] },
    ffmpeg: () => '/not/used',
    remux: async (_ff, input, out) => {
      remuxCalls++;
      fs.copyFileSync(input, out);
    },
    platform: 'win32'
  });
  const call = async (name, ...args) => handlers.get('recorder:' + name)({ sender: wc, senderFrame: frame }, ...args);
  async function arm() {
    await call('sources');
    await call('arm', 'window:1:0', false);
    await new Promise(resolve => session.grant({ frame, videoRequested: true, audioRequested: false }, resolve));
  }
  return { instance, call, arm, handlers };
}
(async () => {
  const realOpen = fs.promises.open;
  // Flush errors must not be reported as a successful finalization.
  const a = install();
  await a.arm();
  fs.promises.open = async (...args) => {
    const f = await realOpen(...args);
    f.sync = async () => {
      throw Error('ENOSPC simulated');
    };
    return f;
  };
  let j;
  try {
    j = await a.call('begin');
  } finally {
    fs.promises.open = realOpen;
  }
  await a.call('chunk', j.id, 0, new Uint8Array([1, 2, 3]).buffer);
  const r = await a.call('finish', j.id);
  assert.equal(r.path, j.path);
  assert.match(r.warning, /non confermata/);
  assert(fs.existsSync(j.path));
  assert.equal(remuxCalls, 0);
  await a.instance.cleanup(true);
  // External final-file collision must preserve both the preexisting path
  // and the unindexed recording.
  const b = install();
  await b.arm();
  const rec = await b.call('begin');
  await b.call('chunk', rec.id, 0, new Uint8Array([4, 5, 6]).buffer);
  const final = rec.path.replace('.partial.webm', '.webm');
  fs.writeFileSync(final, 'preexisting');
  const collision = await b.call('finish', rec.id);
  assert.equal(collision.path, rec.path);
  assert.match(collision.warning, /conservato/);
  assert.equal(fs.readFileSync(final, 'utf8'), 'preexisting');
  assert(fs.existsSync(rec.path));
  await b.instance.cleanup(true);
  // Cleanup races with a file already opened but not yet handed to begin().
  const c = install();
  await c.arm();
  let release, opened, raw;
  const opening = new Promise(resolve => (opened = resolve)),
    gate = new Promise(resolve => (release = resolve));
  fs.promises.open = async (...args) => {
    const f = await realOpen(...args);
    raw = args[0];
    opened();
    await gate;
    return f;
  };
  try {
    const begin = c.call('begin');
    const rejection = assert.rejects(begin, /annullato/);
    await opening;
    const cleanup = c.instance.cleanup(true);
    release();
    await rejection;
    await cleanup;
    assert.equal(c.handlers.size, 0);
    assert(!c.instance.blocksClose());
    assert(!fs.existsSync(raw));
  } finally {
    release();
    fs.promises.open = realOpen;
  }
  console.log(
    'PASS: recorder disk flush failure preserves raw, existing final collision preserves both files, cleanup during async file opening cancels safely'
  );
})()
  .catch(e => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => fs.rmSync(dir, { recursive: true, force: true }));
