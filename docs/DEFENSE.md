# Defense guide: explain it and change it

The defense is about 10 minutes, live. The class rule is: AI tools are allowed to learn and debug, but you must be able
to **explain and modify every part of your system**. This file is for learning. Do this once, in this order:

1. Read sections 1 to 4 (about 30 minutes) and open each file they mention.
2. Do at least three recipes from section 6 yourself, in Cloud Shell, until they feel easy.
3. Practise the demo of section 7 once with a timer.
4. Read the honest limits in section 8. Saying what is *not* perfect, and how you would fix it, is a strength.

Words in `code font` are names you can find in the repository.

---

## 1. The 60-second story

> My device `s25-2026512858` is an ESP32 with a DHT22 in Wokwi. Every 20 seconds it sends temperature and humidity as
> JSON to Azure IoT Hub over MQTT with TLS. IoT Hub archives every message to Blob Storage, and hands it to an Azure
> Function, `processTelemetry`. The function calculates the **dew point** with the formula from my scenario card, rounds
> it to two decimals, and sets a **status**: LOW below 7, IN SPEC from 7 up to 12, OUT OF SPEC from 12. It saves the
> reading to Cosmos DB and, at the same time, pushes it through Azure SignalR to my dashboard, which updates without
> polling and keeps one counter per status.
>
> Two alerts send email. If the temperature leaves 20 to 24 °C, Event Grid filters the IoT Hub event and starts a Logic
> App that sends the email. If no reading arrives for 5 minutes, a timer function notices and starts a second Logic App.
>
> My extension is a 24-hour compliance report: an API `/api/stats` that asks Cosmos DB to group the last day by status,
> and a panel on the dashboard that shows it.

---

## 2. The data path, step by step

| # | Part | What it does | Remember |
|---|---|---|---|
| 1 | **Device**: `device/S25_Cleanroom_IoTHub.ino` (or your lab sketch with four edits) | reads the DHT22, builds JSON `{deviceId, scenario:"S25", temperature, humidity, msgCount, timestamp}`, sends it every 20 s | it logs in with a **SAS token** made from the device key (HMAC-SHA256, valid 24 h); the MQTT topic ends with `$.ct=application%2Fjson&$.ce=utf-8` so IoT Hub knows the body is JSON |
| 2 | **IoT Hub** (Free tier) | authenticates the device, accepts the message, routes it | three routes: `to-archive` (Blob `raw-telemetry`), `to-events` (built-in endpoint, read by the function), `RouteToEventGrid` (alerts). Free tier is 8,000 messages/day; 20 s is 4,320/day |
| 3 | **`processTelemetry`** | Event Hub trigger on the built-in endpoint, consumer group `functions`, batches of messages | for each message: parse JSON, `computeDewPoint`, `classify`, build a document. Two **output bindings** do the saving and the pushing; no database code inside |
| 4 | **Cosmos DB** `iotdb/telemetry` | stores one document per reading | partition key `/deviceId`; fields `id, deviceId, scenario, temperature, humidity, dewPoint, status, receivedAt` plus system fields like `_ts` |
| 5 | **SignalR** (Free, serverless), hub `sensors` | pushes each reading to every open dashboard as the event `newReading` | the browser first calls `negotiate` to get a URL and token, then connects **directly** to SignalR |
| 6 | **Dashboard** `dashboard/dashboard.html` | history once from `/api/readings`, then live over SignalR | counters are plain JavaScript variables that start at 0 when the page opens and count **live** readings only |
| 7 | **Alert 1**: Event Grid then Logic App | Event Grid filter `NumberNotInRange data.body.temperature 20,24` | the filter runs inside Event Grid, so in-range readings never start a Logic App run. The ends 20.0 and 24.0 are inside the range, so they send no email |
| 8 | **Alert 2**: `silentDeviceCheck` then Logic App | timer, every minute: newest stored reading older than 300 s? then POST to the Logic App | an absence of events cannot trigger anything, so something must *look* on a schedule |
| 9 | **Extension**: `stats` + dashboard panel | one SQL query with `GROUP BY status` for the last 24 hours | the database does the counting; only three small rows come back |
| 10 | **Infra scripts** `infra/` | deploy, connect alerts, tag, test | no secrets inside; they read keys and URLs from Azure when needed |

A document in Cosmos DB looks like this:

```json
{
  "id": "2f6e...-0",
  "deviceId": "s25-2026512858",
  "scenario": "S25",
  "temperature": 22,
  "humidity": 40,
  "dewPoint": 7.77,
  "status": "IN SPEC",
  "receivedAt": "2026-12-13T05:00:20.123Z"
}
```

`deviceId` is taken from IoT Hub's system property `iothub-connection-device-id`, which IoT Hub sets from the
authenticated connection. That is more trustworthy than a field inside the message body.

---

## 3. Where each rule lives, and what to touch to change it

| Rule | File or resource | Name to search for |
|---|---|---|
| dew point formula, 2 decimals | `functions/processTelemetry/index.js` | `computeDewPoint`, `round2` |
| band edges 7 and 12 | same file | `LOW_BELOW`, `OUT_FROM`, `classify` |
| field names in Cosmos DB | same file | `buildReading` |
| what is pushed to the dashboard | same file | `signalRMessages`, `target: 'newReading'` |
| which Cosmos DB container | `functions/processTelemetry/function.json` | `databaseName`, `containerName` |
| history rows (20) | `functions/getReadings/function.json` and `dashboard.html` | `TOP 20`, `MAX_ROWS` |
| silent limit (5 min) | Function App setting | `SILENT_AFTER_SECONDS` (300) |
| silent check logic | `functions/silentDeviceCheck/index.js` | `evaluate` |
| out-of-range filter 20 to 24 | Event Grid subscription `s25-out-of-range` | `NumberNotInRange` in `infra/04-event-grid-alert.sh` |
| email texts | the two Logic Apps, Code tab | `Subject`, `Body` (copies in `alerts/README.md`) |
| status counters | `dashboard/dashboard.html` | `counts`, `countStatus`, `cnt-` ids |
| 24-hour statistics | `functions/stats/` | SQL in `function.json`, `summarize` |
| device id, interval, scenario | the sketch | `DEVICE_ID`, `SEND_INTERVAL_MS`, `scenario` |
| tags | `infra/06-tag-resources.sh` | `course`, `scenario` |

---

## 4. The maths, by hand

The card gives, with `T` in °C and `RH` in %:

```
g        = ln(RH / 100) + (17.62 * T) / (243.12 + T)
dewPoint = (243.12 * g) / (17.62 - g)
```

Worked example, the first card vector, T = 22, RH = 40:

```
ln(40 / 100)             = ln(0.40)  = -0.916291
(17.62 * 22) / (243.12 + 22) = 387.64 / 265.12 = 1.462130
g                        = -0.916291 + 1.462130 = 0.545840
dewPoint                 = (243.12 * 0.545840) / (17.62 - 0.545840)
                         = 132.7045 / 17.0742 = 7.7722   ->  7.77
7.77 is not below 7 and not 12 or higher                 ->  IN SPEC
```

Second card vector, T = 23, RH = 60: `g = -0.510826 + 1.522847 = 1.012021`, dew point `14.8147`, rounded `14.81`, which is
12 or higher, so **OUT OF SPEC**.

Two details worth knowing:

* The status uses the **rounded** value (the card says "dewPoint (rounded)"). A raw 11.996 rounds to 12.00 and is
  therefore OUT OF SPEC, not IN SPEC.
* Humidity 0 % makes `ln(0)` undefined, and above 100 % is not physical. `computeDewPoint` returns "not a number" and the
  message is skipped and logged instead of storing nonsense.

---

## 5. Questions you may get

**Device and IoT Hub**

* *How does the device prove who it is?* With a SAS token. The sketch signs `<url-encoded host/devices/id>` + newline +
  expiry time with HMAC-SHA256 using the device's key (base64-decoded), base64-encodes the result and sends
  `SharedAccessSignature sr=...&sig=...&se=...` as the MQTT password. The key itself never travels. The clock must be right,
  so the sketch syncs with NTP first.
* *Why MQTT with TLS on port 8883?* MQTT is a small publish/subscribe protocol made for constrained devices; TLS makes
  the connection private and lets the device check that it talks to Azure (the reference sketch carries the root
  certificates in `root_ca.h` for that check).
* *Why does the topic end with `$.ct=application%2Fjson&$.ce=utf-8`?* It sets the content type and encoding of the
  message. Without it IoT Hub treats the body as opaque bytes, base64-encodes it in the Event Grid event, and the filter
  on `data.body.temperature` can never match.
* *Why is the interval 20 s and how many messages is that?* The card says 20 s. 86,400 s per day / 20 = 4,320 messages
  per day, below the Free hub's 8,000. The shortest possible interval on a Free hub is 86,400 / 8,000 = 10.8 s.
* *What are the three routes?* Archive to Blob (raw copy), the built-in endpoint (what my function reads) and
  `RouteToEventGrid` (what alerts use).

**Function and Cosmos DB**

* *What is a trigger and what is a binding?* The trigger starts the function (here: messages on the built-in endpoint).
  Bindings connect it to other services declaratively in `function.json`: the Cosmos DB and SignalR **outputs** in
  `processTelemetry`, the Cosmos DB **input** (a SQL query) in `getReadings`, `stats` and `silentDeviceCheck`. The code
  never opens a database connection.
* *Why consumer group `functions`?* Every consumer group keeps its own read position on the built-in endpoint, so my
  function and tools like `az iot hub monitor-events` (which use `$Default`) do not steal messages from each other.
* *What does `cardinality: many` mean?* The function receives an array of messages per run. The code loops over it; a
  bad message is logged and skipped, the others are still saved.
* *Why `id = invocationId-index`?* Cosmos DB needs a unique `id` per document in a partition. Delivery is
  at-least-once, so after a retry the same reading could be stored twice; for this project that is acceptable.
* *Why `receivedAt` from the function and not the device's `timestamp`?* The device clock can be wrong. Cosmos DB also adds
  `_ts` (server time, seconds), which the silent-device check uses.
* *Why partition key `/deviceId`?* Readings of one device sit together, so the dashboard query for one device touches one
  partition. With one device that is a single logical partition; at about 1.3 MB per day it is far from any limit.
  With many devices the same key spreads the load.
* *Why compute the dew point in the function and not in the browser?* One place for the formula; the value is stored, so
  history, the 24-hour statistics and any later alert see the same number. The card also wants the field in Cosmos DB.
* *What happens to old documents if I change a band edge?* Nothing: `status` is computed when the reading is written, so
  old documents keep their old status.

**SignalR and dashboard**

* *How does a reading get to the browser without polling?* The function's SignalR output binding sends a message to the
  hub `sensors`. The browser holds a WebSocket to the SignalR service (it learned the address from `negotiate`) and the
  handler for `newReading` adds a table row and increments one counter.
* *Why do the counters not include the 20 history rows?* The card says "since the page was opened". History is loaded
  with a normal HTTP call and shown, but not counted; only `newReading` events call `countStatus`.
* *What happens if the connection drops?* `withAutomaticReconnect()` reconnects; readings sent during the gap are not
  replayed, so the counters can miss them. The 24-hour panel is unaffected because it asks the database.
* *Why does `negotiate` have no key?* It is how the lab does it: anyone with the URL can listen, but nobody can send
  or change anything. A real system would authenticate users there.
* *Is the key in `config.js` safe?* It is a *function* host key (never the `_master` key) in a file that is not in Git.
  A static page cannot hide a key from the person who opens it, so this is a limit of the design, not a leak.

**Alerts**

* *Why Event Grid instead of an `if` in the function?* The card asks for the Event Grid advanced filter. It also
  decouples alerting from storage, and in-range readings never start a Logic App run.
* *What exactly does `NumberNotInRange` 20,24 do at 20.0 or 24.0?* The ends are inclusive in Event Grid, so 20.0 and 24.0
  are "in range" and send no email; 19.9 and 24.1 do. The Wokwi default (24 °C) therefore sends no email.
* *Why not an Azure Monitor alert for the silent device?* Silence is the absence of events. A metric alert on IoT Hub
  could work, but Azure does not document how a rule behaves when the metric has no data at all, which is exactly the
  silent case. The timer function has a clear rule ("newest stored reading is 5 minutes old"), is unit-tested and also
  notices a broken pipeline.
* *How long until the silent email arrives?* Between 5 and 6 minutes after the last stored reading, because the timer runs
  every minute, plus a few seconds for the Logic App.
* *How do you avoid an email every minute while silent?* `lastAlertedTs` remembers the timestamp of the newest reading we
  already alerted about. Same newest reading means same silence. When the device speaks again the newest reading changes,
  so the next silence alerts again. If the POST fails, nothing is remembered and the next minute retries.
* *What if the Function App restarts while the device is silent?* The memory is gone, so one more email can follow. See
  section 8 for the fix.
* *Why is the email text edited in the Code tab?* The designer's text boxes mangle HTML; the Code tab stores the
  expressions `@{triggerBody()?[0]?['data']?['body']?['temperature']}` exactly (`[0]` because Event Grid always sends an
  array).

**Extension**

* *What does `/api/stats` return and how?* One JSON with `total`, `byStatus`, `inSpecPercent` and min/avg/max of
  temperature, humidity and dew point for the last 24 hours. A SQL query with `GROUP BY c.status` runs inside Cosmos DB
  (input binding); `summarize()` combines the three rows, weighting each average by its row count.
* *Why a separate function?* If it breaks, the live pipeline is unaffected.
* *How is "last 24 hours" expressed?* `c._ts >= GetCurrentTimestamp() / 1000 - 86400`: `_ts` is in seconds,
  `GetCurrentTimestamp()` in milliseconds.

**Process and security**

* *Where are the secrets?* See the table in the README. In short: device key in Wokwi only, host key in an ignored
  `config.js`, connection strings in Function App settings, signed Logic App URLs in an app setting and in Event Grid.
  `tests/no-secrets.test.js` scans for them.
* *How did you test?* `npm test` covers the maths (both card vectors, band edges, rounding), message parsing, the
  silent-device decision, the statistics, and consistency between `function.json`, code, dashboard and scripts. In Azure,
  `infra/07-send-test-vectors.sh` sends test messages as the device and compares what lands in Cosmos DB. You can show
  the tests really guard the rules: change `OUT_FROM` from 12 to 13, run `npm test`, watch it fail, change it back.
* *How would this scale to many devices?* Standard-tier IoT Hub, more partitions, the same `/deviceId` partition key,
  Cosmos DB throughput sized for it, SignalR Standard, queries parameterised by device (my SQL has the one device id in
  it), and one silent check per device.

---

## 6. Live modifications

For every code change the routine is the same. **Cloud Shell** (after `cd <your-repo>` and `source infra/env.sh`):

```
nano functions/processTelemetry/index.js     # change the file, Ctrl+O Enter, Ctrl+X
bash infra/03-deploy-functions.sh            # about a minute; wait for the five functions to be listed
```

Dashboard changes need no deployment: edit `dashboard/dashboard.html` and reload the page. Run `npm test` after a
change; a failing test names the place you forgot to update (that is the tests doing their job). Afterwards
`git add -A && git commit -m "..." && git push` keeps GitHub the same as Azure.

To send one test reading without Wokwi:

```
az iot device send-d2c-message -n "$HUB" -d s25-2026512858 --props '$.ct=application/json;$.ce=utf-8' \
   --data '{"deviceId":"s25-2026512858","scenario":"S25","temperature":22,"humidity":40,"msgCount":0,"timestamp":0}' -o none
```

| Request | What to change | Check |
|---|---|---|
| **OUT OF SPEC from 11 instead of 12** | `OUT_FROM = 11` in `processTelemetry/index.js`; the text "7 up to 12" and "12 or higher" in `dashboard.html`; deploy | send 22 °C / 52 %: the dew point 11.69 was IN SPEC with 12 and is OUT OF SPEC with 11 |
| **Interval 30 s (or 10 s)** | sketch: `SEND_INTERVAL_MS` (reference sketch) or the wait in your lab sketch | messages per day = 86,400 / seconds. 10 s gives 8,640, **above the Free hub's 8,000**, so stay at 11 s or more. Keep `SILENT_AFTER_SECONDS` larger than the interval |
| **Alert range 19 to 25 °C** | `az eventgrid system-topic event-subscription update -g "$RG" --system-topic-name "$SYSTEM_TOPIC" -n "$EVENT_SUB" --advanced-filter data.body.temperature NumberNotInRange 19,25`, or the portal (IoT Hub > Events > subscription > Filters); the text "allowed 20 to 24" in the Logic App body | send 24.5 °C: no email now; send 25.5 °C: email |
| **Silent after 2 minutes** | `az functionapp config appsettings set -g "$RG" -n "$FUNCAPP" --settings SILENT_AFTER_SECONDS=120 -o none` (no redeploy) | stop Wokwi, wait about 3 minutes |
| **Show 50 history rows** | `TOP 20` to `TOP 50` in `getReadings/function.json`; `MAX_ROWS = 50` and the note text in `dashboard.html`; deploy | reload the dashboard |
| **Change the email subject** | Logic App > Designer > Code tab > the `"Subject"` line > Publish. Also update `alerts/README.md` | send an out-of-range reading |
| **A fourth band, e.g. CRITICAL from 15** | `classify()` in `processTelemetry/index.js` (test `>= 15` first); `STATUS_CLASS`, `counts`, a new counter card with id `cnt-CRITICAL` and its colour in `dashboard.html`; `STATUSES` and `byStatus` in `stats/index.js`; update the tests | send 23 °C / 60 % (14.81, stays OUT OF SPEC) and 26 °C / 70 % (20.10, becomes CRITICAL) |
| **Statistics for the last hour** | `86400` to `3600` in `stats/function.json` and `WINDOW_HOURS = 1` in `stats/index.js`; the heading in `dashboard.html`; deploy | open `/api/stats` and read `windowHours` |
| **Round the dew point to 1 decimal** | `toFixed(2)` to `toFixed(1)` in `round2` (the card says 2, so say why you would not) | send 22 / 40: 7.8 |
| **Add a field, e.g. `deviceTime`** | add it in `buildReading` (`processTelemetry`); to show it, add it to the SignalR arguments and the dashboard | look at the new document in Data Explorer |

Where to look when something goes wrong: Function App > the function > Code + Test > **Logs**; IoT Hub > Events (matched
and delivered counts); Logic App > Run history; Cosmos DB > Data Explorer.

---

## 7. A 10-minute demo plan

**Five minutes before:** Wokwi running with two or more `[SENT]` lines; dashboard open and **live**; your mailbox open;
portal tabs ready (Cosmos DB Data Explorer, Logic App run history, the function's Logs); Cloud Shell open with
`source infra/env.sh`; GitHub repository open. Check `SILENT_AFTER_SECONDS` is 300.

| Time | Do | Say |
|---|---|---|
| 0:00 | README diagram | the 60-second story of section 1 |
| 1:00 | Wokwi Serial Monitor and dashboard | one reading end to end; the dew point by hand for the value on screen; badge and counters |
| 3:00 | Cosmos DB Data Explorer | the stored document, partition key, `dewPoint` and `status` |
| 4:00 | Move the Wokwi temperature slider to 26 °C | "outside 20 to 24"; email arrives (about 30 s); open the Logic App run; put the slider back to 22 right away |
| 6:00 | Show the silent email you received earlier, then `evaluate` in `silentDeviceCheck/index.js` | 5 minutes, one email per silence, why a timer |
| 7:00 | Dashboard "Last 24 hours" panel, then `/api/stats` | the `GROUP BY` query; the extension |
| 8:30 | GitHub: README, `.gitignore`, `npm test` | no secrets in Git; the tests |
| 9:30 | questions, then "please change..." | section 6 |

Do not wait five minutes for the silent alert live. Trigger it before the defense (section 10.8 of the runbook) and keep the
email.

---

## 8. Honest limits, and how you would fix them

* **The "already alerted" memory is in the function's RAM.** After a restart during a silence one more email can follow.
  Fix: store the last alerted `_ts` in Cosmos DB (one small document) or in Table Storage.
* **The silent check sees stored readings, not the device.** If the processing function or Cosmos DB breaks while the device
  is fine, the alert also fires. It tells you the pipeline is silent, which is useful, but it does not say which part.
* **Every out-of-range reading sends an email** (up to 3 a minute at 20 s). The card does not ask for throttling. Fix: alert
  once per excursion, with state (like the silent check) or a Logic App condition.
* **Readings with humidity 0 or above 100 are dropped** because the dew point is undefined. Alternative: store them with
  status `INVALID` and no dew point.
* **Counters miss readings during a reconnect.** Fix: on reconnect, reload the history and recount, or count on the server.
* **Anonymous `negotiate`, CORS `*`, a host key in a static page.** Acceptable for the course. In production: sign-in
  (Microsoft Entra ID), CORS restricted to the dashboard's origin, a backend-for-frontend or API Management instead of a key in the page.
* **The device id is hard-coded in the SQL queries** (`function.json` bindings). For several devices, pass it as a
  parameter such as `{Query.deviceId}` in the route.
* **Status is computed when a reading is stored.** Changing a band does not relabel history. Fix: compute `status` in the
  query, or run a one-off update.
* **Delivery is at-least-once**, so a retried batch could store a reading twice. Fix: use a deterministic `id` such as
  `deviceId-timestamp-msgCount`, so the second write overwrites the first.
