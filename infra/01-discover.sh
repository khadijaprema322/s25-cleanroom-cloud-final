#!/usr/bin/env bash
# Lists what already exists so you can fill in infra/env.sh. Prints no secrets.
#   RG=<your-resource-group> bash infra/01-discover.sh
set -euo pipefail

az account show --query "{subscription:name, user:user.name}" -o table

RG="${RG:-}"
if [ -z "$RG" ] || [[ "$RG" == "<"* ]]; then
  echo
  echo "Resource groups in this subscription:"
  az group list --query "[].{name:name, location:location}" -o table
  echo
  echo "Re-run with your group:  RG=<name> bash infra/01-discover.sh"
  exit 0
fi

echo
echo "== Everything in $RG (name, type, region, tags) =="
az resource list -g "$RG" --query "[].{name:name, type:type, region:location, tags:tags}" -o table

echo
echo "== IoT Hubs (use the NAME for HUB) =="
az iot hub list -g "$RG" --query "[].{name:name, sku:sku.name, region:location}" -o table 2>/dev/null || true

echo
echo "== Function Apps (use the NAME for FUNCAPP) =="
az functionapp list -g "$RG" --query "[].{name:name, host:defaultHostName, state:state}" -o table

echo
echo "== Logic Apps =="
az resource list -g "$RG" --resource-type Microsoft.Logic/workflows --query "[].name" -o tsv || true

echo
echo "== Event Grid system topics and their subscriptions =="
for t in $(az eventgrid system-topic list -g "$RG" --query "[].name" -o tsv 2>/dev/null); do
  echo "system topic: $t   (use for SYSTEM_TOPIC)"
  az eventgrid system-topic event-subscription list -g "$RG" --system-topic-name "$t" --query "[].name" -o tsv | sed 's/^/   subscription: /'
done
