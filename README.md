# S25 Semiconductor Cleanroom: Cloud Computing Final Project

| | |
|---|---|
| Student | Mariya Mosa Khadija Akter |
| Student ID | 2026512858 |
| Scenario | **S25, Semiconductor Cleanroom** |
| Device ID | `s25-2026512858` |
| `scenario` field in every message | `"S25"` |
| Sending interval | 20 seconds |
| Azure resource tags | `course = cloud-final`, `scenario = S25` |
| Extension feature | 24-hour compliance statistics: `GET /api/stats` and a dashboard panel ([docs/EXTENSION.md](docs/EXTENSION.md)) |

A simulated cleanroom sensor (ESP32-S3 + DHT22 in Wokwi) sends temperature and humidity to Azure IoT Hub every
20 seconds. The cloud computes the **dew point**, labels each reading `LOW`, `IN SPEC` or `OUT OF SPEC`, stores it in
Cosmos DB, pushes it live to a dashboard over SignalR, and sends an email when the temperature leaves 20 to 24 °C or
when the device has been silent for 5 minutes.

## Architecture

```mermaid
flowchart TB
  DEV["ESP32-S3 + DHT22 (Wokwi)<br/>one message every 20 s"] -- "MQTT over TLS, JSON" --> HUB["Azure IoT Hub"]

  HUB -- "route to-archive" --> BLOB[("Blob Storage<br/>raw-telemetry")]
  HUB -- "built-in endpoint" --> PT["processTelemetry<br/>dewPoint + status"]
  HUB -- "route RouteToEventGrid" --> EG["Event Grid<br/>NumberNotInRange<br/>temperature 20 to 24"]

  PT -- "output binding" --> COS[("Cosmos DB<br/>iotdb / telemetry")]
  PT -- "output binding" --> SIG["Azure SignalR<br/>hub: sensors"]
  SIG -- "newReading (live)" --> DASH["Dashboard<br/>cards, 3 status counters, table"]
  DASH -- "history and 24 h stats" --> API["getReadings, stats"]
  API -- "SQL query" --> COS

  EG --> LA1["Logic App<br/>hot-temp-alert"] --> MAIL1["Email: out of range"]
  COS -- "newest reading" --> TIM["silentDeviceCheck<br/>timer, every minute"]
  TIM -- "none for 5 min" --> LA2["Logic App<br/>s25-silent-alert"] --> MAIL2["Email: silent device"]
```

## What the scenario card asks for, and where it lives

| Rule from the scenario card | Where it is implemented |
|---|---|
| Device `s25-2026512858`, `"scenario":"S25"` in every message, one message every 20 s | `device/S25_Cleanroom_IoTHub.ino`, or your lab sketch with the four edits in [device/README.md](device/README.md) |
| Cosmos DB field `dewPoint`, 2 decimals, card formula | `computeDewPoint()` in `functions/processTelemetry/index.js` |
| `LOW` below 7, `IN SPEC` from 7 up to (not including) 12, `OUT OF SPEC` from 12, using the rounded dew point | `classify()` in the same file, stored in the field `status` |
| Email when temperature is outside 20 to 24 °C | Event Grid advanced filter `NumberNotInRange data.body.temperature 20 to 24` ([infra/04-event-grid-alert.sh](infra/04-event-grid-alert.sh)), then a Logic App sends the email |
| Subject `[S25] Cleanroom ALERT: <temperature> C, <humidity> %` | Logic App Code tab, exact text in [alerts/README.md](alerts/README.md) |
| Email when no telemetry arrives for 5 minutes | timer function `functions/silentDeviceCheck`, then the Logic App `s25-silent-alert` |
| Dashboard widget: readings per status since the page was opened | three counters in `dashboard/dashboard.html`; only live SignalR readings are counted |
| Resource tags `course = cloud-final`, `scenario = S25` | [infra/06-tag-resources.sh](infra/06-tag-resources.sh) |
| One extension feature | `functions/stats` and the "Last 24 hours" panel of the dashboard |

## Test vectors

The two vectors printed on the card are the first two rows. `infra/07-send-test-vectors.sh` sends all of these to your
IoT Hub as the device and checks the values that arrive in Cosmos DB.

| Temperature (°C) | Humidity (%) | `dewPoint` | `status` | Email? |
|---|---|---|---|---|
| 22 | 40 | 7.77 | IN SPEC | no (card) |
| 23 | 60 | 14.81 | OUT OF SPEC | no (card) |
| 24 | 40 | 9.56 | IN SPEC | no, 24.0 is inside the range |
| 20 | 50 | 9.26 | IN SPEC | no, 20.0 is inside the range |
| 21 | 25 | 0.20 | LOW | no |
| 25.5 | 45 | 12.69 | OUT OF SPEC | yes, above 24 |
| 19.5 | 50 | 8.80 | IN SPEC | yes, below 20 |

## Repository layout

```
device/      ESP32-S3 sketch for Wokwi, and how to patch your own lab sketch
functions/   Azure Functions app: processTelemetry, getReadings, negotiate, silentDeviceCheck, stats
dashboard/   live dashboard (browser page, also runs in an Electron window)
alerts/      Logic App email texts, Event Grid filter, sample payloads
infra/       Cloud Shell scripts that deploy and test (contain no secrets)
tests/       unit tests, no Azure needed
docs/        RUNBOOK.md (deploy it), DEFENSE.md (explain and change it), EXTENSION.md
```

## Run the tests

```
npm test
```

Needs Node.js 20 or newer and nothing else. The tests check the dew point maths and the status bands (card vectors and
band edges), message parsing, the silent-device decision, the statistics summary, that `function.json` files, code,
dashboard and scripts agree with each other, and that no secret is in the files Git would publish.
They do not talk to Azure: the Azure side is checked by running `infra/07-send-test-vectors.sh` in your subscription.

## Deploy

Follow [docs/RUNBOOK.md](docs/RUNBOOK.md). To explain and change the system, read [docs/DEFENSE.md](docs/DEFENSE.md).

## Secrets

No keys or connection strings are in this repository. Each one lives in exactly one private place:

| Secret | Where it lives | How Git is kept clean |
|---|---|---|
| Device primary key | pasted into the Wokwi sketch only | the sketch in Git has the placeholder `PASTE-THE-DEVICE-PRIMARY-KEY` |
| Function host key used by the dashboard | `dashboard/config.js` on your computer | `config.js` is in `.gitignore`; `config.sample.js` has placeholders |
| Event Hub, Cosmos DB and SignalR connection strings | Function App settings in Azure | never copied to a file; `functions/local.settings.json` is in `.gitignore` |
| Logic App trigger URLs (they contain a signature) | Function App setting `SilentAlertUrl` and the Event Grid subscription | scripts read them from Azure and never print them |

`tests/no-secrets.test.js` scans every file Git would publish for these formats; run `npm test` before every push.
If a secret ever reaches GitHub, deleting the file is not enough because Git keeps the history: regenerate that key in
the Azure portal, then remove it from the repository.
