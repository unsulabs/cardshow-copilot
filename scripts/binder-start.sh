#!/bin/sh
set -eu
umask 077
: "${CARDSHOW_HOME:?}" "${CARDSHOW_COPILOT_PROFILE:?}" "${HOME_ORIG:?}"
export PATH="$CARDSHOW_HOME/tools/openclaw/bin:$CARDSHOW_HOME/state/openshell:$PATH"
export OS="$CARDSHOW_HOME/state/openshell/openshell"
export HOME="$CARDSHOW_COPILOT_PROFILE/assistant"
mkdir -p "$HOME"
export TMPDIR="$CARDSHOW_HOME/tmp" npm_config_cache="$CARDSHOW_HOME/cache/npm"
OPENCODE_API_KEY="$(HOME="$HOME_ORIG" security find-generic-password -a "$USER" -s shopkeepers-opencode -w)"
export OPENCODE_API_KEY
test -n "$OPENCODE_API_KEY" && echo "key set"
export OPENCLAW_NO_RESPAWN=1 OPENCLAW_DISABLE_BONJOUR=1 OPENCLAW_SKIP_STARTUP_MODEL_PREWARM=1 OPENCLAW_DISABLE_GATEWAY_LOCAL_TERMINALS=1
export D="$HOME" ROLE=owner PK="$CARDSHOW_HOME/tools/openclaw/lib/node_modules/openclaw" NEW="$CARDSHOW_HOME/state/openclaw/control9"
export RUN="$CARDSHOW_HOME/evidence/mobile-LbjH8nRx" PACK="$CARDSHOW_HOME/evidence/checkpoint8-20261219/reintento-4/8d-performance"
export BINDER_RUNTIME="$HOME_ORIG/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
export XDG_CONFIG_HOME="$HOME/.config" XDG_STATE_HOME="$HOME/.local/state" XDG_DATA_HOME="$HOME/.local/share" XDG_CACHE_HOME="$HOME/.cache"
exec /opt/homebrew/bin/node scripts/binder-gateway.mjs
