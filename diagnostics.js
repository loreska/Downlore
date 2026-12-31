'use strict';
const { tr } = require('./i18n');
const fs = require('node:fs'),
  path = require('node:path'),
  { randomUUID } = require('node:crypto');
const MAX_LOG = 1024 * 1024,
  KEEP = 12;
const EVENTS = new Set([
  'startup',
  'previous-interrupted',
  'clean-quit',
  'renderer-gone',
  'child-gone',
  'window-unresponsive',
  'window-responsive',
  'main-error',
  'renderer-error',
  'renderer-rejection',
  'preview-request',
  'preview-ready',
  'preview-error',
  'preview-fallback',
  'preview-closed',
  'track-muted',
  'track-unmuted',
  'track-ended',
  'capture-plan',
  'record-start',
  'record-first-chunk',
  'record-heartbeat',
  'record-stop',
  'record-error',
  'record-finalized',
  'buffer-start',
  'buffer-stop',
  'buffer-export-start',
  'buffer-export-done',
  'buffer-export-error',
  'buffer-reset',
  'crop-detect-start',
  'crop-detect-end',
  'crop-detect-error',
  'cursor-setting',
  'browser-capture-ready',
  'browser-capture-invalid',
  'recovery'
]);
const WORDS = new Set([
  'mode',
  'phase',
  'source',
  'cursor',
  'wanted',
  'reason',
  'processType',
  'name',
  'code',
  'origin',
  'file',
  'electron',
  'chromium',
  'node',
  'version',
  'platform',
  'arch'
]);
const NUMBERS = new Set([
  'pid',
  'width',
  'height',
  'cropWidth',
  'cropHeight',
  'fps',
  'bytes',
  'pending',
  'rss',
  'heap',
  'elapsed',
  'line',
  'column',
  'exitCode',
  'minutes',
  'segments',
  'count',
  'uptime',
  'duration',
  'processMemoryKB',
  'gpuMemoryKB',
  'rendererMemoryKB'
]);
const BOOLS = new Set([
  'audio',
  'cropped',
  'supported',
  'confirmed',
  'attempted',
  'preserved',
  'warning',
  'active',
  'ok',
  'previousInterrupted'
]);
const FILES = new Set([
  'main.js',
  'renderer.js',
  'recorder-ui.js',
  'recorder-main.js',
  'rolling-buffer.js',
  'crop-core.js',
  'capture-cursor.js',
  'internal-capture.js',
  'native-capture.js',
  'capture-geometry.js',
  'youtube-page.js',
  'i18n.js',
  'lang-en.js',
  'app-update.js',
  'finder-main.js',
  'finder-ui.js',
  'native-finder.js',
  'viewer-controller.js',
  'clip.js',
  'preload.js',
  'diagnostics.js',
  'media-utils.js'
]);
function clean(data) {
  const out = {};
  if (!data || typeof data !== 'object') return out;
  for (const [k, v] of Object.entries(data)) {
    if (NUMBERS.has(k) && typeof v === 'number' && Number.isFinite(v)) out[k] = Math.round(v * 1000) / 1000;
    else if (BOOLS.has(k) && typeof v === 'boolean') out[k] = v;
    else if (k === 'file' && typeof v === 'string' && FILES.has(v)) out[k] = v;
    else if (WORDS.has(k) && k !== 'file' && typeof v === 'string' && /^[A-Za-z0-9._ -]{1,60}$/.test(v) && !v.includes('  '))
      out[k] = v;
  }
  return out;
}
function errorInfo(e) {
  const out = { name: typeof e?.name === 'string' ? e.name : 'Error', code: typeof e?.code === 'string' ? e.code : 'unknown' };
  try {
    const rows = String(e?.stack || '')
      .split('\n')
      .slice(1, 20);
    for (const row of rows) {
      const m = /([a-zA-Z0-9_-]+\.js):(\d+):(\d+)/.exec(row);
      if (m && FILES.has(m[1])) {
        out.file = m[1];
        out.line = Number(m[2]);
        out.column = Number(m[3]);
        break;
      }
    }
  } catch {}
  return clean(out);
}
function createDiagnostics({
  root,
  version,
  pid = process.pid,
  now = () => new Date(),
  isAlive = p => {
    try {
      process.kill(p, 0);
      return true;
    } catch (e) {
      return e.code !== 'ESRCH';
    }
  }
}) {
  const dir = path.join(root, 'diagnostics'),
    id = now().toISOString().replace(/[:.]/g, '-') + '-' + pid + '-' + randomUUID().slice(0, 8),
    file = path.join(dir, 'downlore-' + id + '.jsonl'),
    marker = path.join(dir, 'open-' + id + '.json');
  let previousInterrupted = 0,
    enabled = true,
    finished = false;
  function log(event, data = {}) {
    if (!enabled || !EVENTS.has(event)) return;
    try {
      if (fs.existsSync(file) && fs.statSync(file).size >= MAX_LOG) {
        fs.rmSync(file + '.2', { force: true });
        if (fs.existsSync(file + '.1')) fs.renameSync(file + '.1', file + '.2');
        fs.renameSync(file, file + '.1');
      }
      fs.appendFileSync(file, JSON.stringify({ time: now().toISOString(), event, ...clean(data) }) + '\n', { encoding: 'utf8' });
    } catch {
      enabled = false;
    }
  }
  try {
    fs.mkdirSync(dir, { recursive: true });
    for (const name of fs.readdirSync(dir)) {
      if (!/^open-[-A-Za-z0-9]+\.json$/.test(name)) continue;
      const p = path.join(dir, name);
      try {
        const m = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (Number.isInteger(m.pid) && m.pid > 0 && !isAlive(m.pid)) {
          previousInterrupted++;
          fs.rmSync(p, { force: true });
        }
      } catch {}
    }
    fs.writeFileSync(marker, JSON.stringify({ pid, started: now().toISOString() }), { flag: 'wx' });
    const logs = fs
      .readdirSync(dir)
      .filter(n => /^downlore-.+\.jsonl(?:\.[12])?$/.test(n))
      .map(n => ({ n, mtime: fs.statSync(path.join(dir, n)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime);
    // Never remove active logs from other Downlore instances.
    for (const { n } of logs.slice(KEEP)) {
      const base = n.replace(/\.jsonl(?:\.[12])?$/, '').replace(/^downlore-/, '');
      if (!fs.existsSync(path.join(dir, 'open-' + base + '.json')))
        try {
          fs.rmSync(path.join(dir, n), { force: true });
        } catch {}
    }
  } catch {
    enabled = false;
  }
  log('startup', {
    pid,
    version,
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron || 'unknown',
    chromium: process.versions.chrome || 'unknown',
    node: process.versions.node,
    previousInterrupted: previousInterrupted > 0
  });
  if (previousInterrupted) log('previous-interrupted', { count: previousInterrupted });
  return {
    dir,
    file,
    log,
    info: () => ({ enabled, previousInterrupted, folder: dir }),
    finish() {
      if (finished) return;
      finished = true;
      log('clean-quit');
      try {
        fs.rmSync(marker, { force: true });
      } catch {}
    }
  };
}
function installDiagnostics({ app, win, ipcMain, shell, root, version }) {
  const d = createDiagnostics({ root, version }),
    mainId = win.webContents.id;
  const match = e => {
    const a = e.senderFrame,
      b = win.webContents.mainFrame;
    return e.sender.id === win.webContents.id && a && b && a.routingId === b.routingId && a.processId === b.processId;
  };
  const allowRenderer = new Set([
    'renderer-error',
    'renderer-rejection',
    'preview-request',
    'preview-ready',
    'preview-error',
    'preview-fallback',
    'preview-closed',
    'track-muted',
    'track-unmuted',
    'track-ended',
    'record-error',
    'capture-plan',
    'crop-detect-start',
    'crop-detect-end',
    'crop-detect-error',
    'cursor-setting'
  ]);
  ipcMain.on('diagnostics:event', (e, event, data) => {
    if (match(e) && allowRenderer.has(event)) d.log(event, data);
  });
  ipcMain.handle('diagnostics:info', e => {
    if (!match(e)) throw Error(tr('Richiesta non autorizzata'));
    return d.info();
  });
  ipcMain.handle('diagnostics:open', async e => {
    if (!match(e)) throw Error(tr('Richiesta non autorizzata'));
    if (!d.info().enabled) throw Error(tr('Registro non disponibile'));
    const error = await shell.openPath(d.dir);
    if (error) throw Error(tr('Impossibile aprire la cartella diagnostica'));
    return true;
  });
  app.on('render-process-gone', (_e, contents, info) =>
    d.log('renderer-gone', { source: contents.id === mainId ? 'main' : 'other', reason: info.reason, exitCode: info.exitCode })
  );
  app.on('child-process-gone', (_e, info) =>
    d.log('child-gone', { processType: info.type, reason: info.reason, exitCode: info.exitCode })
  );
  win.on('unresponsive', () => d.log('window-unresponsive'));
  win.on('responsive', () => d.log('window-responsive'));
  // Observe crashes without catching/suppressing the actual exception.
  process.on('uncaughtExceptionMonitor', (e, origin) => d.log('main-error', { ...errorInfo(e), origin }));
  app.on('will-quit', () => d.finish());
  return d;
}
module.exports = { createDiagnostics, installDiagnostics, errorInfo, clean };
