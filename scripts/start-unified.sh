#!/bin/sh
set -eu
: "${CARDSHOW_HOME:?Mount the external CardShow volume first}"
export HOME_ORIG="${HOME_ORIG:-$HOME}"
export TMPDIR="$CARDSHOW_HOME/tmp" npm_config_cache="$CARDSHOW_HOME/cache/npm"
if [ -n "${CARDSHOW_REHEARSAL:-}" ]; then
  cd "$CARDSHOW_HOME/app/cardshow-copilot"
  exec node server/index.mjs --demo --data-dir "${RUN:?}/demo-data" --preset "${SHOP_DEMO_PRESET:?}" --port "${SHOP_PORT:?}" --agent-port "${SHOP_AGENT_PORT:?}"
fi
export SHOP_OPENCLAW_HOME="$CARDSHOW_HOME/state/shopkeepers-copilot/demo"
export CARDSHOW_OWNER_STATE_DIR="$SHOP_OPENCLAW_HOME/openclaw/shopkeeper-owner"
data="$CARDSHOW_HOME/data/demo/unified"
test -s "$data/demo/kanto-vault-collectibles.db" || { printf '%s\n' 'Unified demo missing' >&2; exit 1; }
cd "$CARDSHOW_HOME/app/cardshow-copilot"
exec node server/index.mjs --demo --data-dir "$data"
