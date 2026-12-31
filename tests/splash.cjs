'use strict';
// The hook in the portable template of electron-builder: a new version of the
// builder must not lose it silently.
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  path = require('node:path');
const { patched } = require('../build/splash');
const { LINES } = require('../waiting-lines'),
  EN = require('../lang-en');
const template = fs.readFileSync(
  path.join(path.dirname(require.resolve('app-builder-lib/package.json')), 'templates', 'nsis', 'portable.nsi'),
  'utf8'
);
const once = patched(template.replace(/\r\n/g, '\n'), 'C:\\a $b\\Downlore.Splash.exe');
assert.equal(patched(once, 'C:\\a $b\\Downlore.Splash.exe'), once, 'repeating it changes nothing');
assert(once.includes('"C:\\a $$b\\Downlore.Splash.exe"'), 'a $ in the path is not a variable');
assert(once.indexOf('Exec \'"$PLUGINSDIR\\Downlore.Splash.exe" $9\'') < once.indexOf('extractEmbeddedAppPackage'));
assert.throws(() => patched('Section "other"\n', 'x'), /è cambiato/);
assert(LINES.every(l => EN[l]));
assert(!JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')).build.portable?.splashImage);
console.log('PASS: animated window hooked into the portable EXE, once and before unpacking');
