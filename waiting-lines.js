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
  return { LINES, deck, start };
})();
if (typeof module === 'object' && module.exports) module.exports = WaitingLines;
else window.WaitingLines = WaitingLines;
