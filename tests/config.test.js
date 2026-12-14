'use strict';
// Consistency checks between function.json files, the code and the dashboard.
// These catch typos that would otherwise only show up as a silent failure in Azure.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const FN = path.join(ROOT, 'functions');
const FUNCTIONS = ['processTelemetry', 'getReadings', 'negotiate', 'silentDeviceCheck', 'stats'];
const DEVICE_ID = 's25-2026512858';

const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const readText = (p) => fs.readFileSync(p, 'utf8');
const bindings = (name) => readJson(path.join(FN, name, 'function.json')).bindings;
const find = (name, type, direction) => bindings(name).find((b) => b.type === type && (!direction || b.direction === direction));

test('every function has valid function.json and index.js', () => {
  for (const f of FUNCTIONS) {
    assert.ok(fs.existsSync(path.join(FN, f, 'index.js')), `${f}/index.js`);
    assert.ok(Array.isArray(bindings(f)), `${f}/function.json parses`);
  }
  readJson(path.join(FN, 'host.json'));
  readJson(path.join(FN, 'local.settings.sample.json'));
});

test('no function folder is missing from this test (a forgotten function would not be checked)', () => {
  const dirs = fs.readdirSync(FN, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name).sort();
  assert.deepEqual(dirs, [...FUNCTIONS].sort());
});

test('code only uses bindings that exist in function.json (names are case-sensitive)', () => {
  for (const f of FUNCTIONS) {
    const used = [...readText(path.join(FN, f, 'index.js')).matchAll(/context\.bindings\.(\w+)/g)].map((m) => m[1]);
    const declared = bindings(f).map((b) => b.name);
    for (const u of used) assert.ok(declared.includes(u), `${f}: code uses context.bindings.${u} but function.json declares ${declared.join(', ')}`);
  }
});

test('processTelemetry: IoT Hub trigger (consumer group "functions"), Cosmos DB output, SignalR output', () => {
  const trig = find('processTelemetry', 'eventHubTrigger', 'in');
  assert.equal(trig.consumerGroup, 'functions');
  assert.equal(trig.cardinality, 'many');
  assert.equal(trig.connection, 'IoTHubConnection');
  assert.equal(trig.eventHubName, '%IoTHubEventHubName%');
  const cosmos = find('processTelemetry', 'cosmosDB', 'out');
  assert.equal(cosmos.name, 'outputDocuments');
  assert.equal(cosmos.databaseName, 'iotdb');
  assert.equal(cosmos.containerName, 'telemetry');
  const sig = find('processTelemetry', 'signalR', 'out');
  assert.equal(sig.name, 'signalRMessages');
  assert.equal(sig.hubName, 'sensors');
});

test('every Cosmos DB binding uses the lab database, container and connection setting', () => {
  for (const f of FUNCTIONS) {
    for (const b of bindings(f).filter((x) => x.type === 'cosmosDB')) {
      assert.equal(b.databaseName, 'iotdb', f);
      assert.equal(b.containerName, 'telemetry', f);
      assert.equal(b.connection, 'CosmosDbConnection', f);
    }
  }
});

test('every SQL query is for the S25 device and contains no { } or % (those start binding expressions)', () => {
  for (const f of FUNCTIONS) {
    for (const b of bindings(f).filter((x) => x.type === 'cosmosDB' && x.sqlQuery)) {
      assert.ok(b.sqlQuery.includes(`c.deviceId = '${DEVICE_ID}'`), `${f}: query must filter on the device`);
      assert.ok(!/[{}%]/.test(b.sqlQuery), `${f}: { } and % are binding-expression characters`);
      assert.equal((b.sqlQuery.match(/'/g) || []).length % 2, 0, `${f}: unbalanced quotes`);
    }
  }
});

test('getReadings: GET /api/readings with function key, returns the S25 fields', () => {
  const http = find('getReadings', 'httpTrigger');
  assert.equal(http.route, 'readings');
  assert.equal(http.authLevel, 'function');
  assert.deepEqual(http.methods, ['get']);
  const q = find('getReadings', 'cosmosDB', 'in').sqlQuery;
  for (const field of ['c.deviceId', 'c.temperature', 'c.humidity', 'c.dewPoint', 'c.status', 'c.receivedAt']) assert.ok(q.includes(field), field);
  assert.match(q, /TOP 20/);
  assert.match(q, /ORDER BY c\._ts DESC/);
});

test('negotiate: anonymous, same SignalR hub and setting as processTelemetry', () => {
  assert.equal(find('negotiate', 'httpTrigger').authLevel, 'anonymous');
  const a = find('negotiate', 'signalRConnectionInfo', 'in');
  const b = find('processTelemetry', 'signalR', 'out');
  assert.equal(a.hubName, b.hubName);
  assert.equal(a.connectionStringSetting, 'AzureSignalRConnectionString');
  assert.equal(b.connectionStringSetting, 'AzureSignalRConnectionString');
});

test('silentDeviceCheck: runs every minute and reads the newest reading of the device', () => {
  const t = find('silentDeviceCheck', 'timerTrigger');
  assert.equal(t.schedule, '0 */1 * * * *');
  const q = find('silentDeviceCheck', 'cosmosDB', 'in').sqlQuery;
  assert.match(q, /TOP 1/);
  assert.match(q, /ORDER BY c\._ts DESC/);
  assert.ok(q.includes('c._ts'), 'selects _ts');
});

test('stats: aggregate query grouped by status over the last 24 hours', () => {
  assert.equal(find('stats', 'httpTrigger').route, 'stats');
  const q = find('stats', 'cosmosDB', 'in').sqlQuery;
  assert.match(q, /GROUP BY c\.status/);
  assert.match(q, /GetCurrentTimestamp\(\) \/ 1000 - 86400/);
  const code = readText(path.join(FN, 'stats', 'index.js'));
  assert.match(code, /WINDOW_HOURS = 24/);
});

test('the SignalR event name is the same in the function and the dashboard', () => {
  const fnCode = readText(path.join(FN, 'processTelemetry', 'index.js'));
  const html = readText(path.join(ROOT, 'dashboard', 'dashboard.html'));
  assert.match(fnCode, /target: 'newReading'/);
  assert.match(html, /connection\.on\("newReading"/);
});

test('the dashboard has one counter per status, with the exact status names the function produces', () => {
  const html = readText(path.join(ROOT, 'dashboard', 'dashboard.html'));
  for (const id of ['cnt-LOW', 'cnt-IN-SPEC', 'cnt-OUT-OF-SPEC']) assert.ok(html.includes(`id="${id}"`), id);
  const { classify } = require('../functions/processTelemetry');
  for (const status of [classify(0), classify(8), classify(20)]) assert.ok(html.includes(`"${status}"`), status);
});

test('Function App stays on the function.json (v3) programming model: no package.json with "main" in functions/', () => {
  const p = path.join(FN, 'package.json');
  if (fs.existsSync(p)) assert.equal(readJson(p).main, undefined);
});

test('the device id is the card value everywhere it is hard-coded', () => {
  for (const file of ['device/S25_Cleanroom_IoTHub.ino', 'device/payload-example.json', 'infra/env.sample.sh', 'functions/stats/index.js', 'dashboard/dashboard.html']) {
    assert.ok(readText(path.join(ROOT, file)).includes(DEVICE_ID), file);
  }
});

test('the card values are in the sketch: scenario S25 and a 20 second interval', () => {
  const ino = readText(path.join(ROOT, 'device', 'S25_Cleanroom_IoTHub.ino'));
  assert.match(ino, /SCENARIO\s*=\s*"S25"/);
  assert.match(ino, /SEND_INTERVAL_MS\s*=\s*20000/);
  assert.match(ino, /\$\.ct=application%2Fjson&\$\.ce=utf-8/, 'JSON content type, needed by the Event Grid filter');
});

test('Event Grid filter in the script matches the card: NumberNotInRange data.body.temperature 20 to 24', () => {
  const sh = readText(path.join(ROOT, 'infra', '04-event-grid-alert.sh'));
  assert.match(sh, /--advanced-filter data\.body\.temperature NumberNotInRange 20,24/);
  const doc = readJson(path.join(ROOT, 'alerts', 'event-subscription.filter.json'));
  assert.deepEqual(doc.filter.advancedFilters, [{ operatorType: 'NumberNotInRange', key: 'data.body.temperature', values: [[20, 24]] }]);
});

test('email subject texts match the card format', () => {
  const md = readText(path.join(ROOT, 'alerts', 'README.md'));
  assert.ok(md.includes(`"Subject": "[S25] Cleanroom ALERT: @{triggerBody()?[0]?['data']?['body']?['temperature']} C, @{triggerBody()?[0]?['data']?['body']?['humidity']} %",`));
});

test('both tag values from the card are in the tagging script settings', () => {
  const env = readText(path.join(ROOT, 'infra', 'env.sample.sh'));
  assert.match(env, /TAG_COURSE="cloud-final"/);
  assert.match(env, /TAG_SCENARIO="S25"/);
});
