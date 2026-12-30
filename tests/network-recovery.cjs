'use strict';
const assert = require('node:assert/strict'),
  http = require('node:http');
const { withRetry } = require('../download-retry'),
  { networkWait, networkWaitMs } = require('../download-policy'),
  { createProbe, checkEndpoint } = require('../network-recovery');
const dns = Error(
  require('node:fs').readFileSync(require('node:path').join(__dirname, 'fixtures', 'yt-dlp-dns-multiline.log'), 'utf8')
);
(async () => {
  assert.equal(networkWait(undefined), '30');
  assert.equal(networkWait('bad'), '30');
  assert.equal(networkWaitMs('unlimited'), Infinity);
  assert.equal(networkWaitMs('5'), 300000);
  assert.equal(networkWaitMs('0'), 0);
  let ms = 0,
    attempts = 0,
    probes = 0,
    events = [];
  const clock = { sleep: async n => (ms += n), now: () => ms, pollMs: 5000, networkWaitMs: 300000 };
  const result = await withRetry(
    async () => {
      attempts++;
      if (ms < 120000) throw dns;
      return 'ok';
    },
    {
      ...clock,
      retries: 0,
      probe: async () => {
        probes++;
        return ms >= 120000;
      },
      onRetry: e => events.push(e)
    }
  );
  assert.deepEqual(result, { value: 'ok', attempts: 2 });
  assert.equal(ms, 120000);
  assert(attempts === 2 && probes > 2);
  assert(events.some(e => e.waitingNetwork));
  assert(events.some(e => e.networkRecovered));
  assert(!events.some(e => e.delayMs));
  // Offline time does not consume even one server retry. Once online, HTTP
  // errors still have the ordinary bounded backoff.
  ms = 0;
  attempts = 0;
  events = [];
  await assert.rejects(
    withRetry(
      async () => {
        attempts++;
        if (ms < 120000) throw dns;
        throw Error('HTTP Error 503');
      },
      { ...clock, retries: 2, probe: async () => ms >= 120000, onRetry: e => events.push(e) }
    ),
    /503/
  );
  assert.equal(attempts, 4);
  assert.deepEqual(
    events.filter(e => e.delayMs).map(e => e.delayMs),
    [3000, 6000]
  );
  ms = 0;
  attempts = 0;
  await assert.rejects(
    withRetry(
      async () => {
        attempts++;
        throw dns;
      },
      { ...clock, networkWaitMs: 12000, retries: 2, probe: async () => false }
    ),
    /DOWNLORE_INTERRUPTED/
  );
  assert.equal(ms, 12000);
  assert.equal(attempts, 1);
  ms = 0;
  attempts = 0;
  await assert.rejects(
    withRetry(
      async () => {
        attempts++;
        throw dns;
      },
      { ...clock, networkWaitMs: Infinity, probe: async () => false, cancelled: () => ms >= 2500 }
    ),
    /Annullato/
  );
  assert.equal(ms, 2500);
  assert.equal(attempts, 1);
  ms = 0;
  attempts = 0;
  probes = 0;
  await assert.rejects(
    withRetry(
      async () => {
        attempts++;
        throw dns;
      },
      {
        ...clock,
        retries: 2,
        networkWaitMs: 0,
        probe: async () => {
          probes++;
          return false;
        }
      }
    ),
    /11001/
  );
  assert.equal(probes, 0);
  assert.equal(attempts, 3);
  ms = 0;
  attempts = 0;
  probes = 0;
  await assert.rejects(
    withRetry(
      async () => {
        attempts++;
        throw Error('HTTP Error 403');
      },
      {
        ...clock,
        probe: async () => {
          probes++;
          return false;
        }
      }
    ),
    /403/
  );
  assert.equal(probes, 0);
  assert.equal(attempts, 1);
  ms = 0;
  attempts = 0;
  await assert.rejects(
    withRetry(
      async () => {
        attempts++;
        throw dns;
      },
      { ...clock, retries: 2, probe: async () => true }
    ),
    /11001/
  );
  assert.equal(attempts, 3);
  assert.equal(ms, 45000);
  let calls = 0;
  const shared = createProbe({
    check: async url => {
      calls++;
      return url.includes('cloudflare');
    }
  });
  assert.deepEqual(await Promise.all([shared(), shared(), shared()]), [true, true, true]);
  assert.equal(calls, 2);
  assert(await shared());
  assert.equal(calls, 4);
  assert.equal(
    await createProbe({
      check: async () => {
        throw Error('offline');
      }
    })(),
    false
  );
  // Bounded real loopback request, no external traffic, plus simulated timeout.
  const server = http.createServer((req, res) => {
    assert.equal(req.method, 'HEAD');
    res.writeHead(204);
    res.end();
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    assert(await checkEndpoint('http://127.0.0.1:' + server.address().port, { request: http.request, timeoutMs: 1000 }));
  } finally {
    await new Promise(r => server.close(r));
  }
  const fake = () => ({ on() {}, end() {}, destroy() {} });
  assert.equal(await checkEndpoint('https://example.test', { request: fake, timeoutMs: 20 }), false);
  // Test the production run() stderr collector via a real child process,
  // writing the supplied multiline error in separate chunks, not only
  // passing a preassembled string to the retry classifier.
  const fs = require('node:fs'),
    path = require('node:path'),
    vm = require('node:vm');
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const context = vm.createContext({
    I18n: require('../i18n'),
    tr: require('../i18n').tr,
    process,
    spawn: require('node:child_process').spawn,
    storage: require('../storage-guard'),
    setInterval,
    clearInterval,
    shuttingDown: false,
    cancelled: new Set(),
    diskTargets: new Map(),
    active: new Map(),
    treeStops: new Map(),
    unconfirmed: new Set(),
    downloadsInFlight: new Set(),
    send() {},
    cancelProcess() {
      throw Error('unexpected termination');
    }
  });
  vm.runInContext(main.slice(main.indexOf('function run('), main.indexOf('function hasWork(')), context);
  const fixture = dns.message,
    index = fixture.indexOf('ERROR: ') + 7;
  const script =
    'process.stderr.write(' +
    JSON.stringify(fixture.slice(0, index)) +
    ');setTimeout(()=>{process.stderr.write(' +
    JSON.stringify(fixture.slice(index)) +
    ');process.exitCode=1},30)';
  ms = 0;
  attempts = 0;
  events = [];
  const recovered = await withRetry(
    async () => {
      attempts++;
      if (attempts === 1) return context.run(process.execPath, ['-e', script], 'stderr-test', true);
      return context.run(process.execPath, ['-e', 'process.stdout.write("ok")'], 'stderr-test', true);
    },
    { ...clock, retries: 0, probe: async () => ms >= 120000, onRetry: e => events.push(e) }
  );
  assert.deepEqual(recovered, { value: 'ok', attempts: 2 });
  assert.equal(ms, 120000);
  assert(events.some(e => e.waitingNetwork));
  console.log('PASS: real child stderr collector with split multiline error, virtual outage and recovery');
  console.log(
    'PASS: multiline Windows DNS error, 2-minute outage (virtual clock), zero retry budget preserved, bounded HTTP failures, wait deadline, infinite wait cancellation, disabled wait, shared probe and timeouts'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
