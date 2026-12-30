'use strict';
// Map the app-owned browser viewport from DIP to source pixels. The selected
// window may include or exclude the standard non-client chrome. Reject
// incompatible dimensions instead of accidentally recording other UI.
(function (root, factory) {
  const v = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = v;
  else root.CaptureGeometry = v;
})(typeof window !== 'undefined' ? window : globalThis, () => {
  const tr = typeof module === 'object' && module.exports ? require('./i18n').tr : globalThis.tr;
  function rect(geometry, width, height, clientOnly = false) {
    if (!geometry) return { x: 0, y: 0, w: width, h: height };
    const { content: c, outer: o, viewport: v } = geometry;
    if (
      ![width, height, c.width, c.height, o.width, o.height, v.x, v.y, v.width, v.height].every(Number.isFinite) ||
      Math.min(width, height, c.width, c.height, o.width, o.height, v.width, v.height) < 2
    )
      throw Error(tr('Dimensione sorgente non valida'));
    const err = r => Math.abs(Math.log(width / height / (r.width / r.height)));
    // Windows.Graphics.Capture requests the client area explicitly. Chromium
    // desktop capture can include the non-client area, so infer only if reliable.
    const base = clientOnly ? c : err(c) <= err(o) ? c : o;
    if (err(base) > 0.035) throw Error(tr('Geometria della finestra non compatibile. Riapri l’anteprima.'));
    const sx = width / base.width,
      sy = height / base.height;
    const x = Math.ceil((c.x - base.x + v.x) * sx),
      y = Math.ceil((c.y - base.y + v.y) * sy);
    const right = Math.floor((c.x - base.x + v.x + v.width) * sx),
      bottom = Math.floor((c.y - base.y + v.y + v.height) * sy);
    if (x < 0 || y < 0 || right > width || bottom > height || right - x < 20 || bottom - y < 20)
      throw Error(tr('Area browser fuori dalla sorgente.'));
    return { x, y, w: (right - x) & ~1, h: (bottom - y) & ~1 };
  }
  return { rect };
});
