const assert = require('node:assert/strict'),
  { supported, constraints, configure } = require('../capture-cursor');
(async () => {
  const yes = { getSupportedConstraints: () => ({ cursor: true }) },
    no = { getSupportedConstraints: () => ({ cursor: false }) };
  assert.equal(supported(yes), true);
  assert.equal(supported(no), false);
  assert.equal(constraints(yes).cursor, 'never');
  assert.equal(constraints(yes, false).cursor, 'always');
  assert(!('cursor' in constraints(no)));
  let actual = 'always',
    calls = 0;
  const t = {
    getSettings: () => ({ cursor: actual }),
    getCapabilities: () => ({ cursor: ['never', 'always', 'motion'] }),
    getConstraints: () => ({ frameRate: { ideal: 30 } }),
    applyConstraints: async c => {
      calls++;
      assert.equal(c.frameRate.ideal, 30);
      actual = c.cursor.exact;
    }
  };
  const a = await configure(t, yes, true);
  assert.equal(a.actual, 'never');
  assert.equal(a.confirmed, true);
  assert.equal(calls, 1);
  const b = await configure(t, yes, true);
  assert(b.confirmed);
  assert.equal(calls, 1);
  const c = await configure(
    {
      getSettings: () => ({ cursor: 'always' }),
      applyConstraints: () => {
        throw Error('must not call');
      }
    },
    no,
    true
  );
  assert.equal(c.confirmed, false);
  assert.equal(c.actual, 'always');
  assert.equal(c.supported, false);
  const d = await configure(
    {
      getSettings: () => ({ cursor: 'motion' }),
      getCapabilities: () => ({ cursor: ['always', 'motion'] }),
      applyConstraints: () => {
        throw Error('must not call');
      }
    },
    yes,
    true
  );
  assert(!d.confirmed && !d.attempted);
  const e = await configure(
    {
      getSettings: () => ({ cursor: 'always' }),
      applyConstraints: async () => {
        throw Error('unsupported');
      }
    },
    yes,
    true
  );
  assert(!e.confirmed && e.attempted);
  const f = await configure({}, no, true);
  assert.equal(f.actual, 'unknown');
  assert(!f.confirmed);
  console.log('PASS: cursor request, verified settings, preservation of frame constraints, unsupported/rejected/unknown cases');
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
