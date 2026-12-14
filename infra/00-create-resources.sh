#!/usr/bin/env bash
# Creates the lab pipeline from scratch (when the lab resources do not exist): resource group, IoT Hub (F1) with
# routes, Blob Storage, Cosmos DB (free tier), SignalR (Free, Serverless), Function App (Windows, Node 22) and its
# app settings. Prints no secrets. Writes infra/env.sh with the names.
#   SUFFIX=2858 bash infra/00-create-resources.sh
set -uo pipefail
cd "$(dirname "$0")/.."
L=koreacentral
S="${SUFFIX:-2858}"
RG=s25-cleanroom-rg
HUB=s25-iot-hub-$S
ST=s25store$S
COS=s25-cosmos-$S
SIG=s25-signalr-$S
FUNC=s25-func-$S
TAGS="course=cloud-final scenario=S25"
step() { echo; echo "==== $* ===="; }

step "providers"
for p in Microsoft.Devices Microsoft.DocumentDB Microsoft.Web Microsoft.SignalRService Microsoft.EventGrid Microsoft.Logic Microsoft.Storage; do
  az provider register -n $p -o none
done
for p in Microsoft.Devices Microsoft.DocumentDB Microsoft.Web Microsoft.SignalRService Microsoft.EventGrid Microsoft.Logic Microsoft.Storage; do
  until [ "$(az provider show -n $p --query registrationState -o tsv)" = "Registered" ]; do sleep 10; done
  echo "registered $p"
done
az extension add --name azure-iot --upgrade --only-show-errors >/dev/null 2>&1
az extension add --name logic --upgrade --only-show-errors >/dev/null 2>&1

step "resource group"
az group create -n $RG -l $L --tags $TAGS -o none && echo ok

step "storage"
az storage account create -n $ST -g $RG -l $L --sku Standard_LRS --kind StorageV2 --tags $TAGS -o none && echo ok
STCS="$(az storage account show-connection-string -n $ST -g $RG -o tsv)"
az storage container create -n raw-telemetry --connection-string "$STCS" -o none
az storage container create -n processed --connection-string "$STCS" -o none

step "cosmos db (takes 5-10 min)"
az cosmosdb create -n $COS -g $RG --locations regionName=$L failoverPriority=0 --enable-free-tier true --tags $TAGS -o none \
  || az cosmosdb create -n $COS -g $RG --locations regionName=$L failoverPriority=0 --tags $TAGS -o none
az cosmosdb sql database create -a $COS -g $RG -n iotdb -o none
az cosmosdb sql container create -a $COS -g $RG -d iotdb -n telemetry -p /deviceId --throughput 400 -o none && echo ok

step "iot hub (F1)"
az iot hub create -n $HUB -g $RG -l $L --sku F1 --partition-count 2 --tags $TAGS -o none && echo ok
# New hubs disable shared-key (SAS) login by default; the device and the function connection string need it.
az iot hub update -n $HUB -g $RG --set properties.disableLocalAuth=false properties.disableDeviceSAS=false properties.disableModuleSAS=false -o none
az iot hub consumer-group create --hub-name $HUB -g $RG -n functions -o none
az iot hub message-endpoint create storage-container -n $HUB -g $RG --en archive-storage --container raw-telemetry \
  --connection-string "$STCS" --encoding json --batch-frequency 60 -o none
az iot hub message-route create -n $HUB -g $RG --rn to-archive --en archive-storage --source DeviceMessages --condition true -o none
az iot hub message-route create -n $HUB -g $RG --rn to-events --en events --source DeviceMessages --condition true -o none
az iot hub message-route list -n $HUB -g $RG --query "[].name" -o tsv

step "signalr (Free_F1, Serverless)"
az signalr create -n $SIG -g $RG -l $L --sku Free_F1 --unit-count 1 --service-mode Serverless --tags $TAGS -o none && echo ok

step "function app (Windows, Node 22)"
az functionapp create -n $FUNC -g $RG --storage-account $ST --consumption-plan-location $L --os-type Windows \
  --runtime node --runtime-version 22 --functions-version 4 --tags $TAGS -o none && echo ok
az functionapp config appsettings set -g $RG -n $FUNC -o none --settings \
  "IoTHubConnection=$(az iot hub connection-string show -n $HUB -g $RG --default-eventhub --policy-name service -o tsv)" \
  "IoTHubEventHubName=$(az iot hub show -n $HUB -g $RG --query properties.eventHubEndpoints.events.path -o tsv)" \
  "CosmosDbConnection=$(az cosmosdb keys list -n $COS -g $RG --type connection-strings --query "connectionStrings[0].connectionString" -o tsv)" \
  "AzureSignalRConnectionString=$(az signalr key list -n $SIG -g $RG --query primaryConnectionString -o tsv)"
az functionapp cors add -g $RG -n $FUNC --allowed-origins "*" -o none
az functionapp cors remove -g $RG -n $FUNC --allowed-origins https://portal.azure.com -o none 2>/dev/null
az functionapp cors show -g $RG -n $FUNC -o json

step "env.sh"
cp infra/env.sample.sh infra/env.sh
sed -i "s|^export RG=.*|export RG=\"$RG\"|; s|^export HUB=.*|export HUB=\"$HUB\"|; s|^export FUNCAPP=.*|export FUNCAPP=\"$FUNC\"|" infra/env.sh
grep -E '^export (RG|HUB|FUNCAPP)=' infra/env.sh
echo; echo "DONE. Resources:"; az resource list -g $RG --query "[].{name:name,type:type}" -o table
