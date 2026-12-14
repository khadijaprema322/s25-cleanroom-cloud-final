#!/usr/bin/env bash
# Creates the Outlook.com API connection and the two Logic Apps (Consumption) with the S25 email texts:
#   hot-temp-alert    HTTP trigger (Event Grid) -> Send an email (V2)   [out-of-range]
#   s25-silent-alert  HTTP trigger (silentDeviceCheck) -> Send an email (V2)   [silent device]
# Afterwards authorize the connection once in the portal: API Connections > outlook > Edit API connection > Authorize > Save.
#   TO=you@example.com bash infra/08-create-logic-apps.sh
source "$(dirname "$0")/lib.sh"
need RG ALERT_LOGICAPP SILENT_LOGICAPP
need_login
: "${TO:?set TO=<email address that receives the alerts>}"
L="$(az group show -n "$RG" --query location -o tsv)"
SUB="$(az account show --query id -o tsv)"
API_ID="/subscriptions/$SUB/providers/Microsoft.Web/locations/$L/managedApis/outlook"
CONN_ID="/subscriptions/$SUB/resourceGroups/$RG/providers/Microsoft.Web/connections/outlook"

az rest --method put --uri "https://management.azure.com$CONN_ID?api-version=2016-06-01" -o none --body "{
  \"location\": \"$L\", \"tags\": {\"course\": \"cloud-final\", \"scenario\": \"S25\"},
  \"properties\": {\"displayName\": \"outlook\", \"api\": {\"id\": \"$API_ID\"}}}"
echo "API connection 'outlook' created (status: $(az resource show --ids "$CONN_ID" --query 'properties.statuses[0].status' -o tsv))."

TMP="$(mktemp -d)"
TO="$TO" L="$L" API_ID="$API_ID" CONN_ID="$CONN_ID" TMP="$TMP" python3 - <<'PY'
import json, os
A = "triggerBody()?[0]?['data']?['body']?"
alert_subject = "[S25] Cleanroom ALERT: @{" + A + "['temperature']} C, @{" + A + "['humidity']} %"
alert_body = ("<p><b>[S25] Cleanroom ALERT</b></p><p>Device: @{" + A + "['deviceId']}<br>Temperature: @{" + A +
    "['temperature']} °C (allowed 20 to 24 °C)<br>Humidity: @{" + A + "['humidity']} %<br>Time (KST): "
    "@{convertTimeZone(triggerBody()?[0]?['eventTime'], 'UTC', 'Korea Standard Time', 'yyyy-MM-dd HH:mm:ss')}</p>")
silent_subject = "[S25] Cleanroom ALERT: no telemetry from @{triggerBody()?['deviceId']} for @{triggerBody()?['minutesSilent']} min"
silent_body = ("<p><b>[S25] Silent device</b></p><p>Device: @{triggerBody()?['deviceId']}<br>Last reading: "
    "@{triggerBody()?['lastReadingKst']} (KST)<br>Silent for: @{triggerBody()?['minutesSilent']} minutes (limit "
    "@{triggerBody()?['thresholdMinutes']} minutes)<br>Last values: @{triggerBody()?['lastTemperature']} C, "
    "@{triggerBody()?['lastHumidity']} %</p><p>Check that the device is running and sending to IoT Hub.</p>")
def workflow(subject, body):
    return {"location": os.environ["L"], "tags": {"course": "cloud-final", "scenario": "S25"},
      "properties": {"state": "Enabled",
        "definition": {
          "$schema": "https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#",
          "contentVersion": "1.0.0.0",
          "parameters": {"$connections": {"defaultValue": {}, "type": "Object"}},
          "triggers": {"When_a_HTTP_request_is_received": {"type": "Request", "kind": "Http", "inputs": {"schema": {}}}},
          "actions": {"Send_an_email_(V2)": {"type": "ApiConnection", "runAfter": {},
            "inputs": {"host": {"connection": {"name": "@parameters('$connections')['outlook']['connectionId']"}},
              "method": "post", "path": "/v2/Mail",
              "body": {"To": os.environ["TO"], "Subject": subject, "Body": body, "Importance": "Normal"}}}},
          "outputs": {}},
        "parameters": {"$connections": {"value": {"outlook": {
          "connectionId": os.environ["CONN_ID"], "connectionName": "outlook", "id": os.environ["API_ID"]}}}}}}
t = os.environ["TMP"]
json.dump(workflow(alert_subject, alert_body), open(t + "/alert.json", "w"), ensure_ascii=False)
json.dump(workflow(silent_subject, silent_body), open(t + "/silent.json", "w"), ensure_ascii=False)
PY

for pair in "$ALERT_LOGICAPP:alert" "$SILENT_LOGICAPP:silent"; do
  name="${pair%%:*}"; file="$TMP/${pair##*:}.json"
  az rest --method put -o none --body "@$file" \
    --uri "https://management.azure.com/subscriptions/$SUB/resourceGroups/$RG/providers/Microsoft.Logic/workflows/$name?api-version=2019-05-01"
  echo "Logic App '$name' created and enabled."
done
rm -rf "$TMP"
echo
echo "NEXT: portal > API Connections > outlook > Edit API connection > Authorize (sign in) > Save."
