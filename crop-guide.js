'use strict';
const { tr } = require('./i18n');
// Guide coordinates are normalized to the actual captured browser viewport.
function cleanGuideRect(r) {
  if (r === null) return null;
  if (
    !r ||
    typeof r !== 'object' ||
    !['x', 'y', 'w', 'h'].every(k => typeof r[k] === 'number' && Number.isFinite(r[k])) ||
    r.x < 0 ||
    r.y < 0 ||
    r.w <= 0 ||
    r.h <= 0 ||
    r.x + r.w > 1.00001 ||
    r.y + r.h > 1.00001
  )
    throw Error(tr('Rettangolo guida non valido'));
  return { x: r.x, y: r.y, w: Math.min(r.w, 1 - r.x), h: Math.min(r.h, 1 - r.y) };
}
// This function is serialized into the ordinary page. It adds no event
// handlers, transport or access to videos. The line runs just outside the
// crop, but never leaves the visible page: a video as wide as the browser
// still shows all four sides. It is removed before any pixel is recorded.
// As a popover it also stays above a player in full screen; a short lifetime
// is a fallback if the tab navigates or the host dies.
function renderGuide(id, r) {
  const old = document.getElementById(id);
  if (old) old.remove();
  if (!r) return !document.getElementById(id);
  if (!document.documentElement) return false;
  const e = document.createElement('div');
  e.id = id;
  e.setAttribute('aria-hidden', 'true');
  // Positions count the whole viewport, page scroll bars included, as in the
  // recorded picture; 100% is what remains visible beside them.
  const near = (from, unit) => 'max(0px, calc(' + (from * 100).toFixed(4) + unit + ' - 4px))',
    span = (from, size, unit) =>
      'calc(min(100%, calc(' + ((from + size) * 100).toFixed(4) + unit + ' + 4px)) - ' + near(from, unit) + ')';
  const props = {
    position: 'fixed',
    left: near(r.x, 'vw'),
    top: near(r.y, 'vh'),
    right: 'auto',
    bottom: 'auto',
    width: span(r.x, r.w, 'vw'),
    height: span(r.y, r.h, 'vh'),
    'min-width': '0',
    'min-height': '0',
    'max-width': 'none',
    'max-height': 'none',
    'box-sizing': 'border-box',
    margin: '0',
    padding: '0',
    border: '4px solid #22d3ee',
    background: 'transparent',
    outline: '0',
    overflow: 'hidden',
    'pointer-events': 'none',
    'z-index': '2147483647',
    display: 'block',
    visibility: 'visible',
    opacity: '1',
    transform: 'none',
    animation: 'none',
    transition: 'none',
    'box-shadow': '0 0 0 1px #06303a, inset 0 0 0 1px #06303a',
    'border-radius': '0'
  };
  for (const [k, v] of Object.entries(props)) e.style.setProperty(k, v, 'important');
  let top = false;
  if (typeof e.showPopover === 'function') e.setAttribute('popover', 'manual');
  document.documentElement.append(e);
  if (typeof e.showPopover === 'function')
    try {
      e.showPopover();
      top = true;
    } catch {
      e.removeAttribute('popover');
    }
  if (document.fullscreenElement && !top) {
    e.remove();
    return false;
  }
  setTimeout(() => {
    if (e.isConnected) e.remove();
  }, 6500);
  return e.isConnected;
}
module.exports = { cleanGuideRect, renderGuide };
