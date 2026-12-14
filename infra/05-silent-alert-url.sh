#!/usr/bin/env bash
# Gives the silentDeviceCheck function the address of the Logic App that sends the silent-device email.
# Stores it in the app setting SilentAlertUrl (the URL contains a signature = a secret; it is never printed
# and never goes into Git). Run it AFTER the Logic App $SILENT_LOGICAPP is published.
#   bash infra/05-silent-alert-url.sh
source "$(dirname "$0")/lib.sh"
need RG FUNCAPP SILENT_LOGICAPP
need_login

URL="$(logic_callback_url "$SILENT_LOGICAPP")"
az functionapp config appsettings set -g "$RG" -n "$FUNCAPP" --settings "SilentAlertUrl=$URL" -o none
echo "SilentAlertUrl is set on $FUNCAPP (value hidden). The Function App restarts to load it."
