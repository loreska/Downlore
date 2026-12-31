'use strict';
// The section that replaces the one of electron-builder: a new version of the
// builder must not lose it silently.
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const { patched } = require('../build/splash'),
  { measure } = require('../build/measure');
const { LINES } = require('../waiting-lines'),
  EN = require('../lang-en');
const template = fs
  .readFileSync(
    path.join(path.dirname(require.resolve('app-builder-lib/package.json')), 'templates', 'nsis', 'portable.nsi'),
    'utf8'
  )
  .replace(/\r\n/g, '\n');
const join = path.win32.join,
  once = patched(template, 'C:\\a $b', join);
assert.equal(patched(once, 'C:\\a $b', join), once, 'repeating it changes nothing');
assert(once.includes('"C:\\a $$b\\dist\\win-unpacked\\resources\\splash\\Downlore.Splash.exe"'), 'a $ is not a variable');
assert(!/@[A-Z_]+@/.test(once), 'every path is filled in');
assert(!once.includes('extractEmbeddedAppPackage'), 'nothing is written twice');
assert(once.indexOf('Exec \'"$PLUGINSDIR\\Downlore.Splash.exe" $9\'') < once.indexOf('CreateMutex'), 'the window comes first');
assert.equal(once.split('\nSection\n').length, 2);
assert.throws(() => patched('Section "other"\n', 'x'), /è cambiato/);
assert.throws(() => patched('SetSilent silent\nSection\n  Something else\nSectionEnd\n', 'x'), /è cambiato/);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'measure-'));
fs.mkdirSync(path.join(dir, 'b'));
fs.writeFileSync(path.join(dir, 'a.txt'), '12345');
fs.writeFileSync(path.join(dir, 'b', 'c.txt'), '678');
const first = measure(dir);
assert.deepEqual([first.files, first.bytes], [2, 8]);
fs.writeFileSync(path.join(dir, 'b', 'c.txt'), '679');
assert.notEqual(measure(dir).id, first.id, 'same sizes, different program: another folder');
fs.rmSync(dir, { recursive: true });

assert(LINES.every(l => EN[l]));
const { build } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
assert(!build.portable?.splashImage);
assert.deepEqual(build.electronLanguages, ['it', 'en-US']);
console.log('PASS: portable EXE: animated window first, files kept between starts');
