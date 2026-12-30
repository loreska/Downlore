'use strict';
// Pixel-only analysis of a normally available capture stream. The detector
// combines temporal activity, straight edges and common player proportions;
// it cannot identify protected/occluded or visually indistinguishable surfaces.
(function (root, factory) {
  const value = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = value;
  else root.RecorderCrop = value;
})(typeof window !== 'undefined' ? window : globalThis, () => {
  const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
  function normalizeRect(rect) {
    if (!rect) return null;
    let x = clamp(Number(rect.x), 0, 1),
      y = clamp(Number(rect.y), 0, 1),
      w = clamp(Number(rect.w), 0, 1 - x),
      h = clamp(Number(rect.h), 0, 1 - y);
    if (![x, y, w, h].every(Number.isFinite) || w < 0.045 || h < 0.045) return null;
    return { x, y, w, h };
  }
  function pixelsRect(rect, width, height) {
    rect = normalizeRect(rect);
    if (!rect || width < 2 || height < 2) return null;
    const even = n => Math.floor(n / 2) * 2;
    const x = clamp(Math.round(rect.x * width), 0, width - 2),
      y = clamp(Math.round(rect.y * height), 0, height - 2),
      w = Math.max(2, even(Math.min(width - x, Math.round(rect.w * width)))),
      h = Math.max(2, even(Math.min(height - y, Math.round(rect.h * height))));
    return { x, y, w, h };
  }
  // Expand (never trim) the selected area to a requested aspect ratio, if it
  // can fit in the source. Shift the expanded rectangle inside the source.
  function expandAspect(rect, width, height, ratio) {
    const n = normalizeRect(rect);
    if (!n || !(width > 0 && height > 0 && ratio > 0)) return null;
    let w = n.w * width,
      h = n.h * height;
    if (w / h < ratio) w = h * ratio;
    else h = w / ratio;
    if (w > width + 0.001 || h > height + 0.001) return null;
    const x = clamp((n.x + n.w / 2) * width - w / 2, 0, width - w),
      y = clamp((n.y + n.h / 2) * height - h / 2, 0, height - h);
    return normalizeRect({ x: x / width, y: y / height, w: w / width, h: h / height });
  }
  function rectRatio(a, b) {
    const x = Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)),
      y = Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
    return (x * y) / Math.max(1, (a.r - a.l) * (a.b - a.t) + (b.r - b.l) * (b.b - b.t) - x * y);
  }
  function integral(data, w, h) {
    const pitch = w + 1,
      ii = new Float64Array((w + 1) * (h + 1));
    for (let y = 1; y <= h; y++) {
      let row = 0;
      for (let x = 1; x <= w; x++) {
        row += data[(y - 1) * w + x - 1];
        ii[y * pitch + x] = ii[(y - 1) * pitch + x] + row;
      }
    }
    return (l, t, r, b) => ii[b * pitch + r] - ii[t * pitch + r] - ii[b * pitch + l] + ii[t * pitch + l];
  }
  // Each pixel is scored by repeated temporal change, rather than a single cursor
  // movement. Soft gradients also let moving picture boundaries contribute.
  function measures(frames, w, h) {
    const len = w * h,
      motion = new Float32Array(len),
      mean = new Float32Array(len),
      strength = new Float32Array(len);
    let sumMotion = 0;
    for (let i = 0; i < len; i++) {
      let hits = 0,
        delta = 0,
        v = 0;
      for (let f = 0; f < frames.length; f++) {
        const p = frames[f][i];
        v += p;
        if (f) {
          let d = Math.abs(p - frames[f - 1][i]);
          if (d >= 8) hits++;
          delta += Math.min(68, d);
        }
      }
      mean[i] = v / frames.length;
      const avg = delta / (frames.length - 1);
      motion[i] = hits >= 2 ? clamp((avg - 2.5) / 22, 0, 1) : 0;
      strength[i] = avg;
      sumMotion += motion[i];
    }
    return { motion, mean, strength, sumMotion };
  }
  function lineMaps(frames, w, h, motion, mean) {
    const vertical = new Float32Array((w + 1) * h),
      horizontal = new Float32Array((h + 1) * w);
    // A persistent contrast edge, plus the boundary of the moving picture.
    // Edges on the outer frame are neutral, not artificially strong evidence.
    const edge = (a, b) => {
      let diffs = 0,
        stable = 0;
      for (const f of frames) {
        const v = Math.abs(f[a] - f[b]);
        diffs += Math.min(80, v);
        if (v >= 12) stable++;
      }
      const contrast = clamp(Math.abs(mean[a] - mean[b]) / 42, 0, 1);
      const recurrent = clamp(diffs / frames.length / 42, 0, 1) * (stable / frames.length);
      const activity = Math.abs(motion[a] - motion[b]);
      return clamp(0.53 * contrast + 0.29 * recurrent + 0.26 * activity, 0, 1);
    };
    for (let y = 0; y < h; y++)
      for (let x = 1; x < w; x++) {
        const i = y * w + x;
        vertical[x * h + y] = edge(i - 1, i);
      }
    for (let y = 1; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        horizontal[y * w + x] = edge(i - w, i);
      }
    function prefix(map, count, len) {
      const out = new Float32Array(count * (len + 1));
      for (let i = 0; i < count; i++) {
        const o = i * (len + 1),
          p = i * len;
        for (let j = 0; j < len; j++) out[o + j + 1] = out[o + j] + map[p + j];
      }
      return out;
    }
    return { vertical, horizontal, vp: prefix(vertical, w + 1, h), hp: prefix(horizontal, h + 1, w) };
  }
  function lineMean(pref, count, length, line, start, end) {
    if (line === 0 || line === count - 1) return 0.3;
    const base = line * (length + 1);
    return (pref[base + end] - pref[base + start]) / Math.max(1, end - start);
  }
  // Best line candidates based on a long coherent stretch, not on all-screen
  // averages (which would favour browser toolbars).
  function axisCandidates(pref, count, length, motionProjection) {
    const scores = new Float32Array(count),
      win = Math.max(12, Math.round(length * 0.24));
    for (let k = 1; k < count - 1; k++) {
      let best = 0;
      for (let p = 0; p <= length - win; p += Math.max(2, Math.floor(win / 5)))
        best = Math.max(best, lineMean(pref, count, length, k, p, p + win));
      scores[k] = best * 0.7 + lineMean(pref, count, length, k, 0, length) * 0.3;
    }
    const peaks = [];
    for (let k = 2; k < count - 2; k++)
      if (scores[k] >= scores[k - 1] && scores[k] >= scores[k + 1] && scores[k] > 0.065) peaks.push(k);
    peaks.sort((a, b) => scores[b] - scores[a]);
    const chosen = [0, count - 1];
    for (const k of peaks) {
      if (chosen.some(x => Math.abs(x - k) < Math.max(3, Math.round(count * 0.009)))) continue;
      chosen.push(k);
      if (chosen.length >= 23) break;
    }
    // Quantiles of temporal activity offer an alternative when a picture edge
    // is low contrast. They never outrank well-supported rectangular edges alone.
    const total = motionProjection.reduce((a, b) => a + b, 0);
    if (total > 0) {
      let cumulative = 0,
        lower = null,
        upper = null;
      for (let k = 0; k < motionProjection.length; k++) {
        cumulative += motionProjection[k];
        if (lower === null && cumulative >= total * 0.015) lower = k;
        if (cumulative >= total * 0.985) {
          upper = k + 1;
          break;
        }
      }
      for (const k of [lower, upper])
        if (k !== null && k > 0 && k < count - 1 && !chosen.some(x => Math.abs(x - k) <= 2)) chosen.push(k);
    }
    return chosen.sort((a, b) => a - b);
  }
  const common = [16 / 9, 4 / 3, 16 / 10, 21 / 9, 2.39, 1, 9 / 16, 3 / 2, 4 / 5];
  function aspectScore(ratio) {
    return Math.max(...common.map(x => Math.exp(-Math.pow(Math.log(ratio / x) / 0.065, 2))));
  }
  function detectVideoRects(frames, w, h) {
    if (!Array.isArray(frames) || frames.length < 4 || w < 32 || h < 24 || frames.some(f => f.length !== w * h)) return [];
    const { motion, mean, sumMotion } = measures(frames, w, h);
    // If there is no temporal evidence, a static page/banner could be anything.
    if (sumMotion < w * h * 0.002) return [];
    const { vp, hp } = lineMaps(frames, w, h, motion, mean),
      sum = integral(motion, w, h),
      px = new Float64Array(w),
      py = new Float64Array(h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const v = motion[y * w + x];
        px[x] += v;
        py[y] += v;
      }
    const xs = axisCandidates(vp, w + 1, h, px),
      ys = axisCandidates(hp, h + 1, w, py),
      scored = [];
    const minW = Math.max(26, Math.round(w * 0.15)),
      minH = Math.max(22, Math.round(h * 0.14)),
      minArea = w * h * 0.045;
    for (let xi = 0; xi < xs.length - 1; xi++)
      for (let xj = xi + 1; xj < xs.length; xj++) {
        const l = xs[xi],
          r = xs[xj],
          rw = r - l;
        if (rw < minW) continue;
        for (let yi = 0; yi < ys.length - 1; yi++)
          for (let yj = yi + 1; yj < ys.length; yj++) {
            const t = ys[yi],
              b = ys[yj],
              rh = b - t,
              area = rw * rh;
            if (rh < minH || area < minArea) continue;
            const ratio = rw / rh;
            if (ratio < 0.44 || ratio > 3.25) continue;
            const mass = sum(l, t, r, b),
              density = mass / area,
              coverage = mass / sumMotion;
            if (coverage < 0.07 || density < 0.006) continue;
            const sides = [
              lineMean(vp, w + 1, h, l, t, b),
              lineMean(vp, w + 1, h, r, t, b),
              lineMean(hp, h + 1, w, t, l, r),
              lineMean(hp, h + 1, w, b, l, r)
            ];
            const sorted = sides.slice().sort((a, b) => a - b),
              edgeMean = sides.reduce((a, b) => a + b, 0) / 4,
              edgeFloor = (sorted[0] + sorted[1]) / 2;
            const margin = Math.max(3, Math.round(Math.min(w, h) * 0.021)),
              ol = Math.max(0, l - margin),
              ot = Math.max(0, t - margin),
              or = Math.min(w, r + margin),
              ob = Math.min(h, b + margin);
            const outerArea = (or - ol) * (ob - ot) - area;
            const outside = outerArea ? (sum(ol, ot, or, ob) - mass) / outerArea : 0;
            const isolation = clamp(1 - outside / Math.max(0.018, density * 0.7), 0, 1);
            // Frame bounds are legitimate edges only for near-fullscreen capture.
            const borderCount = Number(l === 0) + Number(r === w) + Number(t === 0) + Number(b === h);
            const standard = Math.max(
              Math.exp(-Math.pow(Math.log(ratio / (16 / 9)) / 0.04, 2)),
              Math.exp(-Math.pow(Math.log(ratio / (9 / 16)) / 0.04, 2))
            );
            const aspect = aspectScore(ratio),
              relativeArea = area / (w * h);
            const fill = clamp(Math.sqrt(density) * 2.1, 0, 1),
              cover = clamp(Math.sqrt(coverage), 0, 1);
            const score =
              0.35 * edgeMean +
              0.13 * edgeFloor +
              0.19 * isolation +
              0.12 * aspect +
              0.1 * fill +
              0.15 * cover +
              0.045 * Math.sqrt(relativeArea) +
              0.035 * standard -
              0.045 * borderCount * (relativeArea < 0.87 ? 1 : 0) -
              0.07 * (relativeArea > 0.96 && coverage < 0.9 ? 1 : 0);
            // Require motion, a plausible geometry, and either strong edges or
            // high isolation. Avoid guesses based solely on a familiar aspect ratio.
            if (edgeMean < 0.105 && !(isolation > 0.87 && coverage > 0.75 && aspect > 0.7)) continue;
            if (score > 0.39) scored.push({ l, t, r, b, score, edgeMean, edgeFloor, isolation, coverage, ratio });
          }
      }
    scored.sort((a, b) => b.score - a.score);
    // Where no boundary can be confidently separated from the image itself,
    // keep a nearly equivalent full-frame option instead of cropping the moving
    // subject inside an already fullscreen video.
    const full = scored.find(c => c.l === 0 && c.t === 0 && c.r === w && c.b === h);
    const best = scored[0];
    if (full && best && best !== full && full.score >= best.score - 0.045 && best.edgeMean < 0.32) {
      scored.splice(scored.indexOf(full), 1);
      scored.unshift(full);
    }
    const picked = [];
    for (const c of scored) {
      if (picked.some(p => rectRatio(p, c) > 0.84)) continue;
      if (picked.length && c.score < picked[0].score - 0.105) continue;
      picked.push(c);
      if (picked.length >= 4) break;
    }
    return picked.map((c, i) => {
      // The confidence is heuristic, not a probability.
      const ambiguity = i === 0 && picked[1] && picked[1].score > c.score - 0.035 && rectRatio(picked[1], c) < 0.65;
      const confidence =
        c.edgeMean > 0.29 && c.edgeFloor > 0.12 && c.isolation > 0.7 && !ambiguity
          ? 'alta'
          : c.edgeMean > 0.17 && c.score > 0.52 && !ambiguity
            ? 'media'
            : 'bassa';
      return {
        x: c.l / w,
        y: c.t / h,
        w: (c.r - c.l) / w,
        h: (c.b - c.t) / h,
        score: c.score,
        confidence: c === full ? 'bassa' : confidence,
        ratio: c.ratio,
        ambiguous: Boolean(ambiguity)
      };
    });
  }
  // At native resolution, search only a narrow band near each detected line.
  // Stay near the coarse solution unless there is a materially stronger edge.
  function refineRect(gray, width, height, rect, radius = 6) {
    const n = normalizeRect(rect);
    if (!n || gray.length !== width * height) return rect;
    let l = Math.round(n.x * width),
      r = Math.round((n.x + n.w) * width),
      t = Math.round(n.y * height),
      b = Math.round((n.y + n.h) * height);
    const limit = clamp(Math.round(radius), 2, 18);
    function refine(pos, otherStart, otherEnd, max, isVertical) {
      if (pos <= 1 || pos >= max - 1) return pos;
      const len = otherEnd - otherStart,
        trim = Math.floor(len * 0.08),
        step = Math.max(1, Math.floor(len / 220));
      let best = -1,
        bestPos = pos;
      for (let k = Math.max(1, pos - limit); k <= Math.min(max - 1, pos + limit); k++) {
        let strong = 0,
          sum = 0,
          count = 0;
        for (let i = otherStart + trim; i < otherEnd - trim; i += step) {
          const a = isVertical ? i * width + k : i + width * k;
          const z = isVertical ? a - 1 : a - width;
          const d = Math.abs(gray[a] - gray[z]);
          sum += Math.min(d, 70);
          strong += d >= 18 ? 1 : 0;
          count++;
        }
        const quality = (sum / Math.max(1, count) / 70) * 0.6 + (strong / Math.max(1, count)) * 0.4 - 0.016 * Math.abs(pos - k);
        if (quality > best) {
          best = quality;
          bestPos = k;
        }
      }
      return best > 0.14 ? bestPos : pos;
    }
    const a = refine(l, t, b, width, true),
      c = refine(r, t, b, width, true),
      d = refine(t, l, r, height, false),
      e = refine(b, l, r, height, false);
    const refined = normalizeRect({ x: a / width, y: d / height, w: (c - a) / width, h: (e - d) / height });
    return refined ? { ...rect, ...refined } : rect;
  }
  return { normalizeRect, pixelsRect, detectVideoRects, refineRect, expandAspect };
});
