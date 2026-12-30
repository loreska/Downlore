'use strict';
const { tr } = require('./i18n');
const { execFile } = require('node:child_process'),
  path = require('node:path');
const pending = new WeakMap();
// All run() children on POSIX are spawned as process group leaders. Windows
// uses the OS tree-termination command, not shell interpolation or image names.
function stopTree(child, { platform = process.platform, exec = execFile, kill = process.kill } = {}) {
  if (!child) return Promise.resolve(true);
  if (pending.has(child)) return pending.get(child);
  const task = (async () => {
    if (!Number.isSafeInteger(child.pid) || child.pid <= 0) return true;
    if (platform === 'win32') {
      const exe = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
      const ok = await new Promise(resolve => {
        try {
          exec(exe, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 10000 }, err => resolve(!err));
        } catch {
          resolve(false);
        }
      });
      if (!ok) {
        try {
          child.kill();
        } catch {}
      }
      return ok;
    }
    try {
      kill(-child.pid, 'SIGKILL');
      return true;
    } catch (e) {
      if (e.code === 'ESRCH') return true;
      try {
        child.kill('SIGKILL');
      } catch {}
      return false;
    }
  })();
  pending.set(child, task);
  return task;
}
function installCloseGuard({ win, dialog, blocksClose, hasWork, drain, reset, shouldSkip = () => false }) {
  let approved = false,
    pending = false;
  win.on('close', e => {
    if (approved || shouldSkip() || blocksClose() || e.defaultPrevented) return;
    if (pending) {
      e.preventDefault();
      return;
    }
    if (!hasWork()) return;
    e.preventDefault();
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question',
      title: tr('Elaborazioni in corso'),
      message: tr('Interrompere le elaborazioni e chiudere Downlore?'),
      detail: tr('I file finali e i dati di lavoro utili alla ripresa verranno conservati.'),
      buttons: [tr('Continua a lavorare'), tr('Interrompi e chiudi')],
      defaultId: 0,
      cancelId: 0
    });
    if (choice !== 1) return;
    pending = true;
    const failed = () => {
      reset();
      pending = false;
      dialog.showErrorBox(
        'Downlore',
        tr('Arresto non confermato. Attendi, controlla il registro o chiudi nuovamente dopo la fine dei processi.')
      );
    };
    Promise.resolve()
      .then(drain)
      .then(ok => {
        if (!ok) {
          failed();
          return;
        }
        approved = true;
        win.close();
      })
      .catch(failed);
  });
}
module.exports = { stopTree, installCloseGuard };
