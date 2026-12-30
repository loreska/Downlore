'use strict';
// Background update of yt-dlp. The installed engine stays usable all the time:
// a copy updates itself, is tried, and takes the place of the original only
// when nothing is running. Any problem leaves things as they were.
const fs = require('node:fs'),
  fsp = fs.promises,
  path = require('node:path'),
  crypto = require('node:crypto'),
  { execFile } = require('node:child_process');
const EVERY = 20 * 60 * 60 * 1000,
  LEFTOVER = /^\.update-[\w-]+\.exe(?:\.old)?$/;
async function digest(file) {
  const hash = crypto.createHash('sha256');
  for await (const part of fs.createReadStream(file)) hash.update(part);
  return hash.digest('hex');
}
function createRefresh({
  bin,
  idle,
  execute = execFile,
  now = Date.now,
  wait = ms => new Promise(r => setTimeout(r, ms).unref?.())
}) {
  let child = null,
    closed = false,
    task = null;
  const target = () => path.join(bin(), 'yt-dlp.exe'),
    stamp = () => path.join(bin(), '.update-check');
  const call = (file, args, timeout) =>
    new Promise((resolve, reject) => {
      child = execute(file, args, { windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024 }, (error, out) => {
        child = null;
        error ? reject(error) : resolve(String(out).trim());
      });
    });
  async function recent(channel) {
    try {
      const s = JSON.parse(await fsp.readFile(stamp(), 'utf8'));
      return s.channel === channel && now() - s.at < EVERY && s.at <= now();
    } catch {
      return false;
    }
  }
  async function clean() {
    try {
      for (const n of await fsp.readdir(bin())) if (LEFTOVER.test(n)) await fsp.unlink(path.join(bin(), n)).catch(() => {});
    } catch {}
  }
  async function refresh(channel) {
    if (closed || (await recent(channel))) return null;
    await clean();
    const copy = path.join(bin(), '.update-' + crypto.randomUUID() + '.exe');
    try {
      await fsp.copyFile(target(), copy);
      const before = await digest(copy);
      await call(copy, ['--ignore-config', '--update-to', channel], 180000);
      if (closed) return null;
      const changed = (await digest(copy)) !== before,
        version = changed ? await call(copy, ['--version'], 60000) : '';
      const checked = () => fsp.writeFile(stamp(), JSON.stringify({ at: now(), channel }));
      if (!changed || !version) {
        await checked();
        return null;
      }
      while (!idle()) {
        if (closed) return null;
        await wait(5000);
      }
      if (closed) return null;
      // No await between the check and the exchange: nothing can start meanwhile.
      fs.copyFileSync(target(), target() + '.bak');
      fs.renameSync(copy, target());
      await checked();
      return version;
    } finally {
      await clean();
    }
  }
  return {
    refresh: channel =>
      task ||
      (task = refresh(channel).finally(() => {
        task = null;
      })),
    stop() {
      closed = true;
      try {
        child?.kill();
      } catch {}
    }
  };
}
module.exports = { createRefresh, EVERY };
