'use strict';
// This function runs in the regular page context. It reads only public layout
// measurements from visible, accessible elements; no frames, URLs or media data.
function visiblePlayers() {
  const W = innerWidth,
    H = innerHeight,
    players = [];
  let partial = 0,
    visited = 0;
  if (W < 1 || H < 1) return { players, partial };
  function scan(doc, ox, oy, sx, sy, limit, depth) {
    if (depth > 4 || visited++ > 60) return;
    const win = doc.defaultView;
    if (!win) return;
    const walk = root => {
      for (const v of root.querySelectorAll('video')) {
        if (players.length >= 20) break;
        const r = v.getBoundingClientRect(),
          cs = win.getComputedStyle(v);
        if (
          !v.videoWidth ||
          !v.videoHeight ||
          r.width < 48 ||
          r.height < 48 ||
          cs.visibility !== 'visible' ||
          cs.display === 'none' ||
          Number(cs.opacity) < 0.05
        )
          continue;
        if (v.getClientRects().length === 0) continue;
        // Keep the entire display box, including static program graphics. Use the
        // CSS fitted picture only for the usual centered contain/scale-down case.
        let x = ox + r.left * sx,
          y = oy + r.top * sy,
          w = r.width * sx,
          h = r.height * sy;
        const fit = cs.objectFit,
          ratio = v.videoWidth / v.videoHeight;
        if (
          (fit === 'contain' || fit === 'scale-down') &&
          cs.objectPosition === '50% 50%' &&
          ![
            cs.borderLeftWidth,
            cs.borderRightWidth,
            cs.borderTopWidth,
            cs.borderBottomWidth,
            cs.paddingLeft,
            cs.paddingRight,
            cs.paddingTop,
            cs.paddingBottom
          ].some(a => parseFloat(a) > 0)
        ) {
          let rw = Math.min(w, h * ratio),
            rh = rw / ratio;
          if (fit === 'scale-down') {
            rw = Math.min(rw, v.videoWidth * sx);
            rh = rw / ratio;
          }
          x += (w - rw) / 2;
          y += (h - rh) / 2;
          w = rw;
          h = rh;
        }
        // Also reject clipped players in horizontally/vertically scrolling
        // containers; do not silently substitute the visible fragment.
        let l = Math.max(0, limit.l),
          t = Math.max(0, limit.t),
          rr = Math.min(W, limit.r),
          bb = Math.min(H, limit.b);
        for (let a = v.parentElement; a && a !== doc.documentElement; a = a.parentElement) {
          const ac = win.getComputedStyle(a),
            ar = a.getBoundingClientRect();
          if (/hidden|clip|scroll|auto/.test(ac.overflowX)) {
            l = Math.max(l, ox + (ar.left + a.clientLeft) * sx);
            rr = Math.min(rr, ox + (ar.left + a.clientLeft + a.clientWidth) * sx);
          }
          if (/hidden|clip|scroll|auto/.test(ac.overflowY)) {
            t = Math.max(t, oy + (ar.top + a.clientTop) * sy);
            bb = Math.min(bb, oy + (ar.top + a.clientTop + a.clientHeight) * sy);
          }
        }
        if (x + w <= l || x >= rr || y + h <= t || y >= bb) continue;
        if (x < l - 2 || y < t - 2 || x + w > rr + 2 || y + h > bb + 2) {
          partial++;
          continue;
        }
        const xx = Math.max(l, x),
          yy = Math.max(t, y),
          ww = Math.min(rr, x + w) - xx,
          hh = Math.min(bb, y + h) - yy;
        if (ww > 48 && hh > 48) players.push({ x: xx / W, y: yy / H, w: ww / W, h: hh / H, playing: !v.paused && !v.ended });
      }
      for (const f of root.querySelectorAll('iframe,frame')) {
        try {
          const child = f.contentDocument,
            r = f.getBoundingClientRect();
          if (!child || !child.defaultView || r.width < 48 || r.height < 48 || !f.offsetWidth || !f.offsetHeight) continue;
          const a = (r.width / f.offsetWidth) * sx,
            b = (r.height / f.offsetHeight) * sy;
          const x = ox + r.left * sx + f.clientLeft * a,
            y = oy + r.top * sy + f.clientTop * b;
          const w = f.clientWidth * a,
            h = f.clientHeight * b;
          const iw = child.defaultView.innerWidth,
            ih = child.defaultView.innerHeight;
          if (!iw || !ih) continue;
          scan(
            child,
            x,
            y,
            w / iw,
            h / ih,
            { l: Math.max(limit.l, x), t: Math.max(limit.t, y), r: Math.min(limit.r, x + w), b: Math.min(limit.b, y + h) },
            depth + 1
          );
        } catch {}
      }
      // Open shadow roots are normal layout surfaces; closed roots remain opaque.
      if (depth < 4)
        for (const e of Array.from(root.querySelectorAll('*')).slice(0, 3000)) {
          if (visited > 60) break;
          if (e.shadowRoot) {
            visited++;
            walk(e.shadowRoot);
          }
        }
    };
    walk(doc);
  }
  scan(document, 0, 0, 1, 1, { l: 0, t: 0, r: W, b: H }, 0);
  return { players, partial };
}
function cleanPlayers(result) {
  const players = [];
  for (const a of Array.isArray(result?.players) ? result.players.slice(0, 20) : []) {
    if (
      !a ||
      ![a.x, a.y, a.w, a.h].every(Number.isFinite) ||
      a.x < 0 ||
      a.y < 0 ||
      a.w < 0.04 ||
      a.h < 0.04 ||
      a.x + a.w > 1.001 ||
      a.y + a.h > 1.001
    )
      continue;
    players.push({
      x: a.x,
      y: a.y,
      w: Math.min(a.w, 1 - a.x),
      h: Math.min(a.h, 1 - a.y),
      playing: a.playing === true,
      confidence: 'player',
      origin: 'player'
    });
  }
  players.sort((a, b) => b.w * b.h - a.w * a.h || Number(b.playing) - Number(a.playing));
  return { players: players.slice(0, 6), partial: Math.max(0, Math.min(20, Number(result?.partial) || 0)) };
}
module.exports = { visiblePlayers, cleanPlayers };
