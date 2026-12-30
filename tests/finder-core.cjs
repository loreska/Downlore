const assert = require('node:assert/strict');
const {
  identifyMedia,
  parseManifest,
  checkManifest,
  inspectManifest,
  parseDashDetails,
  inspectManifestMetadata,
  adHint,
  classifyMedia,
  preferredVariant
} = require('../finder-core');
const detect = (url, type, status = 200, extra = {}) =>
  identifyMedia({ url, method: 'GET', statusCode: status, responseHeaders: { 'Content-Type': [type], ...extra } });
assert.equal(detect('https://cdn.example/video?id=1', 'video/mp4').kind, 'mp4');
assert.equal(detect('https://cdn.example/a.webm', 'application/octet-stream').kind, 'webm');
assert.equal(detect('https://cdn.example/playlist', 'application/vnd.apple.mpegurl').kind, 'hls');
assert.equal(detect('https://cdn.example/a.mpd', 'application/dash+xml').kind, 'dash');
assert.equal(detect('https://cdn.example/v.mp4', 'video/mp4', 206, { 'Content-Range': ['bytes 0-99/1000'] }).size, 1000);
for (const [url, type] of [
  ['https://cdn.example/license', 'video/mp4'],
  ['https://cdn.example/init.mp4', 'video/mp4'],
  ['https://cdn.example/segment-001.m4s', 'video/mp4'],
  ['https://cdn.example/a.ts', 'video/mp2t'],
  ['https://cdn.example/a.mp4', 'text/html'],
  ['https://cdn.example/audio.mp4', 'audio/mp4'],
  ['file:///tmp/x.mp4', 'video/mp4']
])
  assert.equal(detect(url, type), null, url);
assert.equal(detect('https://cdn.example/v.mp4', 'video/mp4', 403), null);
const base = 'https://cdn.example/master.m3u8';
assert.deepEqual(parseManifest('hls', '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=200000\n360.m3u8\n', base), [
  'https://cdn.example/360.m3u8'
]);
assert.deepEqual(parseManifest('hls', '#EXTM3U\n#EXT-X-KEY:METHOD=NONE\n#EXTINF:4,\na.ts', base), []);
assert.throws(() => parseManifest('hls', '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"\n', base), /cifrato/);
assert.throws(() => parseManifest('hls', '#EXTM3U\n#EXT-X-SESSION-KEY:METHOD=SAMPLE-AES,URI="license"', base), /cifrato/);
assert.throws(
  () => parseManifest('dash', '<MPD><Period><ContentProtection schemeIdUri="urn:uuid:x"/></Period></MPD>', base),
  /protezioni/
);
assert.deepEqual(parseManifest('dash', '<?xml version="1.0"?><MPD><Period/></MPD>', base), []);
assert.throws(() => parseManifest('hls', '<html>login</html>', base));
(async () => {
  const item = { kind: 'hls', url: base };
  const manifests = new Map([
    [base, '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1000\nvariant.m3u8'],
    ['https://cdn.example/variant.m3u8', '#EXTM3U\n#EXTINF:2,\na.ts']
  ]);
  const read = async u => ({ text: manifests.get(u), url: u });
  assert(await checkManifest(item, read));
  manifests.set('https://cdn.example/variant.m3u8', '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key"');
  await assert.rejects(checkManifest(item, read), /cifrato/);
  manifests.set(
    base,
    '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720\nlow.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080\nhigh.m3u8'
  );
  for (const name of ['low', 'high'])
    manifests.set('https://cdn.example/' + name + '.m3u8', '#EXTM3U\n#EXTINF:4,\na.ts\n#EXTINF:6,\nb.ts\n#EXT-X-ENDLIST');
  const meta = await inspectManifest(item, read);
  assert.equal(meta.duration, 10);
  assert.equal(meta.height, 1080);
  assert.equal(meta.size, 6250000);
  assert.equal(meta.sizeEstimated, true);
  assert.equal(meta.variants.length, 2);
  const dash = parseDashDetails(
    '<MPD mediaPresentationDuration="PT1M10S"><Representation height="1080" width="1920" bandwidth="4000000"/></MPD>'
  );
  assert.equal(dash.duration, 70);
  assert.equal(dash.height, 1080);
  assert.equal(classifyMedia({ duration: 20 }), 'short');
  assert.equal(classifyMedia({ duration: 1700 }, 1700), 'main');
  assert.equal(classifyMedia({ duration: 1800 }), 'long');
  assert.equal(adHint('https://cdn.example/video/preroll.mp4') !== null, true);
  assert.equal(adHint('https://video.example/adventure.mp4'), null);
  assert.equal(classifyMedia({ adHint: adHint('https://pubads.g.doubleclick.net/video.mp4'), duration: 20 }), 'ad');
  // A sibling may be inaccessible, but usable rendition metadata should survive.
  manifests.set('https://cdn.example/low.m3u8', null);
  const partial = await inspectManifestMetadata(item, async u => {
    if (!manifests.get(u)) throw Error('HTTP 403');
    return read(u);
  });
  assert.equal(partial.duration, 10);
  assert.equal(partial.height, 1080);
  assert.equal(partial.size, 6250000);
  await assert.rejects(inspectManifest(item, read));
  assert.equal(
    preferredVariant([
      { height: 480, bandwidth: 9900000 },
      { height: 1080, bandwidth: 2000000 },
      { height: 1080, bandwidth: 3000000 }
    ]).bandwidth,
    3000000
  );
  assert.equal(preferredVariant([{ bandwidth: 1800 }, { bandwidth: 1500 }]).bandwidth, 1800);
  console.log(
    'PASS: resolution-first ranking; ads classification, partial manifest metadata; durata, stima peso e risoluzione master; classificazione media, esclusione segmenti/audio, manifest master e varianti, rifiuto cifratura HLS/DASH'
  );
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
