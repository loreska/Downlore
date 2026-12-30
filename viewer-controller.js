'use strict';
const { tr } = require('./i18n');
const fs = require('node:fs'),
  path = require('node:path');
const { spawn } = require('node:child_process');
const { valid } = require('./sources');

// The viewer is an ordinary, isolated WebView2 window. No browser data flows
// from it back into Downlore. The only messages are page URLs and CLOSE.
function createViewer({
  appRoot,
  resourcesPath,
  userData,
  isPackaged = false,
  platform = process.platform,
  arch = process.arch,
  spawnProcess = spawn,
  exists = fs.existsSync,
  markReady = p => fs.writeFileSync(p, 'ready\n'),
  report = () => {}
}) {
  let child = null,
    building = null,
    opening = null,
    buildProcess = null,
    closed = false;
  const hostPath = isPackaged ? path.join(resourcesPath, 'viewer') : path.join(userData, 'webview2-viewer', '0.9.0-beta.3');
  const executable = path.join(hostPath, 'Downlore.Viewer.exe'),
    marker = path.join(hostPath, '.ready');
  function build() {
    if (exists(executable) && (isPackaged || exists(marker))) return Promise.resolve(executable);
    if (isPackaged)
      return Promise.reject(Error(tr('Componente WebView2 non incluso nel pacchetto. Ricompila con npm run build.')));
    if (building) return building;
    report(tr('Preparazione del componente WebView2 (solo al primo avvio)…'));
    const project = path.join(appRoot, 'viewer', 'Downlore.Viewer.csproj');
    building = new Promise((resolve, reject) => {
      let proc;
      try {
        proc = spawnProcess(
          'dotnet',
          ['publish', project, '-c', 'Release', '-r', 'win-x64', '--self-contained', 'false', '-o', hostPath],
          { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
        );
      } catch (e) {
        reject(e);
        return;
      }
      buildProcess = proc;
      let logs = '';
      const keep = b => {
        logs = (logs + String(b)).slice(-6000);
      };
      proc.stdout?.on('data', keep);
      proc.stderr?.on('data', keep);
      proc.once('error', () => reject(Error(tr('Impossibile avviare dotnet. Installa il .NET 10 SDK x64.'))));
      proc.once('close', code => {
        if (code === 0 && exists(executable)) {
          try {
            markReady(marker);
            resolve(executable);
          } catch (e) {
            reject(e);
          }
        } else reject(Error(tr('Compilazione WebView2 non riuscita.\n{0}', logs.slice(-1800))));
      });
    }).finally(() => {
      building = null;
      buildProcess = null;
    });
    return building;
  }
  async function monitorAt(x, y) {
    if (!Number.isSafeInteger(x) || !Number.isSafeInteger(y)) throw Error(tr('Coordinate monitor non valide'));
    const exe = await build();
    return new Promise((resolve, reject) => {
      let p;
      try {
        p = spawnProcess(exe, ['--monitor-at', String(x), String(y)], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      } catch (e) {
        reject(e);
        return;
      }
      let out = '',
        done = false;
      const finish = (e, h) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        e ? reject(e) : resolve(h);
      };
      const timer = setTimeout(() => {
        p.kill();
        finish(Error(tr('Timeout rilevamento monitor')));
      }, 5000);
      p.stdout.on('data', b => {
        out += String(b);
        if (out.length > 100) {
          p.kill();
          finish(Error(tr('Risposta monitor non valida')));
        }
      });
      p.once('error', finish);
      p.once('close', code => {
        const h = out.trim();
        if (code === 0 && /^\d{1,20}$/.test(h) && BigInt(h) > 0n) finish(null, h);
        else finish(Error(tr('Monitor Windows non identificato')));
      });
    });
  }
  function running() {
    return child && child.exitCode == null && !child.killed;
  }
  async function launch(url) {
    if (closed) throw Error(tr('Downlore è in chiusura.'));
    if (platform !== 'win32' || arch !== 'x64') throw Error(tr('La finestra WebView2 è disponibile su Windows x64.'));
    const page = valid(url);
    if (!page) throw Error(tr('Indirizzo della pagina non valido.'));
    if (opening) await opening;
    if (running()) {
      // Navigation is confined to commands originating in the trusted main UI.
      await new Promise((resolve, reject) => {
        if (!child.stdin?.writable)
          return reject(Error(tr('La finestra è già aperta. Usa la barra indirizzi nella finestra WebView2.')));
        child.stdin.write(page + '\n', error =>
          error ? reject(Error(tr('La finestra è già aperta. Usa la sua barra indirizzi.'))) : resolve()
        );
      });
      return { reused: true };
    }
    opening = (async () => {
      const exe = await build();
      if (closed) throw Error(tr('Downlore è in chiusura.'));
      return new Promise((resolve, reject) => {
        const proc = spawnProcess(exe, [page, '--downlore-pipe'], { windowsHide: false, stdio: ['pipe', 'ignore', 'ignore'] });
        child = proc;
        proc.stdin?.on('error', () => {});
        proc.once('spawn', () => resolve({ reused: false }));
        proc.once('error', e => {
          if (child === proc) child = null;
          reject(Error(tr('Impossibile avviare WebView2: {0}', e.message)));
        });
        proc.once('exit', () => {
          if (child === proc) child = null;
        });
      });
    })();
    try {
      return await opening;
    } finally {
      opening = null;
    }
  }
  function close() {
    closed = true;
    try {
      buildProcess?.kill();
    } catch {}
    if (running() && child.stdin?.writable) {
      try {
        child.stdin.end('CLOSE\n');
      } catch {}
    }
  }
  return { build, launch, close, monitorAt };
}
module.exports = { createViewer };
