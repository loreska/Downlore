'use strict';
// The animated window of the portable EXE. electron-builder can only show a
// still picture while the EXE unpacks itself, so:
// 1. a small program is compiled with the C# compiler that is part of Windows;
// 2. the portable template of electron-builder starts it before unpacking.
const fs = require('node:fs'),
  path = require('node:path'),
  { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..'),
  source = path.join(__dirname, 'splash'),
  dist = path.join(root, 'splash-dist'),
  NAME = 'Downlore.Splash.exe',
  MARK = '; Downlore: animated window';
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
function patched(template, exe) {
  const clean = template.replace(new RegExp('\\n  ' + MARK + '[\\s\\S]*?' + MARK + ' end\\n'), '\n');
  const at = '\nSection\n';
  if (clean.split(at).length !== 2 || !clean.includes('SetSilent silent') || !clean.includes('extractEmbeddedAppPackage'))
    throw Error('Il modello portable di electron-builder è cambiato: rivedi build/splash.js.');
  return clean.replace(
    at,
    () => `${at}  ${MARK}
  InitPluginsDir
  SetOutPath $PLUGINSDIR
  File "/oname=${NAME}" "${exe.replace(/\$/g, '$$$$')}"
  System::Call 'kernel32::GetCurrentProcessId() i .r9'
  Exec '"$PLUGINSDIR\\${NAME}" $9'
  ${MARK} end
`
  );
}
function main() {
  compile();
  const template = path.join(path.dirname(require.resolve('app-builder-lib/package.json')), 'templates', 'nsis', 'portable.nsi');
  const text = fs.readFileSync(template, 'utf8').replace(/\r\n/g, '\n');
  fs.writeFileSync(template, patched(text, path.join(root, 'dist', 'win-unpacked', 'resources', 'splash', NAME)), 'utf8');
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
