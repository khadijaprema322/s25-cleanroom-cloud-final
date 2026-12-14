'use strict';
// Silent-device alert: decision logic + the function itself with a mocked fetch.

const test = require('node:test');
const assert = require('node:assert/strict');
const silent = require('../functions/silentDeviceCheck');

const NOW = Date.UTC(2026, 11, 12, 8, 0, 0); // 2026-12-12 08:00:00 UTC = 17:00:00 KST
const nowSec = NOW / 1000;

function fakeContext(latest) {
  const logs = { info: [], error: [] };
  const log = (...a) => logs.info.push(a.join(' '));
  log.error = (...a) => logs.error.push(a.join(' '));
  return { bindings: { latest: latest ? [latest] : [] }, log, logs };
}

const reading = (ageSeconds) => ({
  id: 'x', deviceId: 's25-2026512858', temperature: 22, humidity: 40, dewPoint: 7.77, status: 'IN SPEC',
  receivedAt: new Date((nowSec - ageSeconds) * 1000).toISOString(), _ts: nowSec - ageSeconds
});

test.beforeEach(() => {
  silent._resetState();
  delete process.env.SILENT_AFTER_SECONDS;
  process.env.SilentAlertUrl = 'https://logic.example.invalid/trigger';
});

test('evaluate: no readings stored -> no alert', () => {
  const ev = silent.evaluate(NOW, undefined, 300, null);
  assert.equal(ev.alert, false);
});

test('evaluate: 299 s old -> still reporting, 300 s old -> silent (alert)', () => {
  assert.equal(silent.evaluate(NOW, reading(299), 300, null).alert, false);
  assert.equal(silent.evaluate(NOW, reading(300), 300, null).alert, true);
  assert.equal(silent.evaluate(NOW, reading(3600), 300, null).alert, true);
});

test('evaluate: only one alert per silence', () => {
  const r = reading(400);
  assert.equal(silent.evaluate(NOW, r, 300, null).alert, true);
  assert.equal(silent.evaluate(NOW, r, 300, r._ts).alert, false, 'same newest reading -> no second email');
  const newer = reading(10); // device came back
  assert.equal(silent.evaluate(NOW, newer, 300, r._ts).alert, false);
  const laterSilence = reading(301);
  laterSilence._ts = nowSec - 301; // a different, newer reading than the one alerted before
  assert.equal(silent.evaluate(NOW, laterSilence, 300, r._ts - 1000).alert, true, 'new silence -> alert again');
});

test('evaluate: falls back to receivedAt when _ts is missing', () => {
  const r = reading(500);
  delete r._ts;
  assert.equal(silent.evaluate(NOW, r, 300, null).alert, true);
});

test('KST conversion', () => {
  assert.equal(silent.toKst(nowSec), '2026-12-12 17:00:00');
});

test('function: device reporting -> no HTTP call', async () => {
  let called = 0;
  const realFetch = global.fetch;
  global.fetch = async () => { called++; return { ok: true, status: 200 }; };
  try {
    const realNow = Date.now;
    Date.now = () => NOW;
    try {
      await silent(fakeContext(reading(30)), {});
    } finally { Date.now = realNow; }
  } finally { global.fetch = realFetch; }
  assert.equal(called, 0);
});

test('function: silent for 6 min -> one POST with the payload the Logic App needs, then no repeat', async () => {
  const calls = [];
  const realFetch = global.fetch;
  global.fetch = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 202 }; };
  const realNow = Date.now;
  Date.now = () => NOW;
  try {
    const latest = reading(360);
    await silent(fakeContext(latest), {});
    await silent(fakeContext(latest), {}); // next minute, still silent
  } finally { global.fetch = realFetch; Date.now = realNow; }

  assert.equal(calls.length, 1, 'exactly one email request');
  assert.equal(calls[0].url, 'https://logic.example.invalid/trigger');
  assert.equal(calls[0].opts.method, 'POST');
  const body = JSON.parse(calls[0].opts.body);
  assert.equal(body.deviceId, 's25-2026512858');
  assert.equal(body.scenario, 'S25');
  assert.equal(body.minutesSilent, 6);
  assert.equal(body.thresholdMinutes, 5);
  assert.equal(body.lastReadingKst, '2026-12-12 16:54:00');
  assert.equal(body.lastTemperature, 22);
  assert.equal(body.lastHumidity, 40);
});

test('function: if the Logic App call fails it is retried on the next run', async () => {
  let n = 0;
  const realFetch = global.fetch;
  global.fetch = async () => { n++; return n === 1 ? { ok: false, status: 500 } : { ok: true, status: 202 }; };
  const realNow = Date.now;
  Date.now = () => NOW;
  const ctx1 = fakeContext(reading(400));
  try {
    await silent(ctx1, {});
    await silent(fakeContext(reading(400)), {});
    await silent(fakeContext(reading(400)), {}); // alerted already -> no 3rd call
  } finally { global.fetch = realFetch; Date.now = realNow; }
  assert.equal(n, 2);
  assert.equal(ctx1.logs.error.length, 1);
  assert.ok(!ctx1.logs.error[0].includes('logic.example.invalid'), 'the secret URL is never logged');
});

test('function: SILENT_AFTER_SECONDS changes the threshold', async () => {
  process.env.SILENT_AFTER_SECONDS = '60';
  let n = 0;
  const realFetch = global.fetch;
  global.fetch = async () => { n++; return { ok: true, status: 202 }; };
  const realNow = Date.now;
  Date.now = () => NOW;
  try {
    await silent(fakeContext(reading(90)), {});
  } finally { global.fetch = realFetch; Date.now = realNow; }
  assert.equal(n, 1);
});

test('function: missing SilentAlertUrl is reported, nothing crashes', async () => {
  delete process.env.SilentAlertUrl;
  const realNow = Date.now;
  Date.now = () => NOW;
  const ctx = fakeContext(reading(400));
  try {
    await silent(ctx, {});
  } finally { Date.now = realNow; }
  assert.equal(ctx.logs.error.length, 1);
});
