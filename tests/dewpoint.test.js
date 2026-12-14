'use strict';
// Dew point and status bands (scenario card S25).
// Expected numbers were calculated independently in Python with the card's formula.

const test = require('node:test');
const assert = require('node:assert/strict');
const { computeDewPoint, classify } = require('../functions/processTelemetry');

test('card test vector 1: 22 C, 40 % -> 7.77, IN SPEC', () => {
  const dp = computeDewPoint(22, 40);
  assert.equal(dp, 7.77);
  assert.equal(classify(dp), 'IN SPEC');
});

test('card test vector 2: 23 C, 60 % -> 14.81, OUT OF SPEC', () => {
  const dp = computeDewPoint(23, 60);
  assert.equal(dp, 14.81);
  assert.equal(classify(dp), 'OUT OF SPEC');
});

test('extra vectors (Python reference)', () => {
  const table = [
    // t,    rh,  dewPoint, status
    [24,   40,   9.56, 'IN SPEC'],
    [20,   50,   9.26, 'IN SPEC'],
    [25.5, 45,  12.69, 'OUT OF SPEC'],
    [19.5, 50,   8.80, 'IN SPEC'],
    [21,   25,   0.20, 'LOW'],
    [22,   70,  16.27, 'OUT OF SPEC'],
    [26,   60,  17.63, 'OUT OF SPEC'],
    [18,   35,   2.30, 'LOW']
  ];
  for (const [t, rh, dp, status] of table) {
    const got = computeDewPoint(t, rh);
    assert.equal(got, dp, `dew point for ${t} C / ${rh} %`);
    assert.equal(classify(got), status, `status for ${t} C / ${rh} %`);
  }
});

test('dew point is rounded to 2 decimals', () => {
  const dp = computeDewPoint(22.3, 47.9);
  assert.equal(dp, Number(dp.toFixed(2)));
});

test('status band edges: below 7 LOW, 7 up to (not including) 12 IN SPEC, 12 or higher OUT OF SPEC', () => {
  assert.equal(classify(-5), 'LOW');
  assert.equal(classify(6.99), 'LOW');
  assert.equal(classify(7), 'IN SPEC');
  assert.equal(classify(7.01), 'IN SPEC');
  assert.equal(classify(11.99), 'IN SPEC');
  assert.equal(classify(12), 'OUT OF SPEC');
  assert.equal(classify(12.01), 'OUT OF SPEC');
  assert.equal(classify(30), 'OUT OF SPEC');
});

test('the band uses the ROUNDED dew point (6.996 rounds to 7.00 -> IN SPEC)', () => {
  // classify() receives what computeDewPoint() returns, which is already rounded
  assert.equal(classify(Number((6.996).toFixed(2))), 'IN SPEC');
  assert.equal(classify(Number((11.996).toFixed(2))), 'OUT OF SPEC');
});

test('impossible input gives NaN instead of a wrong number', () => {
  assert.ok(Number.isNaN(computeDewPoint(22, 0)));        // ln(0)
  assert.ok(Number.isNaN(computeDewPoint(22, -5)));
  assert.ok(Number.isNaN(computeDewPoint(22, 100.5)));    // above 100 %
  assert.ok(Number.isNaN(computeDewPoint(NaN, 50)));
  assert.ok(Number.isNaN(computeDewPoint(22, undefined)));
});

test('100 % humidity: dew point equals the air temperature', () => {
  assert.equal(computeDewPoint(22, 100), 22);
});
