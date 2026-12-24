# How much work does a table review combine?

Lee wants five numbers before counting the drawer. How many singles are available? How many recent counteroffers are active? How many sales went through? What is the net so far, and how much cash should be there?

In a scripted comparison across **24 distinct open shows**, one owner message replaced three explicit data requests per review. Both paths returned all **120 expected values**. The shortcut handles the counting and joins the results in one reply.

| Across 24 reviews | Direct owner queries | “Review my table” |
| --- | ---: | ---: |
| Scripted inputs to start the lookups | 72 | 24 |
| Authenticated GETs inside CardShow | 72 | 72 |
| Values matching the independent answer key | 120/120 | 120/120 |

## Reproduce

Run from the repository root with Node 26 or later. No installation or credentials are needed. Allow local loopback sockets.

```sh
node scripts/measure-workload.mjs
```

The [script](../scripts/measure-workload.mjs) creates an in-memory store for every combination of these inputs.

- 5 or 12 available singles at opening
- 0 or 1 pending counteroffer
- 0, 1 or 2 cash sales at $100 each with a $60 unit cost
- $0 or $15 table fee, separate from the drawer

Each show starts with $100 cash. For example, with five singles, one quote, two sales and a $15 fee, three singles remain. The quote stays open. Net is $200 minus $120 in cost minus $15 in fees, or $65. The drawer holds $300. A $15 fee without sales produces a loss of $15 while cash remains $100.

Both paths read the same unchanged store. The script alternates which goes first. The direct path requests `cards`, `trades` and `shows/pnl` separately and counts the qualifying records. The shortcut sends one message through the [same deterministic lookup](../scripts/desk-reads.mjs) used by the binder relay. The script checks the five direct values and the entire formatted reply against expectations calculated from fixture inputs. It asserts the three actual read routes in order for each path. Any discrepancy exits nonzero.

## What this measures

The unit is an explicit request at each chosen interface. Three direct API queries versus one message is a property of these workflows. The harness supplies each input and excludes setup and writes. It measures neither UI clicks nor human effort. Someone with a custom dashboard could already combine the reads. Both paths do the same backend reads.

This comparison uses the local HTTP server and rules, without model calls or OpenShell. It is separate from [Juniper's fixed example and machine timings](JUNIPER.md) and the [recorded security checks](JUDGING.md).
