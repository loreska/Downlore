'use strict';
const { tr } = require('./i18n');
const { countRetries } = require('./download-policy');
const { stripVTControlCharacters } = require('node:util');
const delay = ms => new Promise(r => setTimeout(r, ms));
function retryKind(error) {
  const text = stripVTControlCharacters(String(error?.message || error));
  // Keep the entire last ERROR record, including continuation lines.
  // yt-dlp can emit "ERROR:" alone and print the real reason on the next
  // line; selecting the last line containing ERROR discards that reason.
  // Do not scan preceding errors: an earlier DNS failure can be followed
  // by a genuinely permanent failure, which must not trigger a retry.
  const marker = [...text.matchAll(/\bERROR[ \t]*:/g)].at(-1);
  const tail = (marker ? text.slice(marker.index + marker[0].length) : text).trim();
  if (
    /\b(?:401|403|404|410|429)\b|(?:\bDRM\b|encrypted|cifrato|protected|not available|no video formats|unsupported URL|not a valid URL|private video|sign in|login|permission denied|access denied|no space|disk full|ENOSPC|EACCES|annullato|cancelled)/i.test(
      tail
    )
  )
    return null;
  // yt-dlp wraps Python socket.gaierror in a transport error on Windows.
  // DNS failures are bounded retries even when Windows reports HOST_NOT_FOUND:
  // a disconnected interface can emit that code for an otherwise valid host.
  if (
    /\b(?:EAI_AGAIN|EAI_NONAME|ENOTFOUND|WSAHOST_NOT_FOUND|WSATRY_AGAIN|WSANO_DATA)\b|\b(?:errno|winerror)\s*[-:]?\s*(?:11001|11002|11004)\b|failed to resolve|could not resolve (?:host|hostname)|getaddrinfo (?:failed|error)|name or service not known|temporary failure in name resolution|nodename nor servname provided/i.test(
      tail
    )
  )
    return 'dns';
  if (
    /\b(?:ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|EHOSTUNREACH|ENETDOWN|ECONNABORTED|EPIPE)\b|\b(?:errno|winerror)\s*[-:]?\s*(?:10050|10051|10053|10054|10060|10061|10065)\b|timed?\s*out|timeout|connection (?:reset|refused|aborted|closed)|remote end closed|network (?:is )?(?:unreachable|down)|no route to host|incomplete read|incomplete download/i.test(
      tail
    )
  )
    return 'connection';
  if (
    /(?:HTTP(?: Error)?|status(?: code)?)\s*[:=]?\s*(?:408|500|502|503|504)\b|temporary failure|temporarily unavailable/i.test(
      tail
    )
  )
    return 'http';
  return null;
}
function canRetry(error) {
  return retryKind(error) !== null;
}
function assertActive(cancelled) {
  if (cancelled()) throw Error('Annullato');
}
// A distinct marker survives Electron IPC error wrapping.
function interruption(reason) {
  return Error('DOWNLORE_INTERRUPTED: ' + reason);
}
async function withRetry(
  attempt,
  {
    retries = 2,
    cancelled = () => false,
    onRetry = () => {},
    sleep = delay,
    probe = null,
    networkWaitMs = 0,
    now = () => performance.now(),
    pollMs = 5000
  } = {}
) {
  const maxRetries = countRetries(retries);
  let attempts = 0,
    used = 0;
  const wait = async ms => {
    let elapsed = 0;
    while (elapsed < ms) {
      assertActive(cancelled);
      const part = Math.min(100, ms - elapsed);
      await sleep(part);
      elapsed += part;
    }
    assertActive(cancelled);
  };
  const online = async () => {
    try {
      return !!(await probe());
    } catch {
      return false;
    }
  };
  for (;;) {
    assertActive(cancelled);
    try {
      return { value: await attempt(++attempts), attempts };
    } catch (e) {
      assertActive(cancelled);
      const kind = retryKind(e);
      if (!kind) throw e;
      if (probe && networkWaitMs > 0 && (kind === 'dns' || kind === 'connection')) {
        const started = now();
        if (!(await online())) {
          assertActive(cancelled);
          // A confirmed network outage does not spend the server retry budget.
          // Each outage has its own wall-independent deadline.
          for (;;) {
            const elapsed = Math.max(0, now() - started);
            if (elapsed >= networkWaitMs)
              throw interruption(tr('Tempo massimo di attesa rete raggiunto. Puoi riprendere il download.'));
            onRetry({
              waitingNetwork: true,
              kind,
              elapsedMs: elapsed,
              maxWaitMs: Number.isFinite(networkWaitMs) ? networkWaitMs : null,
              attempt: attempts + 1
            });
            await wait(Math.min(pollMs, networkWaitMs - elapsed));
            if (now() - started >= networkWaitMs)
              throw interruption(tr('Tempo massimo di attesa rete raggiunto. Puoi riprendere il download.'));
            const recovered = await online();
            assertActive(cancelled);
            if (now() - started >= networkWaitMs)
              throw interruption(tr('Tempo massimo di attesa rete raggiunto. Puoi riprendere il download.'));
            if (recovered) {
              onRetry({ networkRecovered: true, attempt: attempts + 1 });
              break;
            }
          }
          continue;
        }
        assertActive(cancelled);
      }
      if (used === maxRetries) throw e;
      const waitMs = (kind === 'http' ? 3000 : 15000) * 2 ** used++;
      onRetry({ attempt: attempts + 1, maxAttempts: attempts + 1 + (maxRetries - used), delayMs: waitMs, kind });
      await wait(waitMs);
    }
  }
}
module.exports = { canRetry, retryKind, withRetry, interruption };
