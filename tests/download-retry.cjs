'use strict';
const assert = require('node:assert/strict'),
  http = require('node:http');
const { withRetry, canRetry, retryKind } = require('../download-retry'),
  policy = require('../download-policy');
const { createDemo } = require('./retry-demo.cjs');
(async () => {
  const cfg = { dir: 'default', preset: 'smart', quality: 'best', subs: true, retries: 2 };
  const j = {
    clip: { start: 0, end: 1 },
    clipPreset: 'prores',
    clipQuality: '1080',
    expectedHeight: 1080,
    overrides: { preset: 'remux', quality: '720', subs: false, dir: 'other', priority: 'high' }
  };
  const resolved = policy.resolve(cfg, j);
  assert.equal(resolved.preset, 'remux');
  assert.equal(resolved.quality, '720');
  assert.equal(resolved.dir, 'other');
  assert.equal(resolved.subs, false);
  assert.equal(resolved.expectedHeight, undefined);
  assert.equal(policy.resolve(cfg, { ...j, overrides: {} }).quality, '1080');
  assert.equal(policy.resolve(cfg, { ...j, overrides: {} }).expectedHeight, 1080);
  assert.deepEqual(
    policy
      .ordered([{ id: 1 }, { id: 2, overrides: { priority: 'low' } }, { id: 3, overrides: { priority: 'high' } }, { id: 4 }])
      .map(x => x.id),
    [3, 1, 4, 2]
  );
  assert.deepEqual(policy.normalize({ preset: 'bad', quality: 'bad', subs: 0, dir: '', priority: 'bad' }), {});
  for (const err of [
    'HTTP Error 503: Service Unavailable',
    'HTTP Error 502',
    'HTTP Error 408',
    'ECONNRESET',
    'The read operation timed out',
    'ERROR: unable to download: connection refused'
  ])
    assert(canRetry(Error(err)), err);
  for (const err of [
    'HTTP Error 403',
    'HTTP Error 429',
    'DRM encrypted',
    'Requested format is not available',
    'ENOSPC',
    'File locale non trovato',
    'Annullato',
    'ERROR: HTTP Error 503\nERROR: HTTP Error 403'
  ])
    assert(!canRetry(Error(err)), err);
  // The exact Windows/yt-dlp DNS regression, with two identical errors.
  const dns =
    "ERROR:  [download] Got error: HTTPSConnection(host='cdn.example.test', port=443): Failed to resolve 'cdn.example.test' ([Errno 11001] getaddrinfo failed). Giving up after 1 retries";
  assert.equal(retryKind('[download] 5.7%\r' + dns + '\n' + dns), 'dns');
  const multi = require('node:fs').readFileSync(
    require('node:path').join(__dirname, 'fixtures', 'yt-dlp-dns-multiline.log'),
    'utf8'
  );
  // Exact split marker from real Windows output, repeated error, CRLF/CR,
  // ANSI colors, blank lines, and the IPC-wrapped version shown by the UI.
  for (const log of [
    multi,
    multi.replace(/\n/g, '\r\n'),
    multi.replace(/\n/g, '\r'),
    multi.replace(/ERROR: /g, '\x1b[31mERROR:\x1b[0m '),
    multi.replace(/ERROR: \n/g, 'ERROR:\n\n'),
    "Error invoking remote method 'download': Error: " + multi + ' — File di lavoro: C:\\Test\\.downlore-work-synthetic'
  ]) {
    assert.equal(retryKind(Error(log)), 'dns', JSON.stringify(log));
  }
  for (const reason of [
    'HTTP Error 403',
    'HTTP Error 429',
    'Requested format is not available',
    'ENOSPC: no space left on device',
    'DRM encrypted',
    'Annullato',
    'unrecognized permanent failure'
  ]) {
    assert.equal(retryKind(Error(multi + '\nERROR: \n' + reason)), null, reason);
  }
  assert.equal(retryKind(Error(multi + '\nERROR:\nHTTP Error 503')), 'http');
  assert.equal(retryKind(Error('ERROR:\nConnection reset by peer')), 'connection');
  assert.equal(retryKind(Error(multi + '\nERROR:')), null);
  for (const e of [
    '[Errno 11002] getaddrinfo failed',
    '[Errno -2] Name or service not known',
    'ENOTFOUND',
    '[WinError 10051]',
    'Network is down',
    'No route to host',
    'Connection aborted'
  ])
    assert(canRetry(Error(e)), e);
  assert(!canRetry(Error(dns + '\nERROR: HTTP Error 403')));
  assert(!canRetry(Error(dns + ' ERROR: Requested format is not available')));
  let virtual = 0,
    networkAttempts = 0,
    networkEvents = [];
  const recovered = await withRetry(
    async () => {
      networkAttempts++;
      if (virtual < 30000) throw Error(dns);
      return 'resumed';
    },
    { retries: 2, onRetry: e => networkEvents.push(e), sleep: async n => (virtual += n) }
  );
  assert.deepEqual(recovered, { value: 'resumed', attempts: 3 });
  assert.equal(networkAttempts, 3);
  assert.equal(virtual, 45000);
  assert.deepEqual(
    networkEvents.map(e => [e.kind, e.delayMs]),
    [
      ['dns', 15000],
      ['dns', 30000]
    ]
  );
  virtual = 0;
  networkAttempts = 0;
  await assert.rejects(
    withRetry(
      async () => {
        networkAttempts++;
        throw Error(dns);
      },
      { retries: 2, sleep: async n => (virtual += n) }
    ),
    /11001/
  );
  assert.equal(virtual, 45000);
  assert.equal(networkAttempts, 3);
  virtual = 0;
  networkAttempts = 0;
  await assert.rejects(
    withRetry(
      async () => {
        networkAttempts++;
        throw Error(dns);
      },
      { retries: 2, cancelled: () => virtual >= 1000, sleep: async n => (virtual += n) }
    ),
    /Annullato/
  );
  assert.equal(networkAttempts, 1);
  assert.equal(virtual, 1000);
  let attempts = 0,
    events = [],
    waited = 0;
  const r = await withRetry(
    async () => {
      if (++attempts < 3) throw Error('HTTP Error 503');
      return 'ok';
    },
    {
      retries: 2,
      onRetry: x => events.push(x),
      sleep: async n => {
        waited += n;
      }
    }
  );
  assert.deepEqual(r, { value: 'ok', attempts: 3 });
  assert.deepEqual(
    events.map(x => [x.attempt, x.delayMs]),
    [
      [2, 3000],
      [3, 6000]
    ]
  );
  assert.equal(waited, 9000);
  attempts = 0;
  await assert.rejects(
    withRetry(
      async () => {
        attempts++;
        throw Error('HTTP Error 403');
      },
      { retries: 3, sleep: async () => {} }
    ),
    /403/
  );
  assert.equal(attempts, 1);
  attempts = 0;
  await assert.rejects(
    withRetry(
      async () => {
        attempts++;
        throw Error('HTTP Error 502');
      },
      { retries: 0, sleep: async () => {} }
    ),
    /502/
  );
  assert.equal(attempts, 1);
  let stopped = false;
  attempts = 0;
  await assert.rejects(
    withRetry(
      async () => {
        attempts++;
        throw Error('ECONNRESET');
      },
      {
        cancelled: () => stopped,
        sleep: async () => {
          stopped = true;
        }
      }
    ),
    /Annullato/
  );
  assert.equal(attempts, 1);
  // Real loopback HTTP response (no web dependency); same retry policy recovers.
  const demo = createDemo();
  await new Promise((resolve, reject) => {
    demo.server.once('error', reject);
    demo.server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const url = 'http://127.0.0.1:' + demo.server.address().port + '/retry-test.mp4';
    const fetchBuffer = () =>
      new Promise((resolve, reject) =>
        http
          .get(url, res => {
            if (res.statusCode !== 200) {
              res.resume();
              reject(Error('HTTP Error ' + res.statusCode));
              return;
            }
            const chunks = [];
            res.on('data', x => chunks.push(x));
            res.on('end', () => resolve(Buffer.concat(chunks)));
            res.on('error', reject);
          })
          .on('error', reject)
      );
    const result = await withRetry(fetchBuffer, { retries: 2, onRetry: () => demo.setFailing(false), sleep: async () => {} });
    assert.equal(result.attempts, 2);
    assert.equal(result.value.length, demo.status().size);
    assert.equal(result.value.subarray(4, 8).toString(), 'ftyp');
    assert.equal(demo.status().requests, 2);
  } finally {
    await new Promise(r => demo.server.close(r));
  }
  console.log(
    'PASS: overrides, priority, retry classification, bounded backoff, inline and multiline Windows DNS regression and 30 s outage (virtual clock), disabled/permanent/cancel behavior and controlled loopback HTTP 503 → 200 recovery'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
