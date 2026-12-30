'use strict';
const { tr } = require('./i18n');
// File-only native no-replace operations. Keep OS-specific behavior here;
// the journal and the Recorder use the same publication contract.
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto'),
  { execFile } = require('node:child_process');
const fallbackCodes = new Set(['ENOTSUP', 'EOPNOTSUPP', 'EXDEV', 'EPERM', 'ENOSYS', 'EINVAL', 'EACCES']);
const SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class DownloreMove {
 [DllImport("kernel32.dll", EntryPoint="MoveFileExW", CharSet=CharSet.Unicode, ExactSpelling=true, SetLastError=true)]
 [return: MarshalAs(UnmanagedType.Bool)]
 private static extern bool MoveFileEx(string from, string to, uint flags);
 public static int Move(string from, string to) { return MoveFileEx(from,to,8) ? 0 : Marshal.GetLastWin32Error(); }
}
'@
$code=[DownloreMove]::Move($env:DOWNLORE_MOVE_SRC,$env:DOWNLORE_MOVE_DST)
if ($code -eq 0) {
 [Console]::WriteLine('DOWNLORE_MOVED')
} else {
 [Console]::WriteLine('DOWNLORE_WIN32:' + $code)
}
`;
const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
function winPath(p) {
  if (!path.win32.isAbsolute(p)) throw Error(tr('Percorso di pubblicazione non assoluto'));
  p = path.win32.normalize(p);
  if (p.startsWith('\\\\?\\')) return p;
  return p.startsWith('\\\\') ? '\\\\?\\UNC\\' + p.slice(2) : '\\\\?\\' + p;
}
function windowsMove(from, to, { exec = execFile, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const exe = path.win32.join(env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    // No shell interpolation: the program text is constant and paths are data.
    // MOVEFILE_WRITE_THROUGH only: no REPLACE_EXISTING and no COPY_ALLOWED.
    exec(
      exe,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      {
        windowsHide: true,
        timeout: 60000,
        maxBuffer: 65536,
        env: { ...env, DOWNLORE_MOVE_SRC: winPath(from), DOWNLORE_MOVE_DST: winPath(to) }
      },
      (err, out) => {
        if (err) {
          reject(Error(tr('Spostamento esclusivo Windows non confermato; i file sono conservati.')));
          return;
        }
        const value = String(out).trim();
        if (value === 'DOWNLORE_MOVED') {
          resolve();
          return;
        }
        const n = /^DOWNLORE_WIN32:(\d+)$/.exec(value)?.[1];
        const e = Error(
          tr('Spostamento esclusivo Windows non riuscito{0}. File di lavoro conservato.', n ? ' ' + tr('(errore {0})', n) : '')
        );
        if (n === '80' || n === '183') e.code = 'EEXIST';
        else e.code = 'MOVE_FAILED';
        reject(e);
      }
    );
  });
}
function missing(p) {
  try {
    fs.lstatSync(p);
    return false;
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return true;
    throw e;
  }
}
async function hashFile(p) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(p)) hash.update(chunk);
  return hash.digest('hex');
}
function createPublisher({
  platform = process.platform,
  link = (a, b) => fs.linkSync(a, b),
  move = windowsMove,
  hash = hashFile
} = {}) {
  return {
    platform,
    link,
    move,
    hash,
    get canMove() {
      return platform === 'win32';
    },
    canFallback: e => fallbackCodes.has(e?.code)
  };
}
const publisher = createPublisher();
module.exports = { createPublisher, publisher, windowsMove, hashFile, missing, winPath };
