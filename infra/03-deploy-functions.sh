#!/usr/bin/env bash
# Deploys everything in functions/ to your existing Function App (zip deploy).
# It replaces processTelemetry, getReadings and negotiate with the S25 versions and adds
# silentDeviceCheck and stats. App settings from the labs (IoTHubConnection, CosmosDbConnection,
# AzureSignalRConnectionString, ...) are NOT touched.
#   bash infra/03-deploy-functions.sh
source "$(dirname "$0")/lib.sh"
need RG FUNCAPP
need_login

ZIP="$(mktemp -d)/s25-functions.zip"
( cd "$REPO_DIR/functions" && zip -qr "$ZIP" . -x "local.settings*.json" -x "node_modules/*" )
echo "Packaged functions/ ($(du -h "$ZIP" | cut -f1))."

az functionapp deployment source config-zip -g "$RG" -n "$FUNCAPP" --src "$ZIP" --only-show-errors -o none
echo "Deployed to $FUNCAPP."

# threshold of the silent-device alert (card: 5 minutes = 300 s). -o none: never print the settings list.
az functionapp config appsettings set -g "$RG" -n "$FUNCAPP" --settings SILENT_AFTER_SECONDS=300 -o none
az functionapp restart -g "$RG" -n "$FUNCAPP"

echo
echo "Functions in $FUNCAPP (expect 5: getReadings, negotiate, processTelemetry, silentDeviceCheck, stats):"
az functionapp function list -g "$RG" -n "$FUNCAPP" --query "[].name" -o tsv | sed 's#.*/#  - #'

echo
echo "App settings that must exist (names only, values hidden):"
az functionapp config appsettings list -g "$RG" -n "$FUNCAPP" --query "[].name" -o tsv | sort | grep -E '^(IoTHubConnection|IoTHubEventHubName|CosmosDbConnection|AzureSignalRConnectionString|SilentAlertUrl|SILENT_AFTER_SECONDS)$' | sed 's/^/  ok  /' || true
echo "(SilentAlertUrl appears after you run infra/05-silent-alert-url.sh)"
