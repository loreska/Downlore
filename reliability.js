'use strict';
const { tr } = require('./i18n');
const fs = require('node:fs'),
  path = require('node:path'),
  crypto = require('node:crypto');
const { publisher: defaultPublisher, missing } = require('./platform-publication');
const { redact } = require('./public-report');
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const isUUID = x => typeof x === 'string' && uuid.test(x);
function atomicJson(file, value) {
  const tmp = file + '.' + crypto.randomUUID() + '.tmp';
  let fd;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, JSON.stringify(value));
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmp, file);
    // Best effort directory flush (not supported by all Windows filesystems).
    try {
      const d = fs.openSync(path.dirname(file), 'r');
      try {
        fs.fsyncSync(d);
      } finally {
        fs.closeSync(d);
      }
    } catch {}
  } finally {
    if (fd !== undefined)
      try {
        fs.closeSync(fd);
      } catch {}
    try {
      fs.unlinkSync(tmp);
    } catch {}
  }
}
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
function validSettings(s) {
  return (
    s &&
    typeof s === 'object' &&
    !Array.isArray(s) &&
    ['jobs', 'archive', 'history', 'trash'].every(k => s[k] === undefined || Array.isArray(s[k]))
  );
}
function readSettings(root) {
  const file = path.join(root, 'settings.json'),
    bak = file + '.last-good';
  try {
    const value = readJson(file);
    if (!validSettings(value)) throw Error(tr('Settings non valide'));
    return value;
  } catch (e) {
    if (e.code === 'ENOENT' && !fs.existsSync(bak)) return {};
    let value;
    try {
      value = readJson(bak);
      if (!validSettings(value)) throw Error();
    } catch {
      throw Error(tr('settings.json non leggibile; nessuna modifica effettuata'));
    }
    // Retain a unique copy before any future save replaces the broken file.
    if (fs.existsSync(file))
      fs.copyFileSync(file, file + '.corrupt-' + crypto.randomUUID() + '.json', fs.constants.COPYFILE_EXCL);
    return { ...value, settingsRecovered: true };
  }
}
function writeSettings(root, value) {
  if (!validSettings(value)) throw Error(tr('Impostazioni non valide'));
  const file = path.join(root, 'settings.json');
  let old;
  try {
    old = readJson(file);
  } catch {}
  if (validSettings(old)) {
    if (!Array.isArray(old.archive) && !fs.existsSync(file + '.pre-0.6.bak'))
      fs.copyFileSync(file, file + '.pre-0.6.bak', fs.constants.COPYFILE_EXCL);
    atomicJson(file + '.last-good', old);
  }
  atomicJson(file, value);
  // First successful write also provides a usable recovery copy.
  atomicJson(file + '.last-good', value);
}
function identity(file) {
  try {
    const s = fs.lstatSync(file, { bigint: true });
    if (!s.isFile() || s.isSymbolicLink() || s.size <= 0n) return null;
    return { dev: String(s.dev), ino: String(s.ino), size: String(s.size), mtime: String(s.mtimeNs) };
  } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return null;
    throw e;
  }
}
const same = (a, b) => !!a && !!b && a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtime === b.mtime;
const sameLink = (a, b) => same(a, b) && a.ino !== '0';
const equalPath = (a, b) =>
  process.platform === 'win32'
    ? path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()
    : path.resolve(a) === path.resolve(b);
const warn = (a, b) => [a, b].filter(Boolean).join(' ');
function ownStage(r) {
  if (
    !r ||
    !path.isAbsolute(r.dir) ||
    !path.isAbsolute(r.stage) ||
    !equalPath(path.dirname(r.stage), r.dir) ||
    !path.basename(r.stage).startsWith('.downlore-work-')
  )
    throw Error(tr('Cartella di lavoro non valida'));
  const stat = fs.lstatSync(r.stage);
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    !equalPath(fs.realpathSync(r.stage), path.join(fs.realpathSync(r.dir), path.basename(r.stage)))
  )
    throw Error(tr('Cartella di lavoro non sicura'));
  return r.stage;
}
function ownedFile(r, p) {
  ownStage(r);
  // yt-dlp is configured with a flat template. Reject any path outside the
  // fresh job directory, including links, absolute paths and unexpected subdirs.
  if (typeof p !== 'string' || !path.isAbsolute(p) || !equalPath(path.dirname(path.resolve(p)), r.stage))
    throw Error(tr('Il motore ha restituito un file esterno alla cartella di lavoro'));
  const id = identity(p);
  if (!id) throw Error(tr('File di lavoro assente o vuoto'));
  if (!equalPath(fs.realpathSync(p), path.join(r.stage, path.basename(p)))) throw Error(tr('Percorso di lavoro non sicuro'));
  return id;
}
function removeOwned(r, p, id) {
  try {
    if (same(ownedFile(r, p), id)) {
      fs.unlinkSync(p);
      return true;
    }
  } catch {}
  return false;
}
function flushFile(file) {
  const fd = fs.openSync(file, 'r+');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}
// A hard link is the fast path. Filesystems without hard links use the
// native Windows no-replace move, verified by digest. No generic rename or copy.
function candidate(base, i) {
  const e = path.extname(base);
  return i === 0 ? base : base.slice(0, base.length - e.length) + ' (' + i + ')' + e;
}
function unsupported() {
  return Error(tr('Pubblicazione sicura non supportata dalla destinazione o dal sistema; file di lavoro conservato.'));
}
async function moveVerified(publisher, src, dest, digest, id) {
  try {
    await publisher.move(src, dest);
  } catch (e) {
    if (e.code === 'EEXIST') throw e;
    // An uncertain return (e.g. killed helper) is recoverable only when the
    // source is gone and the candidate contains the exact expected bytes.
    if (!missing(src)) throw e;
  }
  const current = identity(dest);
  if (!missing(src) || !current || current.size !== id.size || (await publisher.hash(dest)) !== digest)
    throw Error(tr('Spostamento non verificabile; controlla i file di lavoro e destinazione.'));
  return current;
}
async function publishStandalone(src, dest, { publisher = defaultPublisher } = {}) {
  flushFile(src);
  const id = identity(src);
  if (!id) throw Error(tr('File di lavoro assente o vuoto'));
  if (id.ino !== '0') {
    try {
      publisher.link(src, dest);
      if (!sameLink(identity(dest), id)) throw Error(tr('Pubblicazione non verificabile'));
      return { identity: id, method: 'link' };
    } catch (e) {
      if (!publisher.canFallback(e)) throw e;
    }
  }
  if (!publisher.canMove) throw unsupported();
  const hash = await publisher.hash(src);
  if (!same(identity(src), id)) throw Error(tr('File di lavoro modificato'));
  const finalIdentity = await moveVerified(publisher, src, dest, hash, id);
  return { identity: finalIdentity, method: 'move', hash };
}
async function publishAux(r, src, base, id, { publisher = defaultPublisher } = {}) {
  if (!same(ownedFile(r, src), id)) throw Error(tr('File di lavoro modificato'));
  for (let i = 0; i < 10000; i++) {
    const dest = candidate(base, i);
    try {
      await publishStandalone(src, dest, { publisher });
      return dest;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
  }
  throw Error(tr('Troppi nomi in conflitto'));
}
class JobJournal {
  constructor(root, { publisher = defaultPublisher } = {}) {
    this.publisher = publisher;
    this.session = crypto.randomUUID();
    this.dir = path.join(root, 'download-journal');
    fs.mkdirSync(this.dir, { recursive: true });
  }
  file(id) {
    if (!isUUID(id)) throw Error(tr('Identificatore di recupero non valido'));
    return path.join(this.dir, id + '.json');
  }
  read(id) {
    try {
      const r = readJson(this.file(id));
      if (r.v !== 1 || r.id !== id || !['working', 'publish', 'done'].includes(r.state)) throw Error('invalid');
      return r;
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw Error(tr('Registro del lavoro non leggibile; file di lavoro conservati'));
    }
  }
  save(r) {
    atomicJson(this.file(r.id), r);
  }
  async verifyFinal(r) {
    const current = identity(r.result.path);
    if (!current) return false;
    if (r.finalHash) return current.size === r.finalIdentity?.size && (await this.publisher.hash(r.result.path)) === r.finalHash;
    return same(current, r.finalIdentity);
  }
  async recover(r) {
    if (!r) return null;
    if (r.state === 'done') {
      if (!(await this.verifyFinal(r)))
        throw Error(
          tr(
            'Il file completato è stato spostato, rimosso o modificato. Per una nuova elaborazione aggiungi nuovamente il file/link.'
          )
        );
      return r.auxFinished
        ? r.result
        : {
            ...r.result,
            warning: warn(
              r.result.warning,
              tr('Output già salvato; eventuali file ausiliari conservati nella cartella di lavoro: {0}', r.stage)
            )
          };
    }
    if (r.state === 'publish' && r.target) {
      const current = identity(r.target);
      const moved =
        r.method === 'move' &&
        r.outputHash &&
        missing(r.output) &&
        current &&
        current.size === r.outputIdentity.size &&
        (await this.publisher.hash(r.target)) === r.outputHash;
      const linked = r.method !== 'move' && sameLink(current, r.outputIdentity);
      if (moved || linked) {
        r.state = 'done';
        r.finalIdentity = current;
        if (moved) r.finalHash = r.outputHash;
        r.result = { ...r.result, path: r.target };
        this.save(r);
        return {
          ...r.result,
          warning: warn(
            r.result.warning,
            tr('Output recuperato dopo interruzione; eventuali originali e sottotitoli nella cartella di lavoro: {0}', r.stage)
          )
        };
      }
      if (r.method === 'move' && missing(r.output))
        throw Error(tr('Spostamento precedente non verificabile; non verrà creato un duplicato. Controlla la destinazione.'));
    }
    return null;
  }
  async start(id, dir, fingerprint) {
    let r = this.read(id),
      result = await this.recover(r);
    if (result) return { r, result };
    dir = fs.realpathSync(dir);
    if (
      r &&
      r.fingerprint === fingerprint &&
      equalPath(r.dir, dir) &&
      (r.state === 'publish' || !r.inProgress || r.session === this.session)
    ) {
      ownStage(r);
      r.session = this.session;
      r.inProgress = true;
      delete r.interruption;
      delete r.paused;
      this.save(r);
      return { r };
    }
    const previous = r?.stage;
    const stage = fs.mkdtempSync(path.join(dir, '.downlore-work-'));
    r = {
      v: 1,
      id,
      dir,
      stage,
      fingerprint,
      state: 'working',
      session: this.session,
      inProgress: true,
      ...(previous ? { previous } : {}),
      created: Date.now()
    };
    this.save(r);
    return { r };
  }
  checkpoint(r, phase, pct, { persist = true } = {}) {
    if (!r || r.state !== 'working' || !['download', 'conversion'].includes(phase) || !Number.isFinite(pct)) return;
    r.progress = { phase, pct: Math.max(0, Math.min(100, pct)) };
    if (persist) this.save(r);
  }
  interrupt(r, reason, { paused = false } = {}) {
    if (!r || r.state === 'done') return;
    r.interruption = reason;
    r.paused = paused;
    if (paused) r.inProgress = false;
    this.save(r);
  }
  settle(r, confirmed) {
    if (!r || r.state !== 'working') return;
    r.inProgress = !confirmed;
    if (!confirmed) r.fingerprint = 'interrupted-unconfirmed';
    this.save(r);
  }
  acquire(r, src, attempts) {
    const id = ownedFile(r, src);
    r.acquired = { src, id, attempts };
    this.save(r);
    return id;
  }
  source(r) {
    if (!r.acquired) return null;
    if (!same(ownedFile(r, r.acquired.src), r.acquired.id))
      throw Error(tr('Originale di lavoro modificato; aggiungi nuovamente il link per un nuovo download.'));
    return r.acquired;
  }
  async ready(r, src, base, result) {
    ownedFile(r, src);
    flushFile(src);
    const id = ownedFile(r, src);
    Object.assign(r, {
      state: 'publish',
      output: src,
      outputIdentity: id,
      base,
      result,
      target: null,
      method: id.ino === '0' ? 'move' : 'link'
    });
    this.save(r);
    return this.publish(r);
  }
  async publish(r) {
    const recovered = await this.recover(r);
    if (recovered) return recovered;
    if (r.state !== 'publish' || !same(ownedFile(r, r.output), r.outputIdentity))
      throw Error(tr('Output temporaneo modificato; file di lavoro conservati'));
    if (!equalPath(path.dirname(r.base), r.dir)) throw Error(tr('Destinazione finale non valida'));
    const enableMove = async () => {
      if (!this.publisher.canMove) throw unsupported();
      if (!r.outputHash) {
        const h = await this.publisher.hash(r.output);
        if (!same(ownedFile(r, r.output), r.outputIdentity)) throw Error(tr('Output modificato'));
        r.outputHash = h;
      }
      r.method = 'move';
      this.save(r);
    };
    if (r.method === 'move' || r.outputIdentity.ino === '0') await enableMove();
    for (let i = 0; i < 10000; i++) {
      const dest = candidate(r.base, i);
      r.target = dest;
      this.save(r);
      let current;
      try {
        if (r.method !== 'move') {
          try {
            this.publisher.link(r.output, dest);
            current = identity(dest);
            if (!sameLink(current, r.outputIdentity)) throw Error(tr('Pubblicazione non verificabile'));
          } catch (e) {
            if (!this.publisher.canFallback(e)) throw e;
            await enableMove();
          }
        }
        if (r.method === 'move') {
          current = await moveVerified(this.publisher, r.output, dest, r.outputHash, r.outputIdentity);
          r.finalHash = r.outputHash;
        }
      } catch (e) {
        if (e.code === 'EEXIST') continue;
        throw e;
      }
      r.state = 'done';
      r.finalIdentity = current;
      r.result = { ...r.result, path: dest };
      this.save(r);
      return r.result;
    }
    throw Error(tr('Troppi nomi in conflitto'));
  }
  existingLocal(r, src, result) {
    const id = identity(src);
    if (!id) throw Error(tr('File locale non trovato o vuoto'));
    r.state = 'done';
    r.finalIdentity = id;
    r.auxFinished = true;
    r.result = { ...result, path: src };
    this.save(r);
    return r.result;
  }
  completeAux(r, warning) {
    r.auxFinished = true;
    r.result = { ...r.result, warning: warn(r.result.warning, warning) };
    this.save(r);
    return r.result;
  }
  async reconcile(settings) {
    let count = 0,
      issues = 0;
    const rows = [];
    for (const j of settings.jobs || []) {
      if (!isUUID(j.workId) || j.status === 'Completato') continue;
      try {
        const r = this.read(j.workId),
          res = await this.recover(r);
        if (!res) {
          if (r?.resumeWarning) j.resumeWarning = r.resumeWarning;
          // Old versions sometimes reported a graceful close as an error.
          // Only migrate explicit cancellation, never genuine transfer failures.
          const previousCancellation =
            j.status === 'Errore' && /(?:^|Error:\s*)(?:Annullato(?:[;.]| —|$)|Chiusura in corso(?:[.]|$))/i.test(j.error || '');
          if (j.status === 'In corso' || j.status === 'Interrotto' || j.status === 'In pausa' || previousCancellation) {
            j.status =
              r?.paused === true && !r.inProgress ? 'In pausa' : j.status === 'In pausa' && !r ? 'In pausa' : 'Interrotto';
            j.interruption = r?.interruption || j.interruption || tr('Elaborazione interrotta. Puoi provare a riprenderla.');
            if (r?.state === 'working' && r.inProgress && r.session !== this.session)
              j.interruption = tr(
                'Interruzione non confermata: dati precedenti conservati. Per sicurezza la ripresa può richiedere un nuovo trasferimento.'
              );
            if (previousCancellation && /non confermato/i.test(j.error || ''))
              j.interruption = tr(
                'Arresto dei processi non confermato. I dati precedenti sono conservati; può essere necessario ricominciare.'
              );
            j.error = '';
            if (r?.progress) j.lastProgress = r.progress;
          }
          continue;
        }
        Object.assign(j, res, {
          result: res.path,
          status: 'Completato',
          effectiveDir: path.dirname(res.path),
          error: '',
          warning: warn(res.warning, tr('Completamento recuperato dal registro locale.'))
        });
        delete j.path;
        delete j.lastProgress;
        delete j.interruption;
        count++;
        rows.push(j);
      } catch (e) {
        j.status = 'Errore';
        j.error = e.message;
        delete j.interruption;
        issues++;
      }
    }
    if (count) {
      const dirs = [...new Set(rows.map(j => j.effectiveDir))];
      settings.report = {
        dir: dirs.length === 1 ? dirs[0] : '',
        dirs,
        summary: tr('{0} completati recuperati dopo interruzione', count),
        body: redact(
          rows
            .map(j =>
              [
                tr('Completato — {0}', j.title || j.local || j.url),
                j.result,
                j.warning,
                j.resumeWarning ? tr('ATTENZIONE: {0}', j.resumeWarning) : ''
              ]
                .filter(Boolean)
                .join('\n')
            )
            .join('\n\n')
        )
      };
    }
    if (count || issues) settings.recovery = { count, issues };
    return settings;
  }
}
function fingerprint(j) {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify([
        j.local || null,
        j.local ? identity(j.local) : null,
        j.url || null,
        j.dir,
        j.preset,
        j.quality,
        !!j.subs,
        !!j.remove,
        j.from || '',
        j.to || '',
        j.clip?.start ?? null,
        j.clip?.end ?? null,
        j.title || '',
        ...(j.clips ? [j.clips.map(c => [c.start, c.end])] : [])
      ])
    )
    .digest('hex');
}
module.exports = {
  JobJournal,
  atomicJson,
  readSettings,
  writeSettings,
  isUUID,
  identity,
  same,
  ownStage,
  ownedFile,
  removeOwned,
  publishAux,
  flushFile,
  fingerprint,
  warn,
  publishStandalone
};
