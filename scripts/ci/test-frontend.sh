#!/usr/bin/env bash
set -euo pipefail

(cd apps/dashboard-dev && vp exec playwright install --with-deps --only-shell chromium) &
browser_pid=$!

# Only the Effect host needs Chromium.
frontend_status=0
vp run --filter @monque/dashboard --filter @monque/dashboard-effect --filter @monque/dashboard-dev \
	--ignore-depends-on --concurrency-limit 1 test || frontend_status=$?

browser_status=0
wait "$browser_pid" || browser_status=$?
if ((frontend_status != 0 || browser_status != 0)); then
	echo "Frontend tests exited with status $frontend_status; browser installation exited with status $browser_status" >&2
	exit 1
fi

vp run --filter @monque/effect-host --ignore-depends-on test
