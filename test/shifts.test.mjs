import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeShop, sell } from './helpers.mjs';
import { expectedCash } from '../server/commands.mjs';
import { myShift } from '../server/analytics.mjs';

function busyShift() {
  const ctx = makeShop();
  const { shop, tom } = ctx;
  ctx.shiftId = shop.execute(tom, { type: 'shift.open' }).result.shiftId;
  sell(shop, tom, [{ productId: 'sourdough', qty: 3 }]);
  sell(shop, tom, [{ productId: 'croissant', qty: 4 }], { paymentMethod: 'card' });
  shop.execute(tom, { type: 'expense.create', category: 'supplies', description: 'Paper bags', amountCents: 450, method: 'cash' });
  return ctx;
}

test('expected cash = float + cash sales − voids − cash expenses − supplier cash + credit collected', () => {
  const { shop, tom, shiftId } = busyShift();
  assert.equal(expectedCash(shop, shiftId), 10000 + 1800 - 450);
  const cust = shop.execute(tom, { type: 'customer.create', name: 'Ana' }).result.customerId;
  sell(shop, tom, [{ productId: 'baguette', qty: 2 }], { paymentMethod: 'tab', customerId: cust });
  shop.execute(tom, { type: 'customer.payment', customerId: cust, amountCents: 600, method: 'cash' });
  assert.equal(expectedCash(shop, shiftId), 10000 + 1800 - 450 + 600);
});

test('blind count: the cashier never sees the expected amount', () => {
  const { shop, tom } = busyShift();
  const view = myShift(shop, tom);
  assert.equal(view.expectedCashCents, undefined);
  assert.equal(view.salesCents, undefined);
  assert.equal(view.nonCash[0].totalCents, 1400, 'non-cash totals are fine to show');
  const r = shop.execute(tom, { type: 'shift.close', countedCents: 11350 });
  assert.equal(r.result.status, 'closed');
  assert.equal(r.result.expectedCents, undefined);
  assert.equal(r.result.discrepancyCents, undefined);
});

test('close within tolerance closes automatically and records the exact difference', () => {
  const { shop, tom, owner, shiftId } = busyShift();
  shop.execute(tom, { type: 'shift.close', countedCents: 11350 - 150 });
  const s = shop.get('SELECT * FROM shifts WHERE id = ?', shiftId);
  assert.equal(s.status, 'closed');
  assert.equal(s.expected_cents, 11350);
  assert.equal(s.discrepancy_cents, -150);
  assert.equal(myShift(shop, owner).open, false);
});

test('a big difference asks for a recount or note, then waits for the owner', () => {
  const { shop, tom, owner, shiftId } = busyShift();
  assert.throws(() => shop.execute(tom, { type: 'shift.close', countedCents: 10000 }), (e) => e.code === 'recount_or_note' && !/113|13\.50/.test(e.message));
  const r = shop.execute(tom, { type: 'shift.close', countedCents: 10000, note: 'Counted twice' });
  assert.equal(r.status, 'pending_approval');
  assert.equal(r.result.status, 'pending_review');
  assert.throws(() => sell(shop, tom, [{ productId: 'baguette', qty: 1 }]), (e) => e.code === 'no_open_shift');
  const ap = shop.approvals()[0];
  assert.equal(ap.kind, 'shift.confirm');
  assert.equal(ap.preview.result.discrepancyCents, -1350);
  shop.decideApproval(owner, ap.id, 'approve', 'Talked to Tom');
  assert.equal(shop.get('SELECT status FROM shifts WHERE id = ?', shiftId).status, 'closed');
});

test('owner can send a disputed close back for a recount', () => {
  const { shop, tom, owner, shiftId } = busyShift();
  const r = shop.execute(tom, { type: 'shift.close', countedCents: 10000, note: 'Short?' });
  shop.decideApproval(owner, r.approvalId, 'reject', 'Count again please');
  assert.equal(shop.get('SELECT status FROM shifts WHERE id = ?', shiftId).status, 'open');
  assert.equal(shop.execute(tom, { type: 'shift.close', countedCents: 11350 }).result.status, 'closed');
});

test('closed shifts are immutable: no new sales, voids, edits or deletes — even with raw SQL', () => {
  const { shop, tom, owner, shiftId } = busyShift();
  const sale = shop.get('SELECT id FROM sales LIMIT 1').id;
  shop.execute(tom, { type: 'shift.close', countedCents: 11350 });
  assert.throws(() => shop.execute(tom, { type: 'shift.close', countedCents: 1, shiftId }), (e) => e.code === 'shift_closed');
  assert.throws(() => shop.execute(owner, { type: 'sale.void', saleId: sale, reason: 'Late fix' }), (e) => e.code === 'shift_closed');
  assert.throws(() => shop.run('UPDATE shifts SET counted_cents = 99999 WHERE id = ?', shiftId), /closed shifts are immutable/);
  assert.throws(() => shop.run('DELETE FROM shifts WHERE id = ?', shiftId), /cannot be deleted/);
  assert.throws(() => shop.run('UPDATE sales SET total_cents = 1 WHERE id = ?', sale), /append-only/);
  assert.throws(() => shop.run('DELETE FROM sales WHERE id = ?', sale), /append-only/);
  assert.throws(() => shop.run("INSERT INTO expenses (id, at, local_date, category, description, amount_cents, method, shift_id, by_id) VALUES ('x','t','d','supplies','sneaky',100,'cash',?, 'tom')", shiftId), /shift is not open/);
  assert.equal(shop.get('SELECT counted_cents FROM shifts WHERE id = ?', shiftId).counted_cents, 11350);
});

test('one open shift per person and float defaults to the shop rule', () => {
  const { shop, tom } = makeShop();
  assert.equal(shop.execute(tom, { type: 'shift.open' }).result.openingFloatCents, 10000);
  assert.throws(() => shop.execute(tom, { type: 'shift.open' }), (e) => e.code === 'shift_exists');
});
