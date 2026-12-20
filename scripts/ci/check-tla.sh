#!/usr/bin/env bash
set -euo pipefail

models=(packages/*/tests/tla/*.tla.ts)
report=$(mktemp)
trap 'rm -f "$report"' EXIT

node_modules/.bin/tla "${models[@]}" -strictThrows -noTE 2>&1 | tee "$report"
if grep -Eq "tla-ts (calls no |can't check any export|checks [0-9]+ of the )" "$report" ||
  [[ $(grep -Fc 'Model checking completed. No error has been found.' "$report") != "${#models[@]}" ]]; then
  echo "TLA-ts did not fully check every model." >&2
  exit 1
fi
