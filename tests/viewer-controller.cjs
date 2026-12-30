'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createViewer } = require('../viewer-controller');
function mockEnvironment({ packaged = false, cached = false, fail = false } = {}) {
  const files = new Set(),
    calls = [],
    writes = [],
    statuses = [];
  let current = null;
  const hostPath = packaged ? path.join('/resources', 'viewer') : path.join('/userdata', 'webview2-viewer', '0.9.0-beta.3');
  const exe = path.join(hostPath, 'Downlore.Viewer.exe'),
    marker = path.join(hostPath, '.ready');
  if (cached || packaged) {
    files.add(exe);
    files.add(marker);
  }
  function spawn(cmd, args, opts) {
    calls.push({ cmd, args, opts });
    const p = new EventEmitter();
    Object.assign(p, {
      exitCode: null,
      killed: false,
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      kill() {
        this.killed = true;
      },
      stdin: Object.assign(new EventEmitter(), {
        writable: true,
        write(s, cb) {
          writes.push(s);
          cb();
        },
        end(s) {
          writes.push(s);
          this.writable = false;
        }
      })
    });
    if (cmd === 'dotnet') {
      queueMicrotask(() => {
        if (fail) {
          p.stderr.emit('data', 'build failed');
          p.emit('close', 1);
        } else {
          files.add(exe);
          p.emit('close', 0);
        }
      });
    } else {
      current = p;
      queueMicrotask(() => p.emit('spawn'));
    }
    return p;
  }
  const controller = createViewer({
    appRoot: '/app',
    resourcesPath: '/resources',
    userData: '/userdata',
    isPackaged: packaged,
    platform: 'win32',
    arch: 'x64',
    spawnProcess: spawn,
    exists: p => files.has(p),
    markReady: p => files.add(p),
    report: s => statuses.push(s)
  });
  return {
    controller,
    calls,
    writes,
    statuses,
    exe,
    marker,
    files,
    get current() {
      return current;
    }
  };
}
(async () => {
  const e = mockEnvironment();
  await assert.rejects(e.controller.launch('javascript:alert(1)'), /non valido/);
  await assert.rejects(e.controller.launch('https://user:pass@example.com/'), /non valido/);
  assert.equal(e.calls.length, 0);
  assert.deepEqual(await e.controller.launch('https://example.com/program'), { reused: false });
  assert.equal(e.calls.length, 2);
  assert.equal(e.calls[0].cmd, 'dotnet');
  assert(e.calls[0].args.includes('--self-contained'));
  assert(e.calls[0].args.includes('false'));
  assert.equal(e.calls[1].cmd, e.exe);
  assert.deepEqual(e.calls[1].args, ['https://example.com/program', '--downlore-pipe']);
  assert(e.files.has(e.marker));
  assert(e.statuses.length);
  assert.deepEqual(await e.controller.launch('https://example.com/next'), { reused: true });
  assert.equal(e.calls.length, 2);
  assert.deepEqual(e.writes, ['https://example.com/next\n']);
  e.current.exitCode = 0;
  e.current.emit('exit', 0);
  await e.controller.launch('https://example.com/again');
  assert.equal(e.calls.length, 3);
  e.controller.close();
  assert(e.writes.includes('CLOSE\n'));
  const p = mockEnvironment({ packaged: true });
  await p.controller.launch('https://example.com/');
  assert.equal(p.calls.length, 1);
  assert.equal(p.calls[0].cmd, p.exe);
  const f = mockEnvironment({ fail: true });
  await assert.rejects(f.controller.launch('https://example.com/'), /Compilazione WebView2/);
  assert.equal(f.calls.length, 1);
  const no = createViewer({ appRoot: '/app', resourcesPath: '/resources', userData: '/user', platform: 'linux' });
  await assert.rejects(no.launch('https://example.com'), /Windows x64/);
  console.log(
    'PASS: WebView2 lazy build, cached launch, URL validation, page-only reuse, shutdown, packaged launch, failure and platform guard'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
