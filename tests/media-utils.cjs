const assert = require('node:assert/strict'),
  fs = require('node:fs'),
  os = require('node:os'),
  path = require('node:path');
const {
  previewResponse,
  byteRange,
  availableHeights,
  downloadFormat,
  targetHeight,
  previewFormat,
  previewSourceHint,
  previewError,
  pageMetadataFromInfo,
  parsePreviewDownloadLine,
  previewConversionProgress
} = require('../media-utils');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'downlore-range-')),
    file = path.join(dir, 'sample.mp4');
  try {
    const source = Buffer.from(Array.from({ length: 200 }, (_, i) => i));
    fs.writeFileSync(file, source);
    const request = (range, method = 'GET') =>
      new Request('https://example.test/preview', { method, headers: range ? { range } : {} });
    const full = previewResponse(file, request());
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('accept-ranges'), 'bytes');
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), source);
    const part = previewResponse(file, request('bytes=80-119'));
    assert.equal(part.status, 206);
    assert.equal(part.headers.get('content-range'), 'bytes 80-119/200');
    assert.equal(part.headers.get('content-length'), '40');
    assert.deepEqual(Buffer.from(await part.arrayBuffer()), source.subarray(80, 120));
    const tail = previewResponse(file, request('bytes=-20'));
    assert.equal(tail.status, 206);
    assert.deepEqual(Buffer.from(await tail.arrayBuffer()), source.subarray(180));
    assert.equal(previewResponse(file, request('bytes=200-')).status, 416);
    assert.equal(previewResponse(file, request('bytes=0-5', 'HEAD')).body, null);
    assert.deepEqual(byteRange('bytes=120-', 200), { start: 120, end: 199 });
    const hs = availableHeights({
      formats: [
        { height: 480, vcodec: 'h264' },
        { height: 1080, vcodec: 'h265' },
        { height: 2160, has_drm: true },
        { height: 720, vcodec: 'none' }
      ]
    });
    assert.deepEqual(hs, [480, 1080]);
    assert.equal(targetHeight(hs, 'best'), 1080);
    assert.equal(targetHeight(hs, '720'), 480);
    assert.deepEqual(downloadFormat('best'), ['-f', 'bv*+ba/b', '-S', 'res,fps', '--format-sort-force']);
    assert.match(downloadFormat('720')[1], /height<=720/);
    assert.equal(previewSourceHint({ formats: [{ height: 1080, vcodec: 'h264' }] }).mayBeLarge, true);
    assert.equal(previewSourceHint({ formats: [{ vcodec: 'h264' }] }).mayBeLarge, true);
    assert.equal(
      previewSourceHint({
        formats: [
          { height: 360, vcodec: 'h264' },
          { height: 1080, vcodec: 'h264' }
        ]
      }).height,
      360
    );
    assert(previewFormat()[1].includes('[height<=?480]'));
    assert(previewFormat()[1].endsWith('/bv*+ba/b/bv'));
    assert(previewFormat().includes('res:480,fps'));
    assert(!previewError(Error('ERROR: [generic] *~hmac=abc123: Requested format is not available')).includes('abc123'));
    assert.match(previewError(Error('HTTP Error 403')), /accesso negato/);
    const pageMeta = pageMetadataFromInfo({
      duration: 600,
      title: 'Programma',
      formats: [
        { height: 480, vcodec: 'h264', acodec: 'aac', tbr: 1000 },
        { height: 1080, vcodec: 'h264', acodec: 'none', tbr: 4000 },
        { vcodec: 'none', acodec: 'aac', abr: 128, tbr: 128 }
      ]
    });
    assert.equal(pageMeta.height, 1080);
    assert.equal(pageMeta.duration, 600);
    assert.equal(pageMeta.size, 309600000);
    assert(pageMeta.sizeEstimated);
    assert(pageMetadataFromInfo({ duration: 600, has_drm: true }).protected);
    assert.deepEqual(parsePreviewDownloadLine('DL_PREVIEW:500|1000|NA|12|NA|NA'), { percent: 50, eta: 12, estimated: false });
    assert.deepEqual(parsePreviewDownloadLine('DL_PREVIEW:NA|NA|NA|NA|5|10'), { percent: 50, eta: null, estimated: true });
    assert.deepEqual(parsePreviewDownloadLine('DL_PREVIEW:NA|NA|NA|NA|NA|NA'), { percent: null, eta: null, estimated: true });
    assert.deepEqual(parsePreviewDownloadLine('[download] 25.0% at 2MiB/s ETA 00:12'), { percent: 25, eta: 12, estimated: true });
    assert.deepEqual(parsePreviewDownloadLine('frame= 10 time=00:00:30.00 speed=2x', 60), {
      percent: 50,
      eta: 15,
      estimated: true
    });
    assert.deepEqual(previewConversionProgress('out_time_us=30000000', 60, 10), { percent: 50, eta: 10, estimated: true });
    console.log(
      'PASS: preview progress, byte/fragment estimates, conversion ETA; preview fallback for unknown/high resolution, redacted errors; byte range preview (200/206/416, suffix, HEAD), highest source resolution, cap and DRM exclusion'
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
