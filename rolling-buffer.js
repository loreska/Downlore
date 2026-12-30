'use strict';
const { tr } = require('./i18n');
const { publishStandalone } = require('./reliability');
const storage = require('./storage-guard');
const fs = require('node:fs'),
  fsp = fs.promises,
  path = require('node:path');
const { randomUUID } = require('node:crypto'),
  { spawn } = require('node:child_process'),
  { pathToFileURL } = require('node:url');
function parseSegments(csv) {
  const out = [];
  for (const line of String(csv).split(/\r?\n/)) {
    const m = /^"?seg-(\d{6,})\.webm"?,([\d.]+),([\d.]+)\s*$/.exec(line);
    if (!m) continue;
    const start = Number(m[2]),
      end = Number(m[3]);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) out.push({ name: 'seg-' + m[1] + '.webm', start, end });
  }
  return out.sort((a, b) => a.start - b.start);
}
function runProcess(ff, args, { cwd, timeout = 600000 } = {}) {
  return new Promise((resolve, reject) => {
    let err = '',
      done = false,
      failure = null;
    const p = spawn(ff, args, { cwd, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    const finish = e => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(watch);
      e ? reject(e) : resolve();
    };
    const abort = e => {
      if (failure) return;
      failure = e;
      try {
        p.kill();
      } catch {}
    };
    const timer = setTimeout(() => abort(Error(tr('Timeout esportazione'))), timeout),
      watch = setInterval(() => {
        try {
          storage.requireSpace(cwd);
        } catch (e) {
          abort(e);
        }
      }, 3000);
    p.stderr.on('data', v => {
      err = (err + String(v)).slice(-3000);
    });
    p.once('error', finish);
    p.once('close', code => finish(failure || (code === 0 ? null : Error(err.trim() || tr('Esportazione non riuscita')))));
  });
}
class RollingBuffer {
  constructor({ ffmpeg, folder, minutes, segmentSeconds = 4 }) {
    if (![5, 15, 30, 60].includes(minutes)) throw Error(tr('Durata buffer non valida'));
    if (!ffmpeg || !fs.existsSync(ffmpeg)) throw Error(tr('FFmpeg non disponibile: prepara i motori di Downlore'));
    this.ffmpeg = ffmpeg;
    this.folder = folder;
    this.seconds = minutes * 60;
    this.chunkSeconds = segmentSeconds;
    this.dir = path.join(folder, '.downlore-buffer-' + randomUUID());
    this.csv = path.join(this.dir, 'index.csv');
    this.entries = [];
    this.pinned = new Set();
    this.pruned = new Set();
    this.maxBytes = 5 * 1024 ** 3;
    this.active = false;
    this.exporting = false;
    this.bytes = 0;
    this.lastPoll = 0;
    this.error = '';
    this.proc = null;
    this.timer = null;
  }
  async start() {
    storage.requireSpace(this.folder);
    await fsp.mkdir(this.dir);
    this.active = true;
    const args = [
      '-nostdin',
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'webm',
      '-i',
      'pipe:0',
      '-map',
      '0:v:0',
      '-map',
      '0:a:0?',
      '-c',
      'copy',
      '-f',
      'segment',
      '-segment_format',
      'webm',
      '-segment_time',
      String(this.chunkSeconds),
      '-reset_timestamps',
      '1',
      '-segment_list',
      'index.csv',
      '-segment_list_type',
      'csv',
      '-segment_list_size',
      '0',
      'seg-%06d.webm'
    ];
    try {
      const p = spawn(this.ffmpeg, args, { cwd: this.dir, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] });
      this.proc = p;
      let stderr = '';
      p.stderr.on('data', b => {
        stderr = (stderr + String(b)).slice(-2000);
      });
      p.stdin.on('error', e => {
        this.error = this.error || e.message;
      });
      this.done = new Promise(resolve => {
        p.once('error', e => {
          this.error = e.message;
          this.active = false;
          resolve(-1);
        });
        p.once('close', code => {
          if (code !== 0) this.error = stderr.trim() || this.error || tr('Buffer interrotto');
          this.active = false;
          clearInterval(this.timer);
          this.poll();
          resolve(code);
        });
      });
      await new Promise((resolve, reject) => {
        p.once('spawn', resolve);
        p.once('error', reject);
      });
      this.timer = setInterval(() => this.poll(), 1000);
      this.timer.unref?.();
    } catch (e) {
      this.active = false;
      await fsp.rm(this.dir, { recursive: true, force: true }).catch(() => {});
      throw e;
    }
  }
  poll() {
    try {
      const data = fs.readFileSync(this.csv, 'utf8'),
        all = parseSegments(data);
      // CSV records only completed segments. Never publish or remove an open file.
      const last = all.at(-1)?.end || 0,
        cutoff = Math.max(0, last - this.seconds),
        keep = [];
      for (const s of all) {
        if (this.pruned.has(s.name)) continue;
        const file = path.join(this.dir, s.name);
        if (s.end <= cutoff && !this.pinned.has(s.name)) {
          try {
            fs.unlinkSync(file);
            this.pruned.add(s.name);
          } catch (e) {
            if (e.code === 'ENOENT') this.pruned.add(s.name);
          }
          continue;
        }
        try {
          const size = fs.statSync(file).size;
          if (size > 0) keep.push({ ...s, size });
        } catch {}
      }
      let size = keep.reduce((n, s) => n + s.size, 0);
      while (size > this.maxBytes && keep.length > 1) {
        const i = 0;
        if (this.pinned.has(keep[i].name)) break;
        const s = keep[i];
        try {
          fs.unlinkSync(path.join(this.dir, s.name));
          this.pruned.add(s.name);
          keep.splice(i, 1);
          size -= s.size;
        } catch {
          break;
        }
      }
      this.entries = keep;
      this.lastPoll = Date.now();
    } catch (e) {
      if (e.code !== 'ENOENT') this.error = this.error || e.message;
    }
    return this.entries;
  }
  write(buf) {
    if (!this.active || !this.proc?.stdin.writable || this.error) throw Error(this.error || tr('Buffer non più attivo'));
    if (Date.now() - this.lastPoll > 750) this.poll();
    storage.requireSpace(this.folder, buf.length);
    if (storage.flatSize(this.dir).bytes + buf.length > this.maxBytes + 64 * 1024 ** 2) {
      this.error = tr('Limite buffer raggiunto; segmenti conservati. Attendi l’esportazione e riavvia il buffer.');
      throw Error(this.error);
    }
    return new Promise((resolve, reject) =>
      this.proc.stdin.write(buf, e => {
        if (e) {
          reject(e);
          return;
        }
        this.bytes += buf.length;
        resolve(this.bytes);
      })
    );
  }
  status() {
    if (Date.now() - this.lastPoll > 750) this.poll();
    const segments = this.entries.filter(s => s.end > (this.entries.at(-1)?.end || 0) - this.seconds);
    return {
      active: this.active,
      error: this.error,
      exporting: this.exporting,
      start: segments[0]?.start || 0,
      end: segments.at(-1)?.end || 0,
      bytes: segments.reduce((n, s) => n + s.size, 0),
      minutes: this.seconds / 60,
      segments: segments.map(s => ({ start: s.start, end: s.end, url: pathToFileURL(path.join(this.dir, s.name)).href }))
    };
  }
  async stop() {
    if (this.proc && this.active) {
      this.proc.stdin.end();
      let timer;
      try {
        await Promise.race([
          this.done,
          new Promise(resolve => {
            timer = setTimeout(() => {
              this.error = this.error || tr('Timeout chiusura del buffer; conservati i segmenti completati');
              this.proc.kill();
              resolve(-1);
            }, 30000);
          })
        ]);
      } finally {
        clearTimeout(timer);
      }
    }
    this.active = false;
    clearInterval(this.timer);
    this.poll();
    return this.status();
  }
  async export(start, end) {
    if (this.exporting) throw Error(tr('Esportazione già in corso'));
    this.poll();
    const visible = this.status(),
      a = Number(start),
      b = Number(end);
    if (
      !Number.isFinite(a) ||
      !Number.isFinite(b) ||
      b - a < 0.08 ||
      a < visible.start - 0.02 ||
      b > visible.end + 0.02 ||
      b - a > this.seconds + this.chunkSeconds
    )
      throw Error(tr('Intervallo non presente nel buffer. Aggiorna IN e OUT.'));
    const selection = this.entries.filter(s => s.end > a && s.start < b);
    if (!selection.length) throw Error(tr('Nessun segmento disponibile'));
    for (let i = 1; i < selection.length; i++)
      if (selection[i].start - selection[i - 1].end > 0.25) throw Error(tr('Intervallo discontinuo nel buffer'));
    storage.requireSpace(
      this.folder,
      selection.reduce((n, s) => n + s.size, 0)
    );
    this.exporting = true;
    for (const s of selection) this.pinned.add(s.name);
    const nonce = randomUUID(),
      listName = 'export-' + nonce + '.ffconcat',
      list = path.join(this.dir, listName);
    const output = path.join(
        this.folder,
        tr('Downlore-estratto-{0}-{1}.mp4', new Date().toISOString().replace(/[:.]/g, '-'), nonce.slice(0, 8))
      ),
      temp = output + '.partial.mp4';
    try {
      const body =
        'ffconcat version 1.0\n' +
        selection.map(s => "file '" + s.name + "'\nduration " + (s.end - s.start).toFixed(6)).join('\n') +
        '\n';
      await fsp.writeFile(list, body, { flag: 'wx' });
      const offset = Math.max(0, a - selection[0].start);
      await runProcess(
        this.ffmpeg,
        [
          '-nostdin',
          '-v',
          'error',
          '-n',
          '-f',
          'concat',
          '-safe',
          '1',
          '-i',
          listName,
          '-ss',
          offset.toFixed(6),
          '-t',
          (b - a).toFixed(6),
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          '-c:v',
          'libx264',
          '-preset',
          'fast',
          '-crf',
          '18',
          '-pix_fmt',
          'yuv420p',
          '-c:a',
          'aac',
          '-b:a',
          '192k',
          '-movflags',
          '+faststart',
          temp
        ],
        { cwd: this.dir }
      );
      const published = await publishStandalone(temp, output);
      await fsp.rm(temp, { force: true }).catch(() => {});
      return { path: output, bytes: Number(published.identity.size), warning: '' };
    } catch (e) {
      if (fs.existsSync(temp)) throw Error(tr('{0} — Estratto temporaneo conservato: {1}', e.message, temp));
      throw e;
    } finally {
      await fsp.rm(list, { force: true }).catch(() => {});
      this.pinned.clear();
      this.exporting = false;
      this.poll();
    }
  }
  async clear() {
    if (this.active || this.exporting) throw Error(tr('Ferma il buffer e attendi le esportazioni'));
    await fsp.rm(this.dir, { recursive: true, force: true });
    this.entries = [];
  }
}
module.exports = { RollingBuffer, parseSegments };
