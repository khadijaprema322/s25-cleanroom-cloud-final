// silentDeviceCheck  -  Scenario S25 "silent-device alert"
//
// Card rule: send an email when no telemetry is received for 5 minutes.
//
// How it works
//   * A timer trigger runs this function every minute (function.json).
//   * The Cosmos DB input binding has already fetched the NEWEST stored reading of
//     the device (context.bindings.latest). Cosmos DB's _ts is the server time in
//     seconds when that reading was stored.
//   * If the newest reading is at least SILENT_AFTER_SECONDS old (default 300 = 5 min)
//     we POST a small JSON message to the Logic App "s25-silent-alert", which sends the email.
//   * One email per silence: we remember (in memory) which reading we already alerted
//     about. When the device speaks again the newest reading changes, so the next
//     silence alerts again. If sending fails we do NOT remember it, so the next minute retries.
//
// App settings used
//   SilentAlertUrl        callback URL of the Logic App (a secret: it contains a signature)
//   SILENT_AFTER_SECONDS  optional, default 300

let lastAlertedTs = null; // _ts (seconds) of the newest reading we already alerted about

const DEFAULT_SILENT_AFTER_SECONDS = 300;

function silentAfterSeconds() {
  return Number(process.env.SILENT_AFTER_SECONDS) || DEFAULT_SILENT_AFTER_SECONDS;
}

function round1(x) {
  return Math.round(x * 10) / 10;
}

// Korea Standard Time (UTC+9) as "yyyy-MM-dd HH:mm:ss"
function toKst(epochSeconds) {
  return new Date(epochSeconds * 1000 + 9 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19);
}

// Pure decision logic (no Azure needed, covered by tests/silentDeviceCheck.test.js)
function evaluate(nowMs, latest, thresholdSeconds, alreadyAlertedTs) {
  if (!latest) {
    return { alert: false, silent: false, ageSeconds: null, reason: 'no readings stored yet' };
  }
  const lastSeenSec = Number.isFinite(latest._ts) ? latest._ts : Date.parse(latest.receivedAt) / 1000;
  if (!Number.isFinite(lastSeenSec)) {
    return { alert: false, silent: false, ageSeconds: null, reason: 'newest reading has no timestamp' };
  }
  const ageSeconds = nowMs / 1000 - lastSeenSec;
  if (ageSeconds < thresholdSeconds) {
    return { alert: false, silent: false, ageSeconds, lastSeenSec, reason: 'device is reporting' };
  }
  if (alreadyAlertedTs === lastSeenSec) {
    return { alert: false, silent: true, ageSeconds, lastSeenSec, reason: 'already alerted for this silence' };
  }
  return { alert: true, silent: true, ageSeconds, lastSeenSec, reason: 'device is silent' };
}

function buildPayload(latest, ev, thresholdSeconds) {
  return {
    deviceId: latest.deviceId,
    scenario: 'S25',
    thresholdMinutes: round1(thresholdSeconds / 60),
    minutesSilent: round1(ev.ageSeconds / 60),
    lastReadingAt: new Date(ev.lastSeenSec * 1000).toISOString(),
    lastReadingKst: toKst(ev.lastSeenSec),
    lastTemperature: latest.temperature,
    lastHumidity: latest.humidity
  };
}

module.exports = async function (context, timer) {
  const latest = (context.bindings.latest || [])[0];
  const threshold = silentAfterSeconds();
  const ev = evaluate(Date.now(), latest, threshold, lastAlertedTs);

  if (!ev.alert) {
    const age = ev.ageSeconds === null ? '' : ` (newest reading is ${Math.round(ev.ageSeconds)} s old)`;
    context.log(`silent-check: ${ev.reason}${age}`);
    return;
  }

  const url = process.env.SilentAlertUrl;
  if (!url) {
    context.log.error('silent-check: app setting SilentAlertUrl is missing, cannot send the alert');
    return;
  }

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildPayload(latest, ev, threshold))
    });
    if (!response.ok) throw new Error(`Logic App answered HTTP ${response.status}`);
    lastAlertedTs = ev.lastSeenSec;
    context.log(`silent-check: alert sent, no telemetry for ${Math.round(ev.ageSeconds)} s`);
  } catch (err) {
    // The URL is a secret, so only the message is logged, never the URL.
    context.log.error(`silent-check: could not send the alert, will retry next minute: ${err.message}`);
  }
};

module.exports.evaluate = evaluate;
module.exports.buildPayload = buildPayload;
module.exports.toKst = toKst;
module.exports._resetState = () => { lastAlertedTs = null; };
