'use strict';
// Is there a newer Downlore? It only asks GitHub for the number of the latest
// published version: nothing is sent, downloaded or installed. The page that
// opens is always the one of this project, whatever the answer contains.
const fs = require('node:fs'),
  path = require('node:path');
const { tr } = require('./i18n');
const REPO = 'loreska/Downlore',
  API = 'https://api.github.com/repos/' + REPO + '/releases/latest',
  EVERY = 20 * 60 * 60 * 1000,
  VERSION = /^v?(\d{1,4})\.(\d{1,4})\.(\d{1,4})(?:-([0-9A-Za-z.-]{1,40}))?$/;
const page = version => 'https://github.com/' + REPO + '/releases/tag/v' + version;
function plain(tag) {
  const m = VERSION.exec(String(tag || '').trim());
  return m ? m.slice(1, 4).map(Number).join('.') + (m[4] ? '-' + m[4] : '') : null;
}
function newer(a, b) {
  const x = VERSION.exec(a || ''),
    y = VERSION.exec(b || '');
  if (!x || !y) return false;
  for (let i = 1; i <= 3; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) > Number(y[i]);
  // 0.9.1 comes after 0.9.1-beta.2; two betas are not compared.
  return Boolean(!x[4] && y[4]);
}
function createAppUpdate({ root, version, fetch, open, now = Date.now }) {
  const file = path.join(root, 'app-update.json');
  let task = null;
  const state = (() => {
    let v = {};
    try {
      v = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
    } catch {
      /* First time, or a broken file: start again. */
    }
    return { auto: v.auto !== false, at: Number.isFinite(v.at) ? v.at : 0, latest: plain(v.latest), ignored: plain(v.ignored) };
  })();
  function save() {
    try {
      fs.mkdirSync(root, { recursive: true });
      fs.writeFileSync(file + '.tmp', JSON.stringify(state), 'utf8');
      fs.renameSync(file + '.tmp', file);
    } catch {
      /* It will be asked again next time. */
    }
  }
  const waiting = () => (newer(state.latest, version) ? state.latest : null);
  const info = () => ({ version, auto: state.auto, available: waiting() !== state.ignored ? waiting() : null });
  async function ask() {
    const r = await fetch(API, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Downlore' },
      credentials: 'omit',
      signal: AbortSignal.timeout(8000)
    });
    // 404: nothing has been published yet.
    if (r.status === 404) return null;
    if (!r.ok) throw Error('HTTP ' + r.status);
    const text = await r.text();
    if (text.length > 1024 * 1024) throw Error('Response too large');
    const found = JSON.parse(text);
    return found.draft || found.prerelease ? null : plain(found.tag_name);
  }
  // By itself once a day, in silence; on request always, with an answer.
  async function check(asked = false) {
    if (!asked && (!state.auto || (now() - state.at < EVERY && state.at <= now()))) return info();
    try {
      state.latest = await (task ||= ask().finally(() => (task = null)));
      state.at = now();
      if (asked) state.ignored = null;
      save();
    } catch {
      if (asked) throw Error(tr('Controllo non riuscito. Verifica la connessione e riprova.'));
    }
    return info();
  }
  return {
    info,
    check,
    auto(on) {
      state.auto = on === true;
      save();
      return info();
    },
    ignore() {
      state.ignored = waiting();
      save();
      return info();
    },
    async open() {
      const v = waiting();
      if (v) await open(page(v));
      return info();
    }
  };
}
module.exports = { createAppUpdate, newer, plain, page, API, EVERY };
