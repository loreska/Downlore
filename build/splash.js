'use strict';
// The animated window of the portable EXE. electron-builder can only show a
// still picture while the EXE unpacks itself, so:
// 1. a small program is compiled with the C# compiler that is part of Windows;
// 2. the section of the portable template of electron-builder is replaced with
//    build/portable.nsi, which starts it and keeps the unpacked files.
const fs = require('node:fs'),
  path = require('node:path'),
  { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..'),
  source = path.join(__dirname, 'splash'),
  dist = path.join(root, 'splash-dist'),
  NAME = 'Downlore.Splash.exe',
  MARK = '; Downlore: what the portable EXE does.';
function compiler() {
  const windows = process.env.SystemRoot || 'C:\\Windows';
  return process.platform === 'win32'
    ? ['Framework64', 'Framework']
        .map(f => path.join(windows, 'Microsoft.NET', f, 'v4.0.30319', 'csc.exe'))
        .find(f => fs.existsSync(f))
    : 'mcs';
}
function compile() {
  const csc = compiler();
  if (!csc) throw Error('Compilatore C# di Windows non trovato (.NET Framework 4).');
  const { LINES } = require('../waiting-lines'),
    EN = require('../lang-en');
  // The hamster's own line opens.
  const lines = [LINES[1], LINES[0], ...LINES.slice(2)];
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, 'it.txt'), lines.join('\n'), 'utf8');
  fs.writeFileSync(path.join(dist, 'en.txt'), lines.map(l => EN[l]).join('\n'), 'utf8');
  const out = path.join(dist, NAME);
  fs.rmSync(out, { force: true });
  execFileSync(
    csc,
    [
      '/nologo',
      '/target:winexe',
      '/optimize+',
      '/out:' + out,
      '/win32icon:' + path.join(__dirname, 'icon.ico'),
      ...(process.platform === 'win32' ? ['/codepage:65001', '/win32manifest:' + path.join(source, 'Splash.manifest')] : []),
      '/reference:System.dll,System.Drawing.dll,System.Windows.Forms.dll',
      '/resource:' + path.join(source, 'logo.png') + ',logo.png',
      '/resource:' + path.join(dist, 'it.txt') + ',it.txt',
      '/resource:' + path.join(dist, 'en.txt') + ',en.txt',
      path.join(source, 'Splash.cs')
    ],
    { stdio: 'inherit' }
  );
  for (const f of ['it.txt', 'en.txt']) fs.rmSync(path.join(dist, f));
  return out;
}
// The copy inside win-unpacked is used because by then it has been signed.
function patched(template, base, join = path.join) {
  const parts = /^([\s\S]*?\n)Section\n([\s\S]*?)SectionEnd\n/.exec(template),
    old = parts?.[2] || '';
  if (
    !parts ||
    !parts[1].includes('SetSilent silent') ||
    !(old.includes(MARK) || (old.includes('extractEmbeddedAppPackage') && old.includes('ExecWait')))
  )
    throw Error('Il modello portable di electron-builder è cambiato: rivedi build/splash.js.');
  const unpacked = join(base, 'dist', 'win-unpacked'),
    values = {
      SPLASH_NAME: NAME,
      SPLASH: join(unpacked, 'resources', 'splash', NAME).replace(/\$/g, '$$$$'),
      MEASURE: join(base, 'build', 'measure.js'),
      UNPACKED: unpacked,
      MEASURED: join(base, 'splash-dist', 'measured.nsh')
    };
  const include = '!include "FileFunc.nsh"\n';
  return (
    (parts[1].includes(include) ? '' : include) +
    parts[1] +
    fs
      .readFileSync(path.join(__dirname, 'portable.nsi'), 'utf8')
      .replace(/\r\n/g, '\n')
      .replace(/@([A-Z_]+)@/g, (_, k) => values[k])
  );
}
function main() {
  compile();
  const template = path.join(path.dirname(require.resolve('app-builder-lib/package.json')), 'templates', 'nsis', 'portable.nsi');
  const text = fs.readFileSync(template, 'utf8').replace(/\r\n/g, '\n');
  fs.writeFileSync(template, patched(text, root), 'utf8');
  console.log('Schermata animata pronta: ' + NAME);
}
module.exports = { patched, compile };
if (require.main === module)
  try {
    main();
  } catch (e) {
    console.error('\n' + (e.message || e));
    process.exitCode = 1;
  }
