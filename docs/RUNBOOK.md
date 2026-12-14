# Runbook: deploy and test S25 in your own Azure subscription

Everything here runs in **your** Azure subscription (Azure for Students). The scripts in `infra/` do the repeatable work
from Cloud Shell; the Logic Apps and the Wokwi sketch are portal clicks, exactly like the labs. Allow one to two hours
the first time. The Logic Apps take the longest.

**Deadline: Sunday 13 December 2026, 23:59 KST.** Submit the GitHub repository URL by email (step 12).

| Step | Where | What |
|---|---|---|
| 0 | your head | check that the lab resources exist |
| 1 | your computer | push this repository to GitHub |
| 2 | Cloud Shell | clone it and fill in `infra/env.sh` |
| 3 | Cloud Shell | register the S25 device, deploy the functions |
| 4 | Portal | edit the existing Logic App `hot-temp-alert` (out-of-range email) |
| 5 | Portal | create the Logic App `s25-silent-alert` (silent-device email) |
| 6 | Cloud Shell | connect both alerts |
| 7 | Cloud Shell | tag the resources |
| 8 | Wokwi | change the sketch and run it |
| 9 | your computer | start the dashboard |
| 10 | all | test checklist |
| 11 | | troubleshooting |
| 12 | | before you submit |

---

## 0. Check the lab resources

The S25 code extends your lab pipeline, so these must already exist (names are examples from the labs):

* Resource group, and an **IoT Hub** (Free tier, Korea Central) with its routes (`to-archive`, `to-events`)
* **Blob Storage** container `raw-telemetry`
* **Cosmos DB** account with database `iotdb`, container `telemetry`, partition key `/deviceId`
* **Function App** (Windows, Node.js 22) with the app settings `IoTHubConnection`, `IoTHubEventHubName`,
  `CosmosDbConnection`, `AzureSignalRConnectionString`, and the consumer group `functions` on the hub's built-in endpoint
* **SignalR Service** (Free_F1, Serverless), and CORS `*` on the Function App (API > CORS, credentials off)
* **Event Grid**: provider `Microsoft.EventGrid` registered; the Logic App `hot-temp-alert` with an Outlook connection

If one is missing, finish that lab first. The S25 functions use these names and settings as they are.

---

## 1. Put the code on GitHub (your computer)

1. On github.com create a new **empty** repository (no README, no licence). Make it **Public**, so the instructor can open it.
2. In the project folder:

```
npm test                 # optional but recommended, it includes the secret scan (needs Node.js 20+)
git init
git add -A
git status               # dashboard/config.js and infra/env.sh must NOT be in this list
git commit -m "S25 cleanroom final project"
git branch -M main
git remote add origin https://github.com/<your-user>/<your-repo>.git
git push -u origin main
```

If `git commit` asks who you are: `git config user.name "Your Name"` and `git config user.email "you@example.com"`.

**Never commit a key.** Every exposed secret costs 5 points. `.gitignore` already protects `config.js`, `env.sh`,
`local.settings.json` and licence files, and the files in Git only contain placeholders. Do not add the MinIO licence
file from the earlier lab to this repository.

---

## 2. Cloud Shell: clone and fill in `env.sh`

Open Cloud Shell (Bash). In the labs you started it with **No storage account required**, which means the files
disappear when the session ends. So `infra/env.sh` has to be created again in every new session (one minute).

```
git clone https://github.com/<your-user>/<your-repo>.git
cd <your-repo>
cp infra/env.sample.sh infra/env.sh
nano infra/env.sh                     # fill in, Ctrl+O then Enter to save, Ctrl+X to leave
RG=<your-resource-group> bash infra/01-discover.sh    # lists your resources so you can copy the names
```

| Variable | Value |
|---|---|
| `RG` | your resource group |
| `HUB` | the IoT Hub **name** only (not `...azure-devices.net`) |
| `FUNCAPP` | your Function App name (the lab used `Dht22Func`) |
| `ALERT_LOGICAPP` | `hot-temp-alert` (the Logic App from the Event Grid lab) |
| `SILENT_LOGICAPP` | `s25-silent-alert` (you create it in step 5) |
| `SYSTEM_TOPIC` | `iothub-events` (shown by `01-discover.sh`) |
| `OLD_EVENT_SUB` | `hot-temp-to-logicapp` (the lab subscription for temperature > 30) |

The lines under "fixed by scenario card S25" stay as they are. `env.sh` contains names only, no secrets, and is ignored by Git.

Load it for the commands you type by hand: `source infra/env.sh`.

---

## 3. Register the device and deploy the functions

```
bash infra/02-register-device.sh
bash infra/03-deploy-functions.sh
```

* `02` creates the IoT Hub device `s25-2026512858` (or says that it exists) and prints the hostname for the sketch.
* `03` zips `functions/` and deploys it to your Function App. It **replaces** the lab versions of `processTelemetry`,
  `getReadings` and `negotiate`, **adds** `silentDeviceCheck` and `stats`, sets `SILENT_AFTER_SECONDS=300`, restarts the
  app and lists the functions. Expect five: `getReadings`, `negotiate`, `processTelemetry`, `silentDeviceCheck`, `stats`.
  Your existing app settings are not touched.

After a zip deployment the code editor in the portal can be read-only. That is normal: from now on you change code in
Git (or in Cloud Shell) and run `03` again (see `docs/DEFENSE.md`, section 6).

---

## 4. Logic App 1: edit `hot-temp-alert` (out-of-range email)

1. Portal > **Logic apps** > `hot-temp-alert` > Overview. If the toolbar says **Enable**, click it. The lab told you to
   disable the app at the end, and a disabled Logic App sends nothing.
2. **Development Tools > Logic app designer**, then the **Code** tab.
3. Find the action `"Send_an_email_(V2)"`. Replace its `"Subject"` and `"Body"` lines with the two lines from
   [`alerts/README.md`](../alerts/README.md), section A. Keep the comma at the end of each line.
   Check that `"To"` is your own address.
4. Back on the **Workflow** tab, open the email action: Subject and Body show purple `fx` tokens. Click **Publish**.

The subject now is `[S25] Cleanroom ALERT: <temperature> C, <humidity> %`, as the card says. The trigger and the
expressions are the same as in the lab, so nothing else changes.

(If you prefer to leave the lab Logic App alone, build a new one with the steps of the Event Grid lab and these texts, and
put its name into `ALERT_LOGICAPP`.)

---

## 5. Logic App 2: create `s25-silent-alert` (silent-device email)

1. Portal > **Logic apps** > **+ Create** > **Consumption: Multi-tenant** > Select.
2. Basics: your subscription; your resource group; name **`s25-silent-alert`**; region **Korea Central**;
   Enable log analytics **No**; Workflow type **Stateful**. Review + create > Create > Go to resource.
3. **Development Tools > Logic app designer** > **Add trigger** > search `request` > **When an HTTP request is received**
   (Request, built-in).
4. Click **Use sample payload to generate schema**, paste the content of
   [`alerts/sample-events/silent-payload.json`](../alerts/sample-events/silent-payload.json), click Done.
5. **+** under the trigger > **Add an action** > **Send an email (V2)**. Use the same connector as in the first Logic
   App (Outlook.com for a personal Microsoft account, Office 365 Outlook for a school account). Pick the existing
   connection, or click Sign in again.
6. Fill **To** with your address, **Subject** `x`, **Body** `x`.
7. **Code** tab: replace the `"Subject"` and `"Body"` lines of `"Send_an_email_(V2)"` with the two lines from
   [`alerts/README.md`](../alerts/README.md), section B (keep the commas). Back on **Workflow**, check the `fx` tokens,
   then **Publish**.

Do not copy the trigger URL anywhere. It contains a signature (a secret); script `05` reads it from Azure.

---

## 6. Connect the alerts

```
bash infra/04-event-grid-alert.sh     # Event Grid subscription: temperature outside 20 to 24
bash infra/05-silent-alert-url.sh     # tells silentDeviceCheck where the silent Logic App is
```

* `04` creates the subscription `s25-out-of-range` on your system topic: event type `Microsoft.Devices.DeviceTelemetry`
  and the advanced filter `data.body.temperature NumberNotInRange 20,24`. At the end it prints what Azure stored.
  Check that it shows one filter with key `data.body.temperature`, operator `NumberNotInRange` and the values 20 and 24.
* It then offers to delete the lab subscription `hot-temp-to-logicapp` (temperature > 30). Answer **y**. If you keep it,
  every reading above 30 °C is delivered twice and sends two emails.
* `05` stores the silent Logic App's URL in the Function App setting `SilentAlertUrl` (never printed) and restarts the app.

If `04` fails with a validation error, the Logic App was not published yet. Publish it and run `04` again. If the CLI
still refuses, create the subscription in the portal like the lab (IoT Hub > Events > + Event Subscription): name
`s25-out-of-range`, Event Grid Schema, event type **Device Telemetry** only, endpoint type Web Hook with the Logic App
URL; then Filters > Advanced filters: key `data.body.temperature`, operator **Number is not in range**, values 20 and 24.

The range ends are inclusive: exactly 20.0 and exactly 24.0 are "in range" and send **no** email.

---

## 7. Tag the resources

```
bash infra/06-tag-resources.sh
```

Adds `course = cloud-final` and `scenario = S25` to the resource group and every resource in it (existing tags stay).
A few resource types do not accept tags; the script says which it skipped. It ends with a table you can screenshot.
Run it again after you create anything new.

---

## 8. Wokwi: the device

Follow [`device/README.md`](../device/README.md). Short version: set `DEVICE_ID` to `s25-2026512858`, paste the device
key into `DEVICE_KEY` (Wokwi only), change the interval to 20 seconds, add `"scenario":"S25"` to the JSON. Start the
simulation. The Serial Monitor shows `connected!` and a `[SENT]` line every 20 seconds.

Get the key with `SHOW_KEY=1 bash infra/02-register-device.sh`. Do not paste it anywhere else.

---

## 9. Dashboard

In Cloud Shell, print the host key (it works for `/api/readings` **and** `/api/stats`):

```
source infra/env.sh
az functionapp keys list -g "$RG" -n "$FUNCAPP" --query functionKeys.default -o tsv
```

On your computer, in the `dashboard` folder:

```
cp config.sample.js config.js
```

Edit `config.js`: `FUNCTION_APP_URL` is `https://<your-app>.azurewebsites.net` (Function App > Overview > Default domain,
no `/api` at the end) and `API_KEY` is the key you just printed. Do not use the `_master` key. `config.js` is ignored by Git.

Open `dashboard.html` with Live Server (like Lab B) or just double-click it. As a desktop window (like the lab):

```
npm install
npm start
```

You should see: status **live** (green), up to 20 history rows, the three cards updating every 20 seconds, the three
counters growing, and the "Last 24 hours" panel filled in. The counters count live readings since the page was opened;
reloading the page sets them back to 0, by design.

---

## 10. Test checklist

Tick each line. Keep out-of-range tests short: **every** out-of-range reading sends an email, and the device sends one
every 20 seconds.

1. **Unit tests** (computer): `npm test` passes.
2. **Card vectors** (Cloud Shell): `bash infra/07-send-test-vectors.sh` ends with `ALL PASS`. It sends 22 °C / 40 % and
   23 °C / 60 % from the card plus three more, all inside 20 to 24 °C (no email), and compares `dewPoint` and `status`.
3. **Cosmos DB**: Data Explorer > `iotdb` > `telemetry` > Items. The newest items have `deviceId` `s25-2026512858`,
   `scenario` `S25`, `dewPoint` and `status`.
4. **No email at the default values**: leave the DHT22 at its default (24 °C, 40 %) for two or three readings. The Logic App
   `hot-temp-alert` > Run history shows no new run, because 24.0 is inside the range.
5. **Out-of-range email**: `EMAIL=1 bash infra/07-send-test-vectors.sh` sends 25.5 °C and 19.5 °C in addition. Two emails
   arrive within about 30 seconds, for example `[S25] Cleanroom ALERT: 25.5 C, 45 %`, and the others produce none.
   Or, in Wokwi, drag the temperature slider above 24 (or below 20) and watch the email arrive; put it back at once.
6. **Live dashboard**: with Wokwi running, change the sliders; the cards, table and counters follow within one interval.
7. **Statistics**: the "Last 24 hours" panel shows numbers. Open `https://<your-app>.azurewebsites.net/api/stats?code=<KEY>`
   (use the key from step 9) to see the JSON.
8. **Silent-device email**:
   1. Stop the Wokwi simulation (and send nothing else).
   2. Shorten the limit for the test: `az functionapp config appsettings set -g "$RG" -n "$FUNCAPP" --settings SILENT_AFTER_SECONDS=90 -o none`
   3. Within about 3 minutes you get `[S25] Cleanroom ALERT: no telemetry from s25-2026512858 for ... min`. You get one email per
      silence, not one per minute.
   4. Restore the card value: `az functionapp config appsettings set -g "$RG" -n "$FUNCAPP" --settings SILENT_AFTER_SECONDS=300 -o none`
      (changing a setting restarts the app, which makes it forget that it already alerted; if the device is still silent,
      one more email may follow. That is harmless.)
   5. Start Wokwi again.
9. **Tags**: Portal > Resource groups > your group > Tags, or the table printed by `06`.

For the **live logs**: Function App > the function > Code + Test > Logs. `processTelemetry` writes lines like
`s25-2026512858: 22 C, 40 %  ->  dewPoint 7.77 C, IN SPEC`; `silentDeviceCheck` writes
`silent-check: device is reporting (newest reading is 12 s old)` every minute.

---

## 11. Troubleshooting

| Problem | Likely cause and fix |
|---|---|
| Dashboard says "not configured" | `dashboard/config.js` is missing or still has the placeholders (step 9) |
| `history failed: readings: HTTP 401` | wrong or missing key in `config.js`; use the `default` host key |
| `HTTP 404` on readings or stats | functions not deployed (step 3), or `FUNCTION_APP_URL` has a typo or ends with `/api` |
| CORS error in the browser console | Function App > API > CORS must contain `*`, credentials off (Lab B, step 1) |
| Status stays "connecting" or "disconnected" | `AzureSignalRConnectionString` missing; or the Free SignalR limit of 20 connections is used up (close old dashboard tabs) |
| `[SENT]` lines but nothing in Cosmos DB | Function App > `processTelemetry` > Logs. Check `IoTHubConnection`, `IoTHubEventHubName`, consumer group `functions`, and `az iot hub monitor-events --hub-name <HUB> --device-id s25-2026512858` |
| Items in Cosmos DB without `dewPoint` | the lab version of `processTelemetry` still runs: run `bash infra/03-deploy-functions.sh` again and check that five functions are listed |
| Log line `Skipped message ... unusable values` | the message had no usable numbers, or humidity 0 or above 100 (the dew point is undefined there); not stored |
| Dashboard table is empty at start | no reading of `s25-2026512858` is stored yet (the history only shows this device, not the old lab device); start Wokwi and the rows appear live |
| No email for readings outside 20 to 24 | Logic App disabled or not published; or the filter does not match: the topic must end with `$.ct=application%2Fjson&$.ce=utf-8` and `temperature` must be a number. In the portal, IoT Hub > Events: "Matched Events" up but "Delivered Events" not means the URL is wrong |
| Two emails for one reading | the lab subscription `hot-temp-to-logicapp` still exists (readings above 30 °C), delete it |
| An email for exactly 24.0 or 20.0 | the filter is not `NumberNotInRange 20,24`; look at it in IoT Hub > Events > the subscription > Filters |
| Silent email never comes | `SilentAlertUrl` not set (run `05`); Logic App 2 not published; the function does not exist (step 3); no reading stored yet (Cosmos DB empty) |
| Silent email comes again and again | the app restarts often, or the device speaks and stops again; one email per silence is the rule |
| `az` says "not logged in" or "not found" | `az login`; check `infra/env.sh` names against `01-discover.sh` |
| `04` says the system topic is missing | put the right name from `01-discover.sh` into `SYSTEM_TOPIC` |

---

## 12. Before you submit, and until the grading is done

* [ ] Check that the extension in `docs/EXTENSION.md` is one the **Final Project Brief** allows. If your brief lists
  specific extensions, make sure yours is on that list (you can swap it; it is self-contained).
* [ ] `npm test` passes; on github.com the repository has **no** `config.js`, `env.sh` or licence file; `README.md`
  shows the diagram.
* [ ] The repository is **Public**.
* [ ] Email the repository URL to **phamtrunghieu@ks.ac.kr** before **Sunday 13 December 2026, 23:59 KST**, for example:
  subject `Cloud final project, S25, 2026512858, GitHub URL`; body: your name, student ID, scenario S25, the URL.
* [ ] **Keep your Azure resources running until the defense is graded.** Do not stop the Function App, do not delete anything,
  and keep both Logic Apps **enabled**.
* [ ] For the defense start Wokwi about five minutes before, open the dashboard, and read `docs/DEFENSE.md`.
  You must be able to explain and change every part of your system.

**Limits to remember**

* Free IoT Hub: 8,000 messages per day. One message every 20 s is 4,320 per day. Do not run two devices at once and do
  not shorten the interval below 11 seconds.
* Free SignalR: 20 connections and 20,000 messages per day. Every open dashboard receives every reading, so do not leave
  many dashboard tabs open for days.
* Wokwi stops when its browser tab closes. Then no data arrives, and after 5 minutes the silent email is sent. That is the
  alert working.
* Keys and signed URLs are secrets: never in Git, a screenshot, a chat or an email. Do not use the `_master` key anywhere.
