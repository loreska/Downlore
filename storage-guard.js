'use strict';
const { tr } = require('./i18n');
const fs = require('node:fs'),
  path = require('node:path');
const RESERVE = 256 * 1024 ** 2,
  CACHE_LIMIT = 4 * 1024 ** 3,
  STALE_MS = 24 * 60 * 60 * 1000;
const UUID = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const cacheFile = new RegExp('^' + UUID + '\\.mp4$', 'i'),
  cacheDir = new RegExp('^preview-' + UUID + '$', 'i');
function available(folder, statfs = fs.statfsSync) {
  try {
    const s = statfs(folder, { bigint: true });
    const n = BigInt(s.bavail) * BigInt(s.bsize);
    return n >= 0n ? n : null;
  } catch {
    return null;
  }
}
function requireSpace(folder, extra = 0, { reserve = RESERVE, statfs = fs.statfsSync } = {}) {
  const free = available(folder, statfs);
  if (free !== null && free < BigInt(Math.ceil(Math.max(0, Number(extra) || 0) + reserve))) {
    const e = Error(tr('Spazio su disco insufficiente (ENOSPC): file di lavoro conservati. Libera spazio e riprova.'));
    e.code = 'ENOSPC';
    throw e;
  }
  return free;
}
function flatSize(folder) {
  let bytes = 0,
    stamp = 0;
  try {
    for (const n of fs.readdirSync(folder)) {
      const p = path.join(folder, n),
        s = fs.lstatSync(p);
      if (s.isFile() && !s.isSymbolicLink()) {
        bytes += s.size;
        stamp = Math.max(stamp, s.mtimeMs);
      }
    }
  } catch {}
  return { bytes, stamp };
}
function previewBytes(folder) {
  let bytes = 0;
  try {
    for (const n of fs.readdirSync(folder)) {
      const p = path.join(folder, n),
        s = fs.lstatSync(p);
      if (s.isSymbolicLink()) continue;
      if (cacheFile.test(n) && s.isFile()) bytes += s.size;
      else if (cacheDir.test(n) && s.isDirectory()) bytes += flatSize(p).bytes;
    }
  } catch {}
  return bytes;
}
function checkTarget(target) {
  if (!target) return;
  requireSpace(target.folder);
  if (target.cache && previewBytes(target.cache) > CACHE_LIMIT)
    throw Error(tr('Limite della cache anteprime raggiunto (4 GiB). Riprova con una sorgente o un intervallo più breve.'));
}
function cleanStaleCache(folder, now = Date.now()) {
  try {
    for (const n of fs.readdirSync(folder)) {
      const p = path.join(folder, n);
      try {
        const s = fs.lstatSync(p);
        if (s.isSymbolicLink() || now - s.mtimeMs < STALE_MS) continue;
        if (cacheFile.test(n) && s.isFile()) fs.unlinkSync(p);
        else if (cacheDir.test(n) && s.isDirectory()) {
          // Only delete flat generated cache entries; skip arbitrary nested folders.
          const files = fs.readdirSync(p);
          if (
            files.every(x => {
              const f = fs.lstatSync(path.join(p, x));
              return f.isFile() && !f.isSymbolicLink() && now - f.mtimeMs >= STALE_MS;
            })
          )
            fs.rmSync(p, { recursive: true, force: true });
        }
      } catch {}
    }
  } catch {}
}
function prunePreviews(map, { keep = 2, limit = CACHE_LIMIT } = {}) {
  const entries = [...map];
  let total = 0;
  for (const [, p] of entries)
    try {
      total += fs.statSync(p).size;
    } catch {}
  while (entries.length > 1 && (entries.length > keep || total > limit)) {
    const [id, p] = entries.shift();
    try {
      const s = fs.lstatSync(p);
      if (s.isFile() && !s.isSymbolicLink() && cacheFile.test(path.basename(p))) {
        fs.unlinkSync(p);
        total -= s.size;
        map.delete(id);
      }
    } catch {}
  }
}
// Generated files that no open preview refers to. Unknown files are kept.
function removeOrphans(folder, known) {
  const keep = new Set(known);
  try {
    for (const n of fs.readdirSync(folder)) {
      const p = path.join(folder, n);
      try {
        const s = fs.lstatSync(p);
        if (cacheFile.test(n) && s.isFile() && !s.isSymbolicLink() && !keep.has(p)) fs.unlinkSync(p);
      } catch {}
    }
  } catch {}
}
module.exports = {
  removeOrphans,
  RESERVE,
  CACHE_LIMIT,
  available,
  requireSpace,
  flatSize,
  previewBytes,
  checkTarget,
  cleanStaleCache,
  prunePreviews
};
