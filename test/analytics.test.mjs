import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeShop, sell } from './helpers.mjs';
import * as A from '../server/analytics.mjs';

function day() {
  const ctx = makeShop();
  const { shop, tom, mia, owner, clock } = ctx;
  shop.execute(tom, { type: 'shift.open' });
  sell(shop, tom, [{ productId: 'sourdough', qty: 10 }]);                       // 6000 revenue, 2200 cost
  sell(shop, tom, [{ productId: 'cake', qty: 1 }], { discountPct: 10, paymentMethod: 'card' }); // 2880 revenue, 1400 cost
  const v = sell(shop, tom, [{ productId: 'baguette', qty: 3 }]).result;       // voided within the cashier limit: excluded
  shop.execute(tom, { type: 'sale.void', saleId: v.saleId, reason: 'Wrong item' });
  shop.execute(owner, { type: 'waste.log', productId: 'croissant', qty: 10, reason: 'stale' }); // 1200 waste
  shop.execute(tom, { type: 'expense.create', category: 'supplies', description: 'Bags', amountCents: 300 });
  shop.execute(tom, { type: 'shift.close', countedCents: 10000 + 6000 - 300 - 800, note: 'Short' });
  return ctx;
}

test('margin by item and category uses each sale\'s cost snapshot and allocates discounts', () => {
  const { shop } = day();
  const m = A.margin(shop, { days: 1 });
  assert.equal(m.totals.revenueCents, 6000 + 2880);
  assert.equal(m.totals.cogsCents, 2200 + 1400);
  assert.equal(m.totals.grossCents, 8880 - 3600);
  assert.equal(m.byCategory.find((c) => c.id === 'bread').grossCents, 3800);
  assert.equal(m.byItem.find((i) => i.id === 'cake').marginPct, 51.4);
  assert.equal(m.byItem.find((i) => i.id === 'baguette'), undefined, 'voided sales do not count');
});

test('shrinkage compares waste to the expected rate per category', () => {
  const { shop } = day();
  const s = A.shrinkage(shop, { days: 1 });
  const pastries = s.byCategory.find((c) => c.categoryId === 'pastries');
  assert.equal(pastries.wasteCents, 1200);
  assert.equal(pastries.shrinkPct, 100);
  assert.equal(pastries.overExpected, true);
  assert.equal(s.byReason[0].reason, 'Stale');
});

test('daily report ties sales, payments, voids, waste, expenses and the shift together', () => {
  const { shop } = day();
  const d = A.dailyReport(shop);
  assert.equal(d.sales.tickets, 2);
  assert.equal(d.sales.voids, 1);
  assert.equal(d.sales.grossCents, 8880);
  assert.equal(d.sales.discountsCents, 320);
  assert.deepEqual(d.byPaymentMethod.map((x) => x.method).sort(), ['Card', 'Cash']);
  assert.equal(d.waste.costCents, 1200);
  assert.equal(d.expenses.totalCents, 300);
  assert.equal(d.shifts[0].discrepancyCents, -800);
  assert.equal(d.netAfterWasteAndExpensesCents, 5280 - 1200 - 300);
  const w = A.weeklyReport(shop);
  assert.equal(w.days.length, 7);
  assert.equal(w.totals.salesCents, 8880);
});

test('leak finder ranks real problems with money amounts', () => {
  const { shop, tom, mia, owner, clock } = day();
  shop.decideApproval(owner, shop.approvals()[0].id, 'approve');
  for (let i = 0; i < 2; i++) {
    clock.t += 86_400_000;
    shop.execute(tom, { type: 'shift.open' });
    shop.execute(tom, { type: 'shift.close', countedCents: 9000, note: 'Short again' });
    shop.decideApproval(owner, shop.approvals()[0].id, 'approve');
  }
  shop.execute(owner, { type: 'price.change', productId: 'baguette', newPriceCents: 80 });
  const l = A.leaks(shop);
  const kinds = l.findings.map((f) => f.kind);
  assert.ok(kinds.includes('cash_shortage'), kinds.join());
  assert.ok(kinds.includes('below_cost'));
  assert.ok(kinds.includes('shrink'));
  const cash = l.findings.find((f) => f.kind === 'cash_shortage');
  assert.equal(cash.impactCents, 800 + 1000 + 1000);
  assert.ok(l.estimatedLossCents >= cash.impactCents);
  const d = A.discrepancies(shop);
  assert.equal(d.byCashier[0].shortages, 3);
});

test('dashboard summarises the whole shop for the owner', () => {
  const { shop } = day();
  const d = A.dashboard(shop);
  assert.equal(d.business.name, 'Sunrise Corner Bakery');
  assert.equal(d.pendingApprovals, 1, 'the disputed close');
  assert.ok(d.stockValueCents > 0);
  assert.ok(Array.isArray(d.leaks));
});
