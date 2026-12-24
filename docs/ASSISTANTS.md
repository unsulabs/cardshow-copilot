# What runs where

| Path | Execution | Requirements |
| --- | --- | --- |
| Local judge | Actual CardShow HTTP, pricing, role checks, sale ledger and deterministic desk reads | Node 26+, loopback |
| Browser demo | Local Kanto booth with original SVG illustrations and role switcher | Node 26+, browser |
| Classic assistant profiles | Separate OpenClaw profiles with role-specific skills and OpenShell sandboxes | Docker, OpenShell, OpenClaw and a configured inference provider |
| Binder relay | One local gateway and a private socket, one active identity per role | A provisioned binder, matching sandbox bindings and the development Mac layout |
| Recorded Juniper demo | OpenClaw AI SDK, DeepSeek V4.1 Flash and a scenario-specific local adapter | Private staging assets and adapter, excluded from the public checkout |

## Inspect without starting services

Read the [owner](../skills/cardshow-owner/SKILL.md) and [helper](../skills/cardshow-helper/SKILL.md) skills. Compare the [owner](../openshell/owner-policy.yaml) and [helper](../openshell/helper-policy.yaml) policies with the routes in [server/http.mjs](../server/http.mjs). The helper is called cashier internally. A credential is bound to one role. Changing a path cannot change that identity. The API rejects cross-role requests and removes private fields. The sandbox adds a separate network policy before traffic reaches the API.

With an installed OpenShell CLI, these checks validate policy syntax offline.

```sh
openshell policy lint openshell/owner-policy.yaml
openshell policy lint openshell/helper-policy.yaml
```

## Optional classic demo integration

Use a dedicated disposable Docker and OpenShell environment. The setup script builds an image, updates a provider profile, may install the sandbox plugin and replaces sandboxes named shop-owner and shop-cashier. Never run it against an existing shared environment. Live verification writes synthetic records and probes denied routes. Model prompts may incur charges. Keep configuration, authentication and generated data outside the checkout.

Start with an empty private demo directory and an isolated OpenShell gateway showing Connected. Both terminals need the same DATA and SHOP_OPENCLAW_HOME values. Keep the API on loopback with a gateway that maps host.openshell.internal to the local machine. The default demo in the README has the API disabled. Stop it before launching this separate instance.

```sh
# Terminal one, from the checkout
export DATA="$HOME/cardshow-disposable-demo"
export SHOP_OPENCLAW_HOME="$DATA/profiles"
mkdir -p "$DATA"
node server/index.mjs --demo --preset kanto-vault-collectibles --data-dir "$DATA"
```

```sh
# Terminal two, only in the disposable environment
export DATA="$HOME/cardshow-disposable-demo"
export SHOP_OPENCLAW_HOME="$DATA/profiles"
openshell status
sh openshell/setup.sh up --demo --data-dir "$DATA"
openshell sandbox exec --name shop-cashier --no-tty -- cardctl get cards
sh openshell/setup.sh verify --demo --data-dir "$DATA"
```

Use the generated per-role state and config locations printed by setup when starting OpenClaw. Configure the selected provider externally and keep credentials out of prompts and version control. The default model selector is opencode-go/deepseek-v4.1-flash. The classic launch sequence is an operator reference, not a turnkey reproduction of the historical trace. The trace used dedicated names, a prebuilt image and a different port. See [the verification method](JUDGING.md).

## Binder relay and desk questions

In the provisioned binder path, [binder-gateway.mjs](../scripts/binder-gateway.mjs) starts a loopback gateway and [binder-relay.mjs](../scripts/binder-relay.mjs) verifies each sandbox identity against the local roster. The relay tries [read-only desk shortcuts](../scripts/desk-reads.mjs) before model routing. These turns are labeled CardShow · local rules. They still need their role-bound tools in a deployed relay. The judge calls the same logic through a loopback API without a gateway.

Try “Find Eclipse” followed by “What did it cost?” as owner, or “Do we have Comet 0?” and “Its price?” as helper. Exact names are case insensitive. A single available copy sets the context. Each follow-up checks current inventory again. Context is scoped by role and actor, expires after two minutes of inactivity and clears on an unrelated turn, ambiguity or missing stock. “How did the show do?” reads the owner's current report. The helper cannot use this shortcut to read costs or profit. These shortcuts never write. Other messages follow the existing relay path, which can contact a model. A binder creation request may create a proposal for human review.

In the video, photo matching opened a local draft for human confirmation. The SDK interpreted constrained text requests. CardShow computed the quote and posted the sale through role-bound tools. The recorded flow does not demonstrate arbitrary order parsing, automatic photo appraisal, a phone connection or a complete native gateway conversation.

## Read a saved offer and review the table

With the owner binder relay, send `Explain T-000001` using an actual recent quote number. This reads trade history and uses the persisted amounts for a current cash-in counter. It cannot accept or settle an offer. `Review my table` reads cards, trade history and show results and presents five values in one response. These deterministic shortcuts run before model routing and refuse helpers. They are illustrated by the [Juniper replay](JUNIPER.md). Provisioning a live relay is optional for those local checks.
