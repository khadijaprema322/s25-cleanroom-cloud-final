'use strict';
// Extension feature: 24-hour compliance statistics.

const test = require('node:test');
const assert = require('node:assert/strict');
const stats = require('../functions/stats');

const group = (status, readings, t, h, d) => ({
  status, readings,
  avgTemperature: t[1], minTemperature: t[0], maxTemperature: t[2],
  avgHumidity: h[1], minHumidity: h[0], maxHumidity: h[2],
  avgDewPoint: d[1], minDewPoint: d[0], maxDewPoint: d[2]
});

test('combines the three status rows into one answer', () => {
  const rows = [
    group('IN SPEC', 90, [21, 22, 23], [38, 40, 42], [7.5, 8.5, 9.5]),
    group('OUT OF SPEC', 10, [23, 25, 26], [60, 65, 70], [12.1, 14, 16]),
    group('LOW', 0, [0, 0, 0], [0, 0, 0], [0, 0, 0])
  ];
  const s = stats.summarize(rows);
  assert.equal(s.total, 100);
  assert.deepEqual(s.byStatus, { 'LOW': 0, 'IN SPEC': 90, 'OUT OF SPEC': 10 });
  assert.equal(s.inSpecPercent, 90);
  assert.deepEqual(s.temperature, { min: 21, avg: 22.3, max: 26 });  // (90*22 + 10*25) / 100
  assert.deepEqual(s.humidity, { min: 38, avg: 42.5, max: 70 });     // (90*40 + 10*65) / 100
  assert.deepEqual(s.dewPoint, { min: 7.5, avg: 9.05, max: 16 });    // (90*8.5 + 10*14) / 100
  assert.equal(s.deviceId, 's25-2026512858');
  assert.equal(s.windowHours, 24);
});

test('no readings in the window gives zeros and nulls (not NaN)', () => {
  const s = stats.summarize([]);
  assert.equal(s.total, 0);
  assert.equal(s.inSpecPercent, null);
  assert.equal(s.temperature, null);
  assert.deepEqual(s.byStatus, { 'LOW': 0, 'IN SPEC': 0, 'OUT OF SPEC': 0 });
});

test('unknown statuses are ignored', () => {
  const s = stats.summarize([group('WEIRD', 5, [1, 1, 1], [1, 1, 1], [1, 1, 1])]);
  assert.equal(s.total, 0);
});

test('the HTTP function returns 200 with the summary', async () => {
  const ctx = { bindings: { groups: [group('IN SPEC', 4, [22, 22, 22], [40, 40, 40], [7.77, 7.77, 7.77])] }, log: () => {} };
  await stats(ctx, {});
  assert.equal(ctx.res.status, 200);
  assert.equal(ctx.res.body.total, 4);
  assert.equal(ctx.res.body.inSpecPercent, 100);
  assert.ok(ctx.res.body.generatedAt);
});
