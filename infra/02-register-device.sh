#!/usr/bin/env bash
# Registers the S25 device in IoT Hub (device id s25-2026512858) if it does not exist yet.
#   bash infra/02-register-device.sh              create / check the device
#   SHOW_KEY=1 bash infra/02-register-device.sh   also print the primary key (paste it into Wokwi only)
source "$(dirname "$0")/lib.sh"
need HUB DEVICE_ID
need_login
ensure_iot_extension

if az iot hub device-identity show -n "$HUB" -d "$DEVICE_ID" -o none 2>/dev/null; then
  echo "Device $DEVICE_ID already exists in hub $HUB."
else
  az iot hub device-identity create -n "$HUB" -d "$DEVICE_ID" -o none
  echo "Created device $DEVICE_ID in hub $HUB (symmetric key, auto-generated)."
fi

echo "IoT Hub hostname for the sketch (IOT_HUB_HOST): $(az iot hub show -n "$HUB" --query properties.hostName -o tsv)"

if [ "${SHOW_KEY:-0}" = "1" ]; then
  echo "Primary key for DEVICE_KEY. Treat it like a password: paste it into Wokwi only, never into Git, chat or screenshots:"
  az iot hub device-identity show -n "$HUB" -d "$DEVICE_ID" --query authentication.symmetricKey.primaryKey -o tsv
else
  echo "To print the device key once:  SHOW_KEY=1 bash infra/02-register-device.sh"
fi
