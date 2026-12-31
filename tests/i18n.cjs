'use strict';
// English is complete: every Italian sentence shown by the interface has its
// line in lang-en.js, with the same placeholders, and no line is left over.
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const base = path.join(__dirname, '..'),
  I = require('../i18n'),
  EN = require('../lang-en'),
  language = require('../language');
const used = new Set();
const marks = s => (s.match(/\{\d\}/g) || []).sort().join();

/* The language follows the system */ {
  for (const l of ['it', 'it-IT', 'it-CH', 'IT_it']) assert.equal(I.choose(l), 'it', l);
  for (const l of ['en-US', 'en', 'fr', 'de-DE', 'es', 'ja', 'ita', '', undefined, null])
    assert.equal(I.choose(l), 'en', String(l));
  assert.equal(I.choose('it-IT', 'en'), 'en');
  assert.equal(I.choose('en-US', 'it'), 'it');
  assert.equal(I.choose('it-IT', 'auto'), 'it');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-lang-'));
  assert.equal(language.read(root), 'auto');
  language.write(root, 'en');
  assert.equal(language.read(root), 'en');
  assert.throws(() => language.write(root, '../x'));
  fs.writeFileSync(path.join(root, 'language.json'), '{broken');
  assert.equal(language.read(root), 'auto');
  fs.rmSync(root, { recursive: true });
}

/* Sentences in the code */ {
  const literal = /\btr\(\s*'((?:[^'\\]|\\.)*)'/g;
  for (const f of fs.readdirSync(base).filter(f => f.endsWith('.js') && !['i18n.js', 'lang-en.js'].includes(f))) {
    const source = fs.readFileSync(path.join(base, f), 'utf8');
    for (const m of source.matchAll(literal)) {
      const key = m[1].replace(/\\n/g, '\n').replace(/\\(.)/g, '$1');
      used.add(key);
      assert(
        Object.hasOwn(EN, key) || !/[a-zàèéìòù]{4}/i.test(key.replace(/\{\d\}/g, '')) || SAME(key),
        f + ': manca in inglese: ' + key
      );
    }
    // Accented words outside tr() are texts that would stay in Italian.
    source.split('\n').forEach((line, i) => {
      if (/^\s*(?:\/\/|\*|\/\*)/.test(line) || f === 'ripara-registrazione.js') return;
      for (const m of line.matchAll(/'((?:[^'\\]|\\.)*[a-z][àèéìòù’](?:[^'\\]|\\.)*)'/g))
        assert(
          used.has(m[1].replace(/\\(.)/g, '$1')) || Object.hasOwn(EN, m[1].replace(/\\n/g, '\n')),
          f + ':' + (i + 1) + ' fuori da tr(): ' + m[1]
        );
    });
  }
}
/* The same word outside tr(), without accents to give it away */ {
  const words =
    /'(?:[^'\\]|\\.)*\b(?:circa|annullat[aei]|elimina|regola|di|il|la|le|gli|del|della|dei|con|che|nel|alla|una|per|non|scegli|apri|chiudi|salva|nessun[ao]?|durata|anteprima|finestra|pagina|elementi|intervallo|estratto)\b(?:[^'\\]|\\.)*'/i;
  for (const f of fs.readdirSync(base).filter(f => f.endsWith('.js') && !['lang-en.js', 'ripara-registrazione.js'].includes(f)))
    fs.readFileSync(path.join(base, f), 'utf8')
      .replace(/\btr\(\s*'(?:[^'\\]|\\.)*'/g, 'tr(0')
      .split('\n')
      .forEach((line, i) => {
        if (/^\s*(?:\/\/|\*|\/\*)/.test(line)) return;
        const m = words.exec(line.replace(/Annullato; arresto[^']*/, ''));
        assert(!m || /^'[a-z-]+'$|^'[/\\]/.test(m[0]), f + ':' + (i + 1) + ' fuori da tr(): ' + (m && m[0]));
      });
}
/* A sentence that has its English line is never used bare */ {
  const states =
    /^(?:Completato|Errore|Interrotto|Annullato|In corso|In pausa|In attesa|Chiusura in corso|alta|media|bassa|Annullato; .*)$/;
  for (const f of fs.readdirSync(base).filter(f => f.endsWith('.js') && !['lang-en.js', 'ripara-registrazione.js'].includes(f)))
    for (const m of fs.readFileSync(path.join(base, f), 'utf8').matchAll(/(tr\(\s*)?'((?:[^'\\\n]|\\.)+)'/g)) {
      const s = m[2].replace(/\\(.)/g, '$1').trim();
      assert(m[1] || states.test(s) || !Object.hasOwn(EN, s), f + ' fuori da tr(): ' + s);
    }
}
/* Texts in the page */ {
  const html = fs
    .readFileSync(path.join(base, 'index.html'), 'utf8')
    .replace(/^[\s\S]*?<body/, '<body')
    .replace(/<script[\s\S]*?<\/script>/g, '');
  const plain = s =>
    s
      .replace(/&amp;/g, '&')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/\s+/g, ' ')
      .trim();
  const texts = [
    ...[...html.matchAll(/>([^<>]+)</g)].map(m => plain(m[1])),
    ...[...html.matchAll(/\s(?:title|placeholder|aria-label)="([^"]+)"/g)].map(m => plain(m[1]))
  ].filter(s => /[a-zà-ù]{2}/i.test(s));
  for (const s of texts) {
    used.add(s);
    assert(Object.hasOwn(EN, s) || SAME(s), 'index.html: manca in inglese: ' + s);
  }
}
/* The dictionary itself */ {
  // Shown through a variable: job states, detection confidence, stored errors.
  const stored =
    'Completato|Errore|Interrotto|Annullato|In corso|In pausa|In attesa|alta|media|bassa|Chiusura in corso|Chiusura in corso…|Annullato; arresto di tutti i processi secondari non confermato';
  for (const s of stored.split('|')) used.add(s);
  for (const [it, en] of Object.entries(EN)) {
    assert(en.trim(), it);
    assert.equal(marks(en), marks(it), 'segnaposti: ' + it);
    assert(used.has(it), 'voce non usata: ' + it);
    assert(!/[àèéìòù]/.test(en), 'testo italiano: ' + en);
  }
}
/* Use */ {
  assert.equal(I.tr('In attesa'), 'In attesa');
  assert.equal(I.decimal('1.5'), '1,5');
  I.use('en');
  assert.equal(I.tr('In attesa'), 'Waiting');
  assert.equal(I.tr('Priorità alta'), 'High priority');
  assert.equal(I.tr('{0} intervalli', '$&'), '$& ranges');
  assert.equal(I.tr('testo sconosciuto {0}', 1), 'testo sconosciuto 1');
  assert.equal(I.tr('constructor'), 'constructor');
  assert.equal(I.decimal('1.5'), '1.5');
  I.use('it');
}
// Names and terms that are written the same way in the two languages.
function SAME(s) {
  return /^(?:Downlore|Downloader|Media Finder|← Media Finder|Clip Editor|Live Recorder|Browser|Smart|File|Buffer|Audio|Loop|Record|Master|Video|Report|Archive|Nightly|Stable|Italiano|English|Preset|Batch|Player|Codec: \{0\}|MP4.*|ProRes.*|DNxHR.*|WAV.*|MP3|WebM.*|by Lorelive,|0\.9\.\d.*|Windows Graphics Capture|● LIVE|LIVE.*|IN|OUT|REC|Area|Timeline|PLAYLIST|TIMELINE|FIREWALL|BUFFERING\.\.\.|software \(test\))$/.test(
    s
  );
}
console.log(
  'PASS: Italian on Italian systems, English elsewhere; ' + Object.keys(EN).length + ' texts complete in both languages'
);
