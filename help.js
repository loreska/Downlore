'use strict';
// Short explanations behind the "?" buttons. Only where a choice has to be made
// and its name is not enough: what the option does, and when to choose it.
const Help = (() => {
  const tr = typeof module === 'object' && module.exports ? require('./i18n').tr : globalThis.tr;
  const FORMATS = {
    smart: [
      tr('MP4 intelligente'),
      tr(
        'La scelta giusta quasi sempre. Tiene com’è ciò che è già in H.264 e AAC, senza perdere qualità, e converte solo il resto. Si apre ovunque.'
      )
    ],
    remux: [
      tr('MP4 senza ricodifica'),
      tr('Veloce e identico all’originale. Alcuni programmi di montaggio però non aprono certi codec, come AV1 o VP9.')
    ],
    original: [tr('Originale'), tr('Il file come arriva dal sito, di solito in MKV. Per archiviare, più che per montare.')],
    mp4: [
      'MP4 H.264',
      tr('Converte sempre, con fotogrammi a ritmo costante. Usalo se MP4 intelligente dà problemi nel montaggio.')
    ],
    prores: ['ProRes 422', tr('Scorre fluido nel montaggio. File molto grandi.')],
    proxy: ['ProRes Proxy', tr('ProRes leggero e di qualità ridotta: per montare su un PC lento, non per il video finale.')],
    dnx: ['DNxHR HQ', tr('L’alternativa a ProRes, di casa in Avid. File molto grandi.')],
    wav: ['WAV', tr('Solo audio, senza compressione.')],
    mp3: ['MP3', tr('Solo audio, leggero.')]
  };
  const only = (...names) => names.map(n => [n, ...FORMATS[n]]);
  const TOPICS = {
    format: {
      title: tr('Quale formato scegliere'),
      list: only('smart', 'remux', 'original', 'mp4', 'prores', 'proxy', 'dnx', 'wav', 'mp3'),
      note: tr('Convertire non migliora la qualità di partenza.')
    },
    clipFormat: {
      title: tr('Formato dell’estratto'),
      list: [
        [
          'smart',
          'MP4',
          tr('H.264 e AAC, si apre ovunque. Con il taglio preciso viene convertito, per iniziare e finire sul fotogramma scelto.')
        ],
        ...only('prores', 'dnx', 'wav')
      ],
      note: tr('Il taglio rapido copia il video com’è: è sempre MP4.')
    },
    quality: {
      title: tr('Qualità'),
      text: tr(
        'Massima prende la risoluzione più alta offerta dal sito. Un numero fissa il limite: con 1080, un video in 4K viene scaricato in 1080.'
      )
    },
    interval: {
      title: tr('Intervallo'),
      text: tr(
        'Scarica solo la parte tra Da e A. Vale per tutti i link in coda. Per scegliere parti diverse, o vederle prima, usa il Clip Editor.'
      )
    },
    variants: {
      title: tr('Cosa mostrare'),
      list: [
        ['', tr('Foto e dati automatici'), tr('Cerca da solo immagine, durata e risoluzione di ogni video trovato.')],
        ['', tr('Varianti'), tr('Mostra anche le altre versioni dello stesso video, in qualità o formati diversi.')],
        ['', tr('Pubblicità'), tr('Mostra anche i video riconosciuti come spot.')]
      ]
    },
    recFormat: {
      title: tr('Formato della registrazione'),
      list: [
        ['mp4', 'MP4 (H.264)', tr('Pronto per il montaggio. La scelta consigliata.')],
        ['webm', 'WebM (VP8)', tr('Di riserva: usalo solo se con MP4 la registrazione non parte o si interrompe.')]
      ]
    },
    buffer: {
      title: tr('Buffer retroattivo'),
      text: tr(
        'Una registrazione a nastro: tiene solo gli ultimi minuti e butta il resto. Quando succede qualcosa, segni IN e OUT e salvi quel pezzo, anche se è già passato. È alternativo a Registra.'
      )
    },
    backend: {
      title: tr('Motore di cattura'),
      list: [
        [
          'auto',
          tr('Automatico, consigliato'),
          tr(
            'Usa Windows se nascondi il puntatore, Chromium se lo mostri. Se Windows non risponde passa a Chromium e te lo dice.'
          )
        ],
        ['native', 'Windows Graphics Capture', tr('Il metodo di Windows: è l’unico che sa escludere il puntatore del mouse.')],
        ['compat', tr('Compatibilità (Chromium)'), tr('Parte più in fretta, ma il puntatore si vede sempre.')]
      ]
    },
    channel: {
      title: tr('Canale del motore'),
      list: [
        ['nightly', 'Nightly', tr('Aggiornato quasi ogni giorno: segue prima i cambiamenti dei siti. Consigliato.')],
        ['stable', 'Stable', tr('Aggiornato più di rado. Usalo se una versione recente dà problemi.')]
      ]
    }
  };
  // Where the card fits without going under the web page: that is a separate
  // window, always drawn above the interface.
  function place(anchor, size, view, avoid = null) {
    const GAP = 8,
      EDGE = 10,
      limit = (value, max) => Math.max(EDGE, Math.min(value, max - EDGE)),
      left = limit(anchor.left, view.width - size.width),
      top = limit(anchor.top, view.height - size.height);
    const free = r =>
      r.left >= EDGE &&
      r.top >= EDGE &&
      r.left + size.width <= view.width - EDGE &&
      r.top + size.height <= view.height - EDGE &&
      (!avoid ||
        r.left >= avoid.right ||
        r.left + size.width <= avoid.left ||
        r.top >= avoid.bottom ||
        r.top + size.height <= avoid.top);
    const spots = [
      { left, top: anchor.bottom + GAP },
      { left, top: anchor.top - GAP - size.height },
      { left: anchor.right + GAP, top },
      { left: anchor.left - GAP - size.width, top }
    ];
    const found = spots.find(free);
    if (found) return { ...found, maxHeight: null };
    // No room for the whole card: under the page, with its own scroll.
    const start = avoid && avoid.bottom < view.height - 90 ? avoid.bottom + 4 : EDGE;
    const from = Math.max(start, Math.min(anchor.top, view.height - EDGE - size.height));
    return {
      left: limit(anchor.right + GAP, view.width - size.width),
      top: from,
      maxHeight: Math.max(80, view.height - from - EDGE)
    };
  }
  return { TOPICS, place };
})();
if (typeof module === 'object' && module.exports) module.exports = Help;
else {
  const card = document.getElementById('helpCard');
  let opener = null;
  const node = (tag, text, cls = '') => {
    const e = document.createElement(tag);
    e.textContent = text;
    if (cls) e.className = cls;
    return e;
  };
  const shown = id => {
    const r = document.getElementById(id)?.getBoundingClientRect();
    return r && r.width > 20 && r.height > 20 ? r : null;
  };
  function showHelp(button) {
    const topic = Help.TOPICS[button.dataset.help],
      current = // An element that follows the queue uses the format of the queue.
        document.getElementById(button.dataset.for || '')?.value ||
        (button.dataset.help === 'format' ? document.getElementById('preset').value : '');
    if (!topic) return;
    card.replaceChildren(node('strong', topic.title));
    if (topic.text) card.append(node('p', topic.text));
    if (topic.list) {
      const list = node('dl', '');
      for (const [value, name, text] of topic.list) {
        const row = node('div', '', value && value === current ? 'current' : '');
        row.append(node('dt', name), node('dd', text));
        list.append(row);
      }
      card.append(list);
    }
    if (topic.note) card.append(node('small', topic.note, 'muted'));
    card.style.maxHeight = '';
    card.classList.toggle('wide', (topic.list?.length || 0) > 4);
    const from = button.getBoundingClientRect(),
      page = shown('recBrowserViewport') || shown('finderViewport');
    // In the narrow column beside the page the card takes the room there is.
    card.style.maxWidth = page && from.left >= page.right ? innerWidth - page.right - 20 + 'px' : '';
    card.showPopover();
    const box = card.getBoundingClientRect(),
      spot = Help.place(from, { width: box.width, height: box.height }, { width: innerWidth, height: innerHeight }, page);
    card.style.left = spot.left + 'px';
    card.style.top = spot.top + 'px';
    if (spot.maxHeight) card.style.maxHeight = spot.maxHeight + 'px';
    opener = button;
    button.setAttribute('aria-expanded', 'true');
  }
  let closedBy = null;
  for (const button of document.querySelectorAll('[data-help]')) {
    button.setAttribute('aria-expanded', 'false');
    // Pressing the button of an open card closes it: the browser has already
    // done so when the click arrives.
    button.addEventListener('pointerdown', () => {
      closedBy = opener === button ? button : null;
    });
    button.addEventListener('click', e => {
      e.preventDefault();
      if (closedBy === button) closedBy = null;
      else showHelp(button);
    });
  }
  card.addEventListener('toggle', e => {
    if (e.newState !== 'closed' || !opener) return;
    opener.setAttribute('aria-expanded', 'false');
    opener = null;
  });
  addEventListener('resize', () => card.matches(':popover-open') && card.hidePopover());
}
