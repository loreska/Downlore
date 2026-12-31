'use strict';
// The short tour of the first start: one card for each section. It can be
// skipped and opened again from Settings.
(() => {
  const SEEN = 'downlore-guide';
  const frame = body => `<svg viewBox="0 0 400 150">${body}</svg>`,
    row = (y, color, part) =>
      `<rect class="g-panel" x="60" y="${y}" width="280" height="32" rx="7"/><rect x="68" y="${y + 6}" width="34" height="20" rx="4" fill="${color}" opacity=".75"/><rect class="g-line" x="112" y="${y + 8}" width="110" height="5" rx="2.5"/><rect class="g-track" x="112" y="${y + 20}" width="190" height="4" rx="2"/><rect x="112" y="${y + 20}" width="${190 * part}" height="4" rx="2" fill="${color}"/>`,
    bars = Array.from({ length: 52 }, (_, i) => {
      const h = 5 + Math.abs(Math.sin(i * 0.9) * Math.cos(i * 0.33)) * 24;
      return `<rect class="g-line" x="${54 + i * 5.7}" y="${(92 - h / 2).toFixed(1)}" width="3" height="${h.toFixed(1)}" rx="1.5"/>`;
    }).join('');
  const STEPS = [
    {
      page: 'download',
      title: 'Downloader',
      text: tr('Incolla uno o più link, scegli il formato e premi Avvia coda. Puoi mettere in pausa e riprendere quando vuoi.'),
      tip: tr('Se hai dubbi sul formato, lascia MP4 intelligente.'),
      art: frame(row(16, 'var(--blue)', 0.72) + row(58, 'var(--violet)', 0.4) + row(100, 'var(--amber)', 0.22))
    },
    {
      page: 'finder',
      title: 'Media Finder',
      text: tr('Naviga come in un browser: Downlore elenca i video della pagina che stai guardando.'),
      tip: tr('Se un contenuto è protetto da DRM te lo dice: puoi guardarlo, ma non scaricarlo o registrarlo.'),
      art: frame(
        `<rect class="g-panel" x="50" y="14" width="200" height="122" rx="8"/><rect class="g-track" x="60" y="22" width="180" height="12" rx="6"/><rect x="60" y="44" width="180" height="82" rx="5" fill="var(--violet)" opacity=".22"/><path d="M140 70v30l25-15z" fill="var(--lilac)"/>` +
          [14, 56, 98]
            .map(
              (y, i) =>
                `<rect class="g-panel" x="264" y="${y}" width="92" height="36" rx="7"/><rect x="271" y="${y + 8}" width="28" height="20" rx="3" fill="${['var(--violet)', 'var(--blue)', 'var(--green)'][i]}" opacity=".7"/><rect class="g-line" x="306" y="${y + 10}" width="42" height="5" rx="2.5"/><rect class="g-track" x="306" y="${y + 21}" width="28" height="5" rx="2.5"/>`
            )
            .join('')
      )
    },
    {
      page: 'clip',
      title: 'Clip Editor',
      text: tr('Segna l’inizio con I e la fine con O, e tieni solo le parti che ti servono: in file separati o unite in uno.'),
      tip: tr('Con J, K e L ti muovi nel video, come nei programmi di montaggio.'),
      art: frame(
        `<rect class="g-panel" x="44" y="40" width="312" height="74" rx="8"/>${bars}<rect x="96" y="46" width="78" height="62" fill="var(--violet)" opacity=".28"/><rect x="222" y="46" width="90" height="62" fill="var(--amber)" opacity=".28"/>` +
          [96, 174, 222, 312]
            .map(
              (v, i) =>
                `<rect x="${v - 1.5}" y="42" width="3" height="70" rx="1.5" fill="${i < 2 ? 'var(--lilac)' : 'var(--amber)'}"/>`
            )
            .join('') +
          `<text x="96" y="32">IN</text><text x="174" y="32">OUT</text><text x="222" y="32">IN</text><text x="312" y="32">OUT</text>`
      )
    },
    {
      page: 'recorder',
      title: 'Live Recorder',
      text: tr(
        'Registra una pagina web, una finestra o lo schermo, con l’audio. Il buffer conserva gli ultimi minuti, anche se non stavi registrando.'
      ),
      tip: tr('Vicino alle opzioni meno ovvie trovi un ?: lì c’è la spiegazione.'),
      art: frame(
        `<rect class="g-panel" x="100" y="12" width="200" height="112" rx="8"/><rect x="126" y="28" width="148" height="80" rx="3" fill="var(--blue)" opacity=".18"/><rect x="126" y="28" width="148" height="80" rx="3" fill="none" stroke="var(--mark)" stroke-width="2.5"/><circle class="g-rec" cx="200" cy="68" r="13" fill="var(--rec-light)"/><path class="g-stand" d="M170 138h60"/>`
      )
    }
  ];
  const $g = id => document.getElementById(id),
    dialog = $g('guide');
  let at = 0;
  function show(i) {
    at = i;
    const s = STEPS[i],
      last = i === STEPS.length - 1;
    $g('guideArt').innerHTML = s.art;
    $g('guideTitle').textContent = s.title;
    $g('guideText').textContent = s.text;
    $g('guideTip').textContent = s.tip;
    $g('guideDots').innerHTML = STEPS.map((_, n) => `<i${n === i ? ' class="on"' : ''}></i>`).join('');
    $g('guideDots').setAttribute('aria-label', tr('Passo {0} di {1}', i + 1, STEPS.length));
    $g('guideBack').hidden = i === 0;
    $g('guideSkip').hidden = last;
    $g('guideTry').textContent = tr('Vai alla sezione');
    $g('guideNext').textContent = last ? tr('Inizia') : tr('Avanti');
  }
  function open() {
    // The web page would be drawn over the card.
    page('download');
    if ($g('downloadPage').hidden) return;
    show(0);
    dialog.showModal();
    $g('guideNext').focus();
  }
  dialog.onclose = () => {
    try {
      localStorage.setItem(SEEN, '1');
    } catch {
      /* It will be shown again. */
    }
  };
  $g('guideSkip').onclick = () => dialog.close();
  $g('guideBack').onclick = () => show(at - 1);
  $g('guideNext').onclick = () => (at < STEPS.length - 1 ? show(at + 1) : dialog.close());
  $g('guideTry').onclick = () => {
    dialog.close();
    page(STEPS[at].page);
  };
  dialog.onkeydown = e => {
    // The shortcuts of the sections do not work under the card.
    e.stopPropagation();
    if (e.key === 'ArrowRight' && at < STEPS.length - 1) show(at + 1);
    if (e.key === 'ArrowLeft' && at > 0) show(at - 1);
  };
  $g('openGuide').onclick = open;
  let seen = true;
  try {
    seen = localStorage.getItem(SEEN) === '1';
  } catch {
    /* Without storage it would come back at every start. */
  }
  if (!seen) open();

  // Nothing to see here.
  let clicks = 0,
    since = 0;
  const load = src =>
    new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.onload = resolve;
      s.onerror = reject;
      document.head.append(s);
    });
  $g('brand').onclick = async () => {
    const now = Date.now();
    clicks = now - since < 700 ? clicks + 1 : 1;
    since = now;
    if (clicks < 7) return;
    clicks = 0;
    if (running || !$g('recIndicator').hidden) return;
    page('download');
    if ($g('downloadPage').hidden) return;
    try {
      if (!window.Arcade) {
        await load('arcade-core.js');
        await load('arcade.js');
      }
      window.Arcade.start();
    } catch (e) {
      console.error(e);
    }
  };
})();
