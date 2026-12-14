# infra/env.sample.sh
# shellcheck shell=bash
# Copy to infra/env.sh (git-ignored) and fill in YOUR resource names.  No secrets belong in this file.
#   cp infra/env.sample.sh infra/env.sh && nano infra/env.sh
# Not sure about a name?  Run:  RG=<your-resource-group> bash infra/01-discover.sh

export RG="<your-resource-group>"
export HUB="<your-iot-hub-name>"              # the NAME only, e.g. kim-iot-hub (not the .azure-devices.net hostname)
export FUNCAPP="<your-function-app-name>"     # e.g. Dht22Func
export ALERT_LOGICAPP="hot-temp-alert"        # Logic App from the Event Grid lab (edited for S25), or a new s25-cleanroom-alert
export SILENT_LOGICAPP="s25-silent-alert"     # new Logic App that emails the silent-device alert
export SYSTEM_TOPIC="iothub-events"           # Event Grid system topic of the hub (hub > Events)
export OLD_EVENT_SUB="hot-temp-to-logicapp"   # event subscription from the lab (temperature > 30); script 04 offers to delete it

# ---- fixed by scenario card S25 (do not change) ------------------------------------------------
export DEVICE_ID="s25-2026512858"
export SCENARIO="S25"
export TAG_COURSE="cloud-final"
export TAG_SCENARIO="S25"
export EVENT_SUB="s25-out-of-range"
