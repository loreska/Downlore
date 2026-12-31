'use strict';
const { tr } = require('./i18n');
const { spawn } = require('node:child_process');
const MAX = 16 * 1024 * 1024;
function validHandle(s) {
  return typeof s === 'string' && /^\d{1,20}$/.test(s) && BigInt(s) > 0n;
}
// max_framerate is a minimum distance between pictures, not a rate: asking for
// 30 on a 60 Hz screen skips every picture that comes a hair early and leaves
// 20 to 25. So take them all and keep the first one of every 30th of a second.
// Nothing here may wait for the next picture before letting one through (the
// fps filter and frame threads do): a window that stands still gives one only.
// FFmpeg 8.1+ WGC. No changes to graphics/protection settings; the operating
// system still decides which pixels can be captured.
function captureArgs(target, exclude) {
  if (!target || !['hwnd', 'hmonitor'].includes(target.kind) || !validHandle(target.handle))
    throw Error(tr('Sorgente Windows non valida'));
  const filter =
    'gfxcapture=' +
    target.kind +
    '=' +
    target.handle +
    ':capture_cursor=' +
    (exclude ? '0' : '1') +
    ':capture_border=0:display_border=' +
    (target.own === true ? '0' : '1') +
    ':max_framerate=120:resize_mode=scale_aspect:width=-2:height=-2,' +
    "select='isnan(prev_selected_t)+gt(floor(t*30),floor(prev_selected_t*30))'," +
    'hwdownload,format=bgra,format=yuvj420p[v]';
  return [
    '-nostdin',
    '-hide_banner',
    '-loglevel',
    'error',
    '-filter_complex',
    filter,
    '-map',
    '[v]',
    '-an',
    '-c:v',
    'mjpeg',
    '-q:v',
    '3',
    '-threads',
    '2',
    '-thread_type',
    'slice',
    '-fps_mode',
    'passthrough',
    '-f',
    'image2pipe',
    '-flush_packets',
    '1',
    'pipe:1'
  ];
}
class JpegFrames {
  constructor() {
    this.buf = Buffer.alloc(0);
    this.latest = null;
    this.seq = 0;
  }
  push(chunk) {
    if (this.buf.length + chunk.length > MAX) {
      this.buf = Buffer.alloc(0);
      throw Error(tr('Fotogramma nativo troppo grande'));
    }
    this.buf = Buffer.concat([this.buf, chunk]);
    while (this.buf.length > 1) {
      const start = this.buf.indexOf(Buffer.from([0xff, 0xd8]));
      if (start < 0) {
        this.buf = this.buf.subarray(this.buf.length - 1);
        return;
      }
      if (start) this.buf = this.buf.subarray(start);
      const end = this.buf.indexOf(Buffer.from([0xff, 0xd9]), 2);
      if (end < 0) return;
      this.latest = { seq: ++this.seq, data: Buffer.from(this.buf.subarray(0, end + 2)) };
      this.buf = this.buf.subarray(end + 2);
    }
  }
  read(after = 0) {
    return this.latest && this.latest.seq > after ? this.latest : null;
  }
}
function supportsWgc(ffmpeg, spawnProcess = spawn) {
  return new Promise(resolve => {
    let p;
    try {
      p = spawnProcess(ffmpeg, ['-hide_banner', '-h', 'filter=gfxcapture'], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch {
      return resolve(false);
    }
    let done = false,
      output = '';
    const finish = ok => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => {
      try {
        p.kill();
      } catch {}
      finish(false);
    }, 5000);
    const collect = b => {
      output = (output + String(b)).slice(-65536);
    };
    p.stdout?.on('data', collect);
    p.stderr?.on('data', collect);
    p.once('error', () => finish(false));
    p.once('close', code =>
      finish(code === 0 && /\bcapture_cursor\b/.test(output) && /\bhwnd\b/.test(output) && /\bhmonitor\b/.test(output))
    );
  });
}
class NativeCapture {
  constructor({ ffmpeg, target, exclude, onEnded = () => {}, spawnProcess = spawn }) {
    this.ffmpeg = ffmpeg;
    this.target = target;
    this.exclude = exclude;
    this.onEnded = onEnded;
    this.spawnProcess = spawnProcess;
    this.frames = new JpegFrames();
    this.proc = null;
    this.stopped = false;
    this.ready = false;
    this.waiter = null;
  }
  async start() {
    if (this.stopped) throw Error(tr('Cattura annullata.'));
    return new Promise((resolve, reject) => {
      let finished = false;
      const settle = e => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        e ? reject(e) : resolve(true);
      };
      const fail = e => {
        if (this.stopped) {
          settle(e);
          return;
        }
        const started = this.ready;
        this.stop();
        settle(e);
        if (started) this.onEnded('native-error');
      };
      const timer = setTimeout(
        () => fail(Error(tr('Nessun fotogramma dal motore Windows. Verifica che la sorgente sia visibile.'))),
        5000
      );
      try {
        this.proc = this.spawnProcess(this.ffmpeg, captureArgs(this.target, this.exclude), {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe']
        });
      } catch (e) {
        fail(e);
        return;
      }
      this.proc.stdout.on('data', b => {
        if (this.stopped) return;
        try {
          this.frames.push(b);
          this.deliver();
          if (!this.ready && this.frames.latest) {
            this.ready = true;
            settle();
          }
        } catch (e) {
          fail(e);
        }
      });
      // Error text can contain local paths; don't put it in diagnostics.
      this.proc.stderr?.resume();
      this.proc.once('error', () => fail(Error(tr('Avvio del motore Windows non riuscito.'))));
      // An FFmpeg without gfxcapture closes at once: asked only then, so that a
      // normal start does not wait for the answer.
      this.proc.once('close', async () => {
        const lacking = !this.ready && !this.stopped && !(await supportsWgc(this.ffmpeg, this.spawnProcess));
        fail(
          Error(
            lacking
              ? tr(
                  'FFmpeg non dispone di Windows Graphics Capture (gfxcapture). Aggiorna FFmpeg oppure scegli il motore Compatibilità.'
                )
              : tr('Il motore Windows ha interrotto la cattura.')
          )
        );
      });
    });
  }
  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.frames = new JpegFrames();
    this.waiter?.finish(null);
    try {
      this.proc?.kill();
    } catch {}
  }
  read(after) {
    return this.stopped ? null : this.frames.read(after);
  }
  deliver() {
    const w = this.waiter;
    if (w) {
      const frame = this.read(w.after);
      if (frame) w.finish(frame);
    }
  }
  // One pending consumer, one latest frame. Never queue older JPEGs or
  // retain a request after source release. Timeout is bounded for stalled input.
  waitForFrame(after, ms = 300) {
    const frame = this.read(after);
    if (frame || this.stopped || this.waiter) return Promise.resolve(frame);
    return new Promise(resolve => {
      let timer;
      const finish = value => {
        clearTimeout(timer);
        if (this.waiter?.finish === finish) this.waiter = null;
        resolve(value);
      };
      this.waiter = { after, finish };
      timer = setTimeout(() => finish(null), Math.max(1, Math.min(500, ms)));
    });
  }
}
module.exports = { NativeCapture, JpegFrames, captureArgs, supportsWgc };
