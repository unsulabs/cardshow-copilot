#!/bin/sh
# Put CardShow Copilot assistants behind NVIDIA OpenShell, in one command.
#
#   sh openshell/setup.sh onboard  [--data-dir DIR]                OpenClaw profile to set up a new shop by chat (no shop needed)
#   sh openshell/setup.sh up       [--demo] [--data-dir DIR] [--app-port 4174] [--agent-port 4175]
#   sh openshell/setup.sh verify   [same flags] [--out FILE]      live allowed/denied proof inside both sandboxes
#   sh openshell/setup.sh employee --staff ID [--data-dir DIR]    OpenClaw setup for one employee's register assistant
#   sh openshell/setup.sh status
#   sh openshell/setup.sh down                                     delete the two sandboxes
#
# Needs: a running shop (npm run demo, or apply-business-profile.mjs --launch), Docker, the openshell CLI with a
# running gateway (openshell status → Connected), and Node 26. Assistant tokens are minted straight into
# OpenShell's provider store (a real shop keeps none on disk; PINs are chosen in the shop app); the sandboxes only see placeholders.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/.." && pwd)
cmd="${1:-help}"; [ $# -gt 0 ] && shift
DEMO=""; DATA=""; APP_PORT=4174; AGENT_PORT=4175; STAFF=""; OUT=""
while [ $# -gt 0 ]; do
  case "$1" in
    --demo) DEMO="--demo" ;;
    --data-dir) DATA="$2"; shift ;;
    --app-port) APP_PORT="$2"; shift ;;
    --agent-port) AGENT_PORT="$2"; shift ;;
    --staff) STAFF="$2"; shift ;;
    --out) OUT="$2"; shift ;;
    *) echo "unknown option: $1"; exit 2 ;;
  esac
  shift
done
if [ -n "${CARDSHOW_REHEARSAL:-}" ]; then
  test -n "$DEMO" && test -n "$DATA" && test -n "${SHOP_DEMO_PRESET:-}" || exit 2
  case "$APP_PORT:$AGENT_PORT" in 417[45]:*|*:417[45]) exit 2 ;; esac
fi
if [ -z "$DATA" ]; then
  : "${CARDSHOW_HOME:?Specify --data-dir on the external volume}"
  if [ -n "$DEMO" ]; then DATA="$CARDSHOW_HOME/data/demo/unified"; else DATA="$CARDSHOW_HOME/data/live"; fi
fi
OS="${OPENSHELL_BIN:-openshell}"
NODE="${NODE_BIN:-node}"
IMAGE="shopkeepers-copilot-sandbox:latest"
OPENCLAW="${OPENCLAW_BIN:-openclaw}"
helper() { "$NODE" "$repo/scripts/openshell.mjs" "$@" --data-dir "$DATA" $DEMO --agent-port "$AGENT_PORT" --app-port "$APP_PORT" --openshell "$OS"; }
say() { printf '%s\n' "$*"; }

preflight() {
  command -v "$OS" >/dev/null 2>&1 || { say "✖ openshell CLI not found. Install it: https://docs.nvidia.com/openshell/latest/about/installation"; exit 1; }
  command -v docker >/dev/null 2>&1 || { say "✖ docker not found (OpenShell's local driver uses it)."; exit 1; }
  "$NODE" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 26 ? 0 : 1)' || { say "✖ Node 26+ needed."; exit 1; }
  "$OS" status 2>&1 | grep -q 'Connected' || { say "✖ No OpenShell gateway connected. Start one (openshell gateway start, or see the OpenShell docs) and retry."; exit 1; }
  curl -fsS -m 5 "http://127.0.0.1:$AGENT_PORT/api/agent/health" >/dev/null 2>&1 || { say "✖ The shop's agent door is not answering on 127.0.0.1:$AGENT_PORT. Start the shop first (npm run demo, or apply-business-profile.mjs --launch --detach)."; exit 1; }
}

make_sandbox() { # role policy provider
  name="shop-$1"
  "$OS" sandbox delete "$name" >/dev/null 2>&1 || true
  "$OS" sandbox create --name "$name" --from "$IMAGE" --policy "$2" --provider "$3" --no-auto-providers \
    --env SHOP_ROLE="$1" --env SHOP_URL="http://host.openshell.internal:$AGENT_PORT" \
    --env SHOP_DEMO_PRESET="${SHOP_DEMO_PRESET:-}" \
    --label app=shopkeepers-copilot --label role="$1" --no-tty --detach -- sleep infinity >/dev/null
  i=0; until "$OS" sandbox list 2>/dev/null | grep -E "^$name +" | grep -q Ready; do i=$((i+1)); [ $i -gt 60 ] && { say "✖ $name did not become ready"; exit 1; }; sleep 1; done
  me=$("$OS" sandbox exec --name "$name" --no-tty -- cardctl get me 2>&1 | tail -1)
  say "  ✓ $name ready · acts as: $me"
}

install_openclaw_plugin() { # state-dir: give that OpenClaw profile the OpenShell sandbox backend (idempotent)
  command -v "$OPENCLAW" >/dev/null 2>&1 || { say "  · openclaw CLI not found: install OpenClaw, then: OPENCLAW_STATE_DIR=$1 OPENCLAW_CONFIG_PATH=$1/openclaw.json openclaw plugins install npm:@openclaw/openshell-sandbox"; return 0; }
  if OPENCLAW_STATE_DIR="$1" OPENCLAW_CONFIG_PATH="$1/openclaw.json" "$OPENCLAW" config validate 2>&1 | grep -q 'plugin not installed: openshell'; then
    OPENCLAW_STATE_DIR="$1" OPENCLAW_CONFIG_PATH="$1/openclaw.json" "$OPENCLAW" plugins install npm:@openclaw/openshell-sandbox >/dev/null 2>&1 \
      && say "  ✓ OpenClaw OpenShell plugin installed for $(basename "$1")" || say "  ✖ could not install the OpenShell plugin for $(basename "$1") (run: openclaw plugins install npm:@openclaw/openshell-sandbox)"
  else say "  ✓ OpenClaw profile $(basename "$1") ready"; fi
}

case "$cmd" in
  onboard)
    "$NODE" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 26 ? 0 : 1)' || { say "✖ Node 26+ needed."; exit 1; }
    mkdir -p "$DATA"
    helper render-setup > "$DATA/openclaw-setup.json"
    state="$(helper where)/openclaw/shopkeeper-setup"
    say "OpenClaw profile for setting up your shop (agent shop-setup, skill onboard-booth): $state/openclaw.json"
    [ -n "${OPENCODE_API_KEY:-}" ] || say "  · Set OPENCODE_API_KEY (OpenCode Go) or re-run with SHOP_MODEL=<provider/model> for another provider."
    say "Start the interview:"
    say "  export OPENCLAW_STATE_DIR=$state OPENCLAW_CONFIG_PATH=$state/openclaw.json"
    say "  openclaw agent --local --agent shop-setup --session-id setup -m 'I want to run this in my shop'"
    say "  (keep answering with the same --session-id, or use: openclaw tui)"
    say "Or watch and chat in OpenClaw's Control UI in the browser (http://127.0.0.1:18789/):"
    say "  openclaw gateway run      # terminal 1, with the two exports above; keep it open"
    say "  openclaw dashboard        # terminal 2, same exports: opens the Control UI with a one-time pairing link"
    ;;
  up)
    preflight
    say "1/5 Building the assistant sandbox image ($IMAGE)…"
    docker build -q -f "$repo/openshell/Dockerfile" -t "$IMAGE" "$repo" >/dev/null
    say "2/5 Registering the token profile with OpenShell…"
    if "$OS" profile describe shopkeeper-assistant >/dev/null 2>&1; then "$OS" profile update --file "$repo/openshell/shopkeeper-assistant.profile.yaml" >/dev/null 2>&1 || true
    else "$OS" profile import --file "$repo/openshell/shopkeeper-assistant.profile.yaml" >/dev/null; fi
    say "3/5 Rendering policies and OpenClaw configs for this shop…"
    helper render > "$DATA/openshell-render.json"
    say "4/5 Storing assistant tokens as OpenShell providers (values never printed)…"
    helper providers | grep -E '"(provider|role|staff|action)"' | paste - - - - | sed 's/[",]//g; s/  */ /g; s/^/   /'
    say "5/5 Creating the sandboxes…"
    OPS=$(helper where)
    make_sandbox cashier "$OPS/openshell/helper-policy.yaml" shop-cashier-token
    make_sandbox owner "$OPS/openshell/owner-policy.yaml" shop-owner-token
    install_openclaw_plugin "$OPS/openclaw/shopkeeper-owner"
    install_openclaw_plugin "$OPS/openclaw/shopkeeper-cashier"
    say ""
    say "Done. Try it:"
    say "  openshell sandbox exec --name shop-cashier -- cardctl get catalog"
    say "  openshell sandbox exec --name shop-owner -- cardctl get analytics/leaks"
    say "  sh openshell/setup.sh verify$( [ -n "$DEMO" ] && printf ' --demo')        # live allowed/denied proof"
    say "OpenClaw configs (owner + cashier, private, outside the repo): $OPS/openclaw/*/openclaw.json"
    say "Chat with the owner's copilot (needs OPENCODE_API_KEY or your own model, see README → OpenClaw + OpenShell):"
    say "  OPENCLAW_STATE_DIR=$OPS/openclaw/shopkeeper-owner OPENCLAW_CONFIG_PATH=$OPS/openclaw/shopkeeper-owner/openclaw.json openclaw agent --local --agent shop-owner -m 'Good morning, how did we do yesterday?'"
    say "Or in the browser (OpenClaw Control UI): with the same two variables, run 'openclaw gateway run' (keep it open), then 'openclaw dashboard'."
    say "  Owner profile → http://127.0.0.1:18790/ · cashier profile (shopkeeper-cashier) → http://127.0.0.1:18791/"
    ;;
  verify)
    preflight
    [ -n "$OUT" ] || OUT="$DATA/openshell/live-proof.txt"
    helper verify --out "$OUT"
    say "Transcript saved to $OUT"
    ;;
  employee)
    [ -n "$STAFF" ] || { say "usage: sh openshell/setup.sh employee --staff <cashier-id> [--data-dir DIR]"; exit 2; }
    preflight
    "$OS" profile describe shopkeeper-assistant >/dev/null 2>&1 || "$OS" profile import --file "$repo/openshell/shopkeeper-assistant.profile.yaml" >/dev/null
    helper render --staff "$STAFF" > "$DATA/openshell-render-$STAFF.json"
    helper providers --staff "$STAFF" >/dev/null
    state=$(sed -n 's/.*"stateDir": "\(.*shopkeeper-cashier-[^"]*\)".*/\1/p' "$DATA/openshell-render-$STAFF.json" | head -1)
    say "Register assistant for $STAFF is ready to plug into OpenClaw:"
    install_openclaw_plugin "$state"
    say "  policy:   $(helper where)/openshell/cashier-$STAFF-policy.yaml   (provider shop-cashier-$STAFF-token)"
    say "  config:   $state/openclaw.json"
    say ""
    say "On this computer, as the employee's OpenClaw:"
    say "  export OPENCLAW_STATE_DIR=$state OPENCLAW_CONFIG_PATH=$state/openclaw.json"
    say "  export OPENCODE_API_KEY=...                                    # or set SHOP_MODEL before setup.sh for another provider"
    say "  openclaw agent --local --agent shop-cashier -m 'I am starting my shift'   # or: openclaw tui"
    say "The cashier sandbox ($STAFF) only reaches the cashier routes; OpenShell blocks everything else."
    ;;
  status)
    "$OS" status 2>&1 | grep -E 'Status|Version' || true
    "$OS" sandbox list 2>&1 | grep -E 'NAME|shop-' || true
    "$OS" provider list 2>&1 | grep -E 'NAME|shop-' || true
    ;;
  down)
    for n in shop-cashier shop-owner; do "$OS" sandbox delete "$n" >/dev/null 2>&1 && say "deleted $n" || true; done
    ;;
  *) sed -n '2,9p' "$0" | sed 's/^# \{0,1\}//' ;;
esac
