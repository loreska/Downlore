'use strict';
// The language chosen by hand in Settings, if any. It is read before the first
// window opens, so it has its own small file instead of being in the settings.
const fs = require('node:fs'),
  path = require('node:path');
const { CHOICES } = require('./i18n');
const fileOf = root => path.join(root, 'language.json');
function read(root) {
  try {
    const { language } = JSON.parse(fs.readFileSync(fileOf(root), 'utf8'));
    return CHOICES.includes(language) ? language : 'auto';
  } catch {
    return 'auto';
  }
}
function write(root, language) {
  if (!CHOICES.includes(language)) throw Error('Invalid language');
  fs.mkdirSync(root, { recursive: true });
  const temp = fileOf(root) + '.tmp';
  fs.writeFileSync(temp, JSON.stringify({ language }), 'utf8');
  fs.renameSync(temp, fileOf(root));
  return language;
}
module.exports = { read, write };
