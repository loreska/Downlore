'use strict';
const assert = require('node:assert/strict'),
  C = require('../arcade-core');
let seed = 1;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const DT = 1 / 120;

/* Levels */ {
  assert.equal(C.LEVELS.length, 10);
  for (const l of C.LEVELS) {
    assert(l.boss || l.rows.join('').replace(/[.#]/g, '').length > 20, l.name);
    for (const r of l.rows) assert(r === '' || (r.length === 12 && /^[1-6HT*#.]+$/.test(r)), l.name + ': ' + r);
  }
}
/* A player who never misses finishes every level, the second round too */ {
  for (let level = 0; level < 20; level++) {
    seed = 400 + level;
    const a = C.create({ random, level });
    a.g.lives = 60;
    let offset = 0,
      last = 0;
    const seen = new Set();
    for (let t = 0; a.g.state !== 'clear'; t += DT) {
      assert(t < 900, 'level ' + (level + 1) + ' can be finished');
      const b = a.g.balls.filter(b => b.stuck === null && b.vy > 0).sort((p, q) => q.y - p.y)[0];
      if (b) a.point(b.x + offset);
      if (a.g.state === 'serve') a.fire();
      a.step(DT);
      for (const e of a.events()) {
        seen.add(e.type);
        if (e.type === 'paddle') offset = (random() - 0.5) * a.g.paddle.w * 0.8;
      }
      assert(a.g.balls.every(b => Number.isFinite(b.x + b.y + b.vx + b.vy) && b.x > 0 && b.x < C.W && b.y > 0));
      assert(
        a.g.bricks.every(b => b.x > C.LEFT - 2 && b.x + b.w < C.RIGHT + 2),
        'bricks stay in the field'
      );
      if (a.g.state !== 'clear') {
        assert(a.progress() <= 99, 'never 100 before the end');
        if (seen.has('last') && !a.g.boss && a.g.bricks.some(b => b.last)) last = Math.max(last, a.progress());
      }
    }
    assert(seen.has('last'), 'the last one always resists');
    assert.equal(a.progress(), 100);
    assert(a.next());
    assert.equal(a.g.level, level + 1);
    assert.equal(a.g.state, 'serve');
  }
}
/* The last brick moves away three times, then gives in */ {
  seed = 9;
  const a = C.create({ random });
  a.fire();
  const [only] = a.g.bricks;
  a.g.bricks = [only];
  a.g.broken = a.g.total - 1;
  Object.assign(only, { last: true, dodges: 3, hp: 1 });
  let dodged = 0;
  for (let i = 0; i < 4 && a.g.state === 'play'; i++) {
    a.g.balls = [Object.assign(a.g.balls[0], { x: only.x + 12, y: only.y + 14, vx: 0, vy: -1, stuck: null })];
    for (let n = 0; n < 12 && a.g.state === 'play'; n++) a.step(DT);
    dodged += a.events().filter(e => e.type === 'dodge').length;
  }
  assert.equal(dodged, 3);
  assert.equal(a.g.state, 'clear');
}
/* Power-ups, lives and the end */ {
  seed = 5;
  const a = C.create({ random });
  a.fire();
  a.take('multi');
  assert.equal(a.g.balls.length, 3);
  a.take('wide');
  for (let i = 0; i < 60; i++) a.step(DT);
  assert(a.g.paddle.w > 60);
  a.take('small');
  assert(!a.g.effects.wide, 'opposites do not add up');
  a.take('laser');
  a.fire();
  assert.equal(a.g.shots.length, 2);
  for (let i = 0; i < 9; i++) a.take('life');
  assert.equal(a.g.lives, 6);
  let turns = 0;
  while (a.g.state !== 'over') {
    a.g.balls.forEach(b => Object.assign(b, { y: 260, vy: 1, stuck: null }));
    a.g.state = 'play';
    a.step(DT);
    turns++;
  }
  assert.equal(turns, 6);
  assert.equal(a.next(), false);
}
/* Table */ {
  const first = C.table(null);
  assert.equal(first.length, 5);
  assert.deepEqual(C.table([{ name: 'ab1', score: 5 }, { name: 'fab', score: 7, level: 2 }, { score: -1 }, null, 'x']), [
    { name: 'FAB', score: 7, level: 2 }
  ]);
  assert(!C.qualifies(first, 0));
  const { list, place } = C.enter(first, { name: 'fab', score: 25000, level: 7 });
  assert.equal(place, 1);
  assert.equal(list[1].name, 'FAB');
  let full = [];
  for (let i = 1; i <= 12; i++) full = C.enter(full, { name: 'AAA', score: i * 10, level: 1 }).list;
  assert.equal(full.length, 10);
  assert(!C.qualifies(full, 30));
  assert(C.qualifies(full, 31));
}
console.log('PASS: hidden game, ten levels and a second round can be finished, score table');
