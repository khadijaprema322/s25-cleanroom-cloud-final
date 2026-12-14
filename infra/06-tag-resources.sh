#!/usr/bin/env bash
# Card S25 resource tags: course = cloud-final, scenario = S25.
# Adds (merges) the two tags on the resource group and on every resource in it. Existing tags stay.
#   bash infra/06-tag-resources.sh
source "$(dirname "$0")/lib.sh"
need RG TAG_COURSE TAG_SCENARIO
need_login

rg_id="$(az group show -n "$RG" --query id -o tsv)"
az tag update --resource-id "$rg_id" --operation Merge --tags "course=$TAG_COURSE" "scenario=$TAG_SCENARIO" -o none
echo "tagged  resource group $RG"

ok=0; skipped=0
while IFS= read -r id; do
  [ -z "$id" ] && continue
  if az tag update --resource-id "$id" --operation Merge --tags "course=$TAG_COURSE" "scenario=$TAG_SCENARIO" -o none 2>/dev/null; then
    echo "tagged  ${id##*/}"; ok=$((ok + 1))
  else
    echo "skipped ${id##*/} (this resource type does not accept tags)"; skipped=$((skipped + 1))
  fi
done < <(az resource list -g "$RG" --query "[].id" -o tsv)

echo
echo "Done: $ok tagged, $skipped skipped. Check:"
az resource list -g "$RG" --query "[].{name:name, course:tags.course, scenario:tags.scenario}" -o table
