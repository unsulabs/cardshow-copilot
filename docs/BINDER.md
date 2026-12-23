# Using My Binder

**Cards** shows each physical copy once. Search by name, set, number, location or collection tag. Use **Manage copy** to create groupings, protect favorites, move cards between slots and record dated prices. An occupied slot cannot receive another card. Removing a star keeps the copy personal. Changing the navigation mode does not release any stock.

**Add cards** supports a private raw card with an optional image, a catalog lookup or a CSV. A blank cost means unknown. Enter zero only for a confirmed zero cost. Verify condition and edition yourself. The local image comparison requires an indexed reference pack. Without a confident match, enter the details manually. A catalog CSV adds searchable descriptions only.

Use UTF-8 CSV with one stable ID per physical copy. Up to 500 rows per batch. Prices are decimal amounts in the binder currency. Leave the grading fields empty on raw cards. An unchanged row skips on replay. Reusing an ID with a different row rejects the entire transaction.

```csv
id,name,set,number,variant,condition,language,cost,market,grader,grade,certificate
c01,Moon Fox,First Light,12,normal,NM,EN,,12.50,,,
c02,Moon Fox,First Light,12,holo,,EN,14,24,PSA,9,fiction-001
```

**Goals** accepts checklist entries such as `12,13,14` or `12:normal,12:holo,12:reverse_holo`. Match the printed card number exactly, including the denominator if entered. Set a collection, trading or selling strategy. The budget uses recorded payments for purchases and lots this month. Adding existing holdings does not book a purchase. Alerts refresh when opening the binder. They do not send notifications or buy cards.

**Portfolio** uses entered values and local reference snapshots. It shows priced coverage separately. The trend recalculates the current holdings using recorded dated prices. It does not reconstruct former holdings. Unrealized change only includes items with both price and cost. Sealed values are per unit. Business net is today’s ledger result. References may become stale. Verify every quote before trading.

**Advice** compares a purchase against budget and goals or compares a single outgoing copy with an incoming item and cash. Open **Trade desk** in business mode for multi-item negotiation and settlement. A recommendation never settles a deal.

**Business tools** allow explicit transfers. A private copy with unknown cost needs cost confirmation before release. **Add a helper** creates a staff record. Activate it from Settings → Team in the browser. OpenShell provisioning is separate. Back up with original photos before moving systems and restore to a new directory. Keep backups private.

## Deployment boundaries

The local assistant test profile uses a loopback gateway, a restricted model, and a local relay that invokes role-specific OpenShell tools. Its roster supports one active account per role. The app selects identities from the session. The operator must provision separate boxes and a private routing file for each profile. Restored databases require fresh binding. The current bootstrap relies on this installation's external OpenClaw caches and Docker base. Do not treat the Juniper test launcher as a production installer.

The model receives question text, up to 50 inventory rows and, for the owner, goal and budget context. A photo sent in this profile opens a local draft for confirmation. The folder command submits an approval request. The full server API supports further operations under role policies. A browser sized like a phone is a simulation. Native phone pairing requires a separate trusted connection. Pocket uses encrypted files and explicit reconciliation.
