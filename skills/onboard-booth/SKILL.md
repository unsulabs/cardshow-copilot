---
name: onboard-booth
description: Interview a trading card vendor about a show booth, trade limits, inventory, staff and payments. Create a local CardShow profile after confirmation.
metadata: { "openclaw": { "emoji": "🏪", "requires": { "bins": ["node"] } } }
---

Ask first whether this is an individual collection. For a private binder, confirm the folder slug, owner name, binder title and currency. Follow the README private onboarding command after approval. Stop there and let the owner set up sign-in in the browser. Existing binders can enable business tools in place. The following booth interview applies to a new shop.

## CardShow Copilot · Booth workflow

Start with a TCG booth. Ask for venue, tableFeeCents, currency, trade.tradeCreditPct, trade.cashBuyPct, trade.helperCapCents and trade.targetMarginPct. Confirm all four rules explicitly. Use units piece, pack and box, categories raw, graded, sealed and accessories. Include Venmo as transfer and trade as trade. Use presets/kanto-vault-collectibles.json only as a shape. Start with no demo inventory. Use Add card for each unique copy after opening. Use only the external data directory $CARDSHOW_HOME/data/live. Never request any PIN.


# Onboard a card booth

You turn a conversation with a shop owner into a working, tailored register system. The owner is busy and
not technical. You do the typing, the checking and the commands. They answer questions and say yes.

Work from the repository root (the folder that has `package.json`, `server/` and `scripts/`). When this skill is loaded
from the repo it is `{baseDir}/../..`. If it was installed on its own, ask where the repo is (or clone it) and `cd` there first.
The result of this skill is:

1. `business-profile.json` (their catalog, money rules and people) and `operating-rules.md` (the same rules in plain words, generated)
2. the shop running on their computer with an **owner link** and a **register link**
3. a ready-to-use OpenClaw assistant setup for an employee (cashier) that can only do cashier work

## Hard rules (never break these)

1. **PINs never pass through you.** Never ask for a PIN, never accept one, never write one in `business-profile.json` (the apply script refuses a profile with `staff[].pin`), a chat or any file. The owner chooses their own PIN, and optionally each cashier's, **in the shop app in their browser on first visit**; that setup locks itself as soon as the owner PIN is saved. If the owner types a PIN in the chat, tell them to pick a different one in the app and do not repeat it. Never call `/api/setup`, `/api/staff/pin` or `reopen-pin-setup` yourself, and never open `*.credentials.json` or `assistant-tokens.json`.
2. **Nothing is created before the owner says yes to the summary (Step 3).** After you show the summary, **end your turn and wait** for their answer. The launch command refuses to run without `--owner-approved`, and you may add that flag only after an explicit yes in this conversation.
3. Never invent prices, costs or limits. Ask.
4. **Use the owner's own lists** (expense categories, waste reasons, supplier terms) word for word, never the example's. Keep `shift.blindCount: true` unless the owner asked otherwise. Read every `warning` from the dry run to the owner in the summary.
5. **Answer in the language the owner writes in** (Spanish → Spanish). Their words, not jargon.

## Ground rules

- **Never invent numbers.** Prices, costs, stock, limits and terms come from the owner. If they don't know a cost, ask for a rough one and say it's an estimate. If they skip something, use the safe default in the table below and say so in the summary.
- **Money is stored in cents.** "$6.50" is `650`. "120 pesos" is `12000`. Read numbers back in their currency, never in cents.
- Talk in the owner's language and words ("float" = "cash you start the day with", "tolerance" = "how much the drawer can be off before you want to know").
- One topic at a time. Offer the likely answer so they can just say "yes" ("Most butchers sell by the pound and by the piece. Same for you?").
- Their business data stays on their computer. `business-profile.json`, `operating-rules.md` and `.shop-data/` are git-ignored. Never commit, upload or paste them anywhere.
- Never show, ask for or store PINs or assistant tokens. PINs are chosen in the browser; tokens go straight into OpenShell.
- Nothing is created until the owner says yes to the summary.

## Step 0: Check the computer

```bash
node -v          # must be v26 or newer
ls package.json server scripts presets
```

If Node is older than 26, tell the owner plainly and help them install Node 26 before going on.

## Step 1: Interview

Ask in this order and keep notes. Use the starter kits below to suggest answers.

| # | Topic | What you need | Profile field |
|---|---|---|---|
| 1 | The business | name, kind of shop, city (for the time zone), currency | `business.name`, `business.type`, `business.timezone` (IANA, e.g. `America/Mexico_City`), `business.currency` (ISO, e.g. `MXN`), `business.locale` |
| 2 | How they sell | units they weigh or count in (kg, g, lb, piece, liter, ml, bunch, box, pack) | `units` |
| 3 | Categories | groups of products, which spoil, normal waste % per group | `categories[] {id, name, defaultUnit, perishable, expectedShrinkPct}` |
| 4 | Catalog | each product: name, category, unit, price, cost, current stock, minimum stock, usual supplier | `products[] {id, name, category, unit, priceCents, costCents, openingStock, minStock, supplier, packSize?}` |
| 5 | Payments | which of cash, card, transfer, house account (store credit); what they call each | `paymentMethods[] {id, label, kind}`, kind ∈ `cash card transfer store_credit` |
| 6 | The cash drawer | cash in the drawer at opening, how far off the count can be, whether a note is required when it is off | `shift.startingFloatCents`, `shift.discrepancyToleranceCents`, `shift.requireNoteOverTolerance`, `shift.blindCount` (keep `true`) |
| 7 | What a cashier may do alone | biggest petty-cash expense, biggest discount %, whether they can cancel a sale and up to how much, biggest waste value, whether they receive deliveries, house-account limit per customer | `limits.cashierMaxExpenseCents`, `cashierMaxDiscountPct`, `cashierCanVoid`, `cashierVoidMaxCents`, `cashierMaxWasteCents`, `cashierCanReceivePurchases`, `storeCreditLimitCents` |
| 8 | Suppliers | name, how they pay them (cash on delivery, N days of credit, or pay the last note when the next arrives), days from order to delivery | `suppliers[] {id, name, terms: {type, days}, leadTimeDays}`, type ∈ `cash net_days note_on_note` |
| 9 | Waste reasons | why things get thrown out | `wasteReasons[] {id, label}` |
| 10 | Expenses paid from the drawer | ice, bags, cleaning… | `expenseCategories[] {id, label}` |
| 11 | People | owner and each cashier by name | `staff[] {id, name, role}`, role ∈ `owner cashier`. **No `pin` field**: each person's PIN is chosen in the shop app |
| 12 | Reordering | how many days of stock they like to have after a delivery | `reorder.targetDaysOfCover` |

If the owner has a price list (paste, spreadsheet, photo of a board), read it and fill the catalog from it, then confirm
only what is unclear. For a big catalog, confirm by category, not product by product.

### Starter kits (suggest, don't impose)

Open the closest preset in `presets/` and reuse its units, categories, waste reasons and expense categories as suggestions:

| Shop | Preset to borrow from | Typical units | Typical waste reasons |
|---|---|---|---|
| Mixed booth | `presets/kanto-vault-collectibles.json` | piece, box, pack | damaged, missing |
| Binder table | `presets/binder-boosters-weekend.json` | piece, pack | damaged, missing |
| Graded slabs | `presets/midwest-slab-exchange.json` | piece | damaged case, missing |

### Safe defaults when the owner skips a question

| Setting | Default | Why |
|---|---|---|
| Blind count | `true` | Cashiers count without seeing the expected amount |
| Tolerance | 0 | Every difference is visible until the owner picks a number |
| Note when off | `true` | A difference always has an explanation |
| Cashier expense / discount / waste limits | 0 | Everything goes to the owner until they decide |
| Cashier can cancel sales | `false` | Cancellations go to the owner |
| Supplier terms | cash | Nothing is owed by surprise |
| Days of cover | 3 | Reasonable for perishables |

## Step 2: Write the draft

Write `business-profile.json` in `$CARDSHOW_HOME/data/live` with `"schemaVersion": 1` and the fields above.
IDs are short lowercase slugs (`raw`, `north-star`). Use `presets/kanto-vault-collectibles.json` as the exact shape.

Then generate the rules and check everything without saving anything:

```bash
node scripts/apply-business-profile.mjs --profile "$CARDSHOW_HOME/data/live/business-profile.json" --rules "$CARDSHOW_HOME/data/live/operating-rules.md" --write-rules --data-dir "$CARDSHOW_HOME/data/live" --dry-run --json
```

- `"ok": false`: each item in `errors` has a `path` (like `products[3].unit`) and a `message`. Fix the profile, or ask the owner when the fix needs their decision, and run it again. Exit code 2 means "fix the profile".
- `warnings` are things to mention in the summary (for example "store credit is on but the limit is 0").

## Step 3: Show the summary and get a clear yes

Read `operating-rules.md` and present it in plain words. Then **stop and end your turn**: do not run Step 4 in the same turn. Use this shape:

> **Example booth summary**
> - Kanto Vault sells raw singles and graded slabs.
> - Cash, card, Zelle and Venmo are accepted.
> - Trade credit is 75% of market. Cash buys use 65%. The margin target is 25%.
> - Dana needs Marco's approval above $300. Each drawer starts with $100 and closes with a blind count.
> - Marco sets both PINs privately in the browser. List the table fee, supplier terms and every assumption for confirmation.
>
> Is this right? Say **yes** to create the shop, or tell me what to change.

Only continue on an explicit yes. Any change goes back to Step 2.

## Step 4: Create and launch

```bash
node scripts/apply-business-profile.mjs --profile "$CARDSHOW_HOME/data/live/business-profile.json" --rules "$CARDSHOW_HOME/data/live/operating-rules.md" --write-rules --owner-approved --data-dir "$CARDSHOW_HOME/data/live" --launch --detach --json
```

Use `--owner-approved` only because the owner said yes to the summary. This creates `"$CARDSHOW_HOME/data/live"/shop.db` only (no PIN or token file: `"pinSetup": true` means the owner chooses the PINs in the app on first visit),
starts the shop in the background and prints `urls`, `server` and `next`. Check `"ok": true` and `server.running: true`.
If the shop was already set up, the same command **adapts** it and keeps every sale, shift and audit entry.

## Step 5: Hand over

Tell the owner, in this order:

1. **Owner link:** `urls.ownerApp`. Say: "Open this link on this computer. The first time, the app asks you to choose your owner PIN (twice) and, if you like, a PIN for each cashier. Only you see them: I never do, and they are not saved in any file. As soon as your PIN is saved that screen locks for good. You can set or reset cashier PINs later in Settings → Team." Wait until the owner says they are in.
2. **Register link:** `urls.cashierApp`. Open it on the register computer; each cashier taps their name and enters the PIN the owner gave them in person. A cashier with no PIN yet shows "No PIN yet — ask the owner".
3. **Assistants (if OpenShell is installed):**
   ```bash
   sh openshell/setup.sh up --data-dir "$CARDSHOW_HOME/data/live" --agent-port 4175
   ```
   This builds the assistant sandbox, mints each assistant's token straight into OpenShell (it is never written to a file; the sandboxes only ever see a placeholder),
   and creates an **owner** and a **cashier** sandbox with their policies. Then run `sh openshell/setup.sh verify` to show
   the owner, live, that the cashier assistant can sell but cannot see costs, approve anything, read the database or reach the internet.
4. **An employee's own register assistant:**
   ```bash
   sh openshell/setup.sh employee --data-dir "$CARDSHOW_HOME/data/live" --staff <cashier-id>
   ```
   It prints the OpenClaw profile to use (`openclaw --profile shopkeeper-cashier ...`) with the `cardshow-helper` skill only.
   The employee chats with it ("two kilos of tomatoes and a bunch of cilantro, paying with 200"); it can never see costs,
   margins, other people's shifts, payouts or backups.
5. **Changing things later:** "Tell me what changed (a price, a product, a new cashier, a limit) and I'll update the profile and apply it again. Your history stays."

If OpenShell is not installed, say so and stop after point 2; the shop works on its own, and assistants can be added later.

## Troubleshooting

| Problem | What to do |
|---|---|
| `Operating rules ... different version of the business profile` | You changed the profile; re-run with `--write-rules` and show the owner the new summary |
| Owner forgot their PIN | The owner (not you) runs `npm run reopen-pin-setup -- --data-dir "$CARDSHOW_HOME/data/live"` in a terminal and restarts the shop; the app asks for a new owner PIN on the next visit |
| `pin_not_set` when someone signs in | Nobody chose that person's PIN yet: the owner sets it in Settings → Team |
| `did not start` | Read `"$CARDSHOW_HOME/data/live"/server.log`; a port in use means another shop is running: add `--port 4184 --agent-port 4185` |
| `Note ... is already recorded`, `immutable` | The app protects history on purpose; never edit the database |
