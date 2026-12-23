#!/bin/sh
# Full OpenShell demo on the fictional shops: start the demo shop if needed, build both sandboxes, run the live proof.
#   sh scripts/openshell-demo.sh [--out FILE]
set -eu
repo=$(cd "$(dirname "$0")/.." && pwd)
NODE="${NODE_BIN:-node}"
if ! curl -fsS -m 3 http://127.0.0.1:4175/api/agent/health >/dev/null 2>&1; then
  mkdir -p "$repo/.shop-data"
  nohup "$NODE" "$repo/server/index.mjs" --demo > "$repo/.shop-data/demo-server.log" 2>&1 &
  echo $! > "$repo/.shop-data/demo-server.pid"
  i=0; until curl -fsS -m 2 http://127.0.0.1:4175/api/agent/health >/dev/null 2>&1; do i=$((i+1)); [ $i -gt 40 ] && { echo "demo shop did not start"; exit 1; }; sleep 0.5; done
  echo "Demo shop started: http://127.0.0.1:4174"
fi
sh "$repo/openshell/setup.sh" up --demo
sh "$repo/openshell/setup.sh" verify --demo "$@"
