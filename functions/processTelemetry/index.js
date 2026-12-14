// processTelemetry  -  Scenario S25: Semiconductor Cleanroom
//
// Trigger : IoT Hub built-in endpoint (Event Hub trigger, consumer group "functions")
// Work    : read temperature + humidity, compute the dew point and the status band
// Outputs : 1) Cosmos DB  iotdb/telemetry   (output binding "outputDocuments")
//           2) SignalR hub "sensors"        (output binding "signalRMessages", event "newReading")
//
// The helper functions are attached to the exported function at the bottom,
// so the unit tests in tests/ can call them without Azure.

const SCENARIO = 'S25';

// Status bands from the scenario card. They are applied to the dew point
// ALREADY ROUNDED to 2 decimals (the card says "dewPoint (rounded)").
const LOW_BELOW = 7;   // dewPoint <  7          -> LOW
const OUT_FROM = 12;   // dewPoint >= 12         -> OUT OF SPEC
                       // 7 <= dewPoint < 12     -> IN SPEC

function round2(x) {
  return Number(x.toFixed(2)) + 0; // "+ 0" turns -0 into 0
}

// Formula from the card. t = temperature in degrees C, rh = relative humidity in %.
//   g        = ln(rh / 100) + (17.62 * t) / (243.12 + t)
//   dewPoint = (243.12 * g) / (17.62 - g)
// Returns NaN when the input is impossible (ln(0) is -Infinity, and humidity above 100 % is not physical).
function computeDewPoint(t, rh) {
  if (!Number.isFinite(t) || !Number.isFinite(rh)) return NaN;
  if (rh <= 0 || rh > 100) return NaN;
  const g = Math.log(rh / 100) + (17.62 * t) / (243.12 + t);
  const dp = (243.12 * g) / (17.62 - g);
  return Number.isFinite(dp) ? round2(dp) : NaN;
}

function classify(dewPoint) {
  if (dewPoint < LOW_BELOW) return 'LOW';
  if (dewPoint < OUT_FROM) return 'IN SPEC';
  return 'OUT OF SPEC';
}

function toNumber(v) {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && v.trim() !== '') return Number(v);
  return NaN;
}

// Turn one raw IoT Hub message into a Cosmos DB document.
// Returns { doc, missingScenario } on success or { error } when the message cannot be used.
function buildReading(raw, systemProps, id, nowIso) {
  let data = raw;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch (err) {
      return { error: 'not valid JSON' };
    }
  }
  if (data === null || typeof data !== 'object') return { error: 'not a JSON object' };

  const temperature = toNumber(data.temperature);
  const humidity = toNumber(data.humidity);
  const dewPoint = computeDewPoint(temperature, humidity);
  if (Number.isNaN(dewPoint)) {
    return { error: `unusable values (temperature=${data.temperature}, humidity=${data.humidity})` };
  }

  return {
    missingScenario: !data.scenario,
    doc: {
      id,
      // The device id comes from IoT Hub's system properties (cannot be faked in the body).
      deviceId: (systemProps && systemProps['iothub-connection-device-id']) || data.deviceId || 'unknown',
      scenario: data.scenario || SCENARIO,
      temperature,
      humidity,
      dewPoint,
      status: classify(dewPoint),
      receivedAt: nowIso
    }
  };
}

module.exports = async function (context, eventHubMessages) {
  const messages = Array.isArray(eventHubMessages) ? eventHubMessages : [eventHubMessages];
  const systemProps = context.bindingData.systemPropertiesArray || [];
  const docs = [];

  messages.forEach((message, i) => {
    const result = buildReading(message, systemProps[i], `${context.invocationId}-${i}`, new Date().toISOString());
    if (result.error) {
      context.log.error(`Skipped message ${i}: ${result.error}`, message);
      return;
    }
    if (result.missingScenario) {
      context.log.warn(`Message ${i} has no "scenario" field; stored as ${SCENARIO}`);
    }
    docs.push(result.doc);
  });

  if (docs.length === 0) {
    context.log.warn('No usable readings in this batch');
    return;
  }

  // 1) Save to Cosmos DB (the output binding does the database work)
  context.bindings.outputDocuments = docs;

  // 2) Push the same readings to every dashboard connected to the "sensors" hub
  context.bindings.signalRMessages = docs.map((d) => ({
    target: 'newReading',
    arguments: [{
      deviceId: d.deviceId,
      scenario: d.scenario,
      temperature: d.temperature,
      humidity: d.humidity,
      dewPoint: d.dewPoint,
      status: d.status,
      receivedAt: d.receivedAt
    }]
  }));

  docs.forEach((d) => {
    context.log(`${d.deviceId}: ${d.temperature} C, ${d.humidity} %  ->  dewPoint ${d.dewPoint} C, ${d.status}`);
  });
  context.log(`Saved and broadcast ${docs.length} reading(s)`);
};

module.exports.computeDewPoint = computeDewPoint;
module.exports.classify = classify;
module.exports.buildReading = buildReading;
