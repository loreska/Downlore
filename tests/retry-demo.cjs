'use strict';
// Local test only. Serves a bundled, silent synthetic test pattern.
// No external requests and no changes to the normal download engine.
const http = require('node:http'),
  fs = require('node:fs'),
  path = require('node:path');
const readline = require('node:readline');
const { byteRange } = require('../media-utils');
function createDemo() {
  const file = path.join(__dirname, 'fixtures', 'retry-sample.mp4'),
    size = fs.statSync(file).size;
  let failing = true,
    requests = 0;
  const server = http.createServer((req, res) => {
    if (req.url !== '/retry-test.mp4' || !['HEAD', 'GET'].includes(req.method)) {
      res.writeHead(404);
      res.end();
      return;
    }
    requests++;
    if (failing) {
      res.writeHead(503, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store', 'Retry-After': '1' });
      res.end('Simulated temporary outage');
      return;
    }
    const range = byteRange(req.headers.range, size);
    if (range === false) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + size });
      res.end();
      return;
    }
    const start = range?.start ?? 0,
      end = range?.end ?? size - 1;
    res.writeHead(range ? 206 : 200, {
      'Content-Type': 'video/mp4',
      'Content-Length': end - start + 1,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-store',
      ...(range ? { 'Content-Range': 'bytes ' + start + '-' + end + '/' + size } : {})
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    const stream = fs.createReadStream(file, { start, end });
    stream.on('error', () => res.destroy());
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  });
  return {
    server,
    setFailing: v => {
      failing = !!v;
    },
    status: () => ({ failing, requests, size })
  };
}
if (require.main === module) {
  const demo = createDemo(),
    port = 8765;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  demo.server.on('error', e => {
    console.error('Errore server locale: ' + e.message);
    rl.close();
    process.exitCode = 1;
  });
  demo.server.listen(port, '127.0.0.1', () => {
    console.log(
      'URL test: http://127.0.0.1:' +
        port +
        '/retry-test.mp4\nSTATO: ERRORE HTTP 503.\nComandi (Invio): ok = ripristina; fail = simula guasto; status = richieste; Ctrl+C = termina.'
    );
  });
  rl.on('line', line => {
    const cmd = line.trim().toLowerCase();
    if (cmd === 'ok' || cmd === 'fail') {
      demo.setFailing(cmd === 'fail');
      console.log(cmd === 'ok' ? 'STATO: video disponibile (HTTP 200/206)' : 'STATO: errore HTTP 503');
    } else if (cmd === 'status') console.log(demo.status());
    else console.log('Comandi: ok, fail, status');
  });
  rl.on('close', () => demo.server.close());
  process.on('SIGINT', () => {
    rl.close();
    demo.server.close();
  });
}
module.exports = { createDemo };
