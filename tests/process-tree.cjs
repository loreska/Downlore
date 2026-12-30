'use strict';
const assert = require('node:assert/strict'),
  { spawn } = require('node:child_process'),
  { once } = require('node:events');
const { stopTree, installCloseGuard } = require('../process-tree');
(async () => {
  let calls = [],
    parentKilled = false;
  const mock = {
    pid: 12345,
    kill() {
      parentKilled = true;
    }
  };
  const stop = stopTree(mock, {
    platform: 'win32',
    exec: (exe, args, opts, cb) => {
      calls.push({ exe, args, opts });
      setImmediate(() => cb(null));
    }
  });
  assert.equal(stopTree(mock), stop);
  assert(await stop);
  assert.equal(calls.length, 1);
  assert(calls[0].exe.endsWith('System32\\taskkill.exe'));
  assert.deepEqual(calls[0].args, ['/PID', '12345', '/T', '/F']);
  assert(!parentKilled);
  assert.equal(
    await stopTree(
      {
        pid: 12346,
        kill() {
          parentKilled = true;
        }
      },
      { platform: 'win32', exec: (_exe, _args, _opts, cb) => cb(Error('denied')) }
    ),
    false
  );
  assert(parentKilled);
  if (process.platform !== 'win32') {
    // Real separate process group with a child process. The child's stdout
    // is inherited; if it survives it keeps the pipe open after parent exit.
    const source =
      "const {spawn}=require('node:child_process');const p=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:['ignore','inherit','inherit']});console.log(p.pid);setInterval(()=>{},1000)";
    const p = spawn(process.execPath, ['-e', source], { detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let timer;
    try {
      const [data] = await once(p.stdout, 'data');
      assert(Number(String(data).trim()) > 0);
      const closing = once(p, 'close');
      assert(await stopTree(p));
      await Promise.race([
        closing,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('child process did not close the pipe')), 3000);
        })
      ]);
    } finally {
      clearTimeout(timer);
      try {
        process.kill(-p.pid, 'SIGKILL');
      } catch {}
    }
  }
  const { EventEmitter } = require('node:events');
  const win = new EventEmitter();
  let choice = 0,
    work = true,
    blocked = false,
    drains = 0,
    closed = 0,
    reset = 0,
    errors = 0,
    confirm = true;
  const close = () => {
    const event = {
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      }
    };
    win.emit('close', event);
    if (!event.defaultPrevented) closed++;
    return event;
  };
  win.close = close;
  installCloseGuard({
    win,
    dialog: { showMessageBoxSync: () => choice, showErrorBox: () => errors++ },
    blocksClose: () => blocked,
    hasWork: () => work,
    drain: async () => {
      drains++;
      return confirm;
    },
    reset: () => reset++
  });
  assert(close().defaultPrevented);
  await new Promise(r => setImmediate(r));
  assert.equal(drains, 0);
  assert.equal(closed, 0);
  choice = 1;
  confirm = false;
  assert(close().defaultPrevented);
  await new Promise(r => setImmediate(r));
  assert.equal(errors, 1);
  assert.equal(reset, 1);
  assert.equal(closed, 0);
  confirm = true;
  assert(close().defaultPrevented);
  await new Promise(r => setImmediate(r));
  assert.equal(drains, 2);
  assert.equal(closed, 1);
  console.log('PASS: close guard decline, failed drain preserves window, confirmed drain closes');
  console.log('PASS: Windows tree command and failure fallback (mock), deduplicated stop, real POSIX process-group termination');
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
