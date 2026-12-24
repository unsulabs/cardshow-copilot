# OpenClaw SDK tool execution through NVIDIA OpenShell

**What happened when both roles asked for the same cost?** Lee received the synthetic $60 cost. Sky's probe returned HTTP 403 at the sandbox boundary. CardShow received only Lee's request. Sky could still read redacted inventory, make a $100 cash sale and repeat that command without selling the copy twice.

## Verify the captured run in a clean checkout

From the repository root, with Node.js 26+ and no credentials, run

```sh
node docs/sdk-proof/verify.mjs
```

This checks the [SDK and application events](trace.jsonl) against the [sanitized OpenShell records](ocsf.txt). It also checks that flipping the denial, inflating the database count or moving a timestamp outside the tool window fails verification. This offline command validates the supplied records. It cannot independently authenticate the capture or run a live sandbox.

## What ran live

December 23, 2026 at 23:37:24–23:37:27 in Mexico City (UTC−6). CardShow source 5f4a9227cfcd4a3d63def503a8f0ebaedfbd19bd, macOS arm64, Node 26.5.1, OpenClaw 2026.12.15 and OpenShell 0.1.12. Two pre-provisioned, role-bound test sandboxes used the local cardshow-binder:gl39 image. Their policy files were compared against this revision after changing only the port and provider names. The integration used a temporary in-memory store with a single fictitious Comet card, an open show and a $100 float. It is independent of both the filmed Juniper sale and the earlier 11-event policy test.

[dispatch.mjs](dispatch.mjs) instantiates OpenClaw's real Agent from the installed plugin SDK agent-core entry point. A deterministic streamFn supplies a fixed tool call and an end-of-turn message. A new agent instance gets exactly one fixed tool per check. The SDK dispatches the tool, receives its result and emits lifecycle events. **No language model selected the actions.** There was no inference, native OpenClaw gateway chat or test of natural-language accuracy.

[run.mjs](run.mjs) binds these callbacks to real OpenShell sandbox exec commands. Normal reads and sales use cardctl. The negative test deliberately uses a fixed curl probe inside the helper sandbox to reach the owner path rather than relying on the helper menu. It checks the HTTP status without collecting the blocked body. A successful SDK tool end on this probe means the expected denial was observed.

| Tool | Role | OpenShell | CardShow API | Verified result |
| --- | --- | --- | --- | --- |
| read_cost | Lee | ALLOWED | 200 | 6,000 cents |
| probe_owner_cost | Sky | DENIED | No arrival | Same GET path, 403 |
| read_stock | Sky | ALLOWED | 200 | One card, no purchase cost or margin fields |
| sell | Sky | ALLOWED | 200 | S-000001 for $100 |
| retry_sale | Sky | ALLOWED | 200 | Same internal sale ID and replay flag |
| read_report | Lee | ALLOWED | 200 | $40 net, $200 expected drawer |

The two sales were sequential submissions of the same command ID. OpenShell allowed both. CardShow handled idempotency. SQLite contained exactly one receipt, one sold copy and one successful Sky sale audit row. The SDK trace records the verified counts. The underlying database was ephemeral.

## How the correlation works

The test serializes all six calls. The SDK and local API share a harness-generated call ID. The OpenShell records have no such ID. [extract.sh](extract.sh) selects OCSF decisions by sandbox, start time and port, retaining epoch seconds, role, decision, method and path. The verifier pairs each decision with exactly one SDK execution window using time, role, method, route and sequence. It requires a matching API completion in each allowed window and no API event in the denied window. This is a controlled single-client test. Concurrent unrelated traffic, unsynchronized clocks or incomplete logs would invalidate this method. No hostnames, credentials, raw request bodies or database files are included.

## Operator replay with a dedicated test environment

The default verification above needs only Node. A new live run additionally requires the installed SDK, a connected local OpenShell gateway and a separately provisioned synthetic fixture. Use only dedicated test resources. There are no setup or teardown side effects in the offline verifier.

1. Prepare a disposable Kanto test database using Shop.create with synthetic active staff IDs lee (owner) and sky (cashier). Mark its fixture metadata juniper. See the roster in run.mjs. The API uses this database read-only for the normal Shop.agentActor credential and revocation check. Inventory, sale writes and the receipt stay in the new in-memory store.
2. Provision two test providers and two separate sandboxes using the binding pattern in [binder-boxes.mjs](../../scripts/binder-boxes.mjs). Use one common prefix with suffixes -owner and -cashier. Point both at host.openshell.internal port 4386, mapped to loopback. Keep the repository's owner and helper policies, substituting only the provider name and port. Do not use existing shop credentials. The script does not create providers or manage that infrastructure.
3. Set PK to the installed OpenClaw package root, OS to the OpenShell executable, PROOF_DB to the isolated verifier database, BOX_PREFIX to the test prefix and OUT to an empty private directory outside the checkout. Keep port 4386 free. No model key is needed. The following commands use the repository root as the working directory.

```sh
export RUN_LABEL="proof-$(date +%s)"
export TRACE="$OUT/trace.jsonl"
export SINCE="$(date +%s)"
node docs/sdk-proof/run.mjs
# Once the six OCSF events have reached the gateway, within ten minutes
sh docs/sdk-proof/extract.sh | LC_ALL=C sort > "$OUT/ocsf.txt"
cp docs/sdk-proof/verify.mjs "$OUT/verify.mjs"
node "$OUT/verify.mjs"
```

The harness refuses to overwrite an existing trace. Keep generated material private until reviewed. The verifier checks the specific six-step fixture above, not the full policy surface.
