# Extension: 24-hour compliance statistics

A cleanroom is judged over time, not by one reading: "how much of the last day was inside the specification?" The
extension answers that with a small API and a panel on the dashboard.

## What it adds

* **`GET /api/stats`**, a new function `functions/stats` (function key required, like `/api/readings`).
* A **"Last 24 hours"** panel on the dashboard that calls it when the page opens and then every 60 seconds.

Example answer (the numbers are only an example):

```json
{
  "deviceId": "s25-2026512858",
  "scenario": "S25",
  "windowHours": 24,
  "total": 4000,
  "byStatus": { "LOW": 40, "IN SPEC": 3800, "OUT OF SPEC": 160 },
  "inSpecPercent": 95,
  "temperature": { "min": 19.5, "avg": 22.41, "max": 25.5 },
  "humidity": { "min": 38, "avg": 44.7, "max": 61 },
  "dewPoint": { "min": 6.1, "avg": 9.2, "max": 14.81 },
  "generatedAt": "2026-12-13T05:10:00.000Z"
}
```

`inSpecPercent` is the share of readings (not of minutes) with status `IN SPEC`; with one reading every 20 seconds the
two are the same. With no readings in the window, `total` is 0, `inSpecPercent` is `null` and the three metrics are `null`.

## How it works

1. The Cosmos DB **input binding** in `functions/stats/function.json` runs one SQL query inside the database:

   ```sql
   SELECT c.status, COUNT(1) AS readings,
          AVG(c.temperature) AS avgTemperature, MIN(c.temperature) AS minTemperature, MAX(c.temperature) AS maxTemperature,
          ... the same for humidity and dewPoint ...
   FROM c
   WHERE c.deviceId = 's25-2026512858' AND c._ts >= GetCurrentTimestamp() / 1000 - 86400
   GROUP BY c.status
   ```

   * `_ts` is the server time in seconds that Cosmos DB stores on every document; `GetCurrentTimestamp()` is in
     milliseconds, so `/ 1000 - 86400` means "now minus 24 hours" in seconds.
   * `GROUP BY c.status` makes the database do the counting: at most three small rows come back instead of about 4,300
     documents. The `WHERE c.deviceId = ...` keeps the query inside one partition, which is the cheap kind of query.
2. `summarize()` in `functions/stats/index.js` combines the rows. The average of all readings is **weighted**: each
   group's average counts as often as the group has readings. Minimum and maximum are the smallest and largest of the groups.
3. The function returns the JSON with `generatedAt` and `Cache-Control: no-store`.
4. `dashboard.html` (`loadStats`) writes the values into the panel with `textContent`. If the call fails, the panel says
   "Statistics not available ..." and the live readings are not affected.

It is a separate function on purpose: if it breaks, ingestion, storage, the live dashboard and both alerts keep working.
Nothing else depends on it. To remove the extension, delete the `functions/stats` folder and the "Last 24 hours" block
in `dashboard.html`.

## Try it

```
source infra/env.sh
KEY="$(az functionapp keys list -g "$RG" -n "$FUNCAPP" --query functionKeys.default -o tsv)"
curl -s "https://<your-app>.azurewebsites.net/api/stats?code=$KEY"
```

(Never paste the key into a file that goes to Git, or into a chat or screenshot.)

* Unit tests: `npm test` runs `tests/stats.test.js` (three status rows combined with weighted averages, an empty
  window gives zeros and nulls, unknown statuses are ignored, the HTTP function answers 200).
* After `bash infra/07-send-test-vectors.sh` the totals go up by the number of test readings sent.

## Limits and improvements

* The query reads every reading of the last 24 hours, about 4,300, on each call. That is fine for one device and one
  dashboard. To lower the cost, refresh less often (the `60000` in `dashboard.html`) or, for many devices, keep hourly
  summary documents (updated by the Cosmos DB change feed) and query those.
* The window is fixed at 24 hours. The number appears in two places that must match: `86400` in `function.json` and
  `WINDOW_HOURS` in `index.js`. `tests/config.test.js` checks both numbers, so a change to only one of them shows up as a
failing test.
* The device id is written into the SQL. For several devices, pass it in the route.
