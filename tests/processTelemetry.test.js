'use strict';
// processTelemetry with a fake Azure Functions context (no Azure needed).

const test = require('node:test');
const assert = require('node:assert/strict');
const processTelemetry = require('../functions/processTelemetry');

function fakeContext(systemPropertiesArray) {
  const logs = { info: [], warn: [], error: [] };
  const log = (...a) => logs.info.push(a.join(' '));
  log.warn = (...a) => logs.warn.push(a.join(' '));
  log.error = (...a) => logs.error.push(a.join(' '));
  return {
    invocationId: 'inv-1',
    bindings: {},
    bindingData: { systemPropertiesArray },
    log,
    logs
  };
}

const sys = { 'iothub-connection-device-id': 's25-2026512858' };
const msg = (t, rh, extra = {}) =>
  JSON.stringify({ deviceId: 's25-2026512858', scenario: 'S25', temperature: t, humidity: rh, msgCount: 1, timestamp: 1794200000, ...extra });

test('card vector 22 C / 40 % becomes a Cosmos document with dewPoint 7.77 and IN SPEC', async () => {
  const ctx = fakeContext([sys]);
  await processTelemetry(ctx, [msg(22, 40)]);

  const docs = ctx.bindings.outputDocuments;
  assert.equal(docs.length, 1);
  assert.deepEqual(
    { ...docs[0], receivedAt: 'x' },
    {
      id: 'inv-1-0',
      deviceId: 's25-2026512858',
      scenario: 'S25',
      temperature: 22,
      humidity: 40,
      dewPoint: 7.77,
      status: 'IN SPEC',
      receivedAt: 'x'
    }
  );
  assert.ok(!Number.isNaN(Date.parse(docs[0].receivedAt)), 'receivedAt is an ISO date');
});

test('card vector 23 C / 60 % -> 14.81 OUT OF SPEC', async () => {
  const ctx = fakeContext([sys]);
  await processTelemetry(ctx, [msg(23, 60)]);
  assert.equal(ctx.bindings.outputDocuments[0].dewPoint, 14.81);
  assert.equal(ctx.bindings.outputDocuments[0].status, 'OUT OF SPEC');
});

test('the same readings are pushed to SignalR as "newReading" with dewPoint and status', async () => {
  const ctx = fakeContext([sys]);
  await processTelemetry(ctx, [msg(21, 25)]);

  const out = ctx.bindings.signalRMessages;
  assert.equal(out.length, 1);
  assert.equal(out[0].target, 'newReading');
  const r = out[0].arguments[0];
  assert.equal(r.deviceId, 's25-2026512858');
  assert.equal(r.scenario, 'S25');
  assert.equal(r.dewPoint, 0.2);
  assert.equal(r.status, 'LOW');
  assert.equal(r.temperature, 21);
  assert.equal(r.humidity, 25);
  assert.ok(r.receivedAt);
});

test('a batch is processed message by message; bad messages are skipped, not fatal', async () => {
  const ctx = fakeContext([sys, sys, sys, sys]);
  await processTelemetry(ctx, [msg(22, 40), 'this is not json', msg(22, 0), msg(23, 60)]);

  assert.equal(ctx.bindings.outputDocuments.length, 2);
  assert.deepEqual(ctx.bindings.outputDocuments.map((d) => d.id), ['inv-1-0', 'inv-1-3']);
  assert.equal(ctx.logs.error.length, 2, 'two skipped messages were logged');
  assert.equal(ctx.bindings.signalRMessages.length, 2);
});

test('messages that arrive already parsed as objects also work', async () => {
  const ctx = fakeContext([sys]);
  await processTelemetry(ctx, [{ temperature: 23, humidity: 60, scenario: 'S25' }]);
  assert.equal(ctx.bindings.outputDocuments[0].dewPoint, 14.81);
});

test('numbers sent as strings are accepted', async () => {
  const ctx = fakeContext([sys]);
  await processTelemetry(ctx, [JSON.stringify({ temperature: '22', humidity: '40', scenario: 'S25' })]);
  assert.equal(ctx.bindings.outputDocuments[0].dewPoint, 7.77);
});

test('device id comes from the IoT Hub system property, not from the body', async () => {
  const ctx = fakeContext([{ 'iothub-connection-device-id': 'real-device' }]);
  await processTelemetry(ctx, [msg(22, 40, { deviceId: 'fake-device' })]);
  assert.equal(ctx.bindings.outputDocuments[0].deviceId, 'real-device');
});

test('missing scenario is stored as S25 and a warning is logged', async () => {
  const ctx = fakeContext([sys]);
  await processTelemetry(ctx, [JSON.stringify({ temperature: 22, humidity: 40 })]);
  assert.equal(ctx.bindings.outputDocuments[0].scenario, 'S25');
  assert.equal(ctx.logs.warn.length, 1);
});

test('a batch with no usable message writes nothing', async () => {
  const ctx = fakeContext([sys, sys]);
  await processTelemetry(ctx, ['nope', JSON.stringify({ temperature: 'abc', humidity: 40 })]);
  assert.equal(ctx.bindings.outputDocuments, undefined);
  assert.equal(ctx.bindings.signalRMessages, undefined);
});

test('the log line used in the labs is still written', async () => {
  const ctx = fakeContext([sys]);
  await processTelemetry(ctx, [msg(22, 40)]);
  assert.ok(ctx.logs.info.some((l) => l.includes('Saved and broadcast 1 reading(s)')));
});
