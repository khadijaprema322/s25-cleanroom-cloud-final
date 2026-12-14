#!/usr/bin/env bash
# Creates the Event Grid subscription for the out-of-range alert:
#   event type : Microsoft.Devices.DeviceTelemetry
#   filter     : NumberNotInRange  data.body.temperature  20 to 24     (card S25; range ends are inclusive)
#   endpoint   : the HTTP trigger of the Logic App $ALERT_LOGICAPP
# Run it AFTER the Logic App workflow is published (the URL does not exist before that).
#   bash infra/04-event-grid-alert.sh
source "$(dirname "$0")/lib.sh"
need RG HUB ALERT_LOGICAPP SYSTEM_TOPIC EVENT_SUB
need_login

echo "Reading the trigger URL of Logic App '$ALERT_LOGICAPP' (value is never printed) ..."
URL="$(logic_callback_url "$ALERT_LOGICAPP")"

if ! az eventgrid system-topic show -g "$RG" -n "$SYSTEM_TOPIC" -o none 2>/dev/null; then
  echo "System topic '$SYSTEM_TOPIC' not found in $RG."
  existing="$(az eventgrid system-topic list -g "$RG" --query "[].name" -o tsv)"
  if [ -n "$existing" ]; then
    echo "Existing system topics: $existing"
    echo "Put the right one in SYSTEM_TOPIC in infra/env.sh and run again."
    exit 1
  fi
  echo "None exists, creating '$SYSTEM_TOPIC' for hub $HUB ..."
  hub_id="$(az iot hub show -n "$HUB" --query id -o tsv)"
  hub_loc="$(az iot hub show -n "$HUB" --query location -o tsv)"
  az eventgrid system-topic create -g "$RG" -n "$SYSTEM_TOPIC" -l "$hub_loc" \
     --topic-type microsoft.devices.iothubs --source "$hub_id" -o none
fi

echo "Creating event subscription '$EVENT_SUB' ..."
az eventgrid system-topic event-subscription create \
  --name "$EVENT_SUB" --resource-group "$RG" --system-topic-name "$SYSTEM_TOPIC" \
  --endpoint-type webhook --endpoint "$URL" \
  --included-event-types Microsoft.Devices.DeviceTelemetry \
  --advanced-filter data.body.temperature NumberNotInRange 20,24 \
  --event-delivery-schema eventgridschema -o none

echo
echo "Subscription as Azure stored it (check the filter!):"
az eventgrid system-topic event-subscription show -g "$RG" --system-topic-name "$SYSTEM_TOPIC" -n "$EVENT_SUB" \
  --query "{state:provisioningState, eventTypes:filter.includedEventTypes, advancedFilters:filter.advancedFilters}" -o jsonc

# The lab subscription (temperature > 30) would send a second, old-format email for hot readings.
if [ -n "${OLD_EVENT_SUB:-}" ] && [ "$OLD_EVENT_SUB" != "$EVENT_SUB" ] \
   && az eventgrid system-topic event-subscription show -g "$RG" --system-topic-name "$SYSTEM_TOPIC" -n "$OLD_EVENT_SUB" -o none 2>/dev/null; then
  echo
  echo "Found the lab subscription '$OLD_EVENT_SUB' (temperature > 30)."
  echo "If you keep it, every reading above 30 C is delivered twice (once per subscription) and sends TWO emails."
  read -r -p "Delete '$OLD_EVENT_SUB' now? [y/N] " ans
  if [[ "$ans" =~ ^[Yy]$ ]]; then
    az eventgrid system-topic event-subscription delete -g "$RG" --system-topic-name "$SYSTEM_TOPIC" -n "$OLD_EVENT_SUB" -o none
    echo "Deleted '$OLD_EVENT_SUB'."
  fi
fi

echo
echo "Route check: IoT Hub > Hub settings > Message routing must list RouteToEventGrid (IoT Hub adds it by itself)."
az iot hub route list -n "$HUB" --query "[].{name:name, source:source, enabled:isEnabled}" -o table 2>/dev/null || true
