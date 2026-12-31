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
// real signature, on a scrap file, tells whether the key can be used.
function tryKey(cert) {
  const scrap = path.join(os.tmpdir(), 'downlore-firma-' + process.pid + '.ps1');
  fs.writeFileSync(scrap, '1\r\n');
  let status = '';
  try {
    status = powershell(
      "$c=Get-Item 'Cert:\\CurrentUser\\My\\" +
        clean(cert.thumbprint) +
        "'; $f='" +
        scrap.replace(/'/g, "''") +
        "'; try { $null=Set-AuthenticodeSignature -LiteralPath $f -Certificate $c -HashAlgorithm SHA256 -ErrorAction Stop } catch {}; [string](Get-AuthenticodeSignature -LiteralPath $f).Status"
    );
  } finally {
    fs.rmSync(scrap, { force: true });
  }
  if (!status || status === 'NotSigned')
    throw Error(
      'SimplySign non è connesso: il certificato c’è, ma la chiave non risponde. Apri SimplySign Desktop, connettiti con il codice dell’app sul telefono e riprova.'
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
  console.log('Chiave di firma pronta.');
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
module.exports = { choose, insist };
if (require.main === module)
  main().catch(e => {
    console.error('\n' + (e.message || e));
    process.exitCode = 1;
  });
