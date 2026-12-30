'use strict';
// Interface language. The Italian sentence is the key and is what the code
// contains; English comes from lang-en.js. Values kept in files or compared by
// the code (job states above all) stay in Italian and are translated only when
// they are shown.
const I18n = (() => {
  const EN = typeof module === 'object' && module.exports ? require('./lang-en') : LANG_EN;
  const CHOICES = ['auto', 'it', 'en'];
  const ATTRIBUTES = ['title', 'placeholder', 'aria-label'];
  let lang = 'it';
  // Italian only for an Italian system, English everywhere else.
  function choose(locale, wanted = 'auto') {
    if (wanted === 'it' || wanted === 'en') return wanted;
    return /^it(?:[-_]|$)/i.test(String(locale || '')) ? 'it' : 'en';
  }
  function use(next) {
    lang = next === 'en' ? 'en' : 'it';
    return lang;
  }
  function tr(text, ...values) {
    const found = lang === 'en' && Object.hasOwn(EN, text) ? EN[text] : text;
    return values.length ? found.replace(/\{(\d)\}/g, (all, i) => (i < values.length ? String(values[i]) : all)) : found;
  }
  // 1.5 is written 1,5 in Italian.
  const decimal = v => (lang === 'it' ? String(v).replace('.', ',') : String(v));
  const locale = () => (lang === 'it' ? 'it-IT' : undefined);
  function whole(text) {
    const core = text.replace(/\s+/g, ' ').trim();
    if (!core) return text;
    const next = tr(core);
    return next === core ? text : text.match(/^\s*/)[0] + next + text.match(/\s*$/)[0];
  }
  // Once, before the other scripts touch the page.
  function page(document) {
    document.documentElement.lang = lang;
    if (lang === 'it') return;
    for (const o of document.querySelectorAll('option:not([value])')) o.value = o.textContent;
    const walk = document.createTreeWalker(document.body, 4);
    while (walk.nextNode())
      if (walk.currentNode.parentNode.nodeName !== 'SCRIPT') walk.currentNode.data = whole(walk.currentNode.data);
    // The same Italian word with another meaning in that place.
    for (const e of document.querySelectorAll('[data-en]')) e.textContent = e.dataset.en;
    for (const name of ATTRIBUTES)
      for (const e of document.querySelectorAll('[' + name + ']')) e.setAttribute(name, whole(e.getAttribute(name)));
  }
  return { CHOICES, choose, use, tr, decimal, locale, page, current: () => lang };
})();
if (typeof module === 'object' && module.exports) module.exports = I18n;
else {
  // The main process has already chosen: preload passes it on.
  I18n.use(window.api?.lang);
  I18n.page(document);
  window.tr = I18n.tr;
}
