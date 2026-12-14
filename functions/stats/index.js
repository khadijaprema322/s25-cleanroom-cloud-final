// stats  -  GET /api/stats   (function key required)      EXTENSION FEATURE
//
// "Cleanroom compliance over the last 24 hours".
// The Cosmos DB input binding runs one aggregate query (GROUP BY status) inside the
// database, so only 3 small rows come back instead of ~4300 readings.
// This function only combines those rows into one JSON answer:
//   total readings, readings per status, % of time IN SPEC, and min / avg / max of
//   temperature, humidity and dew point.
//
// It is a separate function on purpose: if it fails, the live pipeline is not affected.

const DEVICE_ID = 's25-2026512858';
const WINDOW_HOURS = 24; // keep in sync with the "86400" in function.json
const STATUSES = ['LOW', 'IN SPEC', 'OUT OF SPEC'];
const METRICS = [
  ['temperature', 'Temperature'],
  ['humidity', 'Humidity'],
  ['dewPoint', 'DewPoint']
];

function round2(x) {
  return Number(x.toFixed(2)) + 0;
}

// groups = rows returned by the SQL query, one per status, for example
//   { status: "IN SPEC", readings: 100, avgTemperature: 22.1, minTemperature: 21.0, maxTemperature: 23.5, ... }
function summarize(groups) {
  const byStatus = { 'LOW': 0, 'IN SPEC': 0, 'OUT OF SPEC': 0 };
  const acc = {};
  METRICS.forEach(([m]) => { acc[m] = { sum: 0, min: Infinity, max: -Infinity }; });
  let total = 0;

  (groups || []).forEach((g) => {
    if (!STATUSES.includes(g.status)) return;
    const n = Number(g.readings) || 0;
    if (n === 0) return;
    byStatus[g.status] += n;
    total += n;
    METRICS.forEach(([m, cap]) => {
      acc[m].sum += (Number(g['avg' + cap]) || 0) * n; // weighted average over all groups
      acc[m].min = Math.min(acc[m].min, Number(g['min' + cap]));
      acc[m].max = Math.max(acc[m].max, Number(g['max' + cap]));
    });
  });

  const out = {
    deviceId: DEVICE_ID,
    scenario: 'S25',
    windowHours: WINDOW_HOURS,
    total,
    byStatus,
    inSpecPercent: total > 0 ? round2((100 * byStatus['IN SPEC']) / total) : null
  };
  METRICS.forEach(([m]) => {
    out[m] = total > 0
      ? { min: round2(acc[m].min), avg: round2(acc[m].sum / total), max: round2(acc[m].max) }
      : null;
  });
  return out;
}

module.exports = async function (context, req) {
  const groups = context.bindings.groups || [];
  const body = summarize(groups);
  body.generatedAt = new Date().toISOString();

  context.log(`stats: ${body.total} reading(s) in the last ${WINDOW_HOURS} h`);
  context.res = {
    status: 200,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    body
  };
};

module.exports.summarize = summarize;
