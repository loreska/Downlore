'use strict';
const { tr } = require('./i18n');
// Thumbnails and waveform for the Clip Editor. Input is only a preview file
// that Downlore already owns: this module never receives a web address or a
// path from the renderer, so it cannot start a hidden download.
const { spawn: nodeSpawn } = require('node:child_process');
const TOKEN = /^downlore:\/\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/preview\.mp4$/i;
const RATE = 8000,
  MAX_PEAKS = 400000,
  MAX_DURATION = 24 * 3600;
function peaksPerSecond(duration) {
  return Math.max(1, Math.min(100, Math.floor(MAX_PEAKS / duration)));
}
// Streaming reducer: memory depends on the number of peaks, not on the audio.
function createReducer(perSecond, duration) {
  const size = RATE / perSecond,
    peaks = new Uint8Array(Math.ceil(duration * perSecond));
  let sample = 0,
    carry = null,
    filled = 0;
  function push(chunk) {
    let data = chunk;
    if (carry !== null) {
      data = Buffer.concat([carry, chunk]);
      carry = null;
    }
    const even = data.length & ~1;
    for (let i = 0; i < even; i += 2, sample++) {
      const n = Math.floor(sample / size);
      if (n >= peaks.length) continue;
      const v = Math.min(255, Math.abs(data.readInt16LE(i)) >> 7);
      if (v > peaks[n]) peaks[n] = v;
      if (n >= filled) filled = n + 1;
    }
    if (even < data.length) carry = data.subarray(even);
  }
  return { push, peaks, done: () => filled };
}
function createTimelineAnalysis({ ffmpeg, ffprobe, resolve, spawn = nodeSpawn, thumbTimeout = 15000 }) {
  const children = new Set();
  let generation = 0;
  function file(url) {
    const id = typeof url === 'string' && TOKEN.exec(url)?.[1],
      p = id && resolve(id);
    if (!p) throw Error(tr('Anteprima non più disponibile.'));
    return p;
  }
  function duration(value) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > MAX_DURATION)
      throw Error(tr('Durata non valida.'));
    return value;
  }
  function exec(cmd, args, { onData, limit = 1024 * 1024, timeout = 0 } = {}) {
    const mine = generation;
    return new Promise((ok, fail) => {
      const p = spawn(cmd, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
      children.add(p);
      const chunks = [];
      let size = 0,
        error = null;
      const stop = e => {
        error = error || e;
        try {
          p.kill();
        } catch {}
      };
      const timer = timeout ? setTimeout(() => stop(Error(tr('Analisi troppo lenta.'))), timeout) : null;
      p.stdout.on('data', b => {
        if (error) return;
        if (onData) {
          onData(b);
          return;
        }
        size += b.length;
        if (size > limit) stop(Error(tr('Risposta troppo grande.')));
        else chunks.push(b);
      });
      p.on('error', e => {
        error = error || e;
      });
      p.on('close', code => {
        clearTimeout(timer);
        children.delete(p);
        if (mine !== generation) fail(Error('Annullato'));
        else if (error || code !== 0) fail(error || Error(tr('Analisi non riuscita.')));
        else ok(Buffer.concat(chunks));
      });
    });
  }
  async function thumbnail(url, time) {
    const p = file(url);
    if (typeof time !== 'number' || !Number.isFinite(time) || time < 0 || time > MAX_DURATION)
      throw Error(tr('Posizione non valida.'));
    const image = await exec(
      ffmpeg(),
      [
        '-nostdin',
        '-v',
        'error',
        '-threads',
        '1',
        '-ss',
        time.toFixed(3),
        '-i',
        p,
        '-map',
        '0:v:0',
        '-an',
        '-frames:v',
        '1',
        '-vf',
        'scale=-2:90',
        '-q:v',
        '6',
        '-f',
        'mjpeg',
        'pipe:1'
      ],
      { timeout: thumbTimeout }
    );
    return image.length ? image : null;
  }
  async function waveform(url, seconds) {
    const p = file(url),
      total = duration(seconds);
    const streams = await exec(
      ffprobe(),
      ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=index', '-of', 'csv=p=0', p],
      { timeout: thumbTimeout }
    );
    if (!streams.toString('utf8').trim()) return { audio: false, perSecond: 0, peaks: null };
    const perSecond = peaksPerSecond(total),
      reducer = createReducer(perSecond, total);
    // first_pts=0 keeps an audio track that starts late aligned with the video.
    await exec(
      ffmpeg(),
      [
        '-nostdin',
        '-v',
        'error',
        '-threads',
        '1',
        '-i',
        p,
        '-map',
        '0:a:0',
        '-vn',
        '-af',
        'aresample=async=1:first_pts=0',
        '-ac',
        '1',
        '-ar',
        String(RATE),
        '-f',
        's16le',
        'pipe:1'
      ],
      { onData: reducer.push }
    );
    return { audio: true, perSecond, peaks: reducer.peaks };
  }
  function cancel() {
    generation++;
    for (const p of children)
      try {
        p.kill();
      } catch {}
  }
  return { thumbnail, waveform, cancel, running: () => children.size };
}
module.exports = { createTimelineAnalysis, createReducer, peaksPerSecond, RATE };
