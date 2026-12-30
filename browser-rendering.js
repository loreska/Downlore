'use strict';
const { tr } = require('./i18n');
const fs = require('node:fs'),
  path = require('node:path');
const MODES = new Set(['auto', 'software']);
function validateMode(mode) {
  if (!MODES.has(mode)) throw Error(tr('Modalità di rendering non valida.'));
  return mode;
}
function createRenderingPreference(root) {
  const file = path.join(root, 'browser-rendering.json');
  let mode = 'auto';
  try {
    mode = validateMode(JSON.parse(fs.readFileSync(file, 'utf8')).mode);
  } catch {}
  return {
    get: () => mode,
    set(next) {
      validateMode(next);
      if (next === mode) return;
      fs.mkdirSync(root, { recursive: true });
      const tmp = file + '.tmp';
      try {
        fs.writeFileSync(tmp, JSON.stringify({ mode: next }), 'utf8');
        fs.renameSync(tmp, file);
        mode = next;
      } finally {
        try {
          fs.rmSync(tmp, { force: true });
        } catch {}
      }
    }
  };
}
module.exports = { validateMode, createRenderingPreference };
