'use strict';
// Crea l'EXE portable firmato con il certificato di SimplySign.
// Uso: npm run build:firmato, dopo l'accesso in SimplySign Desktop.
// Con più certificati: $env:DOWNLORE_CERT="impronta" prima del comando.
const path = require('node:path'),
  fs = require('node:fs'),
  os = require('node:os'),
  { execFileSync } = require('node:child_process');
const root = path.join(__dirname, '..'),
  CODE_SIGNING = '1.3.6.1.5.5.7.3.3';
const powershell = script =>
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8;' + script],
    {
      encoding: 'utf8',
      windowsHide: true
    }
  ).trim();
function installed() {
  const text = powershell(
    "@(Get-ChildItem Cert:\\CurrentUser\\My | ForEach-Object { [pscustomobject]@{ thumbprint=$_.Thumbprint; name=$_.GetNameInfo('SimpleName',$false); issuer=$_.Issuer; key=$_.HasPrivateKey; from=$_.NotBefore.ToUniversalTime().ToString('o'); to=$_.NotAfter.ToUniversalTime().ToString('o'); usage=@($_.EnhancedKeyUsageList | ForEach-Object { $_.ObjectId }) } }) | ConvertTo-Json -Compress"
  );
  return text ? [].concat(JSON.parse(text)) : [];
}
const clean = value =>
  String(value || '')
    .replace(/[^0-9a-f]/gi, '')
    .toUpperCase();
// One certificate and no doubts, or an explanation of what to do.
function choose(list, wanted = '', now = Date.now()) {
  const usable = list.filter(
    c => c.key && [].concat(c.usage || []).includes(CODE_SIGNING) && Date.parse(c.from) <= now && Date.parse(c.to) > now
  );
  if (clean(wanted)) {
    const found = usable.find(c => clean(c.thumbprint) === clean(wanted));
    if (!found)
      throw Error(
        'Il certificato indicato in DOWNLORE_CERT non è disponibile. Accedi in SimplySign Desktop e controlla l’impronta.'
      );
    return found;
  }
  if (!usable.length)
    throw Error(
      'Nessun certificato di firma disponibile. Apri SimplySign Desktop, accedi con il codice dell’app sul telefono e riprova.'
    );
  const certum = usable.filter(c => /certum|asseco/i.test(c.issuer)),
    options = certum.length ? certum : usable;
  if (options.length > 1)
    throw Error(
      'Ci sono più certificati. Scegline uno e riprova, per esempio con $env:DOWNLORE_CERT="' +
        options[0].thumbprint +
        '"\n' +
        options.map(c => '  ' + c.thumbprint + '  ' + c.name + ', scade il ' + c.to.slice(0, 10)).join('\n')
    );
  return options[0];
}
// The certificate stays in Windows also when SimplySign is disconnected: only a
// real signature tells whether the key can be used. It is made as the final one
// is, with the same signtool, on a copy of a small Windows program.
function findSigntool(dir, depth = 5) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isFile() && e.name.toLowerCase() === 'signtool.exe' && path.basename(dir).toLowerCase() === 'x64') return full;
    if (e.isDirectory() && depth > 0) {
      const found = findSigntool(full, depth - 1);
      if (found) return found;
    }
  }
  return null;
}
// 'ok', or what the tool answered. null: nothing to try with.
function signScrap(cert, { signtool, sample, run = execFileSync }) {
  if (!signtool) return null;
  const scrap = path.join(os.tmpdir(), 'downlore-firma-' + process.pid + '.exe');
  try {
    fs.copyFileSync(sample, scrap);
    run(signtool, ['sign', '/sha1', clean(cert.thumbprint), '/s', 'My', '/fd', 'sha256', scrap], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return 'ok';
  } catch (e) {
    return (
      (String(e.stdout || '') + String(e.stderr || '')).match(/SignTool Error: [^\r\n]+/)?.[0] ||
      String(e.message || e).split('\n')[0]
    );
  } finally {
    fs.rmSync(scrap, { force: true });
  }
}
function tryKey(cert) {
  const answer = signScrap(cert, {
    signtool: findSigntool(path.join(process.env.LOCALAPPDATA || '', 'electron-builder', 'Cache')),
    sample: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'help.exe')
  });
  if (answer === 'ok') return console.log('Chiave di firma pronta: prova riuscita.');
  if (answer === null) return console.log('Prima compilazione su questo PC: la chiave si proverà durante la firma.');
  throw Error(
    [
      'La chiave del certificato non risponde. Non ho compilato nulla.',
      'Risposta: ' + answer,
      '',
      'Il certificato si vede anche quando SimplySign è scollegato, quindi:',
      '1. icona di SimplySign vicino all’orologio, tasto destro, scollegati ed esci dal programma;',
      '2. riapri SimplySign Desktop e collegati con il codice dell’app sul telefono;',
      '3. controlla che nell’elenco dei certificati di SimplySign compaia ' + cert.name + ';',
      '4. riprova con: node build/firma.js --controlla'
    ].join('\n')
  );
}
// The antivirus reads the files just created and holds them for a moment.
const held = e => /EBUSY|EPERM|EACCES/.test(String(e?.code) + String(e?.message || e));
async function insist(action, { times = 4, wait = 8000, say = console.log } = {}) {
  for (let i = 1; ; i++)
    try {
      return await action();
    } catch (e) {
      if (i >= times || !held(e)) throw e;
      say(
        'Un file è occupato da un altro programma, di solito l’antivirus. Riprovo tra poco (' + i + ' di ' + (times - 1) + ')…'
      );
      await new Promise(resolve => setTimeout(resolve, wait));
    }
}
async function main() {
  if (process.platform !== 'win32') throw Error('La firma funziona solo su Windows.');
  const cert = choose(installed(), process.env.DOWNLORE_CERT);
  console.log('Certificato: ' + cert.name + ', scade il ' + cert.to.slice(0, 10));
  tryKey(cert);
  if (process.argv.includes('--controlla')) return;
  const { build, Platform } = require('electron-builder'),
    config = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).build;
  config.win.signtoolOptions = { ...config.win.signtoolOptions, certificateSha1: clean(cert.thumbprint) };
  // Without a signature there must be no file that looks ready.
  config.forceCodeSigning = true;
  const files = (
    await insist(() =>
      build({
        projectDir: root,
        targets: Platform.WINDOWS.createTarget('portable'),
        config: structuredClone(config),
        publish: 'never'
      })
    )
  ).filter(f => /\.exe$/i.test(f));
  if (!files.length) throw Error('Nessun EXE creato.');
  for (const file of files) {
    const s = JSON.parse(
      powershell(
        "$s=Get-AuthenticodeSignature -LiteralPath '" +
          file.replace(/'/g, "''") +
          "'; [pscustomobject]@{ status=[string]$s.Status; thumbprint=$s.SignerCertificate.Thumbprint; stamped=[bool]$s.TimeStamperCertificate } | ConvertTo-Json -Compress"
      )
    );
    if (s.status !== 'Valid' || clean(s.thumbprint) !== clean(cert.thumbprint))
      throw Error('Firma non valida (' + s.status + '): ' + file);
    if (!s.stamped)
      throw Error(
        'Manca la marca temporale: alla scadenza del certificato la firma non varrebbe più. Controlla la rete e riprova.'
      );
    console.log('Firmato e verificato: ' + file);
  }
}
module.exports = { choose, insist, findSigntool, signScrap };
if (require.main === module)
  main().catch(e => {
    console.error('\n' + (e.message || e));
    process.exitCode = 1;
  });
