import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeShop, sell } from './helpers.mjs';

test('expenses: cashier within limit from the register, above limit to the owner', () => {
  const { shop, tom, owner } = makeShop();
  assert.throws(() => shop.execute(tom, { type: 'expense.create', category: 'supplies', description: 'Bags', amountCents: 500 }), (e) => e.code === 'no_open_shift');
  shop.execute(tom, { type: 'shift.open' });
  assert.equal(shop.execute(tom, { type: 'expense.create', category: 'supplies', description: 'Bags', amountCents: 500 }).result.fromRegister, true);
  assert.throws(() => shop.execute(tom, { type: 'expense.create', category: 'supplies', description: 'Bags', amountCents: 500, method: 'card' }), /only record cash/);
  const big = shop.execute(tom, { type: 'expense.create', category: 'utilities', description: 'Plumber', amountCents: 6000 });
  assert.equal(big.status, 'pending_approval');
  assert.match(big.reason, /above the cashier limit of \$15\.00/);
  assert.equal(shop.execute(owner, { type: 'expense.create', category: 'utilities', description: 'Power bill', amountCents: 9000, method: 'transfer' }).result.fromRegister, false);
});

test('approvals: only the owner, in the app, can decide — never a cashier or an assistant', () => {
  const { shop, tom, owner, ownerAgent } = makeShop();
  const r = shop.execute(ownerAgent, { type: 'price.change', productId: 'sourdough', newPriceCents: 650, reason: 'Flour went up' });
  assert.equal(r.status, 'pending_approval');
  assert.equal(shop.get("SELECT price_cents FROM products WHERE id = 'sourdough'").price_cents, 600);
  assert.throws(() => shop.decideApproval(tom, r.approvalId, 'approve'), /Only the owner/);
  assert.throws(() => shop.decideApproval(ownerAgent, r.approvalId, 'approve'), /never by an assistant/);
  shop.decideApproval(owner, r.approvalId, 'approve', 'OK');
  assert.equal(shop.get("SELECT price_cents FROM products WHERE id = 'sourdough'").price_cents, 650);
  assert.throws(() => shop.decideApproval(owner, r.approvalId, 'reject'), (e) => e.code === 'already_decided');
  assert.throws(() => shop.run("UPDATE approvals SET status = 'rejected' WHERE id = ?", r.approvalId), /immutable/);
  assert.throws(() => shop.run('DELETE FROM approvals WHERE id = ?', r.approvalId), /cannot be deleted/);
  const audit = shop.all("SELECT action, outcome FROM audit_log WHERE action LIKE 'approval.%'").map((x) => x.action);
  assert.deepEqual(audit, ['approval.requested', 'approval.approved']);
});

test('preview shows the exact effect and the rule decision without saving anything', () => {
  const { shop, tom } = makeShop();
  shop.execute(tom, { type: 'shift.open' });
  const before = shop.get('SELECT COUNT(*) AS n FROM sales').n;
  const p = shop.preview(tom, { type: 'sale.create', lines: [{ productId: 'cake', qty: 1 }], paymentMethod: 'cash', discountPct: 30 });
  assert.equal(p.decision, 'needs_owner_approval');
  assert.equal(p.result.totalCents, 2240);
  assert.equal(shop.get('SELECT COUNT(*) AS n FROM sales').n, before);
  assert.equal(shop.preview(tom, { type: 'price.change', productId: 'cake', newPriceCents: 1 }).decision, 'deny');
});

test('role isolation in the rules engine: cashier denials are blocked and audited', () => {
  const { shop, tom } = makeShop();
  const attempts = [
    { type: 'price.change', productId: 'cake', newPriceCents: 100 },
    { type: 'supplier.pay', purchaseId: 'x', amountCents: 1, method: 'cash' },
    { type: 'stock.count', productId: 'cake', countedQty: 0 },
    { type: 'settings.update', changes: { 'limits.cashierMaxDiscountPct': 90 } },
    { type: 'product.upsert', name: 'Free bread', categoryId: 'bread', priceCents: 0 },
    { type: 'purchase.order', supplierId: 'mill', lines: [{ productId: 'flour', qty: 1 }] },
    { type: 'shift.confirm', shiftId: 'x' },
  ];
  for (const a of attempts) assert.throws(() => shop.execute(tom, a), (e) => e.status === 403, a.type);
  const denied = shop.get("SELECT COUNT(*) AS n FROM audit_log WHERE outcome = 'denied' AND actor_id = 'tom'").n;
  assert.equal(denied, attempts.length);
});

test('owner settings changes update the rules document; assistants can only propose them', () => {
  const { shop, owner, ownerAgent } = makeShop();
  const p = shop.execute(ownerAgent, { type: 'settings.update', changes: { 'limits.cashierMaxDiscountPct': 15 } });
  assert.equal(p.status, 'pending_approval');
  assert.equal(shop.profile.limits.cashierMaxDiscountPct, 10);
  shop.execute(owner, { type: 'settings.update', changes: { 'shift.discrepancyToleranceCents': 500 } });
  assert.equal(shop.profile.shift.discrepancyToleranceCents, 500);
  assert.match(shop.operatingRules, /Allowed difference: \*\*\$5\.00\*\*/);
  assert.throws(() => shop.execute(owner, { type: 'settings.update', changes: { 'business.name': 'Hacked' } }), /cannot be changed here/);
  assert.throws(() => shop.execute(owner, { type: 'settings.update', changes: { 'limits.cashierMaxDiscountPct': 500 } }), /not valid/);
});

test('product catalog changes keep history and price changes are logged', () => {
  const { shop, owner, tom } = makeShop();
  shop.execute(owner, { type: 'product.upsert', name: 'Rye Bread', categoryId: 'bread', priceCents: 550, costCents: 200, minStock: 3 });
  assert.ok(shop.get("SELECT id FROM products WHERE id = 'rye-bread'"));
  shop.execute(tom, { type: 'shift.open' });
  sell(shop, tom, [{ productId: 'sourdough', qty: 1 }]);
  assert.throws(() => shop.execute(owner, { type: 'product.upsert', id: 'sourdough', name: 'Sourdough', categoryId: 'bread', unit: 'kg', priceCents: 600 }), /cannot change/);
  shop.execute(owner, { type: 'product.upsert', id: 'sourdough', name: 'Sourdough Loaf', categoryId: 'bread', unit: 'piece', priceCents: 700 });
  assert.equal(shop.get("SELECT COUNT(*) AS n FROM price_changes WHERE product_id = 'sourdough'").n, 1);
  assert.equal(shop.get("SELECT unit_price_cents FROM sale_lines WHERE product_id = 'sourdough'").unit_price_cents, 600, 'past sales keep their price');
});
