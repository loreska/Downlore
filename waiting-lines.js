'use strict';
// Something to read while a long preparation goes on. These lines never
// replace the real state, which stays beside them, and are not read aloud.
const WaitingLines = (() => {
  const tr = typeof module === 'object' && module.exports ? require('./i18n').tr : globalThis.tr;
  const LINES = [
    tr('Sistemazione delle lucine intermittenti'),
    tr('Ripristino del motore a criceti'),
    tr('Lucidatura dei pixel, uno per uno'),
    tr('Srotolamento della pellicola digitale'),
    tr('Conteggio dei fotogrammi con il pallottoliere'),
    tr('Taratura del flusso canalizzatore'),
    tr('Riscaldamento delle valvole immaginarie'),
    tr('Trattativa sindacale con i codec'),
    tr('Raddrizzamento dei bit storti'),
    tr('Ricerca del cavo giusto nel cassetto dei cavi'),
    tr('Spolveratura del tasto REC'),
    tr('Allineamento dei pianeti e delle tracce audio'),
    tr('Rimozione del gatto dalla tastiera'),
    tr('Convincimento della barra di avanzamento'),
    tr('Annaffiatura dei server'),
    tr('Ingrassaggio degli ingranaggi virtuali'),
    tr('Piegatura della banda larga'),
    tr('Consultazione dell’oracolo dei formati'),
    tr('Ricarica della scorta di ciak'),
    tr('Pettinatura delle forme d’onda')
  ];
  // Every line once, in a random order, before any comes back.
  function deck(random = Math.random) {
    let left = [],
      last = '';
    return () => {
      if (!left.length) {
        left = [...LINES];
        for (let i = left.length - 1; i > 0; i--) {
          const k = Math.floor(random() * (i + 1));
          [left[i], left[k]] = [left[k], left[i]];
        }
        if (left.at(-1) === last) left.unshift(left.pop());
      }
      return (last = left.pop());
    };
  }
  function start(element, every = 3500) {
    if (!element) return () => {};
    const next = deck();
    const show = () => {
      element.textContent = next() + '…';
    };
    show();
    const timer = setInterval(show, every);
    return () => {
      clearInterval(timer);
      element.textContent = '';
    };
  }
  // The hamster of the first line, at work. It moves only while it is on screen:
  // the browser stops the animations of hidden elements.
  const rungs = Array.from({ length: 18 }, (_, i) => `<path d="M96 50h-7" transform="rotate(${i * 20} 52 50)"/>`).join('');
  const HAMSTER = `<svg viewBox="0 0 104 112" fill="none" stroke-linecap="round">
<path class="hw-frame" d="M52 50 26 108M52 50l26 58M16 108h72"/><circle class="hw-frame" cx="52" cy="50" r="44"/>
<g class="hw-rungs">${rungs}</g>
<g transform="translate(4 4)"><g class="hw-body">
<g class="hw-leg"><path class="hw-rear hw-far" d="M36 71l-2 10"/><path class="hw-front hw-far" d="M52 71l2 10"/></g>
<path d="M23 66c-3-1-6 1-7 3 3 2 6 1 8-1z" fill="#d99a5b"/><ellipse cx="42" cy="60" rx="21" ry="15.5" fill="#f0b45c"/>
<path d="M30 71c6 5 20 6 28 1-4-6-22-7-28-1z" fill="#fbe9cf"/><circle cx="62" cy="52" r="12.5" fill="#f0b45c"/>
<circle cx="56" cy="40.5" r="5" fill="#d99a5b"/><circle cx="56" cy="41" r="2.4" fill="#f7d9b0"/>
<ellipse cx="66" cy="57" rx="7" ry="5" fill="#fbe9cf"/><circle cx="66" cy="49.5" r="2.3" fill="#1d1a24"/><circle cx="74" cy="53.5" r="1.9" fill="#c25b6a"/>
<g class="hw-leg"><path class="hw-rear" d="M32 71l-2 10"/><path class="hw-front" d="M55 71l2 10"/></g>
</g></g></svg>`;
  if (typeof document === 'object') for (const e of document.querySelectorAll?.('.hamster') || []) e.innerHTML = HAMSTER;
  return { LINES, deck, start };
})();
if (typeof module === 'object' && module.exports) module.exports = WaitingLines;
else window.WaitingLines = WaitingLines;
