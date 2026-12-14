#!/usr/bin/env bash
# Shared helpers for the infra scripts. Source it, do not run it.
set -euo pipefail

INFRA_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck disable=SC2034  # used by the scripts that source this file
REPO_DIR="$(cd "$INFRA_DIR/.." && pwd)"

if [ -f "$INFRA_DIR/env.sh" ]; then
  # shellcheck disable=SC1091
  source "$INFRA_DIR/env.sh"
else
  echo "infra/env.sh not found. Run:  cp infra/env.sample.sh infra/env.sh  and fill in your resource names." >&2
  exit 1
fi

# need VAR [VAR...]  -> stop if a variable is empty or still has a <placeholder>
need() {
  local v
  for v in "$@"; do
    if [ -z "${!v:-}" ] || [[ "${!v}" == "<"* ]]; then
      echo "Set $v in infra/env.sh first." >&2
      exit 1
    fi
  done
}

need_login() {
  az account show -o none 2>/dev/null || { echo "Not logged in. Run: az login  (Cloud Shell is already logged in)" >&2; exit 1; }
}

# logic_callback_url <logic-app-name>
# Prints the HTTP trigger URL of a Consumption Logic App. The URL contains a signature = a SECRET.
# Capture it in a variable; never echo it, never commit it.
logic_callback_url() {
  local app="$1" sub trig base
  sub="$(az account show --query id -o tsv)"
  base="https://management.azure.com/subscriptions/$sub/resourceGroups/$RG/providers/Microsoft.Logic/workflows/$app"
  trig="$(az rest --method get --uri "$base/triggers?api-version=2016-06-01" --query "value[0].name" -o tsv)"
  if [ -z "$trig" ]; then
    echo "Logic App '$app' has no trigger yet. Build and PUBLISH the workflow first (see docs/RUNBOOK.md)." >&2
    return 1
  fi
  az rest --method post --uri "$base/triggers/$trig/listCallbackUrl?api-version=2016-06-01" --query value -o tsv
}

ensure_iot_extension() {
  az extension add --name azure-iot --upgrade --only-show-errors >/dev/null 2>&1 || true
}
