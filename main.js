const i18n = require('./i18n'),
  { tr } = i18n,
  language = require('./language');
const { app, BrowserWindow, Menu, ipcMain, dialog, protocol, shell, desktopCapturer, screen } = require('electron');
const { spawn } = require('child_process');
const { withRetry, interruption } = require('./download-retry');
const { PRESETS, QUALITIES, networkWaitMs } = require('./download-policy');
const networkProbe = require('./network-recovery').createProbe();
const {
  previewResponse,
  availableHeights,
  downloadFormat,
  previewFormat,
  previewSourceHint,
  previewError,
  pageMetadataFromInfo,
  parsePreviewDownloadLine,
  previewConversionProgress
} = require('./media-utils');
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const publicReport = require('./public-report'),
  trustedIPC = require('./trusted-ipc');
const mainHandler = (name, fn) => trustedIPC.register(ipcMain, () => win, name, fn);
const storage = require('./storage-guard'),
  engines = require('./engine-install'),
  diskTargets = new Map();
const rel = require('./reliability'),
  { stopTree, installCloseGuard } = require('./process-tree');
let win,
  root,
  bin,
  updatePromise,
  engineRefresh,
  viewerController,
  journal,
  shuttingDown = false;
const previews = new Map();
protocol.registerSchemesAsPrivileged([
  { scheme: 'downlore', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } }
]);
const active = new Map(),
  cancelled = new Set(),
  downloadsInFlight = new Set();
const exists = p => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};
const exe = n => path.join(bin, n + '.exe');
const treeStops = new Map(),
  unconfirmed = new Set();
let terminationUncertain = false;
function cancelProcess(id) {
  const p = active.get(id);
  if (!p) return Promise.resolve(true);
  if (treeStops.has(id)) return treeStops.get(id);
  const task = stopTree(p).then(ok => {
    if (!ok) {
      unconfirmed.add(id);
      terminationUncertain = true;
    }
    return ok;
  });
  treeStops.set(id, task);
  return task;
}
function run(cmd, args, id, quiet = false, duration = 0, onLine = null) {
  return new Promise((resolve, reject) => {
    if (shuttingDown || cancelled.has(id)) return reject(Error('Annullato'));
    const target = diskTargets.get(id);
    try {
      storage.checkTarget(target);
    } catch (e) {
      reject(e);
      return;
    }
    const p = spawn(cmd, args, {
      windowsHide: true,
      detached: process.platform !== 'win32',
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
    });
    active.set(id, p);
    let out = '',
      err = '',
      pending = '',
      linesOut = '',
      linesErr = '',
      spawnError = null,
      abortError = null,
      lastActivity = Date.now(),
      lastDisk = storage.flatSize(target?.folder || '');
    const metadata = quiet && !onLine && duration === 0,
      limit = metadata ? 32 * 1024 * 1024 : 2 * 1024 * 1024;
    const abort = e => {
      if (abortError) return;
      abortError = e;
      cancelProcess(id);
    };
    const timer = setInterval(() => {
      try {
        storage.checkTarget(target);
        if (target) {
          const d = storage.flatSize(target.folder);
          if (d.bytes !== lastDisk.bytes || d.stamp !== lastDisk.stamp) {
            lastActivity = Date.now();
            lastDisk = d;
          }
        }
      } catch (e) {
        abort(e);
        return;
      }
      if (Date.now() - lastActivity > 180000) abort(Error(tr('Timeout motore: nessuna attività per 3 minuti.')));
    }, 3000);
    timer.unref?.();
    const notify = (chunk, stream) => {
      if (!onLine) return;
      let pendingLines = (stream === 'out' ? linesOut : linesErr) + chunk;
      const parts = pendingLines.split(/\r?\n|\r/);
      pendingLines = parts.pop().slice(-262144);
      if (stream === 'out') linesOut = pendingLines;
      else linesErr = pendingLines;
      for (const line of parts)
        try {
          onLine(line);
        } catch {}
    };
    p.stdout.setEncoding('utf8');
    p.stderr.setEncoding('utf8');
    p.stdout.on('data', s => {
      lastActivity = Date.now();
      if (abortError) return;
      if (metadata && out.length + s.length > limit) {
        abort(Error(tr('Risposta del motore troppo grande')));
        return;
      }
      out = (out + s).slice(-limit);
      notify(s, 'out');
      if (duration > 0) {
        pending += s;
        let lines = pending.split(/\r?\n/);
        pending = lines.pop().slice(-262144);
        for (let line of lines) {
          let m = line.match(/^out_time_us=(\d+)$/);
          if (m) {
            const pct = Math.min(99, (Number(m[1]) / 1e6 / duration) * 100);
            target?.progress?.('conversion', pct);
            send('phase', id, 'conversion', pct);
          }
        }
      }
      if (!quiet) send('log', id, s);
    });
    p.stderr.on('data', s => {
      lastActivity = Date.now();
      err = (err + s).slice(-12000);
      if (!abortError) {
        notify(s, 'err');
        if (!quiet) send('log', id, s);
      }
    });
    p.on('error', e => {
      spawnError = e;
    });
    p.on('close', async c => {
      clearInterval(timer);
      if (onLine)
        for (const line of [linesOut, linesErr])
          if (line)
            try {
              onLine(line);
            } catch {}
      if (treeStops.has(id)) await treeStops.get(id);
      if (active.get(id) === p) active.delete(id);
      treeStops.delete(id);
      const wasCancelled = cancelled.has(id) || shuttingDown,
        wasUnconfirmed = unconfirmed.has(id);
      if (!downloadsInFlight.has(id)) {
        cancelled.delete(id);
        unconfirmed.delete(id);
      }
      if (wasCancelled)
        reject(Error(wasUnconfirmed ? 'Annullato; arresto di tutti i processi secondari non confermato' : 'Annullato'));
      else if (wasUnconfirmed) reject(Error(tr('Arresto dei processi secondari non confermato; lavoro conservato.')));
      else if (abortError) reject(abortError);
      else if (spawnError) reject(spawnError);
      else if (c === 0) resolve(out);
      else reject(Error(err || tr('Processo terminato: {0}', c)));
    });
  });
}
function hasWork() {
  return !!(active.size || downloadsInFlight.size || updatePromise);
}
async function drainWork(timeout = 15000) {
  shuttingDown = true;
  timeline.cancel();
  previewService.stop();
  for (const id of downloadsInFlight) cancelled.add(id);
  for (const id of active.keys()) {
    cancelled.add(id);
    cancelProcess(id);
  }
  const end = Date.now() + timeout;
  while (hasWork() && Date.now() < end) await new Promise(r => setTimeout(r, 100));
  return !hasWork() && !terminationUncertain;
}

function boundedMedia(cmd, args, limit = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    if (shuttingDown) return reject(Error('Chiusura in corso'));
    const id = 'probe-' + crypto.randomUUID(),
      p = spawn(cmd, args, { windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] });
    active.set(id, p);
    let chunks = [],
      size = 0,
      done = false,
      failure = null;
    const abort = e => {
      if (done || failure) return;
      failure = e;
      cancelProcess(id).then(() => {
        if (!done) reject(failure);
      });
    };
    const timer = setTimeout(() => abort(Error(tr('Timeout analisi media'))), 12000);
    p.stdout.on('data', b => {
      if (failure) return;
      size += b.length;
      if (size > limit) abort(Error(tr('Risposta troppo grande')));
      else chunks.push(b);
    });
    p.stderr.resume();
    p.on('error', e => {
      failure = failure || e;
    });
    p.on('close', async code => {
      done = true;
      clearTimeout(timer);
      if (treeStops.has(id)) await treeStops.get(id);
      active.delete(id);
      treeStops.delete(id);
      unconfirmed.delete(id);
      const interrupted = cancelled.delete(id) || shuttingDown;
      if (interrupted || failure || code !== 0) reject(failure || Error(interrupted ? 'Annullato' : tr('Media non leggibile')));
      else resolve(Buffer.concat(chunks));
    });
  });
}

async function probeFinder(item, frame) {
  if (!exists(exe('ffprobe'))) throw Error(tr('Motore non disponibile'));
  const input = ['-rw_timeout', '8000000', '-protocol_whitelist', 'http,https,tcp,tls'];
  const result = {};
  if (!item.manifest) {
    const data = JSON.parse(
      (
        await boundedMedia(exe('ffprobe'), [
          '-v',
          'error',
          ...input,
          '-show_streams',
          '-show_format',
          '-of',
          'json',
          '-i',
          item.url
        ])
      ).toString('utf8')
    );
    const v = data.streams?.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic);
    if (!v) throw Error(tr('Nessuna traccia video'));
    Object.assign(result, {
      width: Number(v.width) || null,
      height: Number(v.height) || null,
      duration: Number(data.format?.duration) || null,
      size: Number(data.format?.size) || null
    });
  }
  if (frame) {
    try {
      const seconds = Number(result.duration || item.duration) || 20;
      const seek = Math.max(0, Math.min(30, seconds * 0.12, seconds - 0.1));
      const buf = await boundedMedia(exe('ffmpeg'), [
        '-nostdin',
        '-v',
        'error',
        ...input,
        '-ss',
        String(seek),
        '-i',
        item.url,
        '-map',
        '0:v:0',
        '-frames:v',
        '1',
        '-vf',
        'scale=320:-2',
        '-an',
        '-sn',
        '-f',
        'image2',
        '-vcodec',
        'mjpeg',
        'pipe:1'
      ]);
      if (buf.length > 3 && buf[0] === 255 && buf[1] === 216) result.frame = 'data:image/jpeg;base64,' + buf.toString('base64');
    } catch {}
  }
  return result;
}
async function probeFinderPage(url) {
  if (!exists(exe('yt-dlp'))) return {};
  const buf = await boundedMedia(
    exe('yt-dlp'),
    [
      ...common(),
      '--no-playlist',
      '--socket-timeout',
      '8',
      '--retries',
      '0',
      '--ignore-no-formats-error',
      '--skip-download',
      '--dump-single-json',
      ...previewFormat(),
      '--',
      valid(url)
    ],
    4 * 1024 * 1024
  );
  return pageMetadataFromInfo(JSON.parse(buf.toString('utf8')));
}
function send(...a) {
  try {
    if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) win.webContents.send(...a);
  } catch {}
}
function get(url, depth = 0) {
  return new Promise((resolve, reject) => {
    if (depth > 8) return reject(Error(tr('Troppi redirect')));
    https
      .get(url, { headers: { 'User-Agent': 'LoreDownload/0.4' } }, r => {
        if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) {
          r.resume();
          return resolve(get(new URL(r.headers.location, url).href, depth + 1));
        }
        if (r.statusCode !== 200) {
          r.resume();
          return reject(Error('HTTP ' + r.statusCode));
        }
        resolve(r);
      })
      .on('error', reject)
      .setTimeout(60000, function () {
        this.destroy(Error(tr('Timeout rete')));
      });
  });
}
async function fetchFile(url, dest) {
  const r = await get(url);
  await require('stream/promises').pipeline(r, fs.createWriteStream(dest));
}
const FFMPEG_URL = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip';
const DENO_URL = 'https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip';
async function update(channel = 'nightly', force = false) {
  if (!['nightly', 'stable'].includes(channel)) throw Error(tr('Canale aggiornamento non valido'));
  if (updatePromise) return updatePromise;
  if (!force && ['yt-dlp', 'ffmpeg', 'ffprobe', 'deno'].every(n => exists(exe(n)))) return;
  if (active.size || (force && downloadsInFlight.size)) throw Error(tr('Attendi la fine dei processi'));
  updatePromise = (async () => {
    if (process.platform !== 'win32' || process.arch !== 'x64') throw Error(tr('Bootstrap disponibile solo per Windows x64'));
    fs.mkdirSync(bin, { recursive: true });
    engines.recover(bin);
    const target = exe('yt-dlp');
    if (!exists(target)) {
      send('engine', tr('Installazione di yt-dlp…'));
      const stage = fs.mkdtempSync(path.join(bin, '.engine-stage-')),
        binary = path.join(stage, 'yt-dlp.exe'),
        sha = path.join(stage, 'checksums');
      try {
        const base =
          'https://github.com/yt-dlp/' +
          (channel === 'nightly' ? 'yt-dlp-nightly-builds' : 'yt-dlp') +
          '/releases/latest/download/';
        await fetchFile(base + 'yt-dlp.exe', binary);
        await fetchFile(base + 'SHA2-256SUMS', sha);
        const expected = fs
          .readFileSync(sha, 'utf8')
          .split(/\r?\n/)
          .find(x => /\s\*?yt-dlp\.exe$/.test(x))
          ?.split(/\s/)[0];
        if (!expected || !/^[a-fA-F0-9]{64}$/.test(expected)) throw Error(tr('Checksum yt-dlp non disponibile'));
        await engines.verify(binary, expected);
        await run(binary, ['--version'], 'engine-yt-dlp-test', true);
        engines.replace(bin, stage, new Map([['yt-dlp.exe', binary]]));
      } finally {
        if (!fs.existsSync(path.join(bin, '.engine-transaction.json'))) fs.rmSync(stage, { force: true, recursive: true });
      }
    }
    for (const [label, url, shaUrl, names] of [
      ['FFmpeg', FFMPEG_URL, FFMPEG_URL + '.sha256', ['ffmpeg.exe', 'ffprobe.exe']],
      ['Deno', DENO_URL, DENO_URL + '.sha256sum', ['deno.exe']]
    ]) {
      if (names.every(n => exists(path.join(bin, n)))) continue;
      send('engine', tr('Installazione di {0}…', label));
      await engines.installZip({ root: bin, url, shaUrl, names, fetch: fetchFile, run });
    }
    if (force) {
      send('engine', tr('Verifica aggiornamenti…'));
      fs.copyFileSync(target, target + '.bak');
      try {
        await run(target, ['--update-to', channel === 'nightly' ? 'nightly' : 'stable'], 'update', true);
        await run(target, ['--version'], 'version', true);
      } catch (e) {
        fs.copyFileSync(target + '.bak', target);
        throw Error(tr('Aggiornamento fallito: ripristinata versione precedente. {0}', e.message));
      }
    }
    const v = (await run(target, ['--version'], 'version', true)).trim();
    send('engine', 'yt-dlp ' + v);
    return v;
  })().finally(() => (updatePromise = null));
  return updatePromise;
}
async function refreshCaptureEngine(canUpdate) {
  if (process.platform !== 'win32' || process.arch !== 'x64') throw Error(tr('Aggiornamento disponibile su Windows x64.'));
  if (updatePromise || active.size || downloadsInFlight.size || !canUpdate())
    throw Error(tr('Ferma le elaborazioni e chiudi l’anteprima prima di aggiornare.'));
  const task = (async () => {
    send('engine', tr('Download FFmpeg aggiornato…'));
    await engines.installZip({
      root: bin,
      url: FFMPEG_URL,
      shaUrl: FFMPEG_URL + '.sha256',
      names: ['ffmpeg.exe', 'ffprobe.exe'],
      fetch: fetchFile,
      run,
      check: async files => {
        if (!(await require('./native-capture').supportsWgc(files.get('ffmpeg.exe'))))
          throw Error(tr('La versione distribuita non include gfxcapture; motore precedente mantenuto.'));
        if (shuttingDown || active.size || downloadsInFlight.size || !canUpdate())
          throw Error(tr('Chiudi la cattura e attendi la fine delle elaborazioni prima di sostituire FFmpeg.'));
      }
    });
    send('engine', tr('FFmpeg aggiornato · WGC disponibile'));
    return true;
  })();
  updatePromise = task;
  try {
    return await task;
  } finally {
    if (updatePromise === task) updatePromise = null;
  }
}
// The data folder never follows the name of the program: queue, archive and
// engines stay where every version has kept them.
try {
  app.setPath?.('userData', path.join(app.getPath('appData'), 'lore-download'));
} catch {}
app.setAppUserModelId?.('org.lorelive.downloader');
const ownsInstance = app.requestSingleInstanceLock();
if (!ownsInstance) app.quit();
else
  app.whenReady().then(async () => {
    root = app.getPath('userData');
    // For child processes too: the WebView2 viewer reads it.
    process.env.DOWNLORE_LANG = i18n.use(i18n.choose(app.getLocale?.() || 'it', language.read(root)));
    storage.cleanStaleCache(path.join(root, 'clip-preview'), Infinity);
    /* single instance: whatever is left belongs to a session that ended badly */ journal = new rel.JobJournal(root);
    app.on('second-instance', () => {
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.focus();
      }
    });
    const notice = require('./usage-notice');
    try {
      if (!(await notice.ensureUsageNotice({ dialog, root }))) {
        app.quit();
        return;
      }
    } catch (e) {
      dialog.showErrorBox('Downlore', tr('Impossibile mostrare il disclaimer: {0}', e.message));
      app.quit();
      return;
    }
    protocol.handle('downlore', req => {
      const p = previews.get(new URL(req.url).hostname);
      return p ? previewResponse(p, req) : new Response('Not found', { status: 404 });
    });
    bin = path.join(root, 'engines');
    try {
      engines.recover(bin);
    } catch (e) {
      dialog.showErrorBox('Downlore', e.message);
      app.quit();
      return;
    }
    Menu.setApplicationMenu(null);
    win = new BrowserWindow({
      width: 1280,
      height: 850,
      minWidth: 900,
      minHeight: 600,
      show: false,
      ...(app.isPackaged ? {} : { icon: path.join(__dirname, 'build', 'icon.ico') }),
      backgroundColor: '#1d1a24',
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        additionalArguments: ['--downlore-lang=' + i18n.current()],
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false /* the recorder must keep its pace while another window covers Downlore */
      }
    });
    /* The first thing on screen is the interface, not an empty window. */ {
      const reveal = () => {
        if (!win.isDestroyed() && !win.isVisible?.()) win.show?.();
      };
      win.once?.('ready-to-show', reveal);
      setTimeout(reveal, 4000).unref?.();
    }
    win.removeMenu?.();
    win.setMenuBarVisibility?.(false);
    mainHandler('language', (_, wanted) => (wanted === undefined ? language.read(root) : language.write(root, wanted)));
    const appUpdate = require('./app-update').createAppUpdate({
      root,
      version: app.getVersion?.() || '0.0.0',
      fetch: (url, options) => require('electron').net.fetch(url, options),
      open: url => require('electron').shell.openExternal(url)
    });
    mainHandler('appUpdate', (_, action, value) => {
      if (!['info', 'check', 'auto', 'ignore', 'open'].includes(action)) throw Error('Invalid action');
      return appUpdate[action](value === true);
    });
    mainHandler('support', () => require('electron').shell.openExternal('https://ko-fi.com/loreska'));
    ipcMain.handle('disclaimer:show', async e => {
      if (
        e.sender.id !== win.webContents.id ||
        !require('./recorder-main').frameMatches(e.senderFrame, win.webContents.mainFrame)
      )
        throw Error(tr('Richiesta non autorizzata'));
      await notice.reviewUsageNotice(dialog, win);
    });
    win.webContents.on('will-navigate', e => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    viewerController = require('./viewer-controller').createViewer({
      appRoot: __dirname,
      resourcesPath: process.resourcesPath,
      userData: root,
      isPackaged: app.isPackaged,
      report: s => send('viewerStatus', s)
    });
    const rendering = require('./browser-rendering').createRenderingPreference(root);
    const finderCapture = require('./finder-main').installFinder(
      win,
      probeFinder,
      probeFinderPage,
      url => viewerController.launch(url),
      process.platform === 'win32' && process.arch === 'x64' && process.env.DOWNLORE_BROWSER !== 'electron'
        ? renderingMode =>
            require('./native-finder').createNativeFinder({
              win,
              screen,
              renderingMode,
              build: () => viewerController.build(),
              report: s => send('viewerStatus', s)
            })
        : null,
      { rendering, canSwitch: () => recorder.canUpdateEngines() }
    );
    const diag = require('./diagnostics').installDiagnostics({ app, win, ipcMain, shell, root, version: app.getVersion() });
    const recorder = require('./recorder-main').installRecorder({
      win,
      ipcMain,
      desktopCapturer,
      dialog,
      app,
      ffmpeg: () => exe('ffmpeg'),
      diagnostics: diag,
      finderCapture,
      monitorAt: (x, y) => viewerController.monitorAt(x, y),
      screenApi: screen
    });
    ipcMain.handle('recorder:update-ffmpeg', e => {
      if (
        e.sender.id !== win.webContents.id ||
        !require('./recorder-main').frameMatches(e.senderFrame, win.webContents.mainFrame)
      )
        throw Error(tr('Richiesta non autorizzata'));
      return refreshCaptureEngine(recorder.canUpdateEngines);
    });
    let recovering = false;
    installCloseGuard({
      win,
      dialog,
      blocksClose: recorder.blocksClose,
      hasWork,
      drain: drainWork,
      reset: () => {
        shuttingDown = false;
      },
      shouldSkip: () => recovering
    });
    win.webContents.on('render-process-gone', async (_event, details) => {
      if (recovering || details.reason === 'clean-exit' || win.isDestroyed()) return;
      recovering = true;
      diag.log('recovery', { phase: 'begin', reason: details.reason });
      const [stopped] = await Promise.all([drainWork(), recorder.cleanup(true).catch(() => {})]);
      if (win.isDestroyed()) return;
      try {
        const choice = await dialog.showMessageBox(win, {
          type: 'warning',
          title: tr('Downlore — sessione interrotta'),
          message: tr('Il processo dell’interfaccia si è interrotto.'),
          detail: tr(
            'I file completati e i dati di lavoro vengono conservati. {0}Il registro diagnostico è nella cartella dati di Downlore.',
            stopped ? '' : tr('Arresto dei processi non confermato: controlla Gestione attività prima di riprendere.') + ' '
          ),
          buttons: stopped ? [tr('Riavvia Downlore'), tr('Chiudi')] : [tr('Chiudi')],
          defaultId: 0,
          cancelId: stopped ? 1 : 0
        });
        diag.log('recovery', { phase: stopped && choice.response === 0 ? 'restart' : 'close', preserved: true });
        if (stopped && choice.response === 0) app.relaunch();
        viewerController?.close();
        diag.finish();
        app.exit(0);
      } catch {}
    });
    win.loadFile('index.html');
  });
app.on('window-all-closed', () => {
  engineRefresh?.stop();
  viewerController?.close();
  timeline.cancel();
  for (const id of active.keys()) {
    cancelled.add(id);
    cancelProcess(id);
  }
  for (const p of previews.values())
    try {
      fs.unlinkSync(p);
    } catch {}
  app.quit();
});
mainHandler('openFolder', async (_, target, fromFile = false) => {
  if (typeof target !== 'string' || !path.isAbsolute(target)) throw Error(tr('Percorso non valido'));
  const folder = fromFile ? path.dirname(target) : target;
  let stat;
  try {
    stat = fs.statSync(folder);
  } catch {
    throw Error(tr('Cartella non disponibile: {0}', folder));
  }
  if (!stat.isDirectory()) throw Error(tr('Il percorso non è una cartella'));
  const error = await shell.openPath(folder);
  if (error) throw Error(error);
  return folder;
});
mainHandler('folder', async () => (await dialog.showOpenDialog(win, { properties: ['openDirectory'] })).filePaths[0]);
mainHandler('import', async () => {
  let r = await dialog.showOpenDialog(win, { filters: [{ name: tr('Elenchi'), extensions: ['txt', 'csv'] }] });
  return r.canceled ? '' : fs.readFileSync(r.filePaths[0], 'utf8');
});
mainHandler(
  'local',
  async () =>
    (
      await dialog.showOpenDialog(win, {
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: 'Media', extensions: ['mkv', 'mp4', 'mov', 'webm', 'avi', 'wav', 'mp3', 'm4a'] }]
      })
    ).filePaths
);
mainHandler('settings', (_, s) => {
  if (s) {
    rel.writeSettings(root, s);
    return;
  }
  return journal.reconcile(rel.readSettings(root));
});
mainHandler('update', (_, c, f) => update(c, f));
mainHandler('refreshEngine', (_, channel) => {
  if (process.platform !== 'win32' || !['nightly', 'stable'].includes(channel) || !exists(exe('yt-dlp'))) return null;
  engineRefresh ??= require('./engine-refresh').createRefresh({
    bin: () => bin,
    idle: () => !active.size && !downloadsInFlight.size && !updatePromise && !shuttingDown
  });
  return engineRefresh.refresh(channel);
});
mainHandler('rollback', async () => {
  if (active.size || downloadsInFlight.size || updatePromise) throw Error(tr('Motore occupato'));
  let p = exe('yt-dlp');
  if (!exists(p + '.bak')) throw Error(tr('Backup non disponibile'));
  fs.copyFileSync(p + '.bak', p);
  return run(p, ['--version'], 'version', true);
});
mainHandler('cancel', async (_, id) => {
  if (!downloadsInFlight.has(id) && !active.has(id)) return;
  cancelled.add(id);
  return cancelProcess(id);
});
const { valid, entries } = require('./sources');
const common = () => ['--ignore-config', '--encoding', 'utf-8', '--ffmpeg-location', bin, '--js-runtimes', 'deno:' + exe('deno')];
mainHandler('inspect', async (_, url) => {
  await update();
  let out = await run(
    exe('yt-dlp'),
    [...common(), '--flat-playlist', '--dump-single-json', '--skip-download', '--', valid(url)],
    'inspect-' + crypto.randomUUID(),
    true
  );
  let j = JSON.parse(out);
  const items = entries(j, url);
  if (!items.length) throw Error(tr('Nessun elemento con URL utilizzabile'));
  return items;
});
const { resumeWarning } = require('./resume-diagnostics');
const cutting = require('./clip-cut'),
  { createConcat, validate: validateClips } = require('./clip-concat');
const workInFlight = new Set(),
  pausableTransfers = new Set(),
  pauseRequests = new Set();
mainHandler('pauseDownload', async (_, id) => {
  if (typeof id !== 'string' || shuttingDown || !downloadsInFlight.has(id) || !pausableTransfers.has(id) || cancelled.has(id))
    return false;
  // The current transfer ends with its partial files in place. Never suspend
  // an OS process or interrupt conversion/publication.
  pauseRequests.add(id);
  cancelled.add(id);
  await cancelProcess(id);
  return true;
});
function checkCancelled(id) {
  if (cancelled.has(id) || shuttingDown) throw Error('Annullato');
}
async function cutPoint(src, start, origin, id) {
  try {
    return cutting.parseKeyframe(await run(exe('ffprobe'), cutting.probeArguments(src, start, origin), id, true), start, origin);
  } catch (e) {
    checkCancelled(id);
    return null;
  }
}
const concat = createConcat({
  run,
  exe,
  cutting,
  check: checkCancelled,
  phase: (id, pct) => {
    diskTargets.get(id)?.progress?.('conversion', pct);
    send('phase', id, 'conversion', pct);
  },
  requireSpace: folder => storage.requireSpace(folder)
});
async function convert(src, j, r) {
  if (j.preset === 'original' && !j.clip) {
    if (j.local && path.resolve(path.dirname(src)).toLowerCase() === r.dir.toLowerCase())
      return { path: src, operation: 'original', existing: true };
    if (!j.local) return { path: src, base: path.join(r.dir, path.basename(src)), operation: 'original' };
    const temp = path.join(r.stage, 'copy-' + crypto.randomUUID() + path.extname(src));
    try {
      checkCancelled(j.id);
      storage.requireSpace(r.stage, fs.statSync(src).size);
      await fs.promises.copyFile(src, temp, fs.constants.COPYFILE_EXCL);
      checkCancelled(j.id);
      return { path: temp, base: path.join(r.dir, path.basename(src)), operation: 'original' };
    } catch (e) {
      try {
        fs.unlinkSync(temp);
      } catch {}
      throw e;
    }
  }
  const info = JSON.parse(
    await run(exe('ffprobe'), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', src], j.id, true)
  );
  send('phase', j.id, 'conversion', 0);
  const v = info.streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic),
    a = info.streams.filter(s => s.codec_type === 'audio');
  let ext = 'mp4',
    opts = [];
  const h = ['-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p'],
    aac = ['-c:a', 'aac', '-ar', '48000'];
  switch (j.preset) {
    case 'remux':
      opts = ['-c', 'copy'];
      break;
    case 'smart':
      opts = [
        ...(v?.codec_name === 'h264' && v.pix_fmt === 'yuv420p' ? ['-c:v', 'copy'] : h),
        ...(a.every(s => s.codec_name === 'aac') ? ['-c:a', 'copy'] : aac)
      ];
      break;
    case 'mp4':
      opts = [...h, '-fps_mode', 'cfr', ...aac];
      break;
    case 'prores':
    case 'proxy':
      ext = 'mov';
      opts = [
        '-c:v',
        'prores_ks',
        '-profile:v',
        j.preset === 'proxy' ? '0' : '2',
        '-pix_fmt',
        'yuv422p10le',
        '-c:a',
        'pcm_s16le',
        '-ar',
        '48000'
      ];
      break;
    case 'dnx':
      ext = 'mov';
      opts = ['-c:v', 'dnxhd', '-profile:v', 'dnxhr_hq', '-pix_fmt', 'yuv422p', '-c:a', 'pcm_s16le', '-ar', '48000'];
      break;
    case 'wav':
      ext = 'wav';
      opts = ['-vn', '-c:a', 'pcm_s16le', '-ar', '48000'];
      break;
    case 'mp3':
      ext = 'mp3';
      opts = ['-vn', '-c:a', 'libmp3lame', '-q:a', '2'];
      break;
    default:
      throw Error(tr('Preset non valido'));
  }
  let cut = null,
    keyframe = null;
  if (j.clip) {
    if (
      !Number.isFinite(j.clip.start) ||
      !Number.isFinite(j.clip.end) ||
      j.clip.start < 0 ||
      j.clip.end <= j.clip.start ||
      j.clip.end > Number(info.format.duration) + 0.1
    )
      throw Error(tr('Intervallo non valido'));
    if (j.preset === 'smart') opts = [...h, ...aac];
    if (j.preset === 'remux' && v) keyframe = await cutPoint(src, j.clip.start, Number(info.format?.start_time) || 0, j.id);
    cut = cutting.arguments(j.clip, j.preset === 'remux', keyframe, ['wav', 'mp3'].includes(j.preset) ? null : v);
  }
  const audioOnly = ['wav', 'mp3'].includes(j.preset);
  if (!audioOnly && !v) throw Error(tr('Nessun video'));
  if (audioOnly && !a.length) throw Error(tr('Nessuna traccia audio'));
  const label =
    j.clip || j.remoteClip
      ? String(j.title || 'clip')
          .replace(/[<>:\x22/\\|?*\x00-\x1f]/g, '_')
          .slice(0, 70) + '_'
      : '';
  const base = path.join(r.dir, path.parse(src).name + '_' + label + j.preset + '.' + ext);
  const temp = path.join(r.stage, 'conversion-' + crypto.randomUUID() + '.partial.' + ext);
  if (v && !audioOnly && opts.some((x, i) => x === '-c:v' && opts[i + 1] !== 'copy')) opts.push(...cutting.rateOptions(v));
  const codecs = opts.flatMap((x, i) => (['-c', '-c:v', '-c:a'].includes(x) ? [opts[i + 1]] : []));
  const operation = codecs.length && codecs.every(c => c === 'copy') ? 'remux' : 'transcode';
  try {
    await run(
      exe('ffmpeg'),
      [
        '-nostdin',
        '-nostats',
        '-progress',
        'pipe:1',
        '-n',
        ...(cut ? cut.before : []),
        '-i',
        src,
        ...(cut ? cut.after : []),
        ...(audioOnly ? ['-map', '0:a:0'] : ['-map', '0:' + v.index, '-map', '0:a?']),
        ...opts,
        ...(ext === 'mp4' ? ['-movflags', '+faststart'] : []),
        temp
      ],
      j.id,
      false,
      cut ? cut.length : Number(info.format?.duration)
    );
    checkCancelled(j.id);
    return { path: temp, base, operation, keyframe };
  } catch (e) {
    try {
      fs.unlinkSync(temp);
    } catch {}
    throw e;
  }
}
async function inspectOutput(converted, j, attempts) {
  const dest = converted.path,
    details = {
      outputBytes: null,
      outputDuration: null,
      width: null,
      height: null,
      videoCodec: null,
      audioCodec: null,
      container: path.extname(dest).slice(1).toUpperCase()
    };
  // The conversion temp has the same extension as its final destination.
  const stat = fs.statSync(dest);
  if (!stat.isFile() || stat.size <= 0) throw Error(tr('Output vuoto'));
  details.outputBytes = stat.size;
  let warning = '';
  try {
    const info = JSON.parse(
      await run(exe('ffprobe'), ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', dest], j.id, true)
    );
    const v = info.streams?.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic),
      a = info.streams?.find(s => s.codec_type === 'audio');
    if (!v && !a) throw Error(tr('Nessuna traccia audio/video nel file finale'));
    if (v) {
      details.width = Number(v.width) || null;
      details.height = Number(v.height) || null;
      details.videoCodec = v.codec_name || null;
    }
    if (a) details.audioCodec = a.codec_name || null;
    const lag = v && a ? Number(a.start_time) - Number(v.start_time) : 0;
    if ((j.clip || j.clips) && Math.abs(lag) > 0.15)
      warning = rel.warn(
        warning,
        tr('Nel file audio e video iniziano a {0} s di distanza: verifica la sincronizzazione.', Math.abs(lag).toFixed(2))
      );
    const duration = Number(info.format?.duration);
    if (Number.isFinite(duration) && duration >= 0) details.outputDuration = duration;
  } catch (e) {
    checkCancelled(j.id);
    if (converted.operation !== 'original') throw Error(tr('Output non verificabile: {0}', e.message));
    warning = tr('Metadati finali non disponibili.');
  }
  if (j.expectedHeight && details.height && details.height < j.expectedHeight)
    warning = rel.warn(
      warning,
      tr('Risoluzione ottenuta {0}p, inferiore alla sorgente attesa {1}p.', details.height, j.expectedHeight)
    );
  if (j.clips)
    details.cut = cutting.assessAll({
      clips: j.clips,
      preset: j.preset,
      outputDuration: details.outputDuration,
      early: converted.early,
      origin: j.local ? 'local' : j.fullDelivered ? 'full' : 'remote'
    });
  if (j.clip)
    details.cut = cutting.assess({
      clip: j.clip,
      preset: j.preset,
      outputDuration: details.outputDuration,
      keyframe: converted.keyframe,
      local: !!j.local,
      full: !!j.fullDelivered
    });
  return {
    ...details,
    operation: converted.operation,
    attempts,
    warning,
    remoteCut: !j.local && !j.fullDelivered && !!(j.clip || j.clips || j.from || j.to)
  };
}
async function finishAux(r, j, result) {
  const warnings = [];
  const acquired = r.acquired;
  // Once the journal records the published output, auxiliary actions must
  // never change a completed result into a failed transfer.
  let association = result.path;
  try {
    if (!rel.same(rel.identity(result.path), r.finalIdentity))
      throw Error(tr('File finale non più verificabile; originali conservati'));
    if (acquired) {
      const src = acquired.src;
      if (src !== r.output && !j.remove) {
        association = await rel.publishAux(r, src, path.join(r.dir, path.basename(src)), acquired.id);
        if (fs.existsSync(src) && !rel.removeOwned(r, src, acquired.id))
          warnings.push(tr('Originale conservato anche nella cartella di lavoro.'));
      } else if (src !== r.output && !rel.removeOwned(r, src, acquired.id))
        warnings.push(tr('Originale non eliminato: identità non confermata.'));
      if (j.subs) {
        const stem = path.parse(src).name,
          destStem = path.parse(association).name;
        for (const n of fs.readdirSync(rel.ownStage(r))) {
          if (!n.startsWith(stem + '.') || !n.toLowerCase().endsWith('.srt')) continue;
          const p = path.join(r.stage, n);
          try {
            const id = rel.ownedFile(r, p);
            await rel.publishAux(r, p, path.join(r.dir, destStem + n.slice(stem.length)), id);
            if (fs.existsSync(p) && !rel.removeOwned(r, p, id))
              warnings.push(tr('Sottotitolo conservato anche nella cartella di lavoro.'));
          } catch {
            warnings.push(tr('Sottotitoli non pubblicati; conservati nella cartella di lavoro.'));
          }
        }
      }
    }
    if (
      r.output &&
      fs.existsSync(r.output) &&
      (!rel.same(rel.identity(result.path), r.finalIdentity) || !rel.removeOwned(r, r.output, r.outputIdentity))
    )
      warnings.push(tr('Copia temporanea conservata.'));
  } catch (e) {
    warnings.push(tr('File finale salvato; file ausiliari conservati: {0}', e.message));
  }
  try {
    fs.rmdirSync(r.stage);
  } catch (e) {
    if (e.code !== 'ENOENT') warnings.push(tr('File residui nella cartella di lavoro: {0}', r.stage));
  }
  if (r.previous) warnings.push(tr('File di un tentativo precedente conservati in: {0}', r.previous));
  try {
    const csv = path.join(r.dir, 'fonti.csv');
    if (!exists(csv)) fs.writeFileSync(csv, '\ufeffURL;Titolo;File;Data\n');
    fs.appendFileSync(
      csv,
      [j.url || j.local, j.title || path.basename(result.path), path.basename(result.path), new Date().toISOString()]
        .map(publicReport.csvCell)
        .join(';') + '\n'
    );
  } catch {
    warnings.push(tr('File salvato; aggiornamento del registro fonti.csv non riuscito.'));
  }
  try {
    return journal.completeAux(r, warnings.join(' '));
  } catch {
    return {
      ...result,
      warning: rel.warn(
        result.warning,
        tr('Output salvato; aggiornamento finale del registro non riuscito. {0}', warnings.join(' '))
      )
    };
  }
}
mainHandler('download', async (_, j) => {
  if (shuttingDown) throw interruption(tr('Chiusura in corso. Lavoro non avviato.'));
  if (!j || typeof j.id !== 'string' || !rel.isUUID(j.workId) || !PRESETS.includes(j.preset) || !QUALITIES.includes(j.quality))
    throw Error(tr('Impostazioni download non valide'));
  if (downloadsInFlight.has(j.id) || workInFlight.has(j.workId)) throw Error(tr('Elaborazione già in corso.'));
  downloadsInFlight.add(j.id);
  workInFlight.add(j.workId);
  let attempts = 1,
    r;
  try {
    if (!path.isAbsolute(j.dir) || !fs.statSync(j.dir).isDirectory()) throw Error(tr('Cartella non valida'));
    if (j.local) {
      if (!path.isAbsolute(j.local) || !exists(j.local)) throw Error(tr('File locale non trovato'));
      if ((j.clip || j.clips) && j.preset === 'original') throw Error(tr('Per un estratto scegli un formato di esportazione.'));
    } else valid(j.url);
    if (j.clips) {
      validateClips(j.clips);
      if (j.clip || j.preset === 'original') throw Error(tr('Per un file unico scegli un formato di esportazione.'));
    }
    checkCancelled(j.id);
    const started = await journal.start(j.workId, j.dir, rel.fingerprint(j));
    r = started.r;
    if (started.result) return started.result;
    if (r.resumeWarning) send('downloadAttempt', j.id, { resumeWarning: r.resumeWarning });
    let lastCheckpoint = 0;
    const checkpoint = (phase, pct) => {
      try {
        const now = Date.now(),
          persist = r.progress?.phase !== phase || now - lastCheckpoint >= 2000;
        journal.checkpoint(r, phase, pct, { persist });
        if (persist) lastCheckpoint = now;
      } catch {
        /* Progress is advisory; the durable publication journal remains authoritative. */
      }
    };
    diskTargets.set(j.id, { folder: r.stage, progress: checkpoint });
    storage.requireSpace(r.stage);
    checkCancelled(j.id);
    if (r.state === 'publish') {
      const result = await journal.publish(r);
      if (j.clips) concat.clean(rel.ownStage(r));
      return await finishAux(r, j, result);
    }
    await update();
    checkCancelled(j.id);
    send('phase', j.id, j.local ? 'conversion' : 'connecting', 0);
    let src = j.local,
      remoteParts = null;
    if (!src) {
      const existing = journal.source(r);
      if (existing) {
        src = existing.src;
        attempts = existing.attempts;
      } else {
        const url = valid(j.url);
        const filename = '%(title).120B [%(extractor_key)s-%(id)s] [%(height)sp].%(ext)s';
        // One transfer; an interval list repeats it with its own names.
        const transfer = async (output, section, scale = x => x) => {
          let src;
          const args = [
            ...common(),
            '--no-playlist',
            '--newline',
            '--no-overwrites',
            '--continue',
            '--socket-timeout',
            '15',
            '--retries',
            '1',
            '--fragment-retries',
            '2',
            ...downloadFormat(j.quality),
            '--merge-output-format',
            'mkv',
            '-P',
            rel.ownStage(r),
            '-o',
            output,
            '--print',
            'after_move:LORE_FILE:%(filepath)j',
            '--no-simulate',
            '--progress',
            ...section
          ];
          if (j.subs && !j.clips) args.push('--write-subs', '--write-auto-subs', '--sub-langs', 'it,en', '--convert-subs', 'srt');
          pausableTransfers.add(j.id);
          let acquired;
          try {
            acquired = await withRetry(
              async attempt => {
                attempts = attempt;
                send('downloadAttempt', j.id, { attempt });
                send('phase', j.id, 'connecting', 0);
                // Keep the last known transfer progress until this attempt reports
                // actual progress. An initial zero on a resumed attempt is not evidence
                // of a new download; once data advances, the engine is authoritative.
                let observed = false,
                  restartReported = false;
                const previous = r.progress?.phase === 'download' ? r.progress.pct : 0;
                return run(exe('yt-dlp'), [...args, '--', url], j.id, false, 0, line => {
                  const warning = resumeWarning(line);
                  if (warning) {
                    restartReported = true;
                    if (r.resumeWarning !== warning) {
                      r.resumeWarning = warning;
                      try {
                        journal.save(r);
                      } catch {}
                      send('downloadAttempt', j.id, { resumeWarning: warning });
                    }
                    return;
                  }
                  const m = line.match(/\[download\]\s+(\d+(?:\.\d+)?)%/);
                  if (!m) return;
                  const raw = Number(m[1]);
                  if (
                    !Number.isFinite(raw) ||
                    raw < 0 ||
                    raw > 100 ||
                    (!observed && !restartReported && previous > 0 && raw === 0)
                  )
                    return;
                  const pct = scale(raw);
                  observed = true;
                  checkpoint('download', pct);
                  send('phase', j.id, 'download', pct);
                });
              },
              {
                retries: j.retries,
                probe: networkProbe,
                networkWaitMs: networkWaitMs(j.networkWait),
                cancelled: () => cancelled.has(j.id) || shuttingDown,
                onRetry: info => send('downloadAttempt', j.id, info)
              }
            );
          } catch (e) {
            // The interval alone cannot be transferred. The full video may be much
            // larger: report its size and let the person decide.
            if (!(j.clip || j.clips) || cancelled.has(j.id) || shuttingDown || !cutting.sectionFailure(e)) throw e;
            await needFull();
          }
          pausableTransfers.delete(j.id);
          checkCancelled(j.id);
          for (const l of acquired.value.split(/\r?\n/).reverse()) {
            if (l.startsWith('LORE_FILE:')) {
              try {
                src = JSON.parse(l.slice(10));
              } catch {}
              if (src) break;
            }
          }
          if (!src) throw Error(tr('Percorso finale non individuato: {0}', acquired.value.slice(-1000)));
          return src;
        };
        const needFull = async () => {
          pausableTransfers.delete(j.id);
          let bytes = null;
          try {
            const line = (
              await run(
                exe('yt-dlp'),
                [
                  ...common(),
                  '--no-playlist',
                  '--socket-timeout',
                  '15',
                  ...downloadFormat(j.quality),
                  '--simulate',
                  '--print',
                  'LORE_SIZE:%(filesize,filesize_approx)s',
                  '--',
                  url
                ],
                j.id,
                true
              )
            ).match(/LORE_SIZE:(\d+)/);
            bytes = line ? Number(line[1]) : null;
          } catch {
            checkCancelled(j.id);
          }
          throw Error(cutting.FULL_NEEDED + JSON.stringify({ bytes }));
        };
        const seconds = c => [
          '--download-sections',
          cutting.section(c),
          ...(j.preset === 'remux' ? [] : ['--force-keyframes-at-cuts'])
        ];
        if (j.clips) {
          // Completed intervals keep a final name and are not transferred again.
          const stage = rel.ownStage(r),
            n = j.clips.length;
          remoteParts = [];
          for (let i = 0; i < n; i++) {
            checkCancelled(j.id);
            const c = j.clips[i],
              key = 'got-' + String(i + 1).padStart(3, '0'),
              done = fs.readdirSync(stage).find(f => f.startsWith(key + '.'));
            if (done) {
              remoteParts.push(path.join(stage, done));
              continue;
            }
            let got, duration;
            // An engine can skip what the site did not deliver and still report
            // success: a part must be as long as asked. Once more, then the person
            // decides about the full video.
            for (let again = 0; ; again++) {
              got = await transfer(
                'take-' + String(i + 1).padStart(3, '0') + '.%(ext)s',
                seconds(c),
                pct => ((i + pct / 100) / n) * 100
              );
              rel.ownedFile(r, got);
              duration = parseFloat(
                await run(exe('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', got], j.id, true)
              );
              if (!cutting.isShort(duration, c, j.sourceDuration)) break;
              send(
                'log',
                j.id,
                '\n' +
                  tr(
                    'Downlore: intervallo {0} di {1} incompleto, {2} s invece di {3} s.',
                    i + 1,
                    n,
                    Number.isFinite(duration) ? duration.toFixed(2) : '?',
                    (c.end - c.start).toFixed(2)
                  ) +
                  '\n'
              );
              fs.unlinkSync(got);
              if (again) await needFull();
            }
            if (cutting.isFull(duration, c, j.sourceDuration)) {
              src = got;
              remoteParts = null;
              break;
            }
            send(
              'log',
              j.id,
              '\n' + tr('Downlore: intervallo {0} di {1} ricevuto, {2} s.', i + 1, n, duration.toFixed(2)) + '\n'
            );
            const kept = path.join(stage, key + path.extname(got));
            fs.renameSync(got, kept);
            remoteParts.push(kept);
          }
        } else {
          let output = filename,
            section = [];
          if (j.clip) {
            const { start, end } = j.clip;
            if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end <= start)
              throw Error(tr('Intervallo non valido'));
            section = ['--download-sections', cutting.section(j.clip)];
            output = '%(title).85B [%(extractor_key)s-%(id)s] [%(section_start)s-%(section_end)s] [%(height)sp].%(ext)s';
            if (j.preset !== 'remux') section.push('--force-keyframes-at-cuts');
          } else if (j.from || j.to) {
            for (const t of [j.from, j.to]) if (t && !/^\d{1,3}:\d{2}:\d{2}(\.\d+)?$/.test(t)) throw Error('Timecode HH:MM:SS');
            section = ['--download-sections', '*' + (j.from || '00:00:00') + '-' + (j.to || 'inf')];
            output = '%(title).100B [%(extractor_key)s-%(id)s] %(section_start)s-%(section_end)s [%(height)sp].%(ext)s';
          }
          src = await transfer(output, section);
        }
        // Reject unexpected paths rather than ever opening/deleting an existing
        // file outside the private job directory.
        if (src) journal.acquire(r, src, attempts);
      }
    }
    checkCancelled(j.id);
    checkpoint('conversion', 0);
    send('phase', j.id, 'conversion', 0);
    // Some sites ignore the requested interval and send everything. Then the
    // extract is taken here, from times that are valid only for a full file.
    if (!j.local && j.clips && src) j = { ...j, fullDelivered: true };
    if (!j.local && j.clip && Number.isFinite(j.sourceDuration)) {
      let duration = NaN;
      try {
        duration = parseFloat(
          await run(exe('ffprobe'), ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', src], j.id, true)
        );
      } catch {
        checkCancelled(j.id);
      }
      if (cutting.isFull(duration, j.clip, j.sourceDuration)) j = { ...j, fullDelivered: true };
    }
    const converted = j.clips
      ? await concat.build(
          j,
          r,
          j.clips.map((_, i) => (src ? { file: src, whole: true } : { file: remoteParts[i], whole: false })),
          { keyframe: cutPoint }
        )
      : await convert(src, j.local || j.fullDelivered ? j : { ...j, remoteClip: j.clip, clip: undefined }, r);
    const details = {
      ...(await inspectOutput(converted, j, attempts)),
      effectiveDir: r.dir,
      resumeWarning: r.resumeWarning || ''
    };
    checkCancelled(j.id);
    const result = converted.existing
      ? journal.existingLocal(r, converted.path, details)
      : await journal.ready(r, converted.path, converted.base, details);
    if (j.clips) concat.clean(rel.ownStage(r));
    return await finishAux(r, j, result);
  } catch (e) {
    // If the finalization did not commit, leave all acquired data and the
    // journal intact for retry/recovery. Never delete an external source.
    const interrupted =
      /^DOWNLORE_INTERRUPTED:/i.test(e.message) ||
      ((cancelled.has(j.id) || shuttingDown) && /^Annullato(?:[;.]|$)/i.test(e.message));
    if (interrupted) {
      if (pauseRequests.has(j.id) && !unconfirmed.has(j.id) && r?.state === 'working') {
        const reason = tr('Download in pausa. Dati di lavoro conservati.');
        // Commit the paused state only after the subprocess has exited (or the
        // retry wait has been cancelled). A failed journal write is not a pause.
        let saved = false;
        try {
          journal.interrupt(r, reason, { paused: true });
          saved = true;
        } catch {}
        if (saved) throw Error('DOWNLORE_PAUSED: ' + reason);
      }
      const reason = e.message
        .replace(/^DOWNLORE_INTERRUPTED:\s*/i, '')
        .replace(
          /^Annullato(?:; arresto di tutti i processi secondari non confermato)?$/i,
          unconfirmed.has(j.id)
            ? tr('Arresto non confermato. Dati di lavoro conservati; la ripresa può richiedere un nuovo trasferimento.')
            : tr('Elaborazione interrotta. Puoi provare a riprenderla.')
        );
      try {
        journal.interrupt(r, reason);
      } catch {}
      throw interruption(reason);
    }
    if (String(e.message).startsWith(cutting.FULL_NEEDED)) throw e;
    if (r && r.stage && !shuttingDown) throw Error(tr('{0} — File di lavoro: {1}', e.message, r.stage));
    throw e;
  } finally {
    try {
      journal.settle(r, !unconfirmed.has(j.id));
    } catch {}
    unconfirmed.delete(j.id);
    diskTargets.delete(j.id);
    cancelled.delete(j.id);
    pauseRequests.delete(j.id);
    pausableTransfers.delete(j.id);
    downloadsInFlight.delete(j.id);
    workInFlight.delete(j.workId);
  }
});

const previewProgress = (token, phase, percent = null, eta = null, detail = '') =>
  send('previewProgress', { token, phase, percent, eta, detail });
const timeline = require('./timeline-analysis').createTimelineAnalysis({
  ffmpeg: () => exe('ffmpeg'),
  ffprobe: () => exe('ffprobe'),
  resolve: id => (shuttingDown ? null : previews.get(id))
});
mainHandler('timelineThumb', (_, url, time) => timeline.thumbnail(url, time));
mainHandler('timelineWaveform', (_, url, duration) => timeline.waveform(url, duration));
// Read-only and local: where a fast cut would really begin.
mainHandler('cutPoint', async (_, src, start) => {
  if (typeof src !== 'string' || !path.isAbsolute(src) || !exists(src) || !Number.isFinite(start) || start < 0)
    throw Error(tr('Punto di taglio non valido.'));
  const origin =
    parseFloat(
      String(await boundedMedia(exe('ffprobe'), ['-v', 'error', '-show_entries', 'format=start_time', '-of', 'csv=p=0', src]))
    ) || 0;
  return cutting.parseKeyframe(await boundedMedia(exe('ffprobe'), cutting.probeArguments(src, start, origin)), start, origin);
});
mainHandler('timelineCancel', () => timeline.cancel());
const previewService = require('./preview-service').createPreviewService({
  run,
  exe,
  update,
  cancelled,
  cancelProcess,
  diskTargets,
  storage,
  previews,
  cacheRoot: () => path.join(root, 'clip-preview'),
  progress: previewProgress,
  common,
  valid,
  media: { availableHeights, previewFormat, previewSourceHint, previewError, parsePreviewDownloadLine, previewConversionProgress }
});
mainHandler('clipPreview', (_, src, token) => previewService.local(token, src));
mainHandler('onlinePreview', (_, input, temporary, hint, token) => previewService.online(token, input, temporary === true, hint));
mainHandler('previewCancel', (_, token) => previewService.cancel(token));
mainHandler('previewCacheInfo', () => previewService.info());
mainHandler('previewCacheClear', (_, keep) => previewService.clear(keep));
