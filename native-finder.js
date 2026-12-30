'use strict';
const { tr } = require('./i18n');
const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const readline = require('node:readline');
const { randomUUID } = require('node:crypto');
const { valid } = require('./sources');
const { validateMode } = require('./browser-rendering');
function createNativeFinder({
  win,
  screen,
  build,
  report = () => {},
  spawnProcess = spawn,
  renderingMode = 'auto',
  restartTimeout = 15000
}) {
  validateMode(renderingMode);
  let child = null,
    starting = null,
    ready = false,
    dead = false,
    visible = false,
    rect = null,
    kind = 'finder',
    nav = null,
    back = false,
    forward = false,
    location = '',
    protectedPage = false,
    muted = false,
    capture = false,
    docked = false,
    lastGeometry = '',
    lastMute = null;
  let settleReady = null,
    clearWait = null,
    restartWait = null,
    runtime = '',
    confirmedMode = null;
  const pending = new Map(),
    wc = new EventEmitter();
  const write = o => {
    if (ready && !dead && (!restartWait || o.action === 'restart') && child?.stdin?.writable) {
      child.stdin.write(JSON.stringify(o) + '\n');
      return true;
    }
    return false;
  };
  const safeUrl = u => {
    try {
      return valid(u);
    } catch {
      return '';
    }
  };
  function geometry() {
    if (dead || win.isDestroyed()) return;
    const content = win.getContentBounds(),
      { width: parentWidth, height: parentHeight } = content;
    // The renderer origin may differ from the native HWND client origin (menus,
    // DPI scaling). Convert the exact renderer rectangle to physical screen
    // coordinates; the native host maps those corners to its parent client.
    let screenRect;
    if (rect && screen?.dipToScreenRect && Number.isFinite(content.x) && Number.isFinite(content.y)) {
      try {
        const r = screen.dipToScreenRect(win, {
          x: content.x + rect.x,
          y: content.y + rect.y,
          width: rect.width,
          height: rect.height
        });
        if ([r.x, r.y, r.width, r.height].every(Number.isFinite) && r.width > 0 && r.height > 0)
          screenRect = { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) };
      } catch {}
    }
    if (capture) return;
    const b = {
        action: 'bounds',
        visible: visible && !!rect && !win.isMinimized(),
        ...(rect || { x: 0, y: 0, width: 1, height: 1 }),
        parentWidth,
        parentHeight,
        kind,
        ...(screenRect ? { screenRect } : {})
      },
      key = JSON.stringify(b);
    if (key !== lastGeometry && write(b)) lastGeometry = key;
    const m = muted || !visible || win.isMinimized();
    if (m !== lastMute && write({ action: 'mute', muted: m })) lastMute = m;
  }
  function fail(message, quiet = false, kill = true) {
    if (dead) return;
    dead = true;
    ready = false;
    settleReady?.(Error(message));
    settleReady = null;
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      p.reject(Error(message));
    }
    pending.clear();
    if (clearWait) {
      clearTimeout(clearWait.timer);
      clearWait.reject(Error(message));
      clearWait = null;
    }
    try {
      child?.stdin?.end();
    } catch {}
    if (kill)
      try {
        child?.kill();
      } catch {}
    win.removeListener('minimize', refresh);
    win.removeListener('restore', refresh);
    win.removeListener('resize', refresh);
    win.removeListener('move', refresh);
    if (!quiet) {
      report(message);
      wc.emit('render-process-gone', {}, { reason: message });
    }
  }
  function receive(m) {
    if (dead || !m || typeof m !== 'object') return;
    if (m.type === 'ready') {
      if (ready) return;
      if ((m.renderingMode ?? 'auto') !== renderingMode) {
        fail(tr('Componente WebView2 non aggiornato o modalità non confermata.'));
        return;
      }
      confirmedMode = renderingMode;
      runtime = String(m.runtime || '').slice(0, 100);
      ready = true;
      docked = !!m.docked;
      settleReady?.();
      settleReady = null;
      geometry();
      report(
        m.docked ? tr('Browser integrato WebView2 pronto') : tr('WebView2 pronto · finestra affiancata (aggancio non riuscito)')
      );
      return;
    }
    if (m.type === 'restartClosed') {
      if (restartWait) restartWait.released = m.released === true;
      return;
    }
    if (m.type === 'fatal') {
      fail(String(m.message || tr('Errore WebView2')));
      return;
    }
    if (!ready) return;
    if (m.type === 'error') {
      report(String(m.message || tr('Errore WebView2')));
      return;
    }
    if (m.type === 'pageFocus') {
      wc.emit('finder-page-focus');
      return;
    }
    if (m.type === 'cleared') {
      if (clearWait) {
        clearTimeout(clearWait.timer);
        clearWait.resolve();
        clearWait = null;
      }
      return;
    }
    if (m.type === 'captureInvalid') {
      wc.emit('finder-capture-invalid', ['protected', 'navigation', 'browser-error'].includes(m.reason) ? m.reason : 'source');
      return;
    }
    if (m.type === 'result') {
      const p = pending.get(m.id);
      if (p) {
        clearTimeout(p.timer);
        pending.delete(m.id);
        p.resolve(m.value);
      }
      return;
    }
    if (m.type === 'navStart') {
      if (!Number.isSafeInteger(m.navigation) || m.navigation < 0 || (nav !== null && m.navigation < nav)) return;
      const url = safeUrl(m.url);
      if (nav !== m.navigation) {
        nav = m.navigation;
        protectedPage = false;
        back = false;
        forward = false;
        location = url;
        wc.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, url });
        wc.emit('did-start-loading');
      } else location = url;
      return;
    }
    if (m.navigation !== nav) return;
    if (m.type === 'protected' || (m.type === 'state' && m.protectedPage)) {
      if (!protectedPage) {
        protectedPage = true;
        wc.emit('finder-protected');
      }
    }
    if (m.type === 'media' && !protectedPage && safeUrl(m.url)) wc.emit('finder-media', m);
    if (m.type === 'navComplete') {
      location = safeUrl(m.url);
      wc.emit('did-navigate', {}, location);
      wc.emit('did-stop-loading');
      if (!m.success)
        wc.emit(
          'did-fail-load',
          {},
          String(m.error) === 'OperationCanceled' ? -3 : -1,
          String(m.error || tr('Errore WebView2')),
          location,
          true
        );
    }
    if (m.type === 'state') {
      back = Boolean(m.back);
      forward = Boolean(m.forward);
      const url = safeUrl(m.url);
      if (url !== location) {
        location = url;
        wc.emit('did-navigate-in-page', {}, url, true);
      }
      wc.emit('page-title-updated', {}, String(m.title || '').slice(0, 300));
    }
  }
  async function start() {
    if (dead) throw Error(tr('Browser chiuso. Ricarica la pagina.'));
    if (ready) return;
    if (starting) return starting;
    starting = (async () => {
      const exe = await build();
      if (dead) throw Error(tr('Browser chiuso'));
      const handle = win.getNativeWindowHandle();
      const hwnd = handle.length >= 8 ? handle.readBigUInt64LE(0) : BigInt(handle.readUInt32LE(0));
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => fail(tr('WebView2 non ha risposto. Verifica il runtime Edge WebView2.')), 45000);
        settleReady = e => {
          clearTimeout(timer);
          e ? reject(e) : resolve();
        };
        try {
          child = spawnProcess(
            exe,
            ['--finder', hwnd.toString(), ...(renderingMode === 'software' ? ['--rendering-software'] : [])],
            { windowsHide: false, stdio: ['pipe', 'pipe', 'pipe'] }
          );
        } catch (e) {
          fail(e.message);
          return;
        }
        child.stdin.on('error', () => fail(tr('Connessione al browser interrotta.')));
        child.on('error', e => fail(tr('Avvio WebView2: {0}', e.message)));
        child.on('exit', () => {
          if (!restartWait) fail(tr('Browser WebView2 chiuso. Ricarica la pagina.'));
        });
        child.on('close', () => {
          if (restartWait) {
            const p = restartWait;
            restartWait = null;
            clearTimeout(p.timer);
            fail(tr('Browser chiuso'), true, false);
            p.released
              ? p.resolve()
              : p.reject(Error(tr('Il profilo WebView2 è ancora in uso. Chiudi le altre finestre Downlore e riprova.')));
          }
        });
        child.stderr?.resume();
        const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
        lines.on('line', line => {
          if (line.length > 65536) return;
          try {
            receive(JSON.parse(line));
          } catch {}
        });
      });
    })()
      .catch(e => {
        fail(e.message);
        throw e;
      })
      .finally(() => {
        starting = null;
      });
    return starting;
  }
  wc.id = -7;
  wc.isDestroyed = () => dead;
  wc.navigationHistory = {
    canGoBack: () => back,
    canGoForward: () => forward,
    goBack: () => write({ action: 'back' }),
    goForward: () => write({ action: 'forward' })
  };
  wc.loadURL = async u => {
    const url = valid(u);
    await start();
    if (!write({ action: 'navigate', url })) throw Error(tr('Browser non disponibile'));
  };
  wc.reload = () => write({ action: 'reload' });
  wc.stop = () => write({ action: 'stop' });
  wc.setWindowOpenHandler = () => {};
  wc.setAudioMuted = v => {
    muted = !!v;
    geometry();
  };
  wc.executeJavaScript = script => {
    if (!ready || dead || protectedPage) return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      const id = randomUUID(),
        timer = setTimeout(() => {
          pending.delete(id);
          reject(Error(tr('Timeout browser')));
        }, 4500);
      pending.set(id, { resolve, reject, timer });
      if (!write({ action: 'script', id, script })) {
        clearTimeout(timer);
        pending.delete(id);
        reject(Error(tr('Browser non disponibile')));
      }
    });
  };
  async function captureCommand(action) {
    if (!ready || dead) throw Error(tr('Browser integrato non disponibile.'));
    return new Promise((resolve, reject) => {
      const id = randomUUID(),
        timer = setTimeout(() => {
          pending.delete(id);
          reject(Error(tr('Timeout finestra di riproduzione')));
        }, 5000);
      pending.set(id, { resolve, reject, timer });
      if (!write({ action, id })) {
        clearTimeout(timer);
        pending.delete(id);
        reject(Error(tr('Browser non disponibile')));
      }
    });
  }
  async function shutdownForRestart() {
    if (restartWait) throw Error(tr('Riavvio già in corso.'));
    if (starting) await starting;
    if (dead) return;
    if (!child) {
      fail(tr('Browser chiuso'), true, false);
      return;
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        restartWait = null;
        fail(tr('Timeout chiusura WebView2'), true);
        reject(Error(tr('WebView2 non ha rilasciato il profilo. Riprova dopo aver chiuso le altre finestre Downlore.')));
      }, restartTimeout);
      restartWait = { timer, resolve, reject, released: false };
      if (!write({ action: 'restart' })) {
        clearTimeout(timer);
        restartWait = null;
        fail(tr('Browser chiuso'), true);
        reject(Error(tr('Impossibile chiudere il browser per il riavvio.')));
      }
    });
  }
  // Crossing to a monitor with another scale, the last move can arrive before
  // Windows has settled the new DPI: measure once more shortly after.
  let settle = null;
  const refresh = () => {
    if (dead || win.isDestroyed()) return;
    geometry();
    clearTimeout(settle);
    settle = setTimeout(() => {
      if (!dead && !win.isDestroyed()) geometry();
    }, 250);
    settle.unref?.();
  };
  win.on('minimize', refresh);
  win.on('restore', refresh);
  win.on('resize', refresh);
  win.on('move', refresh);
  wc.close = () => {
    if (dead) return;
    write({ action: 'close' });
    fail(tr('Browser chiuso'));
    win.removeListener('minimize', refresh);
    win.removeListener('restore', refresh);
    win.removeListener('resize', refresh);
  };
  return {
    native: true,
    isDocked: () => docked,
    webContents: wc,
    shutdownForRestart,
    renderingStatus: () => ({ confirmedMode: ready && !dead ? confirmedMode : null, runtime: ready && !dead ? runtime : '' }),
    async addressEditing(editing) {
      if (!ready || dead) return;
      await captureCommand(editing ? 'addressFocus' : 'addressRelease');
    },
    async prepareRecorder() {
      if (!ready || dead) throw Error(tr('Browser integrato non disponibile.'));
      if (!(await captureCommand('recorderReady'))) throw Error(tr('Browser non interattivo. Riprova.'));
    },
    async focusBrowser() {
      if (!ready || dead) return false;
      return (await captureCommand('browserFocus')) === true;
    },
    async openCapture() {
      if (capture || protectedPage) throw Error(tr('Browser non disponibile per la cattura.'));
      capture = true;
      try {
        const r = await captureCommand('captureOpen');
        if (!r?.hwnd) throw Error(tr('Impossibile aprire la finestra di riproduzione.'));
        return String(r.hwnd);
      } catch (e) {
        try {
          await captureCommand('captureClose');
        } catch {
          fail(tr('Ripristino del browser non riuscito. Ricarica la pagina.'));
        }
        capture = false;
        lastGeometry = '';
        lastMute = null;
        geometry();
        throw e;
      }
    },
    async closeCapture() {
      if (!capture) return;
      try {
        await captureCommand('captureClose');
      } catch (e) {
        fail(tr('Ripristino del browser non riuscito. Ricarica la pagina.'));
        throw e;
      } finally {
        capture = false;
        geometry();
      }
    },
    abortCapture() {
      if (capture) write({ action: 'captureAbort' });
    },
    setBackgroundColor() {},
    setBounds(r, k = 'finder') {
      rect = r;
      kind = k;
      geometry();
    },
    show() {
      visible = true;
      geometry();
    },
    hide() {
      visible = false;
      geometry();
    },
    async clearData() {
      await start();
      if (clearWait) throw Error(tr('Pulizia già in corso'));
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          clearWait = null;
          reject(Error(tr('Timeout cancellazione dati')));
        }, 20000);
        clearWait = { resolve, reject, timer };
        write({ action: 'clearData' });
      });
    }
  };
}
module.exports = { createNativeFinder };
