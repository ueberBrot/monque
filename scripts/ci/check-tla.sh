#!/usr/bin/env bash
set -euo pipefail

models=(spec/tla/*.tla.ts)
if [[ ${1:-} == --nightly ]]; then
  models+=(spec/tla/nightly/*.tla.ts)
fi

report=$(mktemp)
trap 'rm -f "$report"' EXIT
for model in "${models[@]}"; do
  node_modules/.bin/tla "$model" -noTE 2>&1 | tee "$report"
  if grep -Eq "tla-ts (calls no |can't check any export|checks [0-9]+ of the )" "$report" ||
    ! grep -Fq 'Model checking completed. No error has been found.' "$report"; then
    echo "Incomplete TLA-ts check for $model" >&2
    exit 1
  fi
done
