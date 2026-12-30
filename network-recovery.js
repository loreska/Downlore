'use strict';
const https = require('node:https');
// No media URL, cookie, credential, or user identifier is sent to the probe.
// TLS-valid HTTP response (even 4xx) establishes that the Internet is reachable,
// not that the requested media server is healthy. Two independent hosts reduce
// false offline detection. No redirect, body, or TLS bypass.
const endpoints = ['https://www.google.com/generate_204', 'https://www.cloudflare.com/cdn-cgi/trace'];
function checkEndpoint(url, { request = https.request, timeoutMs = 4000 } = {}) {
  return new Promise(resolve => {
    let req,
      timer,
      settled = false;
    const done = ok => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        req?.destroy();
      } catch {}
      resolve(ok);
    };
    timer = setTimeout(() => done(false), timeoutMs);
    try {
      req = request(url, { method: 'HEAD', headers: { 'Cache-Control': 'no-cache' }, agent: false }, res => {
        res.resume();
        done(true);
      });
      req.on('error', () => done(false));
      req.end();
    } catch {
      done(false);
    }
  });
}
function createProbe({ check = checkEndpoint } = {}) {
  let inFlight;
  return () => {
    if (inFlight) return inFlight;
    inFlight = Promise.all(
      endpoints.map(u =>
        Promise.resolve()
          .then(() => check(u))
          .catch(() => false)
      )
    )
      .then(r => r.some(Boolean))
      .finally(() => {
        inFlight = null;
      });
    return inFlight;
  };
}
module.exports = { checkEndpoint, createProbe };
