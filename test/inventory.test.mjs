import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeShop, sell, stock } from './helpers.mjs';
import * as A from '../server/analytics.mjs';

test('waste lowers stock, records the reason and its cost impact', () => {
  const { shop, tom, owner } = makeShop();
  shop.execute(tom, { type: 'shift.open' });
  const r = shop.execute(tom, { type: 'waste.log', productId: 'croissant', qty: 3, reason: 'stale', note: 'End of day' });
  assert.equal(r.status, 'done');
  assert.equal(r.result.costCents, undefined, 'cashiers do not see cost');
  assert.equal(stock(shop, 'croissant'), 45);
  const w = A.wasteLog(shop, owner);
  assert.equal(w[0].costCents, 360);
  assert.equal(w[0].reason, 'Stale');
  assert.throws(() => shop.execute(tom, { type: 'waste.log', productId: 'croissant', qty: 1, reason: 'eaten' }), /Pick a waste reason/);
  assert.throws(() => shop.execute(tom, { type: 'waste.log', productId: 'croissant', qty: 99, reason: 'stale' }), /in stock/);
});

test('cashier waste above the limit goes to the owner', () => {
  const { shop, tom, owner } = makeShop();
  const r = shop.execute(tom, { type: 'waste.log', productId: 'cake', qty: 1, reason: 'dropped' });
  assert.equal(r.status, 'pending_approval');
  assert.equal(stock(shop, 'cake'), 6);
  shop.decideApproval(owner, r.approvalId, 'approve');
  assert.equal(stock(shop, 'cake'), 5);
});

test('physical stock count records the difference and is owner-only', () => {
  const { shop, tom, owner, ownerAgent } = makeShop();
  assert.throws(() => shop.execute(tom, { type: 'stock.count', productId: 'flour', countedQty: 40 }), /Only the owner/);
  const r = shop.execute(owner, { type: 'stock.count', productId: 'flour', countedQty: 46.5, note: 'Monthly count' });
  assert.equal(r.result.delta, -3.5);
  assert.equal(r.result.valueCents, -385);
  assert.equal(stock(shop, 'flour'), 46.5);
  assert.equal(shop.execute(ownerAgent, { type: 'stock.count', productId: 'flour', countedQty: 46 }).status, 'pending_approval');
  assert.equal(A.leaks(shop).findings.find((f) => f.kind === 'missing_stock').impactCents, 385);
});

test('catalog shows low stock and hides costs from cashiers', () => {
  const { shop, tom, owner } = makeShop();
  shop.execute(tom, { type: 'shift.open' });
  sell(shop, tom, [{ productId: 'cake', qty: 5 }]);
  const cashierView = A.catalog(shop, 'cashier').find((p) => p.id === 'cake');
  assert.equal(cashierView.low, true);
  assert.equal(cashierView.costCents, undefined);
  assert.equal(cashierView.marginPct, undefined);
  const ownerView = A.catalog(shop, 'owner').find((p) => p.id === 'cake');
  assert.equal(ownerView.costCents, 1400);
  assert.ok(A.lowStock(shop).some((p) => p.id === 'cake'));
});

test('reorder suggestions use sales velocity, lead time and pack size', () => {
  const { shop, tom, clock } = makeShop();
  for (let d = 0; d < 7; d++) {
    shop.execute(tom, { type: 'shift.open' });
    sell(shop, tom, [{ productId: 'flour', qty: 6 }]);
    shop.execute(tom, { type: 'shift.close', countedCents: shop.get("SELECT opening_float_cents + 0 AS f FROM shifts WHERE status = 'open'").f + 1500 });
    clock.t += 86_400_000;
  }
  const r = A.reorder(shop);
  const line = r.suggestions.flatMap((g) => g.lines).find((l) => l.productId === 'flour');
  assert.ok(line, 'flour should be suggested');
  assert.equal(line.velocityPerDay, 6);
  assert.equal(line.suggestQty % 25, 0, 'rounded up to the 25 kg sack');
  assert.ok(line.suggestQty >= 6 * (2 + 2) - 8);
});
