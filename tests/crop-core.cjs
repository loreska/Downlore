const assert = require('node:assert/strict');
const { detectVideoRects, refineRect, pixelsRect, normalizeRect } = require('../crop-core');
const W = 640,
  H = 360;
function fixture({ players, bg = 235, chrome = 50, noise = false, ui = true }) {
  return Array.from({ length: 7 }, (_, f) => {
    const g = new Uint8Array(W * H).fill(bg);
    if (ui) {
      for (let y = 0; y < 35; y++) g.fill(chrome, y * W, (y + 1) * W);
      for (let y = 50; y < H; y += 24) for (let x = 500; x < 620; x++) g[y * W + x] = bg === 235 ? 195 : 45;
      for (let y = 5; y < 12; y++) for (let x = 45; x < 410; x++) g[y * W + x] = 120;
    }
    for (const p of players) {
      const { l, t, r, b, partial, letterbox, contrast = 1 } = p;
      for (let y = t; y < b; y++)
        for (let x = l; x < r; x++) {
          const xx = x - l,
            yy = y - t,
            rw = r - l,
            rh = b - t;
          if (letterbox && (yy < rh * 0.12 || yy >= rh * 0.88)) {
            g[y * W + x] = 10;
            continue;
          }
          let value = 85 + Math.round(28 * Math.sin(xx * 0.026) + 35 * Math.cos(yy * 0.04)) + ((xx * 17 + yy * 13) % 11);
          const moving = !partial || (xx > rw * 0.35 && xx < rw * 0.65 && yy > rh * 0.27 && yy < rh * 0.75);
          if (moving) value += Math.round(45 * Math.sin(xx * 0.07 + yy * 0.045 + f * 1.1));
          g[y * W + x] = Math.max(3, Math.min(245, value * contrast));
        }
    }
    // A small cursor changes position; browser chrome is otherwise static.
    if (ui) for (let y = 43; y < 48; y++) for (let x = 30 + f * 9; x < 34 + f * 9; x++) g[y * W + x] = 15;
    if (noise) for (let i = 0; i < g.length; i++) g[i] = Math.max(0, Math.min(255, g[i] + (((i * 31 + f * 19) % 5) - 2)));
    return g;
  });
}
function toPx(c) {
  return {
    l: Math.round(c.x * W),
    t: Math.round(c.y * H),
    r: Math.round((c.x + c.w) * W),
    b: Math.round((c.y + c.h) * H),
    confidence: c.confidence,
    score: +c.score.toFixed(3)
  };
}
function iou(a, b) {
  const x = Math.max(0, Math.min(a.r, b.r) - Math.max(a.l, b.l)),
    y = Math.max(0, Math.min(a.b, b.b) - Math.max(a.t, b.t));
  return (x * y) / ((a.r - a.l) * (a.b - a.t) + (b.r - b.l) * (b.b - b.t) - x * y);
}
const scenarios = [
  ['white browser, partial motion', { players: [{ l: 38, t: 65, r: 470, b: 308, partial: true }] }],
  ['dark browser, partial motion', { bg: 25, chrome: 40, players: [{ l: 72, t: 55, r: 552, b: 325, partial: true }] }],
  ['letterboxed 16:9 player', { players: [{ l: 50, t: 58, r: 498, b: 310, letterbox: true, partial: true }] }],
  [
    'main video + smaller ad',
    {
      players: [
        { l: 35, t: 52, r: 467, b: 295, partial: true },
        { l: 495, t: 76, r: 623, b: 148 }
      ]
    }
  ],
  ['full motion', { players: [{ l: 43, t: 67, r: 475, b: 310 }] }],
  ['portrait', { players: [{ l: 198, t: 42, r: 360, b: 330, partial: true }] }],
  ['fullscreen', { ui: false, players: [{ l: 0, t: 0, r: 640, b: 360, partial: true }] }],
  [
    'two equal players',
    {
      players: [
        { l: 20, t: 88, r: 308, b: 250, partial: true },
        { l: 332, t: 88, r: 620, b: 250, partial: true }
      ]
    }
  ],
  ['light noise', { noise: true, players: [{ l: 45, t: 66, r: 477, b: 309, partial: true }] }]
];

for (const [name, opts] of scenarios) {
  const candidates = detectVideoRects(fixture(opts), W, H);
  const out = candidates.map(toPx),
    best = out[0];
  assert(best, name + ' no candidate');
  if (name === 'two equal players') {
    assert(candidates[0].ambiguous || candidates[0].confidence === 'bassa');
    for (const p of opts.players)
      assert(
        out.some(c => iou(c, p) > 0.96),
        name + ' missing alternate ' + JSON.stringify(out)
      );
  } else {
    const target = opts.players[0];
    assert(iou(best, target) > 0.97, name + ' ' + JSON.stringify(out));
    assert(
      Math.max(
        Math.abs(best.l - target.l),
        Math.abs(best.t - target.t),
        Math.abs(best.r - target.r),
        Math.abs(best.b - target.b)
      ) <= 2,
      name + ' max edge error > 2 analysis pixels'
    );
  }
}
const staticFrames = Array.from({ length: 7 }, () => new Uint8Array(W * H).fill(25));
assert.deepEqual(detectVideoRects(staticFrames, W, H), []);
const fw = 1280,
  fh = 720,
  actual = { l: 103, t: 67, r: 1109, b: 643 };
const native = new Uint8Array(fw * fh).fill(236);
for (let y = actual.t; y < actual.b; y++)
  for (let x = actual.l; x < actual.r; x++)
    native[y * fw + x] = 45 + Math.round(20 * Math.sin(x * 0.025) + 16 * Math.cos(y * 0.021));
const estimate = {
  x: (actual.l + 4) / fw,
  y: (actual.t - 3) / fh,
  w: (actual.r - 3 - (actual.l + 4)) / fw,
  h: (actual.b + 4 - (actual.t - 3)) / fh,
  confidence: 'alta'
};
const refined = refineRect(native, fw, fh, estimate, 8),
  q = pixelsRect(refined, fw, fh);
assert(
  Math.abs(q.x - actual.l) <= 1 &&
    Math.abs(q.y - actual.t) <= 1 &&
    Math.abs(q.x + q.w - actual.r) <= 1 &&
    Math.abs(q.y + q.h - actual.b) <= 1,
  JSON.stringify(q)
);
assert(q.w % 2 === 0 && q.h % 2 === 0);
assert.equal(normalizeRect({ x: 0, y: 0, w: 0, h: 0 }), null);
console.log(
  'PASS: player boundaries in nine synthetic layouts, localized motion, dark/light pages, letterbox, ad, portrait, fullscreen, two-player ambiguity, small noise, no-signal fallback and native-resolution edge refinement'
);
