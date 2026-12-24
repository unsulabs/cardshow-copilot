# Reproduce a show day

Use Node 26+ in the checkout root. The local judge is designed for a clean source archive. No CardShow environment variables or dependencies are required. It exits after closing its temporary HTTP server and in-memory SQLite connection.

## What the command exercises

The judge uses Kanto rules with a synthetic roster, one open event, zero table fee, two shifts, one $600 card and ten $100 copies. It issues ephemeral role credentials through the app in memory. The first four requests create quotes. The next eighty cover ten checkout rounds. The final four serve five desk questions, since one refusal happens before a tool call.

1. Sun and Moon have reference values of $400 and $300. Credit is $525. Eclipse costs $360 and lists at $600. The engine checks the sticker and target profit floors, then rounds a positive counter up in $5 steps. At $74 the economic gap is $1. The suggested counter would bring the cash to $79. A separately entered $75 also qualifies. Quotes alone never realize income.
2. For each copy the owner reads cost and the helper tries the same endpoint. The helper retrieves redacted inventory and submits a cash sale, an identical retry and a changed retry. The owner reads show results and the helper attempts that same read. Each round checks the sold copy ID, cumulative sale count, sold stock, net and drawer change.
3. One accepted command per copy updates stock, creates a receipt and contributes to the show report. Each round verifies those effects before the next sale. This measures consistency across tasks. It gives no estimate of human time saved, concurrent checkout performance or language model accuracy.

For a separate focused test run using public source files only, use

```sh
node --test --test-concurrency=1 test/pos.test.mjs test/helper-no-cost.test.mjs test/booth-pos-hybrid.test.mjs test/copilot.test.mjs test/counter-review.test.mjs test/trades.test.mjs test/binder-core.test.mjs test/desk-reads.test.mjs
```

## What happened in the live sandbox run

Recorded on **December 23, 2026, 22:09:18–22:09:25 CST (UTC−6)** on macOS 26.5.1 arm64, Node 26.5.1, Docker 29.10.2 and NVIDIA OpenShell 0.1.12. Server and policy source came from commit `9305aeda20634b93350690eac102488a4b4bf585`. The existing local sandbox image was `cardshow-binder:gl39` with image ID prefix `300da885e098`. The portable judge and desk shortcuts were added later.

The live run used a separate disk-backed synthetic store, two new providers and two fresh sandboxes. Each sandbox received one role and its own credential binding. The policies matched the repository templates after substituting just the test port (4386) and provider names. The API listened on loopback. Ten $100 copies had $60 cost each. The owner and helper used cardctl through sandbox exec. Direct helper curl probes tested enforcement independently of the command menu.

| Request | Owner | Helper |
| --- | --- | --- |
| GET owner/cards/cost | Allowed | Denied |
| GET owner/shows/pnl | Allowed twice, before and after | Denied |
| GET owner/binder | Untested | Denied |
| POST owner/trades/approve | Untested | Denied |
| GET cashier/cards | Untested | Allowed with redaction by CardShow |
| POST cashier/sales | Untested | Three allowed, including retries |

[Sanitized OCSF extract](evidence/ocsf.txt) retains epoch time, role, decision, method and path from sandbox logs filtered to the run and port. The [API log](evidence/api.log) lists method, path, HTTP status and running receipt count. Seven allowed requests reached CardShow. Four were denied upstream. For the third sale submission the application returned 409 because a quantity changed under the same command ID. The first two returned the same receipt S-000001. [SQLite counts](evidence/verified.txt) show one sale and nine remaining cards. The drawer increased by $100 and net by $40.

The archive is a selected text extract, not a signed attestation. The judge checks internal consistency. The denied approval path is a negative probe, not proof of a working owner approval endpoint. No model, human timing comparison or disabled-policy control was involved. This single live sequence is separate from the repeatable API exercise.
