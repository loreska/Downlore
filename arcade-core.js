'use strict';
// Rules of the hidden game: no drawing, no sound, no clock. The screen in
// arcade.js calls step() and reads what happened from events().
(typeof window === 'undefined'
  ? f => (module.exports = f())
  : f => {
      window.ArcadeCore = f();
    })(() => {
  const tr = typeof module === 'object' && module.exports ? require('./i18n').tr : globalThis.tr;
  const W = 320,
    H = 240,
    LEFT = 10,
    RIGHT = 310,
    TOP = 22,
    COLS = 12,
    CELL_W = 25,
    CELL_H = 10,
    GRID_Y = 34,
    PADDLE_Y = 222,
    PADDLE_H = 7,
    BALL_R = 3,
    MAX_LIVES = 6;
  // 1-6 colours, H two hits, T three hits, * explodes, # cannot be broken.
  const LEVELS = [
    { name: tr('PRIMO DOWNLOAD'), rows: ['', '111111111111', '222222222222', '333333333333', '444444444444'] },
    {
      name: tr('PLAYLIST'),
      rows: ['HH.111111111', '', 'HH.2222222..', '', 'HH.333333333', '', 'HH.44444....', '', 'HH.55555555.']
    },
    {
      name: tr('FORMA D’ONDA'),
      rows: [
        '.....2......',
        '..2..2...2..',
        '..2.22..22.2',
        '2.22222.2222',
        'HHHHHHHHHHHH',
        '4.44444.4444',
        '..4.44..44.4',
        '..4..4...4..',
        '.....4......'
      ]
    },
    {
      name: tr('SOTTOTITOLI'),
      rows: [
        '666666666666',
        '6..........6',
        '6..11..11..6',
        '6..11..11..6',
        '6..........6',
        '6.HHHHHHHH.6',
        '6..*HHHH*..6',
        '666666666666'
      ]
    },
    {
      name: tr('TIMELINE'),
      rows: ['', '1111..222222', '', '..33333..44.', '', '55..HHHH..11', '', '.222..3*33..'],
      moves: { 1: 16, 3: -22, 5: 20, 7: -26 }
    },
    {
      name: tr('CACHE PIENA'),
      rows: [
        'H1H1H1H1H1H1',
        '1*1.1**1.1*1',
        'H1H1H1H1H1H1',
        '.2.2.22.2.2.',
        '2*2*2222*2*2',
        '.2.2.22.2.2.',
        'H3H3H*3H3H3H',
        '333333333333'
      ]
    },
    {
      name: tr('PELLICOLA'),
      rows: [
        '#.#.#..#.#.#',
        '222.333.444.',
        '2T2.3T3.4T4.',
        '222.333.444.',
        '',
        '.111.555.666',
        '.1T1.5T5.6T6',
        '.111.555.666',
        '#.#.#..#.#.#'
      ]
    },
    {
      name: tr('FIREWALL'),
      rows: [
        '555555555555',
        'TT5555*555TT',
        '5555*555*555',
        '',
        '##.##..##.##',
        '',
        '3H3H3HH3H3H3',
        '.*.H.33.H.*.',
        '',
        '#..#....#..#'
      ],
      moves: { 7: 18 }
    },
    {
      name: tr('CRICETO'),
      rows: [
        '.......33.33',
        '......333333',
        '...333333T33',
        '.33333333335',
        '333333333666',
        'H333333336..',
        '3H666666333.',
        '.HH66663333.',
        '..33....33..',
        '.33....33...'
      ]
    },
    { name: tr('BUFFERING INFINITO'), rows: [], boss: true }
  ];
  const POWERS = {
    wide: { letter: 'B', color: '#5aa9ff', name: tr('BANDA LARGA'), weight: 5, time: 16 },
    multi: { letter: 'M', color: '#7ce8bb', name: tr('DOWNLOAD MULTIPLI'), weight: 4 },
    laser: { letter: 'T', color: '#ff7480', name: tr('TAGLIO LASER'), weight: 3, time: 10 },
    slow: { letter: 'R', color: '#c9b8ff', name: tr('RALLENTATORE'), weight: 3, time: 10 },
    magnet: { letter: 'C', color: '#22d3ee', name: tr('CALAMITA'), weight: 3, time: 16 },
    fire: { letter: 'F', color: '#f0b45c', name: tr('RICODIFICA TOTALE'), weight: 2, time: 7 },
    life: { letter: '+', color: '#f3f0f8', name: tr('TENTATIVO EXTRA'), weight: 1 },
    small: { letter: '!', color: '#8b84a0', name: tr('BANDA STRETTA'), weight: 3, time: 10, bad: true }
  };
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const clean = v =>
    String(v || '')
      .toUpperCase()
      .replace(/[^A-Z]/g, '')
      .slice(0, 3);

  /* Table of the best ten */
  const HOUSE = [
    { name: 'CRI', score: 30000, level: 10 },
    { name: 'REC', score: 20000, level: 8 },
    { name: 'CUT', score: 12000, level: 6 },
    { name: 'BIT', score: 6000, level: 4 },
    { name: 'LAG', score: 2000, level: 2 }
  ];
  function table(saved) {
    const list = (Array.isArray(saved) ? saved : HOUSE)
      .filter(r => r && Number.isSafeInteger(r.score) && r.score >= 0 && clean(r.name).length === 3)
      .map(r => ({ name: clean(r.name), score: r.score, level: clamp(Math.floor(Number(r.level)) || 1, 1, 999) }));
    return list.sort((a, b) => b.score - a.score).slice(0, 10);
  }
  const qualifies = (list, score) => score > 0 && (list.length < 10 || score > list.at(-1).score);
  function enter(list, row) {
    const added = { name: (clean(row.name) + 'AAA').slice(0, 3), score: row.score, level: row.level },
      next = [...list, added].sort((a, b) => b.score - a.score).slice(0, 10);
    return { list: next, place: next.indexOf(added) };
  }

  function create({ random = Math.random, level = 0 } = {}) {
    let events = [];
    const say = (type, data = {}) => events.push({ type, ...data });
    const g = {
      level,
      score: 0,
      lives: 3,
      chain: 0,
      state: 'serve',
      time: 0,
      bricks: [],
      balls: [],
      drops: [],
      shots: [],
      hazards: [],
      boss: null,
      effects: {},
      stun: 0,
      total: 0,
      broken: 0,
      paddle: { x: W / 2, w: 48 }
    };
    let target = W / 2,
      keys = 0,
      rally = 0,
      sinceDrop = 0,
      cooldown = 0,
      stale = 0,
      lastFor = 0,
      nextLife = 20000;
    const loop = () => Math.floor(g.level / LEVELS.length),
      plan = () => LEVELS[g.level % LEVELS.length],
      multiplier = () => Math.min(8, 1 + Math.floor(g.chain / 5));
    const speed = () =>
      Math.min(265, (142 + (g.level % LEVELS.length) * 5 + loop() * 22) * (1 + Math.min(0.55, rally * 0.014))) *
      (g.effects.slow ? 0.62 : 1);
    function points(n) {
      const gained = Math.round(n * multiplier());
      g.score += gained;
      while (g.score >= nextLife) {
        nextLife += 20000;
        g.lives = Math.min(MAX_LIVES, g.lives + 1);
        say('life', { x: g.paddle.x, y: PADDLE_Y });
      }
      return gained;
    }
    const breakable = () => g.bricks.filter(b => b.hp !== Infinity);
    // The paddle is a progress bar: it says 100 only when the level is over.
    function progress() {
      if (g.state === 'clear') return 100;
      if (g.boss) return clamp(Math.floor((1 - g.boss.hp / g.boss.max) * 100), 0, 99);
      return g.total ? clamp(Math.floor((g.broken / g.total) * 100), 0, 99) : 0;
    }
    function load() {
      const p = plan();
      g.bricks = [];
      p.rows.forEach((row, r) =>
        [...row].forEach((c, col) => {
          if (c === '.') return;
          const plain = /[1-6]/.test(c),
            hp = c === '#' ? Infinity : (c === 'T' ? 3 : c === 'H' ? 2 : 1) + (plain && loop() ? 1 : 0);
          g.bricks.push({
            x: LEFT + col * CELL_W,
            y: GRID_Y + r * CELL_H,
            w: CELL_W - 1,
            h: CELL_H - 1,
            hp,
            max: hp,
            color: plain ? Number(c) : 0,
            bomb: c === '*',
            wall: c === '#',
            move: p.moves?.[r] || 0,
            flash: 0
          });
        })
      );
      g.total = breakable().length;
      g.broken = 0;
      g.boss = p.boss
        ? {
            x: W / 2,
            y: 88,
            angle: 0,
            hp: 16 + loop() * 6,
            max: 16 + loop() * 6,
            r: 14,
            flash: 0,
            fire: 3,
            heal: 9,
            healed: false,
            parts: Array.from({ length: 8 }, () => ({ hp: 2, flash: 0 }))
          }
        : null;
      lastFor = 0;
      serve();
    }
    function serve() {
      g.state = 'serve';
      g.balls = [ball(g.paddle.x, PADDLE_Y - BALL_R, 0, 0, 0)];
      g.drops = [];
      g.shots = [];
      g.hazards = [];
      g.effects = {};
      g.stun = 0;
      g.chain = 0;
      rally = 0;
      stale = 0;
    }
    function ball(x, y, vx, vy, stuck = null) {
      return { x, y, vx, vy, stuck, held: 0, trail: [] };
    }
    function aim(b, angle) {
      b.vx = Math.sin(angle);
      b.vy = -Math.cos(angle);
    }
    function launch() {
      let done = false;
      for (const b of g.balls)
        if (b.stuck !== null) {
          aim(b, clamp((b.stuck / (g.paddle.w / 2)) * 0.95 || (random() - 0.5) * 0.7, -0.95, 0.95));
          b.stuck = null;
          done = true;
        }
      if (done) {
        g.state = 'play';
        say('launch');
      }
      return done;
    }
    function fire() {
      if (g.state === 'clear' || g.state === 'over') return;
      if (launch()) return;
      if (!g.effects.laser || cooldown > 0 || g.stun > 0) return;
      cooldown = 0.24;
      for (const side of [-1, 1]) g.shots.push({ x: g.paddle.x + side * (g.paddle.w / 2 - 4), y: PADDLE_Y - 4 });
      say('laser');
    }
    function drop(x, y, kind) {
      if (!kind) {
        sinceDrop++;
        if (g.drops.length > 1 || (random() > 0.13 && sinceDrop < 13)) return;
        const list = Object.entries(POWERS).filter(([k]) => k !== 'life' || g.lives < MAX_LIVES);
        let pick = random() * list.reduce((n, [, p]) => n + p.weight, 0);
        kind = (list.find(([, p]) => (pick -= p.weight) < 0) || list[0])[0];
      }
      sinceDrop = 0;
      g.drops.push({ kind, x, y });
    }
    function take(kind) {
      const p = POWERS[kind];
      say(p.bad ? 'bad' : 'power', { kind, x: g.paddle.x, y: PADDLE_Y });
      if (!p.bad) points(50);
      if (kind === 'wide') delete g.effects.small;
      if (kind === 'small') delete g.effects.wide;
      if (p.time) g.effects[kind] = p.time;
      if (kind === 'life') g.lives = Math.min(MAX_LIVES, g.lives + 1);
      if (kind === 'multi') {
        for (const b of g.balls.filter(b => b.stuck === null).slice(0, 4))
          for (const turn of [-0.4, 0.4]) {
            const extra = ball(b.x, b.y, 0, 0);
            aim(extra, Math.atan2(b.vx, -b.vy) + turn);
            straighten(extra);
            g.balls.push(extra);
          }
        // Taken while the only ball is on the paddle: the others start from there.
        if (g.balls.every(b => b.stuck !== null))
          for (const angle of [-0.5, 0.5]) {
            const extra = ball(g.paddle.x, PADDLE_Y - BALL_R - 1, 0, 0);
            aim(extra, angle);
            g.balls.push(extra);
          }
      }
    }
    // Almost horizontal shots are boring: every ball keeps going up or down.
    function straighten(b) {
      const n = Math.hypot(b.vx, b.vy) || 1;
      b.vx /= n;
      b.vy /= n;
      if (Math.abs(b.vy) < 0.24) {
        b.vy = 0.24 * (b.vy < 0 ? -1 : 1);
        b.vx = Math.sqrt(1 - b.vy * b.vy) * (b.vx < 0 ? -1 : 1);
      }
    }
    const free = b =>
      !g.bricks.some(o => o !== b && Math.abs(o.x - b.x) < CELL_W && Math.abs(o.y - b.y) < CELL_H) &&
      !g.balls.some(o => Math.abs(o.x - b.x - b.w / 2) < 30 && Math.abs(o.y - b.y) < 24);
    // The last brick does not want to go: this is where downloads always stop.
    function dodge(b) {
      const from = { x: b.x, y: b.y };
      b.dodges--;
      b.move = 0;
      for (let i = 0; i < 60; i++) {
        b.x = LEFT + Math.floor(random() * COLS) * CELL_W;
        b.y = GRID_Y + Math.floor(random() * 10) * CELL_H;
        if (free(b) && Math.hypot(b.x - from.x, b.y - from.y) > 60) break;
      }
      say('dodge', { x: from.x + b.w / 2, y: from.y + b.h / 2 });
    }
    function hit(b, power = 1) {
      if (b.gone) return;
      stale = 0;
      if (b.wall) {
        b.flash = 0.12;
        say('wall', { x: b.x + b.w / 2, y: b.y + b.h / 2 });
        return;
      }
      if (b.last && b.dodges > 0) return dodge(b);
      b.hp -= power;
      b.flash = 0.12;
      const x = b.x + b.w / 2,
        y = b.y + b.h / 2;
      if (b.hp > 0) {
        points(5);
        say('crack', { x, y });
        return;
      }
      b.gone = true;
      g.bricks.splice(g.bricks.indexOf(b), 1);
      g.broken++;
      g.chain++;
      say('break', { x, y, color: b.color, chain: g.chain, points: points(b.last ? 500 : 10 * b.max) });
      crown();
      if (b.bomb) {
        say('boom', { x, y });
        for (const o of [...g.bricks])
          if (!o.wall && !o.last && Math.abs(o.x - b.x) <= CELL_W * 1.5 && Math.abs(o.y - b.y) <= CELL_H * 1.5) hit(o, 3);
      }
      const left = breakable();
      if (left.length) drop(x, y);
      if (!left.length) finish();
    }
    // Before an explosion spreads, too: nobody skips the last one.
    function crown() {
      const left = breakable();
      if (left.length !== 1 || g.total < 2 || left[0].last) return;
      Object.assign(left[0], { last: true, dodges: 3, hp: 1, bomb: false });
      lastFor = 0;
      say('last', { x: left[0].x + left[0].w / 2, y: left[0].y + left[0].h / 2 });
    }
    function finish() {
      if (g.state === 'clear') return;
      g.state = 'clear';
      g.chain = 0;
      points(500 + 100 * g.lives);
      g.drops = [];
      g.hazards = [];
      g.shots = [];
      say('clear');
    }
    const part = i => {
      const b = g.boss,
        a = b.angle + (i * Math.PI) / 4;
      return { x: b.x + Math.cos(a) * 38, y: b.y + Math.sin(a) * 38, r: 7 };
    };
    function hitBoss(i, power = 1) {
      const b = g.boss;
      stale = 0;
      if (i >= 0) {
        const p = b.parts[i],
          at = part(i);
        p.hp -= power;
        p.flash = 0.12;
        if (p.hp > 0) return say('crack', { x: at.x, y: at.y });
        g.chain++;
        say('break', { x: at.x, y: at.y, color: 1, chain: g.chain, points: points(50) });
        drop(at.x, at.y);
        return;
      }
      b.hp -= power;
      b.flash = 0.12;
      g.chain++;
      points(100);
      say('bossHit', { x: b.x, y: b.y });
      if (b.hp > 0) return;
      if (!b.healed) {
        // One percent short, of course.
        b.healed = true;
        b.hp = 3;
        say('last', { x: b.x, y: b.y });
        return;
      }
      say('bossDown', { x: b.x, y: b.y });
      points(3000);
      g.boss = null;
      finish();
    }
    function bounce(b, nx, ny) {
      const d = b.vx * nx + b.vy * ny;
      if (d < 0) {
        b.vx -= 2 * d * nx;
        b.vy -= 2 * d * ny;
      }
      straighten(b);
    }
    function advance(b, distance) {
      const steps = Math.max(1, Math.ceil(distance)),
        d = distance / steps;
      for (let i = 0; i < steps && g.state === 'play' && b.stuck === null; i++) {
        b.x += b.vx * d;
        b.y += b.vy * d;
        if (b.x < LEFT - 2 + BALL_R || b.x > RIGHT + 2 - BALL_R) {
          b.x = clamp(b.x, LEFT - 2 + BALL_R, RIGHT + 2 - BALL_R);
          b.vx = Math.abs(b.vx) * (b.x < W / 2 ? 1 : -1);
          say('side');
        }
        if (b.y < TOP + BALL_R) {
          b.y = TOP + BALL_R;
          b.vy = Math.abs(b.vy);
          say('side');
        }
        const half = g.paddle.w / 2;
        if (b.vy > 0 && b.y + BALL_R >= PADDLE_Y && b.y < PADDLE_Y + PADDLE_H && Math.abs(b.x - g.paddle.x) <= half + BALL_R) {
          const at = clamp((b.x - g.paddle.x) / half, -1, 1);
          b.y = PADDLE_Y - BALL_R;
          aim(b, at * 1.08);
          g.chain = 0;
          stale = 0;
          rally++;
          if (g.effects.magnet) {
            b.stuck = at * half;
            b.held = 2.5;
          }
          say('paddle', { x: b.x, y: PADDLE_Y, at });
        }
        for (const o of [...g.bricks]) {
          const px = clamp(b.x, o.x, o.x + o.w),
            py = clamp(b.y, o.y, o.y + o.h),
            dx = b.x - px,
            dy = b.y - py;
          if (dx * dx + dy * dy > BALL_R * BALL_R) continue;
          if (!g.effects.fire || o.wall || o.last) {
            // The side with less overlap is the one that was hit.
            const ox = Math.min(b.x + BALL_R - o.x, o.x + o.w - b.x + BALL_R),
              oy = Math.min(b.y + BALL_R - o.y, o.y + o.h - b.y + BALL_R);
            if (ox < oy) {
              const s = b.x < o.x + o.w / 2 ? -1 : 1;
              b.x += s * ox;
              bounce(b, s, 0);
            } else {
              const s = b.y < o.y + o.h / 2 ? -1 : 1;
              b.y += s * oy;
              bounce(b, 0, s);
            }
          }
          hit(o, g.effects.fire ? 3 : 1);
          if (!g.effects.fire) break;
        }
        if (g.boss) {
          const circles = [
            ...g.boss.parts.map((p, n) => ({ ...part(n), i: n, on: p.hp > 0 })),
            { x: g.boss.x, y: g.boss.y, r: g.boss.r, i: -1, on: true }
          ];
          for (const c of circles) {
            const dx = b.x - c.x,
              dy = b.y - c.y,
              n = Math.hypot(dx, dy) || 1;
            if (!c.on || n > c.r + BALL_R) continue;
            b.x = c.x + (dx / n) * (c.r + BALL_R + 0.5);
            b.y = c.y + (dy / n) * (c.r + BALL_R + 0.5);
            bounce(b, dx / n, dy / n);
            hitBoss(c.i, g.effects.fire ? 2 : 1);
            break;
          }
        }
      }
    }
    function stepBoss(dt) {
      const b = g.boss,
        angry = b.hp <= b.max / 2;
      b.angle += dt * (angry ? 1.9 : 1.1);
      b.x = W / 2 + Math.sin(g.time * (angry ? 0.9 : 0.55)) * 88;
      b.flash = Math.max(0, b.flash - dt);
      for (const p of b.parts) p.flash = Math.max(0, p.flash - dt);
      if ((b.fire -= dt) <= 0) {
        b.fire = angry ? 2.1 : 3.2;
        g.hazards.push({ x: b.x, y: b.y + 20, vx: clamp((g.paddle.x - b.x) * 0.45, -45, 45), vy: 72 });
        say('bossFire');
      }
      if ((b.heal -= dt) <= 0) {
        b.heal = 9;
        const p = b.parts.find(p => p.hp <= 0);
        if (p) {
          p.hp = 1;
          say('heal');
        }
      }
    }
    function step(dt) {
      g.time += dt;
      for (const b of g.bricks) {
        b.flash = Math.max(0, b.flash - dt);
        if (b.move) b.x += b.move * dt;
      }
      // A track turns back all together when its first brick meets the edge.
      const rows = new Map();
      for (const b of g.bricks) if (b.move) rows.set(b.y, [...(rows.get(b.y) || []), b]);
      for (const row of rows.values()) {
        const over = Math.min(...row.map(b => b.x)) < LEFT ? 1 : Math.max(...row.map(b => b.x + b.w)) > RIGHT ? -1 : 0;
        if (over) for (const b of row) b.move = Math.abs(b.move) * over;
      }
      const want = g.effects.wide ? 74 : g.effects.small ? 30 : 48;
      g.paddle.w += clamp(want - g.paddle.w, -90 * dt, 90 * dt);
      g.stun = Math.max(0, g.stun - dt);
      if (keys) target = clamp(g.paddle.x + keys * 40, 0, W);
      if (!g.stun) {
        const half = g.paddle.w / 2,
          to = clamp(target, LEFT - 2 + half, RIGHT + 2 - half);
        g.paddle.x += clamp(to - g.paddle.x, -(keys ? 265 : 900) * dt, (keys ? 265 : 900) * dt);
      }
      cooldown = Math.max(0, cooldown - dt);
      for (const k of Object.keys(g.effects)) if ((g.effects[k] -= dt) <= 0) delete g.effects[k];
      for (const b of g.balls)
        if (b.stuck !== null) {
          b.x = g.paddle.x + clamp(b.stuck, -g.paddle.w / 2, g.paddle.w / 2);
          b.y = PADDLE_Y - BALL_R;
          // Held by the magnet: it lets go by itself.
          if (g.state === 'play' && (b.held -= dt) <= 0) launch();
        }
      if (g.state !== 'play') return;
      if (g.boss) stepBoss(dt);
      for (const b of [...g.balls]) advance(b, speed() * dt);
      if (g.state !== 'play') return;
      g.balls = g.balls.filter(b => b.y < H + 8);
      for (const s of g.shots) s.y -= 260 * dt;
      for (const s of [...g.shots]) {
        const o = g.bricks.find(o => s.x >= o.x && s.x <= o.x + o.w && s.y >= o.y && s.y <= o.y + o.h),
          h = g.hazards.find(h => Math.hypot(h.x - s.x, h.y - s.y) < 8);
        let used = Boolean(o || h) || s.y < TOP;
        if (h) {
          g.hazards.splice(g.hazards.indexOf(h), 1);
          points(20);
          say('crack', { x: h.x, y: h.y });
        } else if (o) hit(o);
        else if (g.boss) {
          const i = g.boss.parts.findIndex((p, n) => p.hp > 0 && Math.hypot(part(n).x - s.x, part(n).y - s.y) < 8);
          if (i >= 0 || Math.hypot(g.boss.x - s.x, g.boss.y - s.y) < g.boss.r) {
            used = true;
            hitBoss(i);
          }
        }
        if (g.state !== 'play') return;
        if (used) g.shots.splice(g.shots.indexOf(s), 1);
      }
      const onPaddle = o =>
        o.y > PADDLE_Y - 5 && o.y < PADDLE_Y + PADDLE_H + 4 && Math.abs(o.x - g.paddle.x) < g.paddle.w / 2 + 7;
      for (const d of [...g.drops]) {
        d.y += 58 * dt;
        if (onPaddle(d)) {
          g.drops.splice(g.drops.indexOf(d), 1);
          take(d.kind);
        }
      }
      g.drops = g.drops.filter(d => d.y < H + 8);
      for (const h of [...g.hazards]) {
        h.x += h.vx * dt;
        h.y += h.vy * dt;
        if (onPaddle(h)) {
          g.hazards.splice(g.hazards.indexOf(h), 1);
          g.stun = 0.8;
          say('stun', { x: g.paddle.x, y: PADDLE_Y });
        }
      }
      g.hazards = g.hazards.filter(h => h.y < H + 8);
      // No endless trips between two walls.
      if ((stale += dt) > 7) {
        stale = 0;
        for (const b of g.balls)
          if (b.stuck === null) {
            aim(b, Math.atan2(b.vx, -b.vy) + (random() < 0.5 ? -0.5 : 0.5));
            straighten(b);
          }
      }
      const last = g.bricks.find(b => b.last);
      if (last && (lastFor += dt) > 15) {
        // Enough: it stands still, and there is something to shoot it with.
        lastFor = 0;
        last.dodges = 0;
        drop(clamp(last.x + last.w / 2, LEFT + 10, RIGHT - 10), last.y + 10, 'laser');
        say('help');
      }
      if (!g.balls.length) {
        g.lives--;
        say('lost', { x: g.paddle.x, y: PADDLE_Y });
        if (g.lives > 0) serve();
        else {
          g.state = 'over';
          say('over');
        }
      }
    }
    function next() {
      if (g.state !== 'clear') return false;
      g.level++;
      load();
      return true;
    }
    load();
    return {
      g,
      step,
      fire,
      next,
      progress,
      multiplier,
      part,
      take,
      name: () => plan().name,
      loop,
      point(x) {
        keys = 0;
        target = clamp(x, 0, W);
      },
      steer(direction) {
        if (keys && !direction) target = g.paddle.x;
        keys = Math.sign(direction);
      },
      events() {
        const list = events;
        events = [];
        return list;
      }
    };
  }
  return {
    W,
    H,
    LEFT,
    RIGHT,
    TOP,
    PADDLE_Y,
    PADDLE_H,
    BALL_R,
    CELL_W,
    CELL_H,
    LEVELS,
    POWERS,
    create,
    table,
    qualifies,
    enter,
    clean
  };
});
