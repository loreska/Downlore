'use strict';
// Pure viewport geometry, shared by the trusted renderer and tests.
(function (root, factory) {
  const v = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = v;
  else root.BrowserCrop = v;
})(typeof window !== 'undefined' ? window : globalThis, () => {
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  function fit(bounds, width, height) {
    if (!bounds || !(bounds.width > 0 && bounds.height > 0 && width > 0 && height > 0)) return null;
    const scale = Math.min(bounds.width / width, bounds.height / height),
      w = width * scale,
      h = height * scale,
      dx = (bounds.width - w) / 2,
      dy = (bounds.height - h) / 2;
    return { left: bounds.left + dx, top: bounds.top + dy, w, h, dx, dy };
  }
  function point(fit, x, y) {
    return { x: clamp((x - fit.left) / fit.w, 0, 1), y: clamp((y - fit.top) / fit.h, 0, 1) };
  }
  // Every edge is draggable, not only the eight painted handles. Corners take
  // precedence and the hit target stays usable when a rectangle touches an edge.
  function hitMode(r, p, fit, margin = 18) {
    const tx = Math.min(margin / fit.w, r.w / 3),
      ty = Math.min(margin / fit.h, r.h / 3),
      right = r.x + r.w,
      bottom = r.y + r.h;
    if (p.x < r.x - tx || p.x > right + tx || p.y < r.y - ty || p.y > bottom + ty) return 'new';
    const h = Math.abs(p.x - r.x) <= tx ? 'w' : Math.abs(p.x - right) <= tx ? 'e' : '';
    const v = Math.abs(p.y - r.y) <= ty ? 'n' : Math.abs(p.y - bottom) <= ty ? 's' : '';
    return v + h || 'move';
  }
  function editRect(initial, mode, from, to, minW = 0.046, minH = 0.046) {
    const dx = to.x - from.x,
      dy = to.y - from.y;
    if (mode === 'new') {
      const x = clamp(Math.min(from.x, to.x), 0, 1),
        y = clamp(Math.min(from.y, to.y), 0, 1),
        w = clamp(Math.max(from.x, to.x), 0, 1) - x,
        h = clamp(Math.max(from.y, to.y), 0, 1) - y;
      return w >= minW && h >= minH ? { x, y, w, h } : null;
    }
    const { x, y, w, h } = initial;
    if (mode === 'move') return { x: clamp(x + dx, 0, 1 - w), y: clamp(y + dy, 0, 1 - h), w, h };
    let l = x,
      r = x + w,
      t = y,
      b = y + h;
    if (mode.includes('w')) l = clamp(l + dx, 0, r - minW);
    if (mode.includes('e')) r = clamp(r + dx, l + minW, 1);
    if (mode.includes('n')) t = clamp(t + dy, 0, b - minH);
    if (mode.includes('s')) b = clamp(b + dy, t + minH, 1);
    return { x: l, y: t, w: r - l, h: b - t };
  }
  return { fit, point, hitMode, editRect };
});
