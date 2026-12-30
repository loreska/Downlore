'use strict';
const { tr } = require('./i18n');
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
const { atomicJson, flushFile } = require('./reliability'),
  { hashFile } = require('./platform-publication');
const known = new Set(['yt-dlp.exe', 'ffmpeg.exe', 'ffprobe.exe', 'deno.exe']);
const exists = p => fs.existsSync(p);
const txFile = root => path.join(root, '.engine-transaction.json');
function parseChecksum(text) {
  const h = /^([a-fA-F0-9]{64})\b/.exec(String(text).trim())?.[1];
  if (!h) throw Error(tr('Checksum non disponibile o non valido'));
  return h.toLowerCase();
}
async function verify(file, sha) {
  const hash = await hashFile(file);
  if (hash !== sha.toLowerCase()) throw Error(tr('Checksum motore non valido; versione precedente conservata'));
}
function validateTx(root, tx) {
  if (
    !tx ||
    !['working', 'committed'].includes(tx.state) ||
    !Array.isArray(tx.files) ||
    !tx.files.length ||
    !tx.files.every(x => known.has(x.name) && typeof x.had === 'boolean') ||
    path.dirname(tx.stage) !== root ||
    !path.basename(tx.stage).startsWith('.engine-stage-')
  )
    throw Error(tr('Registro aggiornamento motori non valido'));
}
function recover(root) {
  const file = txFile(root);
  if (!exists(file)) return false;
  const tx = JSON.parse(fs.readFileSync(file, 'utf8'));
  validateTx(root, tx);
  if (tx.state === 'working') {
    for (const { name, had } of tx.files) {
      const target = path.join(root, name),
        backup = path.join(tx.stage, 'old-' + name);
      if (exists(backup)) {
        if (exists(target)) fs.renameSync(target, path.join(tx.stage, 'uncommitted-' + crypto.randomUUID() + '-' + name));
        fs.renameSync(backup, target);
      } else if (!had && exists(target))
        fs.renameSync(target, path.join(tx.stage, 'uncommitted-' + crypto.randomUUID() + '-' + name));
      else if (had && !exists(target)) throw Error(tr('Ripristino motore incompleto; non rimuovere {0}', tx.stage));
    }
  }
  fs.rmSync(tx.stage, { recursive: true, force: true });
  fs.unlinkSync(file);
  return true;
}
function replace(root, stage, files, { rename = fs.renameSync } = {}) {
  recover(root);
  const tx = { state: 'working', stage, files: [...files.keys()].map(name => ({ name, had: exists(path.join(root, name)) })) };
  validateTx(root, tx);
  for (const [name, src] of files) {
    if (!known.has(name) || !fs.lstatSync(src).isFile()) throw Error(tr('Motore non valido'));
    flushFile(src);
  }
  atomicJson(txFile(root), tx);
  try {
    for (const { name, had } of tx.files) if (had) rename(path.join(root, name), path.join(stage, 'old-' + name));
    for (const [name, src] of files) rename(src, path.join(root, name));
    tx.state = 'committed';
    atomicJson(txFile(root), tx);
  } catch (e) {
    try {
      recover(root);
    } catch {
      throw Error(tr('Ripristino motori incompleto; backup conservato in {0}', stage));
    }
    throw Error(tr('Installazione non riuscita; motori precedenti conservati: {0}', e.message));
  }
  recover(root);
}
async function installZip({ root, url, shaUrl, names, fetch, run, check = async () => {} }) {
  fs.mkdirSync(root, { recursive: true });
  recover(root);
  const stage = fs.mkdtempSync(path.join(root, '.engine-stage-')),
    zip = path.join(stage, 'bundle.zip'),
    sha = path.join(stage, 'bundle.sha'),
    unpacked = path.join(stage, 'unpacked');
  try {
    await fetch(url, zip);
    await fetch(shaUrl, sha);
    await verify(zip, parseChecksum(fs.readFileSync(sha, 'utf8')));
    fs.mkdirSync(unpacked);
    await run('tar.exe', ['-xf', zip, '-C', unpacked], 'engine-extract-' + crypto.randomUUID(), true);
    const files = new Map(),
      entries = fs.readdirSync(unpacked, { recursive: true });
    for (const name of names) {
      const matches = entries.filter(p => path.basename(p) === name);
      if (matches.length !== 1) throw Error(tr('{0} assente o duplicato nel pacchetto', name));
      const p = path.join(unpacked, matches[0]),
        real = fs.realpathSync(p);
      if (!fs.lstatSync(p).isFile() || !path.resolve(real).startsWith(fs.realpathSync(unpacked) + path.sep))
        throw Error(tr('Percorso del motore non valido'));
      await run(p, [name === 'deno.exe' ? '--version' : '-version'], 'engine-test-' + crypto.randomUUID(), true);
      files.set(name, p);
    }
    await check(files);
    replace(root, stage, files);
  } finally {
    // Never erase backups if a rollback is uncertain.
    if (!exists(txFile(root)))
      try {
        fs.rmSync(stage, { recursive: true, force: true });
      } catch {}
  }
}
module.exports = { parseChecksum, verify, recover, replace, installZip };
