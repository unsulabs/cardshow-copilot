# Juniper Card Club · one continuous show

## What to run

Use Node 26 or later from a clean checkout. The scripts use Node built-ins and bind only to 127.0.0.1 on an ephemeral port. They require permission to open a local socket. No data directory is reused. A failed assertion exits nonzero. All prices are illustrative USD amounts.

| Command | Question | Evidence |
| --- | --- | --- |
| `node scripts/juniper.mjs` | Does one copy travel from a collection to a receipt? | One store, 11 authenticated HTTP requests and direct state checks |
| `node scripts/measure-juniper.mjs` | Does a combined owner review agree with the underlying records? | Ten paired stores, raw machine timings and medians |
| `node scripts/judge.mjs` | Where is the counteroffer boundary? | A separate 88-request fixture plus a consistency check of archived evidence |
| `node --test test/juniper.test.mjs test/desk-reads.test.mjs` | Are the follow-ups scoped and repeatable? | Independent fixtures and refusal checks |

## Trace the copy

**Lee's binder.** The opening inventory is ten singles and three sealed units in two lots, worth $5,766.37 in demo references. Pikachu and Umbreon remain personal favorites. The goal is a four-card checklist from 151, not the entire expansion. Lee adds Charizard ex 199/165, with $180 cost and a $300 reference. The checklist reaches 4/4. The helper's first inventory read cannot see this private copy. Lee lists it at $300. The next read finds the same ID without cost or margin fields.

**The offer.** An incoming Mew ex and another Charizard ex are valued at $400 and $300. They would give $525 in trade credit. Lee offers a $600 Gengar VMAX PSA 10 from stock for those two cards plus cash. The script submits a structured quote with $40 offered, then asks `Explain T-000001`. The read-only shortcut fetches the stored quote by number and reports a $35 counter, or $75 total cash. It declines stale, missing, settled or mismatched offers. No trade settles. The two incoming cards never enter stock. The listed Charizard is a different copy.

**Sky's checkout.** Two attempts to read owner cost and show P&L return HTTP 403 from CardShow. One $300 cash sale returns S-000001. An exact resend with the same command ID returns that receipt. Changing quantity under that ID returns HTTP 409. These three requests are sequential. No payment processor is involved.

**Lee's review.** The event has one sale and one open quote in the activity history. Gengar stays in stock. The exact listed Charizard is sold. The 13 remaining items return to $5,766.37 and the checklist to 3/4. With no event fees, $300 less $180 cost gives $120 realized net. Expected cash is $400 including the $100 float. The show remains open. This is an expected balance, not a physical count.

The eleven requests comprise two helper inventory reads, a quote and follow-up, two forbidden reads, three checkout submissions, one owner report and one final quote-history read. Setup, binder edits and direct database assertions are outside that count.

## Compare the review paths

The owner can ask `Review my table` in the provisioned binder relay. The response combines available singles (excluding sealed units and personal cards), active counteroffers among the latest 100 trade records, current show sale count, net and expected drawer. Inventory and recent quotes are store-level. Money and sales refer to the open show. Helper requests stop before any of these tools run. Three separate reads do not guarantee a snapshot during concurrent changes.

| Task | Separate review | Combined review |
| --- | --- | --- |
| Check available singles | Inspect cards in Show Case | Included in the answer |
| Check outstanding counters | Inspect recent quotes in Trade desk | Included in the answer |
| Check sales, net and drawer | Inspect Shows & P&L | Included in the answer |
| Inputs for this review path | Three named views, no required typed search | One message field, one send, one reply |
| Underlying reads in the test | Three GET requests | The same three GET requests |

This is a walkthrough of two possible paths. It does not establish minimum clicks. The test runs neither browser navigation nor human typing. Both paths start after the same sale. Neither changes the cash entry or replaces a physical count. In Booth POS, an operator can select one copy and complete an exact-cash sale with the cash amount blank. The replay uses a preselected copy, quantity, method, expected price and retry identifier. No manual input savings are claimed for checkout.

The benchmark rebuilds Juniper ten times and runs both review paths on the same unchanged state in each round, alternating their order. One reads and checks the three API replies separately. The other runs the deterministic desk shortcut and checks the formatted answer. Both must match independent fixture expectations for all five values. The measured interval includes loopback HTTP, JavaScript and result checks. It excludes store setup, sale entry, rendering, sandbox transport, inference and people.

A local run on macOS arm64, Node 26.5.1 matched **10/10** pairs. Machine medians were **1.60 ms separate and 1.66 ms combined**. Treat these small, environment-dependent numbers as a reproducibility example. The useful change is one consolidated answer. This test provides no evidence of faster human work.

## Four different evidence sources

- The [video](https://youtu.be/p-GV5GCrvl0) uses a reviewed local photo draft and a scenario-specific OpenClaw AI SDK adapter with DeepSeek V4.1 Flash. The operator confirms identity and terms.
- The replay prints a question and supplies structured terms to the API. Its follow-up uses deterministic code. It does not transcribe, interpret free-form offers or recreate the recording environment.
- The [OpenShell archive](JUDGING.md) is a separate December 23 test with a $100 sale and $40 net. Its four upstream denials are distinct from the replay's application-level 403 replies.
- The browser demo uses Kanto, original illustrations and interactive controls. See [assistant deployment](ASSISTANTS.md) for the optional model and sandbox paths.
