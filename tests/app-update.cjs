'use strict';
const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const { createAppUpdate, newer, plain, page, API, EVERY } = require('../app-update');
(async () => {
  for (const [a, b, yes] of [
    ['0.9.1', '0.9.0', true],
    ['0.10.0', '0.9.9', true],
    ['1.0.0', '0.9.9', true],
    ['0.9.0', '0.9.0', false],
    ['0.8.9', '0.9.0', false],
    ['0.9.0', '0.9.0-beta.9', true],
    ['0.9.0-beta.9', '0.9.0', false],
    [null, '0.9.0', false]
  ])
    assert.equal(newer(a, b), yes, a + ' > ' + b);
  assert.equal(plain('v0.9.1'), '0.9.1');
  for (const bad of ['', 'latest', '0.9', 'v1.2.3/../../x', '1.2.3 <b>', {}]) assert.equal(plain(bad), null);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-update-'));
  let time = 1e12,
    calls = 0,
    answer = () => ({ status: 200, body: { tag_name: 'v0.9.1', html_url: 'https://example.org/wrong' } });
  const opened = [];
  const create = () =>
    createAppUpdate({
      root,
      version: '0.9.0',
      now: () => time,
      open: async url => opened.push(url),
      fetch: async (url, options) => {
        calls++;
        assert.equal(url, API);
        assert.equal(options.credentials, 'omit');
        const { status, body } = answer();
        return { status, ok: status < 300, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) };
      }
    });
  let u = create();
  assert.deepEqual(u.info(), { version: '0.9.0', auto: true, available: null });
  assert.equal((await u.check()).available, '0.9.1');
  await u.check();
  assert.equal(calls, 1, 'once a day');
  await u.open();
  assert.deepEqual(opened, [page('0.9.1')], 'the page of the project, not the one in the answer');
  // Remembered at the next start, also without a connection.
  u = create();
  assert.equal(u.info().available, '0.9.1');
  assert.equal(u.ignore().available, null);
  time += EVERY + 1;
  assert.equal((await u.check()).available, null, 'ignored');
  answer = () => ({ status: 200, body: { tag_name: 'v0.9.2' } });
  time += EVERY + 1;
  assert.equal((await u.check()).available, '0.9.2', 'the next one is announced');
  u.ignore();
  assert.equal((await u.check(true)).available, '0.9.2', 'asked for: it is said again');
  // Drafts, trials, nothing published, strange answers.
  for (const a of [
    { status: 404, body: '' },
    { status: 200, body: { tag_name: 'v2.0.0', prerelease: true } },
    { status: 200, body: { tag_name: 'news' } }
  ]) {
    answer = () => a;
    assert.equal((await u.check(true)).available, null);
  }
  for (const a of [
    { status: 403, body: '' },
    { status: 200, body: 'not json' }
  ]) {
    answer = () => a;
    time += EVERY + 1;
    assert.equal((await u.check()).available, null, 'silent by itself');
    await assert.rejects(u.check(true), /Controllo non riuscito/);
  }
  // Turned off.
  u.auto(false);
  calls = 0;
  u = create();
  time += EVERY + 1;
  await u.check();
  assert.equal(calls, 0);
  assert.equal(u.info().auto, false);
  fs.writeFileSync(path.join(root, 'app-update.json'), '{broken');
  assert.equal(create().info().auto, true);
  fs.rmSync(root, { recursive: true });
  console.log('PASS: new version announced once a day, ignored or turned off on request, only the project page is opened');
})();
