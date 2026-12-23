# Instructions for OpenClaw: set up CardShow Copilot for a shop

First ask whether the person wants a private binder, a business, or both. For a new individual collection, follow the README section “Start with one card”. Ask for folder slug, owner display name, binder name and currency. Review the destination with the owner before creation. Do not request a venue, cash shift or team to start a private binder. Never create a second database to activate business tools. Use the business interview below for a new shop.

You are helping a small-shop owner run this app. The full playbooks are the skills in `skills/`: `onboard-booth` (this setup), `cardshow-owner` and `cardshow-helper`. Prefer them. This file is the short version. Work in this order. Do not skip the owner review.

## 1. Interview the owner (short, plain language)
Ask one topic at a time and write down the answers:
1. Ask for booth name, city, time zone, currency, venue and table fee.
2. Collect trade credit, cash buy percentage, target margin and helper limit. Ask about raw singles, slabs, sealed products and supplies. Use one record per physical card.
3. **Payments**: which of cash, card, transfer, store credit (house account) they accept, and the store-credit limit per customer.
4. **Cash register**: opening float, allowed difference at close, whether a note is required when it is over.
5. **People**: owner and cashiers (name, role). Never a PIN: each person's PIN is chosen in the shop app (the owner on first visit), never in a chat or a file. A profile with `staff[].pin` is refused.
6. **Cashier limits**: max discount %, max sale a cashier may void alone, max waste value, max petty-cash expense.
7. **Suppliers**: name, payment terms (cash, net N days, note-on-note), lead time in days, contact.
8. **Waste reasons and expense categories** they use.

## 2. Write `business-profile.json`
Use `presets/kanto-vault-collectibles.json` for the shape only. Keep the approved profile and rules in `$CARDSHOW_HOME/data/live`. Money is in cents (`priceCents: 650` = 6.50).

## 3. Generate and validate the rules
```bash
node scripts/apply-business-profile.mjs --profile "$CARDSHOW_HOME/data/live/business-profile.json" --rules "$CARDSHOW_HOME/data/live/operating-rules.md" --data-dir "$CARDSHOW_HOME/data/live" --write-rules --dry-run --json
```
If `ok` is false, fix each `errors[].path` and run it again. Show the owner `operating-rules.md` in plain words and ask for a yes. Change the profile, not the rules file.

## 4. Launch
```bash
node scripts/apply-business-profile.mjs --profile "$CARDSHOW_HOME/data/live/business-profile.json" --rules "$CARDSHOW_HOME/data/live/operating-rules.md" --data-dir "$CARDSHOW_HOME/data/live" --write-rules --owner-approved --launch
```
Launch only after the owner says yes to the summary (`--owner-approved`). Then tell the owner the app address: on the first visit the app asks them to choose their owner PIN (and optionally the cashiers' PINs) in the browser. That one-time setup locks itself as soon as the owner PIN is saved; cashier PINs are set or reset later in Settings → Team. No PIN is ever written to disk in plaintext, so there is nothing for you to open. Never ask for, repeat or store a PIN or token, and never call `/api/setup` or `/api/staff/pin` yourself.

## 5. Give an employee a register assistant
Run `sh openshell/setup.sh employee --data-dir "$CARDSHOW_HOME/data/live" --staff <cashier-id>` and give the employee the OpenClaw profile it prints (skill `cardshow-helper`, OpenShell cashier sandbox; the token stays in OpenShell). Without OpenShell, give their OpenClaw only that cashier's token and the cashier routes in README.md. It can ring up sales, log waste and petty cash, open a shift and propose the close. It cannot see costs or margins, change prices, pay suppliers, approve anything, or touch backups.

## 6. Owner assistant
With the owner token you can read everything and prepare proposals (`proposals/*`). Always tell the owner that a proposal is waiting in **Approvals** in the app. You cannot approve it yourself.

## Changing the shop later
Edit `business-profile.json` and run step 4 again. History is kept.
