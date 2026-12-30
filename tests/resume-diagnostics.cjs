'use strict';
const assert = require('node:assert/strict');
const { resumeWarning, message } = require('../resume-diagnostics');
for (const line of [
  '[download] Unable to resume',
  '\x1b[33m[download] Unable to resume.\x1b[0m',
  '[download] Restarting download from byte 0',
  '[download] Restarting the download from scratch'
])
  assert.equal(resumeWarning(line), message);
for (const line of [
  '[download] Resuming download at byte 6291456',
  '[download] 0.0%',
  '[download] Destination: track.f140.m4a',
  'HTTP Error 416',
  '[download] 100%',
  'title Unable to resume',
  '[download] Got error: Failed to resolve'
])
  assert.equal(resumeWarning(line), '');
console.log('PASS: explicit resume failure diagnostics without percentage, track or HTTP status false positives');
