# Alerts for scenario S25

Two alerts, built like the labs. The step-by-step clicks are in [`docs/RUNBOOK.md`](../docs/RUNBOOK.md).
This page keeps the exact texts and the reasons behind them.

| Alert | Rule on the card | Mechanism |
|---|---|---|
| Out of range | temperature outside 20 to 24 C | IoT Hub, Event Grid (advanced filter), Logic App `hot-temp-alert` or `s25-cleanroom-alert`, email |
| Silent device | no telemetry for 5 minutes | timer function `silentDeviceCheck`, Logic App `s25-silent-alert`, email |

## A. Out-of-range alert (Event Grid + Logic App)

```
device -> IoT Hub -> route RouteToEventGrid -> Event Grid system topic
       -> event subscription "s25-out-of-range"
              type   : Microsoft.Devices.DeviceTelemetry
              filter : NumberNotInRange  data.body.temperature  20 to 24
       -> Logic App (HTTP trigger) -> Send an email (V2)
```

**Event Grid advanced filter** (from the card): `NumberNotInRange: data.body.temperature, 20 to 24`.
It is created by `infra/04-event-grid-alert.sh`; in the portal it is on
IoT Hub > Events > the subscription > Filters > Advanced filters.

* The range endpoints are **inclusive**: 20.0 and 24.0 count as "in range", so they do **not** send an email.
  19.9 and 24.1 do.
* `data.body.temperature` only exists if the device sends the message as JSON, that is, the MQTT topic ends with
  `$.ct=application%2Fjson&$.ce=utf-8`. Without that, IoT Hub base64-encodes the body and the filter cannot read it.
  The `az iot device send-d2c-message` test script sets the same properties.
* Every out-of-range reading sends one email (one reading every 20 s means up to 3 emails per minute while the
  value is out of range). Keep out-of-range tests short.

**Email text.** In the Logic App open *Logic app designer > Code* and replace the two lines `"Subject"` and `"Body"`
of the action `Send_an_email_(V2)` (keep the comma at the end of each line), exactly like Step 12 of the Event Grid lab:

```
"Subject": "[S25] Cleanroom ALERT: @{triggerBody()?[0]?['data']?['body']?['temperature']} C, @{triggerBody()?[0]?['data']?['body']?['humidity']} %",
"Body": "<p><b>[S25] Cleanroom ALERT</b></p><p>Device: @{triggerBody()?[0]?['data']?['body']?['deviceId']}<br>Temperature: @{triggerBody()?[0]?['data']?['body']?['temperature']} °C (allowed 20 to 24 °C)<br>Humidity: @{triggerBody()?[0]?['data']?['body']?['humidity']} %<br>Time (KST): @{convertTimeZone(triggerBody()?[0]?['eventTime'], 'UTC', 'Korea Standard Time', 'yyyy-MM-dd HH:mm:ss')}</p>",
```

The subject matches the card: `[S25] Cleanroom ALERT: <temperature> C, <humidity> %`, for example
`[S25] Cleanroom ALERT: 25.5 C, 45 %`.

Sample event for "Use sample payload to generate schema": [`sample-events/telemetry-event.json`](sample-events/telemetry-event.json).

## B. Silent-device alert (timer function + Logic App)

```
every minute: silentDeviceCheck
   reads the newest reading of s25-2026512858 from Cosmos DB   (input binding, ORDER BY _ts DESC)
   age >= 300 s ?  -> POST JSON to the Logic App "s25-silent-alert" -> email
```

* Threshold: app setting `SILENT_AFTER_SECONDS` (default 300). The Logic App URL is the app setting `SilentAlertUrl`
  (a secret, set by `infra/05-silent-alert-url.sh`, never committed).
* One email per silence. The function remembers which reading it already alerted about. When the device sends again,
  the newest reading changes and the next silence alerts again. A failed send is retried one minute later.
* Why not an Azure Monitor metric alert on the IoT Hub? Azure does not document how a "less than 1" rule behaves when
  the metric has no data points at all, which is exactly the silent case. The timer function has a clear,
  testable rule ("newest reading is 5 minutes old") and also detects a broken pipeline.

**Email text** for the Logic App `s25-silent-alert` (trigger: *When an HTTP request is received*, action:
*Send an email (V2)*; replace the two lines in the Code tab as above):

```
"Subject": "[S25] Cleanroom ALERT: no telemetry from @{triggerBody()?['deviceId']} for @{triggerBody()?['minutesSilent']} min",
"Body": "<p><b>[S25] Silent device</b></p><p>Device: @{triggerBody()?['deviceId']}<br>Last reading: @{triggerBody()?['lastReadingKst']} (KST)<br>Silent for: @{triggerBody()?['minutesSilent']} minutes (limit @{triggerBody()?['thresholdMinutes']} minutes)<br>Last values: @{triggerBody()?['lastTemperature']} C, @{triggerBody()?['lastHumidity']} %</p><p>Check that the device is running and sending to IoT Hub.</p>",
```

Sample payload for "Use sample payload to generate schema": [`sample-events/silent-payload.json`](sample-events/silent-payload.json).
