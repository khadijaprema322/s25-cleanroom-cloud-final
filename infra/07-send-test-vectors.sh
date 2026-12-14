#!/usr/bin/env bash
# Sends test readings to IoT Hub AS the device s25-2026512858 (no Wokwi needed), waits until they appear in
# Cosmos DB (through the /api/readings endpoint) and checks dewPoint and status against the expected values.
#
#   bash infra/07-send-test-vectors.sh            the two card vectors + 3 more that send NO email
#   EMAIL=1 bash infra/07-send-test-vectors.sh    also sends 2 readings OUTSIDE 20-24 C  -> you get 2 emails
source "$(dirname "$0")/lib.sh"
need RG HUB FUNCAPP DEVICE_ID
need_login
ensure_iot_extension

# temperature humidity expectedDewPoint expectedStatus expectedEmail note
VECTORS=(
  "22 40 7.77 'IN SPEC' no 'card vector 1'"
  "23 60 14.81 'OUT OF SPEC' no 'card vector 2'"
  "24 40 9.56 'IN SPEC' no 'upper limit 24.0 is still in range'"
  "20 50 9.26 'IN SPEC' no 'lower limit 20.0 is still in range'"
  "21 25 0.20 'LOW' no 'LOW band'"
)
if [ "${EMAIL:-0}" = "1" ]; then
  VECTORS+=(
    "25.5 45 12.69 'OUT OF SPEC' YES 'above 24'"
    "19.5 50 8.80 'IN SPEC' YES 'below 20'"
  )
fi

START_EPOCH="$(date -u +%s)"
SENT_FILE="$(mktemp)"

for v in "${VECTORS[@]}"; do
  eval "set -- $v"
  t="$1"; h="$2"; note="$6"
  printf 'sending %5s C  %4s %%   email expected: %-3s  (%s)\n' "$t" "$h" "$5" "$note"
  az iot device send-d2c-message -n "$HUB" -d "$DEVICE_ID" \
     --props '$.ct=application/json;$.ce=utf-8' \
     --data "{\"deviceId\":\"$DEVICE_ID\",\"scenario\":\"S25\",\"temperature\":$t,\"humidity\":$h,\"msgCount\":0,\"timestamp\":$(date +%s)}" -o none
  echo "$t $h $3 $4" >> "$SENT_FILE"
  sleep 2
done

HOST="$(az functionapp show -g "$RG" -n "$FUNCAPP" --query defaultHostName -o tsv)"
KEY="$(az functionapp keys list -g "$RG" -n "$FUNCAPP" --query functionKeys.default -o tsv)"
export API_BASE="${API_BASE:-https://$HOST}" KEY START_EPOCH SENT_FILE

echo
echo "Waiting for the readings to appear in Cosmos DB (up to 90 s) ..."
set +e
python3 "$INFRA_DIR/check_vectors.py"
rc=$?

echo
if [ "${EMAIL:-0}" = "1" ]; then
  echo "Emails: you should receive 2 mails 'Cleanroom ALERT' (25.5 C and 19.5 C) within about 30 s, and NONE for the others."
else
  echo "Emails: none expected for these readings (all are inside 20 to 24 C)."
fi
exit $rc
