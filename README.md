# CardShow Copilot

Keep a personal trading card binder, move selected copies to a sale case, negotiate trades and reconcile a show from one local SQLite store. An owner can review costs and profit. A table helper can find stock and take cash without seeing purchase costs.

[Project page](https://unsulabs.github.io/cardshow-copilot/) · [Watch the Juniper demo](https://youtu.be/N3xvMUCZOuU) · [OpenShell evidence](docs/evidence/ocsf.txt)

## Judge evidence

**[Follow one OpenClaw SDK run through NVIDIA OpenShell](docs/sdk-proof/README.md)**. After the helper was denied the owner’s cost, the sale and retry still succeeded. Six tool calls, five API arrivals and one receipt. Run `node docs/sdk-proof/verify.mjs` to check the recorded events and three altered traces offline. The original run used a scripted tool sequence with real sandboxes, separate from the video and the earlier 11-decision test.

[Try the offer](https://unsulabs.github.io/cardshow-copilot/#trade) at $40 and then $75. A recommendation never transfers a card. To follow one inventory through checkout, [start with Charizard](https://unsulabs.github.io/cardshow-copilot/#binder) and stay in one tab. This browser simulation runs local rules and displays recorded evidence.

| Question | Check | Result |
| --- | --- | --- |
| Can the helper retry a sale safely? | `node scripts/juniper.mjs` | One $300 receipt. Gengar stays in stock. $120 net and $400 in the drawer. |
| How much does the owner need to ask? | [Workload comparison](docs/PRODUCTIVITY.md) | 24 summary messages versus 72 individual requests. Each path returned 120 correct values and used 72 GETs. Scripted inputs only. |
| Can Sky read Lee’s costs? | [Recorded OpenShell decisions](docs/evidence/ocsf.txt) and [API log](docs/evidence/api.log) | The separate $100 sandbox test allowed seven requests and denied four. Only seven reached CardShow. |

## Replay Juniper in one command

From this checkout with **Node.js 26+**, run

```sh
node scripts/juniper.mjs
```

No installation, key, account or external network required. This deterministic replay uses the actual trading rules, two authenticated roles, a temporary loopback API and one in-memory SQLite store. It starts with the reviewed card details from the video. It does not run image recognition, a model or a sandbox.

**Would you take $700 in cards and $40 cash for a $600 Gengar?** Lee asks for a quote. The shop credits incoming cards at 75%, leaving a $35 gap. Ask for $75 total cash and leave the offer open. Sky then sells the separately listed Charizard for $300. Even after a retry, only one receipt enters the ledger.

```mermaid
flowchart TD
  A["Lee · 13 items"] --> B["Add Charizard · 14 items · goal 4/4"]
  B --> C["List this copy for $300"]
  C --> D["Quote Gengar · $525 credit + $40 cash"]
  D --> E["Counter +$35 · keep Gengar"]
  E --> F["Sky · sell Charizard once"]
  F --> G["13 items · goal 3/4 · $120 net · $400 expected cash"]
```

See [the walkthrough and matched measurements](docs/JUNIPER.md) for the 11 requests, inventory checks and receipt reconciliation. Run `node scripts/measure-juniper.mjs` to compare separate reads with one table summary across ten fresh stores.

## Check price boundaries and permissions separately

From the repository root with **Node.js 26+**, run

```sh
node scripts/judge.mjs
```

No npm install, API key, Docker service or external network is needed. The command briefly listens on a random loopback port and uses an in-memory database. A failed assertion exits nonzero. Run it again for a fresh store. The equivalent npm command is `npm run judge`.

| Scenario | Expected outcome |
| --- | --- |
| Trade two cards worth $700 at 75% credit for a $600 card | $525 credit. $40 cash needs another $35. $74 needs $1 and triggers a rounded $5 counter. $75 earns TAKE. |
| Helper quotes the same $600 card | Owner review required even at TAKE. Zero trades settled. |
| Sell ten copies at $100 each | Ten receipts after thirty submissions. Identical retries return the same receipt. A changed quantity with the same ID gets HTTP 409. |
| Reconcile after every sale | Ten sold copies, $1,000 cash increase, $600 cost, $400 net excluding the unaccepted offers. |
| Compare roles | Twenty rejected helper reads of costs and show results. Authorized inventory omits cost and margin. |
| Follow up on a card | Five local requests check a price, cost, sold stock, restricted report and owner summary. |

The **88 HTTP requests** exercise the actual CardShow agent API. The last check compares an archived OpenShell trace with the server log. It does not run a model or start a sandbox. See [verification and limits](docs/JUDGING.md) and [OpenClaw integration](docs/ASSISTANTS.md).

## Try the demo

Use Node.js 26 or later in a fresh shell with CARDSHOW_HOME and CARDSHOW_REHEARSAL unset. The local demo uses Node built-ins and includes original SVG illustrations. No API key is required.

```sh
# From the checkout root
mkdir -p .shop-data
node server/index.mjs --demo --preset kanto-vault-collectibles --no-agent --data-dir .shop-data
```

Open [CardShow Copilot](http://127.0.0.1:4174/) and choose the owner. Visit **My Binder**, **Show Case**, **Trade desk** and **Shows & P&L**. Sign out and choose the helper to compare access. Stop with Ctrl+C. The fictional demo saves changes under the ignored .shop-data directory. Keep personal information out of demo mode.

## OpenClaw Challenge

The Juniper walkthrough uses a separate fictional collection and a local demonstration adapter. It shows a reviewed photo draft, a trade quote and a helper sale. The OpenClaw SDK used DeepSeek V4.1 Flash for the text requests. CardShow calculates the counteroffer, records the sale and reports realized profit. The helper policy can be tested separately with NVIDIA OpenShell. The browser demo starts with Kanto and the agent API disabled. It excludes private profiles, model credentials, third-party scans and the Juniper recording environment.

Built on Shopkeeper's Copilot, with prior work from [master-beef](https://github.com/unsulabs/master-beef) and [hermes-business](https://github.com/unsulabs/hermes-business). The source package declares the MIT license.

## Deployment notes

The following advanced workflows describe the development Mac with an external APFS volume named CardShow. The private binder launcher and external-drive checks require that layout. Prepare data and tmp folders on that volume before use. The unified show import also requires local snapshots outside this repository. For a fresh checkout use the demo above.

## Start with one card

On this Mac, mount the external CardShow APFS image first. In the repository, use a new folder slug for each independent collection. The command reopens an existing folder without changing its owner. The private app launches on loopback without an agent port.

```sh
export EXT=/Volumes/HV620S HOME_ORIG="$HOME" CARDSHOW_HOME=/Volumes/CardShow
export TMPDIR="$CARDSHOW_HOME/tmp" npm_config_cache="$CARDSHOW_HOME/cache/npm"
cd "$CARDSHOW_HOME/app/cardshow-copilot" || exit 1
npm run doctor
npm run binder -- my-first-binder "Collector" "My collection" USD
```

Open [your binder](http://127.0.0.1:4331/?role=owner) and choose your PIN in the browser. Keep this folder private. The binder works without Docker, OpenClaw or a model key. See [the collection guide](docs/BINDER.md) for imports, valuations, privacy and optional assistant support.

## Optional unified demo on the development Mac

Mount the CardShow APFS image before starting. Use the external environment for Node, OpenShell and OpenClaw. Never create a replacement directory under an unmounted volume.

```sh
export CARDSHOW_HOME=/Volumes/CardShow
export TMPDIR="$CARDSHOW_HOME/tmp" npm_config_cache="$CARDSHOW_HOME/cache/npm"
cd "$CARDSHOW_HOME/app/cardshow-copilot" || exit 1
sh scripts/start-unified.sh
```

Open [Owner](http://127.0.0.1:4174/?role=owner) and [Helper](http://127.0.0.1:4174/?role=cashier) in separate browser profiles. Only fictional TCG demos allow one-click sign-in. Switching booths invalidates both sessions. The owner sets live PINs in the browser. Use `$CARDSHOW_HOME/data/live` for live profiles and databases.

The unified demo preserves the original booth and the market preview separately. On a fresh destination only, scripts/unify-demo.mjs imports inventory, scripts/graded-demo.mjs adds graded examples, and scripts/show-day.mjs records the sample transactions. Never run the exercise suite against the presentation database.

The December 18, 2026 snapshot uses TCGdex scans, TCGplayer raw references and PriceCharting graded references. Graded examples use the underlying card scan and simulated ownership and grade. They are not certificate photographs. Trade desk can select a saved reference or accept a manual estimate.

The owner assistant can list recent JPEG/PNG attachments in its configured profile and claim one within 15 minutes. Confirm card details in text when using a text-only model. No media directory is mounted in the helper sandbox.

## A show day

1. Open an event in Shows & P&L, record the table fee and open each shift. The demos start with an open event.
2. Add a card with a JPEG or PNG up to 8 MB. The Mac creates a thumbnail using sips. The three original illustrations in `presets/photos` match a local manifest by file hash. For other images, confirm the identity manually. An owner chat can use the photo ID from the uploader. If the selected model cannot read images, supply the visible fields in text.
3. In Show Case, filter by grade, set, age or location. Click an owner price to reprice a copy. Helper responses omit purchase costs and margins.
4. In Trade desk, select exact copies and enter market references and cash. At Kanto, $180 and $80 in market value produce $195 credit. Adding $20 for a $260 slab leaves $45 to counter. Requote and settle in Booth POS. A $600 outgoing slab requires owner review for the helper.
5. Use Booth POS for sales, trades and mixed settlements. Trade credit becomes the acquisition cost of received cards. Projected trade profit is distinct from realized show earnings.
6. Close shifts with blind counts, review pending requests and close the event. The saved result includes the drawer difference and table fee. Inventory purchases affect cash when paid from the drawer. Cost is recognized when the card leaves.

## Assistants

The setup, owner and helper profiles use ports 18789, 18790 and 18791. The operational skills are `cardshow-owner` and `cardshow-helper`. Their sandboxes use the owner and helper policies in `openshell/`. The API keeps the internal role name `cashier`. `cardctl routes` lists role-specific operations. `shopctl` remains an alias. Model selection defaults to `opencode-go/deepseek-v4.1-flash` and accepts `SHOP_MODEL`.

Pass the same external `--data-dir` to the app and `openshell/setup.sh`. Keep `SHOP_OPENCLAW_HOME`, each profile's state, caches and configuration on the external disk. A live sandbox test requires a running gateway and the rebuilt image. Offline policy validation cannot establish live denials.

## Checks

Use npm ci for the optional browser tooling. The full integration suite uses macOS utilities and an external CardShow volume. Set RUN to a fresh directory under /Volumes/CardShow/evidence matching mobile- followed by letters or digits, then set TMPDIR to a private subfolder there.

```sh
npm test
npm run ui-check -- --url http://127.0.0.1:4174 --out "$CARDSHOW_HOME/screenshots"
```

The browser check requires a fictional Kanto demo and Google Chrome. It stores an unlinked image and quotes. Use `--exercise` only on a fresh, isolated test demo. It also adds a card, settles a trade, records a sale and switches between the three booths. Keep test output outside the source tree.
