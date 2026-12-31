'use strict';
// Screen, sound and score table of the hidden game. Loaded only when somebody
// finds it: until then it costs nothing. Everything is drawn here, in 320 x 240
// points, and passed through a simulated cathode-ray tube.
const Arcade = (() => {
  const C = window.ArcadeCore,
    { W, H } = C;
  const COLORS = ['#8d84a6', '#9a78ff', '#3f93f5', '#f0a53c', '#46cf98', '#f2657a', '#e4dff0'];
  const STORE = 'downlore-arcade';
  // Five columns per letter, lowest bit on top.
  const FONT = (() => {
    const hex =
      "!00005F0000 %2313086462 '0005030000 *14083E0814 +08083E0808 ,0050300000 -0808080808 .0060600000 /2010080402 03E5149453E 100427F4000 24261514946 32141454B31 41814127F10 52745454539 63C4A494930 70171090503 83649494936 9064949291E :0036360000 <0814224100 >0041221408 ?0201510906 A7E1111117E B7F49494936 C3E41414122 D7F4141221C E7F49494941 F7F09090901 G3E4149497A H7F0808087F I00417F4100 J2040413F01 K7F08142241 L7F40404040 M7F020C027F N7F0408107F O3E4141413E P7F09090906 Q3E4151215E R7F09192946 S4649494931 T01017F0101 U3F4040403F V1F2040201F W3F4038403F X6314081463 Y0708700807 Z6151494543".split(
        ' '
      );
    return Object.fromEntries(
      hex.map(s => [
        s[0],
        s
          .slice(1)
          .match(/../g)
          .map(h => parseInt(h, 16))
      ])
    );
  })();
  const HAMSTER = ['.......33.', '..3333333.', '3333333K3P', '.33366666.', '..3...3...'],
    TINT = { 3: '#f0b45c', 6: '#fbe9cf', K: '#1d1a24', P: '#c25b6a' };
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let open = false,
    dialog = null,
    screen = null,
    pixels = null,
    x = null,
    tube = null,
    frame = 0,
    last = 0,
    spare = 0,
    clock = 0,
    scene = 'title',
    sceneTime = 0,
    game = null,
    sparks = [],
    labels = [],
    shake = 0,
    glitch = 0,
    notice = null,
    initials = [0, 0, 0],
    letter = 0,
    placed = -1,
    saved = read();

  function read() {
    let v = {};
    try {
      v = JSON.parse(localStorage.getItem(STORE)) || {};
    } catch {
      /* A broken table starts again. */
    }
    return { scores: C.table(v.scores), mute: v.mute === true, tube: v.tube !== false, name: C.clean(v.name) };
  }
  function store() {
    try {
      localStorage.setItem(STORE, JSON.stringify(saved));
    } catch {
      /* The game goes on without keeping the table. */
    }
  }

  /* Sound: a few oscillators, no files */
  const sound = (() => {
    let ctx = null,
      out = null,
      noise = null;
    function wake() {
      if (!ctx) {
        ctx = new AudioContext();
        out = ctx.createGain();
        out.gain.value = 0.16;
        out.connect(ctx.destination);
        noise = ctx.createBuffer(1, ctx.sampleRate / 2, ctx.sampleRate);
        const d = noise.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      }
      if (ctx.state === 'suspended') ctx.resume();
    }
    function tone(from, { to = from, time = 0.08, wait = 0, type = 'square', volume = 0.5 } = {}) {
      if (!ctx || saved.mute) return;
      const at = ctx.currentTime + wait,
        o = ctx.createOscillator(),
        g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(from, at);
      o.frequency.exponentialRampToValueAtTime(Math.max(20, to), at + time);
      g.gain.setValueAtTime(volume, at);
      g.gain.exponentialRampToValueAtTime(0.001, at + time);
      o.connect(g).connect(out);
      o.start(at);
      o.stop(at + time + 0.02);
    }
    function burst(time = 0.25, volume = 0.7, cut = 1400) {
      if (!ctx || saved.mute) return;
      const s = ctx.createBufferSource(),
        f = ctx.createBiquadFilter(),
        g = ctx.createGain(),
        at = ctx.currentTime;
      s.buffer = noise;
      f.type = 'lowpass';
      f.frequency.setValueAtTime(cut, at);
      f.frequency.exponentialRampToValueAtTime(80, at + time);
      g.gain.setValueAtTime(volume, at);
      g.gain.exponentialRampToValueAtTime(0.001, at + time);
      s.connect(f).connect(g).connect(out);
      s.start(at);
      s.stop(at + time);
    }
    const tune = (notes, step = 0.09, type = 'square') =>
      notes.forEach((n, i) => n && tone(n, { wait: i * step, time: step * 1.5, type, volume: 0.45 }));
    // Longer rallies climb a pentatonic scale.
    const scale = n => 330 * 2 ** ([0, 2, 4, 7, 9][n % 5] / 12 + Math.min(3, Math.floor(n / 5)));
    return {
      wake,
      close() {
        ctx?.close();
        ctx = null;
      },
      paddle: () => tone(220, { to: 260, time: 0.06, type: 'triangle', volume: 0.9 }),
      side: () => tone(150, { time: 0.03, type: 'triangle', volume: 0.6 }),
      wall: () => tone(1400, { to: 900, time: 0.05, volume: 0.25 }),
      crack: () => tone(520, { to: 400, time: 0.06, volume: 0.35 }),
      break: e => tone(scale(e.chain - 1), { to: scale(e.chain - 1) * 1.5, time: 0.09, volume: 0.45 }),
      boom: () => burst(0.4, 1, 1800),
      launch: () => tone(260, { to: 780, time: 0.14 }),
      laser: () => tone(1500, { to: 260, time: 0.12, type: 'sawtooth', volume: 0.3 }),
      power: () => tune([523, 659, 784, 1047], 0.05),
      bad: () => tune([330, 262, 196], 0.08),
      life: () => tune([659, 784, 1319, 1047, 1175, 1568], 0.07),
      lost: () => {
        burst(0.3, 0.6, 700);
        tone(400, { to: 60, time: 0.55, type: 'sawtooth', volume: 0.4 });
      },
      last: () => tune([880, 0, 880, 0, 880], 0.09),
      dodge: () => tone(300, { to: 1500, time: 0.16, type: 'triangle', volume: 0.8 }),
      help: () => tune([392, 523], 0.09),
      bossHit: () => {
        tone(130, { to: 60, time: 0.12, volume: 0.6 });
        burst(0.08, 0.4);
      },
      bossFire: () => tone(500, { to: 200, time: 0.18, type: 'triangle', volume: 0.5 }),
      heal: () => tone(300, { to: 450, time: 0.15, type: 'triangle', volume: 0.4 }),
      stun: () => tune([110, 0, 110], 0.08, 'sawtooth'),
      bossDown: () => {
        burst(0.5, 1, 2600);
        tune([262, 330, 392, 523, 659, 784, 1047, 1319], 0.08);
      },
      clear: () => tune([523, 523, 523, 698, 880, 0, 784, 1047], 0.09),
      over: () => tune([392, 370, 349, 330, 0, 262, 0, 196], 0.14, 'triangle'),
      tick: () => tone(700, { time: 0.03, volume: 0.3 }),
      confirm: () => tune([659, 988], 0.07),
      start: () => tune([262, 392, 523, 784], 0.07)
    };
  })();

  /* Drawing */
  const width = (s, k = 1) => s.length * 6 * k - k;
  function text(s, left, top, color = '#f3f0f8', k = 1, align = 0) {
    s = String(s);
    let at = Math.round(left - (align * width(s, k)) / 2);
    x.fillStyle = color;
    for (const c of s) {
      const g = FONT[c === '’' ? "'" : c];
      if (g)
        for (let i = 0; i < 5; i++)
          for (let j = 0; j < 7; j++) if (g[i] & (1 << j)) x.fillRect(at + i * k, Math.round(top) + j * k, k, k);
      at += 6 * k;
    }
  }
  const middle = (s, top, color, k) => text(s, W / 2, top, color, k, 1);
  const box = (l, t, w, h, color) => {
    x.fillStyle = color;
    x.fillRect(Math.round(l), Math.round(t), Math.round(w), Math.round(h));
  };
  function sprite(rows, left, top, k) {
    rows.forEach((r, j) => [...r].forEach((c, i) => TINT[c] && box(left + i * k, top + j * k, k, k, TINT[c])));
  }
  function spinner(cx, cy, r, t, size, color = '#f3f0f8') {
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4,
        age = (((i - Math.floor(t * 12)) % 8) + 8) % 8;
      x.globalAlpha = 0.25 + (age / 7) * 0.75;
      box(cx + Math.cos(a) * r - size / 2, cy + Math.sin(a) * r - size / 2, size, size, color);
    }
    x.globalAlpha = 1;
  }
  function explode(px, py, color, n = 10, force = 70) {
    if (calm) n = Math.min(n, 4);
    for (let i = 0; i < n && sparks.length < 260; i++) {
      const a = Math.random() * 7,
        v = force * (0.3 + Math.random());
      sparks.push({ x: px, y: py, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 20, life: 0.35 + Math.random() * 0.4, color });
    }
  }
  const label = (s, px, py, color = '#f3f0f8', life = 0.8) =>
    labels.push({ s, x: Math.max(20, Math.min(W - 20, px)), y: py, color, life });
  const jolt = n => {
    if (!calm) shake = Math.max(shake, n);
  };

  function react(e) {
    sound[e.type]?.(e);
    if (e.type === 'break') {
      explode(e.x, e.y, COLORS[e.color]);
      if (e.chain % 5 === 0 && e.chain > 0) label('X' + game.multiplier(), e.x, e.y, '#f0b45c');
    } else if (e.type === 'boom') {
      explode(e.x, e.y, '#ff7480', 26, 130);
      jolt(4);
    } else if (e.type === 'power' || e.type === 'bad') {
      const p = C.POWERS[e.kind];
      notice = { s: p.name, color: p.color, life: 1.6 };
      explode(e.x, e.y, p.color, 14, 90);
    } else if (e.type === 'life') label('+1', e.x, e.y - 12, '#7ce8bb', 1.2);
    else if (e.type === 'lost') {
      jolt(6);
      explode(e.x, e.y, '#5aa9ff', 24, 110);
    } else if (e.type === 'last') {
      notice = { s: tr('99%... CI SIAMO QUASI'), color: '#f0b45c', life: 2.4 };
      glitch = calm ? 0 : 0.5;
    } else if (e.type === 'dodge') {
      explode(e.x, e.y, '#f0b45c', 8);
      label('99%', e.x, e.y, '#f0b45c', 1);
      glitch = calm ? 0 : 0.25;
    } else if (e.type === 'help') notice = { s: tr('AIUTO IN ARRIVO'), color: '#7ce8bb', life: 1.6 };
    else if (e.type === 'stun') {
      notice = { s: tr('BUFFERING...'), color: '#ff7480', life: 0.8 };
      jolt(3);
    } else if (e.type === 'bossHit') {
      explode(e.x, e.y, '#c9b8ff', 6);
      jolt(2);
    } else if (e.type === 'bossDown') {
      for (let i = 0; i < 6; i++) explode(e.x, e.y, COLORS[1 + (i % 6)], 24, 90 + i * 25);
      jolt(9);
    } else if (e.type === 'clear') go('clear');
    else if (e.type === 'over') go('over');
  }
  function go(next) {
    scene = next;
    sceneTime = 0;
  }
  function begin() {
    game = C.create();
    sparks = [];
    labels = [];
    notice = null;
    placed = -1;
    sound.start();
    go('intro');
  }
  function afterOver() {
    if (C.qualifies(saved.scores, game.g.score)) {
      initials = [...(saved.name.length === 3 ? saved.name : 'AAA')].map(c => c.charCodeAt(0) - 65);
      letter = 0;
      go('name');
    } else go('table');
  }
  function confirmName() {
    const name = initials.map(n => String.fromCharCode(65 + n)).join(''),
      r = C.enter(saved.scores, { name, score: game.g.score, level: game.g.level + 1 });
    saved.scores = r.list;
    saved.name = name;
    placed = r.place;
    store();
    sound.power();
    go('table');
  }

  function drawField() {
    const g = game.g;
    box(6, C.TOP - 2, 2, H, '#544d6d');
    box(W - 8, C.TOP - 2, 2, H, '#544d6d');
    box(6, C.TOP - 2, W - 12, 2, '#544d6d');
    text(String(g.score).padStart(6, '0'), 8, 5);
    if (game.multiplier() > 1) text('X' + game.multiplier(), 50, 5, '#f0b45c');
    middle(tr('LIVELLO {0}', g.level + 1), 5, '#c9b8ff');
    for (let i = 0; i < g.lives - 1; i++) sprite(HAMSTER, W - 20 - i * 13, 6, 1);
    for (const b of g.bricks) {
      const c =
        b.flash > 0
          ? '#ffffff'
          : b.wall
            ? '#544d6d'
            : b.last
              ? clock % 0.4 < 0.2
                ? '#f0b45c'
                : '#ffe3b0'
              : b.bomb
                ? '#d8323e'
                : COLORS[b.color];
      box(b.x, b.y, b.w, b.h, c);
      x.fillStyle = 'rgba(255,255,255,.35)';
      x.fillRect(Math.round(b.x), Math.round(b.y), b.w, 1);
      x.fillStyle = 'rgba(0,0,0,.35)';
      x.fillRect(Math.round(b.x), Math.round(b.y) + b.h - 1, b.w, 1);
      if (b.wall) {
        box(b.x + 3, b.y + 3, 2, 2, '#312c3e');
        box(b.x + b.w - 5, b.y + 3, 2, 2, '#312c3e');
      } else if (b.last) text('99%', b.x + 4, b.y + 1, '#1d1a24');
      else if (b.bomb) text('*', b.x + 10, b.y + 1, '#ffe3b0');
      else if (b.max > 1 && b.hp !== Infinity)
        for (let i = 1; i < b.hp; i++) box(b.x + b.w - 1 - i * 5, b.y + 3, 3, 3, 'rgba(29,26,36,.7)');
    }
    if (g.boss) {
      const b = g.boss;
      b.parts.forEach((p, i) => {
        if (p.hp <= 0) return;
        const at = game.part(i);
        x.fillStyle = p.flash > 0 ? '#ffffff' : p.hp > 1 ? '#c9b8ff' : '#7a58e8';
        x.beginPath();
        x.arc(at.x, at.y, at.r, 0, 7);
        x.fill();
      });
      x.fillStyle = b.flash > 0 ? '#ffffff' : b.hp > b.max / 2 ? '#5aa9ff' : '#ff7480';
      x.beginPath();
      x.arc(b.x, b.y, b.r, 0, 7);
      x.fill();
      // An unimpressed face.
      box(b.x - 7, b.y - 4, 4, b.flash > 0 ? 1 : 4, '#1d1a24');
      box(b.x + 3, b.y - 4, 4, b.flash > 0 ? 1 : 4, '#1d1a24');
      box(b.x - 5, b.y + 5, 10, 1, '#1d1a24');
    }
    for (const h of g.hazards) spinner(h.x, h.y, 4, clock, 2, '#ff7480');
    for (const d of g.drops) {
      const p = C.POWERS[d.kind];
      box(d.x - 8, d.y - 5, 16, 10, p.color);
      box(d.x - 7, d.y - 4, 14, 8, '#1d1a24');
      text(p.letter, d.x - 2, d.y - 3, p.color);
    }
    for (const s of g.shots) box(s.x - 1, s.y - 5, 2, 6, '#ff7480');
    /* The paddle is a progress bar */
    const p = g.paddle,
      left = p.x - p.w / 2,
      done = game.progress();
    box(left, C.PADDLE_Y, p.w, C.PADDLE_H, g.stun > 0 ? '#ff7480' : '#f3f0f8');
    box(left + 1, C.PADDLE_Y + 1, p.w - 2, C.PADDLE_H - 2, '#312c3e');
    box(left + 1, C.PADDLE_Y + 1, ((p.w - 2) * done) / 100, C.PADDLE_H - 2, g.effects.magnet ? '#22d3ee' : '#7a58e8');
    if (g.effects.laser) {
      box(left + 2, C.PADDLE_Y - 3, 3, 3, '#ff7480');
      box(left + p.w - 5, C.PADDLE_Y - 3, 3, 3, '#ff7480');
    }
    text(done + '%', p.x, 232, '#7a7194', 1, 1);
    for (const b of g.balls) {
      b.trail.forEach((q, i) => {
        x.globalAlpha = (i + 1) / b.trail.length / 2.5;
        box(q.x - 1.5, q.y - 1.5, 3, 3, g.effects.fire ? '#f0b45c' : '#8f7be0');
      });
      x.globalAlpha = 1;
      if (g.effects.fire) spinner(b.x, b.y, 3.4, clock * 2, 2.4, '#f0b45c');
      box(b.x - 2, b.y - 3, 4, 6, '#ffffff');
      box(b.x - 3, b.y - 2, 6, 4, '#ffffff');
    }
    /* What is on, and for how long */
    let at = 12;
    for (const [k, left] of Object.entries(g.effects)) {
      const p = C.POWERS[k];
      text(p.letter, at, 231, p.color);
      box(at + 7, 233, Math.min(18, (left / p.time) * 18), 3, p.color);
      at += 30;
    }
  }
  function drawEffects() {
    for (const s of sparks) box(s.x - 1, s.y - 1, 2, 2, s.color);
    for (const l of labels) text(l.s, l.x, l.y, l.color, 1, 1);
    if (notice) middle(notice.s, 196, notice.color);
  }
  function drawTable(top, from = 0) {
    saved.scores.forEach((r, i) => {
      const c = i === placed ? (clock % 0.5 < 0.3 ? '#f0b45c' : '#ffffff') : COLORS[1 + (i % 6)];
      const y = top + (i - from) * 12;
      text(String(i + 1).padStart(2, ' '), 70, y, c);
      text(r.name, 100, y, c);
      text(String(r.score).padStart(6, '0'), 146, y, c);
      text(tr('LIV {0}', r.level), 206, y, c);
    });
  }
  const blink = () => sceneTime % 1 < 0.65;
  function draw() {
    x.setTransform(1, 0, 0, 1, 0, 0);
    box(0, 0, W, H, '#0d0b12');
    if (shake > 0.2) x.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    if (scene === 'title') {
      if (sceneTime % 16 < 9) {
        // The famous last percent.
        const p = Math.min(99, Math.floor(sceneTime * 70));
        text(p + '%', W / 2, 42, '#7a58e8', 9, 1);
        text(p + '%', W / 2 - 2, 40, '#f3f0f8', 9, 1);
        box(60, 118, 200, 9, '#f3f0f8');
        box(61, 119, 198, 7, '#312c3e');
        box(61, 119, 1.98 * p, 7, '#7a58e8');
        middle(tr('L’ULTIMO MATTONE NON VUOLE CEDERE'), 136, '#c9b8ff');
        sprite(HAMSTER, 50 + ((sceneTime * 40) % 210), 104 - (Math.floor(sceneTime * 8) % 2), 2);
      } else {
        middle(tr('CLASSIFICA'), 24, '#f0b45c', 2);
        drawTable(50);
      }
      if (blink()) middle(tr('PREMI SPAZIO'), 182, '#ffffff');
      middle(tr('MOUSE O FRECCE - P PAUSA - ESC ESCI'), 204, '#8b84a0');
      middle(tr('M SUONO: {0} - V SCHERMO: {1}', saved.mute ? 'OFF' : 'ON', saved.tube ? 'CRT' : 'LCD'), 217, '#8b84a0');
    } else if (scene === 'name') {
      middle(tr('NUOVO RECORD'), 34, '#f0b45c', 2);
      middle(String(game.g.score).padStart(6, '0'), 62, '#ffffff', 2);
      initials.forEach((n, i) => {
        const on = i === letter,
          cx = 100 + i * 60;
        text(String.fromCharCode(65 + n), cx, 104, on ? '#ffffff' : '#7a58e8', 5, 1);
        if (on && blink()) box(cx - 14, 146, 28, 3, '#f0b45c');
      });
      middle(tr('SCRIVI LE TUE INIZIALI'), 172, '#c9b8ff');
      middle(tr('FRECCE O TASTIERA - INVIO CONFERMA'), 190, '#8b84a0');
    } else if (scene === 'table') {
      middle(tr('CLASSIFICA'), 24, '#f0b45c', 2);
      drawTable(52);
      if (blink()) middle(tr('PREMI SPAZIO'), 196, '#ffffff');
    } else {
      drawField();
      drawEffects();
      if (scene === 'intro') {
        box(40, 142, W - 80, 44, '#0d0b12');
        middle(tr('LIVELLO {0}', game.g.level + 1), 148, '#f0b45c', 2);
        middle(game.name(), 171, '#ffffff');
      } else if (scene === 'play' && game.g.state === 'serve' && blink())
        middle(tr('SPAZIO O CLIC PER LANCIARE'), 180, '#ffffff');
      else if (scene === 'clear') {
        box(40, 142, W - 80, 44, '#0d0b12');
        middle(tr('100% COMPLETATO'), 148, '#7ce8bb', 2);
        middle(tr('PREMIO {0}', 500 + 100 * game.g.lives), 171, '#ffffff');
      } else if (scene === 'over') {
        box(40, 142, W - 80, 44, '#0d0b12');
        middle(tr('DOWNLOAD FALLITO'), 148, '#ff7480', 2);
        middle(tr('PUNTI {0}', game.g.score), 171, '#ffffff');
      } else if (scene === 'pause') {
        box(60, 92, W - 120, 46, '#0d0b12');
        middle(tr('PAUSA'), 98, '#f0b45c', 2);
        middle(tr('P RIPRENDI - ESC ESCI'), 122, '#ffffff');
      }
    }
    x.setTransform(1, 0, 0, 1, 0, 0);
    tube.show(pixels, { time: clock, glitch, on: saved.tube });
  }

  function update(dt) {
    clock += dt;
    sceneTime += dt;
    shake *= 0.86;
    glitch = Math.max(0, glitch - dt);
    if (scene === 'pause') return;
    for (const s of sparks) {
      s.life -= dt;
      s.vy += 190 * dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
    }
    sparks = sparks.filter(s => s.life > 0);
    for (const l of labels) {
      l.life -= dt;
      l.y -= 16 * dt;
    }
    labels = labels.filter(l => l.life > 0);
    if (notice && (notice.life -= dt) <= 0) notice = null;
    if (scene === 'intro' && sceneTime > 1.5) go('play');
    if (scene === 'clear' && sceneTime > 2.2) {
      game.next();
      go('intro');
    }
    if (scene === 'over' && sceneTime > 2.6) afterOver();
    if (scene !== 'play' && scene !== 'intro') return;
    game.step(dt);
    for (const e of game.events()) react(e);
    for (const b of game.g.balls) {
      b.trail.push({ x: b.x, y: b.y });
      if (b.trail.length > 14) b.trail.shift();
    }
  }
  function tick(now) {
    if (!open) return;
    frame = requestAnimationFrame(tick);
    // Same rules on every monitor; a pause of the system is not game time.
    spare = Math.min(0.1, spare + (now - last) / 1000);
    last = now;
    while (spare >= 1 / 120) {
      update(1 / 120);
      spare -= 1 / 120;
    }
    draw();
  }

  /* Cathode-ray tube: curved glass, lines, colour stripes, glow */
  const FRAGMENT = `precision mediump float;
uniform sampler2D t;uniform vec2 size;uniform float time,glitch,on;varying vec2 v;
vec3 at(vec2 p){if(p.x<0.||p.x>1.||p.y<0.||p.y>1.)return vec3(0.);return texture2D(t,p).rgb;}
void main(){
 if(on<.5){gl_FragColor=vec4(at(v),1.);return;}
 vec2 c=v*2.-1.;c*=1.+vec2(.045,.06)*(c.yx*c.yx);
 vec2 p=c*.5+.5;
 float band=step(.5,fract(p.y*9.+time*7.));p.x+=glitch*.03*(band-.5)*sin(time*60.+p.y*40.);
 vec2 px=vec2(1./320.,1./240.);
 float split=.35+glitch*6.;
 vec3 col=vec3(at(p+vec2(px.x*split,0.)).r,at(p).g,at(p-vec2(px.x*split,0.)).b);
 vec3 glow=vec3(0.);
 for(int i=-2;i<=2;i++)for(int j=-2;j<=2;j++){float d=float(i*i+j*j);glow+=at(p+vec2(float(i),float(j))*px*1.6)*exp(-d*.45);}
 col=col*.9+glow*.06;
 float y=p.y*240.,line=.5+.5*cos((fract(y)-.5)*6.2832);
 float light=dot(col,vec3(.3,.6,.1));
 col*=mix(.58+.5*line,1.,light*.35*step(480.,size.y)+step(size.y,479.));
 float s=mod(gl_FragCoord.x,3.);
 col*=vec3(s<1.?1.12:.92,s>=1.&&s<2.?1.12:.92,s>=2.?1.12:.92);
 col*=1.-.03*smoothstep(.85,1.,sin((p.y-time*.11)*6.2832));
 vec2 e=abs(c);float edge=smoothstep(1.,.985,e.x)*smoothstep(1.,.98,e.y);
 col*=edge*(1.-.3*pow(length(c)*.72,3.));
 gl_FragColor=vec4(pow(max(col*1.1,0.),vec3(.94)),1.);
}`;
  function createTube(canvas) {
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false });
    if (!gl) {
      // Without WebGL the glass is flat: lines and dark corners only.
      const flat = canvas.getContext('2d');
      return {
        show(source, { on }) {
          const { width: w, height: h } = canvas,
            line = h / H;
          flat.imageSmoothingEnabled = false;
          flat.drawImage(source, 0, 0, w, h);
          canvas.style.borderRadius = on ? '3% / 4%' : '';
          if (!on) return;
          flat.fillStyle = 'rgba(0,0,0,.32)';
          for (let i = 0; i < H; i++) flat.fillRect(0, (i + 0.62) * line, w, line * 0.38);
          const dark = flat.createRadialGradient(w / 2, h / 2, h * 0.45, w / 2, h / 2, w * 0.68);
          dark.addColorStop(0, 'rgba(0,0,0,0)');
          dark.addColorStop(1, 'rgba(0,0,0,.6)');
          flat.fillStyle = dark;
          flat.fillRect(0, 0, w, h);
        }
      };
    }
    const part = (type, source) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw Error(gl.getShaderInfoLog(s));
      return s;
    };
    const program = gl.createProgram();
    gl.attachShader(
      program,
      part(gl.VERTEX_SHADER, 'attribute vec2 a;varying vec2 v;void main(){v=vec2(a.x,1.-a.y);gl_Position=vec4(a*2.-1.,0.,1.);}')
    );
    gl.attachShader(program, part(gl.FRAGMENT_SHADER, FRAGMENT));
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(program, 'a');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [k, v] of [
      [gl.TEXTURE_MIN_FILTER, gl.NEAREST],
      [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
      [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]
    ])
      gl.texParameteri(gl.TEXTURE_2D, k, v);
    const u = Object.fromEntries(['size', 'time', 'glitch', 'on'].map(n => [n, gl.getUniformLocation(program, n)]));
    return {
      show(source, { time, glitch, on }) {
        gl.viewport(0, 0, canvas.width, canvas.height);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source);
        gl.uniform2f(u.size, canvas.width, canvas.height);
        gl.uniform1f(u.time, calm ? 0 : time % 1000);
        gl.uniform1f(u.glitch, glitch);
        gl.uniform1f(u.on, on ? 1 : 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
    };
  }
  function fit() {
    if (!open) return;
    const h = Math.floor(Math.min(innerHeight - 24, ((innerWidth - 24) * 3) / 4)),
      ratio = window.devicePixelRatio || 1;
    screen.style.width = Math.floor((h * 4) / 3) + 'px';
    screen.style.height = h + 'px';
    screen.width = Math.floor(((h * 4) / 3) * ratio);
    screen.height = Math.floor(h * ratio);
  }

  /* Hands */
  function act() {
    sound.wake();
    if (scene === 'title') begin();
    else if (scene === 'play') game.fire();
    else if (scene === 'intro') go('play');
    else if (scene === 'pause') go('play');
    else if (scene === 'over' && sceneTime > 0.8) afterOver();
    else if (scene === 'name' && sceneTime > 0.5) {
      sound.confirm();
      if (letter < 2) letter++;
      else confirmName();
    } else if (scene === 'table' && sceneTime > 0.4) go('title');
  }
  function turn(n) {
    initials[letter] = (initials[letter] + n + 26) % 26;
    sound.tick();
  }
  const held = new Set();
  function steer() {
    game?.steer((held.has('ArrowRight') || held.has('d') ? 1 : 0) - (held.has('ArrowLeft') || held.has('a') ? 1 : 0));
  }
  function down(e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (scene === 'name' && k !== 'Escape') {
      if (/^[a-z]$/.test(k)) {
        initials[letter] = k.charCodeAt(0) - 97;
        sound.tick();
        if (letter < 2) letter++;
      } else if (k === 'ArrowUp') turn(1);
      else if (k === 'ArrowDown') turn(-1);
      else if (k === 'ArrowLeft' || k === 'Backspace') letter = Math.max(0, letter - 1);
      else if (k === 'ArrowRight') letter = Math.min(2, letter + 1);
      else if (k === 'Enter' && !e.repeat) confirmName();
      else if (k === ' ' && !e.repeat) act();
      return;
    }
    if (e.repeat) return;
    if (k === 'Escape') return close();
    if (k === 'm') {
      saved.mute = !saved.mute;
      store();
      if (scene !== 'title') notice = { s: tr('SUONO: {0}', saved.mute ? 'OFF' : 'ON'), color: '#ffffff', life: 1 };
      sound.tick();
    } else if (k === 'v') {
      saved.tube = !saved.tube;
      store();
    } else if (k === 'p') {
      if (scene === 'play') go('pause');
      else if (scene === 'pause') go('play');
    } else if (k === ' ' || k === 'Enter') act();
    else {
      held.add(k);
      steer();
    }
  }
  function up(e) {
    e.stopImmediatePropagation();
    held.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key);
    if (scene !== 'name') steer();
  }
  function move(e) {
    const r = screen.getBoundingClientRect();
    game?.point(((e.clientX - r.left) / r.width) * W);
  }
  function wheel(e) {
    if (scene === 'name') turn(e.deltaY > 0 ? 1 : -1);
  }
  function away() {
    held.clear();
    game?.steer(0);
    if (scene === 'play' || scene === 'intro') go('pause');
  }
  function start() {
    if (open) return;
    if (!dialog) {
      dialog = document.createElement('dialog');
      dialog.className = 'arcade';
      dialog.setAttribute('aria-label', '99%');
      screen = document.createElement('canvas');
      dialog.append(screen);
      document.body.append(dialog);
      pixels = document.createElement('canvas');
      pixels.width = W;
      pixels.height = H;
      x = pixels.getContext('2d', { alpha: false });
      tube = createTube(screen);
      dialog.onpointermove = move;
      dialog.onpointerdown = e => {
        if (e.button) return;
        move(e);
        act();
      };
      dialog.onwheel = wheel;
      dialog.oncancel = e => e.preventDefault();
      dialog.onclose = close;
    }
    open = true;
    game = null;
    go('title');
    dialog.showModal();
    addEventListener('keydown', down, true);
    addEventListener('keyup', up, true);
    addEventListener('blur', away);
    addEventListener('resize', fit);
    fit();
    last = performance.now();
    spare = 0;
    frame = requestAnimationFrame(tick);
  }
  function close() {
    if (!open) return;
    open = false;
    cancelAnimationFrame(frame);
    removeEventListener('keydown', down, true);
    removeEventListener('keyup', up, true);
    removeEventListener('blur', away);
    removeEventListener('resize', fit);
    held.clear();
    sound.close();
    if (dialog.open) dialog.close();
  }
  return {
    start,
    close,
    get state() {
      return { open, scene, game, saved, letter, initials };
    }
  };
})();
window.Arcade = Arcade;
