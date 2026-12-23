import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeShop, stock } from './helpers.mjs';
import * as A from '../server/analytics.mjs';

test('receiving a supplier note: stock, weighted cost, due date by terms', () => {
  const { shop, owner } = makeShop();
  const r = shop.execute(owner, { type: 'purchase.receive', supplierId: 'mill', noteNumber: 'VM-881', lines: [{ productId: 'flour', qty: 50, lineTotalCents: 6500 }] });
  assert.equal(r.result.totalCents, 6500);
  assert.equal(r.result.dueDate, '2026-12-20', 'net 10 days');
  assert.equal(stock(shop, 'flour'), 100);
  assert.equal(shop.get("SELECT cost_cents FROM products WHERE id = 'flour'").cost_cents, 120, '(50×110 + 50×130) / 100');
  const cash = shop.execute(owner, { type: 'purchase.receive', supplierId: 'dairy', noteNumber: 'D-1', lines: [{ productId: 'croissant', qty: 24, unitCostCents: 125 }], paidNow: { amountCents: 3000, method: 'cash' } });
  assert.equal(cash.result.dueDate, '2026-12-10', 'cash terms are due on delivery');
  assert.equal(cash.result.payment.remainingCents, 0);
  assert.throws(() => shop.execute(owner, { type: 'purchase.receive', supplierId: 'mill', noteNumber: 'VM-881', lines: [{ productId: 'flour', qty: 1, lineTotalCents: 1 }] }), (e) => e.code === 'duplicate_note');
});

test('partial payments, overpayment protection and overdue alerts', () => {
  const { shop, owner, clock } = makeShop();
  const note = shop.execute(owner, { type: 'purchase.receive', supplierId: 'eggs', noteNumber: 'EF-12', lines: [{ productId: 'cookies', qty: 8, unitCostCents: 300 }] }).result;
  assert.equal(note.dueDate, '2026-12-13', 'note-on-note: about 3 days');
  shop.execute(owner, { type: 'supplier.pay', purchaseId: note.purchaseId, amountCents: 1000, method: 'transfer' });
  assert.throws(() => shop.execute(owner, { type: 'supplier.pay', purchaseId: note.purchaseId, amountCents: 2000, method: 'transfer' }), /more than the/);
  clock.t += 5 * 86_400_000;
  const p = A.payables(shop);
  const n = p.open.find((x) => x.noteNumber === 'EF-12');
  assert.equal(n.balanceCents, 1400);
  assert.equal(n.status, 'overdue');
  assert.equal(p.totals.overdueCents, 1400);
  assert.ok(A.leaks(shop).findings.some((f) => f.kind === 'overdue'));
});

test('cost increases above the selling price are flagged right away', () => {
  const { shop, owner } = makeShop();
  const r = shop.execute(owner, { type: 'purchase.receive', supplierId: 'mill', noteNumber: 'VM-2', lines: [{ productId: 'baguette', qty: 200, unitCostCents: 340 }] });
  assert.match(r.result.warnings[0], /Baguette now costs/);
  assert.ok(A.leaks(shop).findings.some((f) => f.kind === 'below_cost' && f.productId === 'baguette'));
});

test('cashiers can receive deliveries but never pay suppliers; assistants need the owner', () => {
  const { shop, tom, ownerAgent, owner } = makeShop();
  const r = shop.execute(tom, { type: 'purchase.receive', supplierId: 'eggs', noteNumber: 'EF-3', lines: [{ productId: 'cookies', qty: 4, unitCostCents: 300 }] });
  assert.equal(r.status, 'done');
  assert.equal(r.result.costChanges, undefined);
  assert.throws(() => shop.execute(tom, { type: 'supplier.pay', purchaseId: r.result.purchaseId, amountCents: 100, method: 'cash' }), /Only the owner can pay suppliers/);
  assert.throws(() => shop.execute(tom, { type: 'purchase.receive', supplierId: 'eggs', noteNumber: 'EF-4', lines: [{ productId: 'cookies', qty: 4, unitCostCents: 300 }], paidNow: { amountCents: 1200, method: 'cash' } }), /Only the owner/);
  const p = shop.execute(ownerAgent, { type: 'supplier.pay', purchaseId: r.result.purchaseId, amountCents: 1200, method: 'transfer' });
  assert.equal(p.status, 'pending_approval');
  assert.equal(A.payables(shop).open.length, 1);
  shop.decideApproval(owner, p.approvalId, 'approve');
  assert.equal(A.payables(shop).open.length, 0);
});

test('purchase orders: assistant proposes, owner approves, delivery closes the order', () => {
  const { shop, ownerAgent, owner } = makeShop();
  const r = shop.execute(ownerAgent, { type: 'purchase.order', supplierId: 'mill', lines: [{ productId: 'flour', qty: 50 }], note: 'Weekly flour' });
  assert.equal(r.status, 'pending_approval');
  assert.equal(r.preview.estTotalCents, 5500);
  const ok = shop.decideApproval(owner, r.approvalId, 'approve');
  const po = ok.result.purchaseOrderId;
  shop.execute(owner, { type: 'purchase.receive', supplierId: 'mill', noteNumber: 'VM-9', purchaseOrderId: po, lines: [{ productId: 'flour', qty: 50, lineTotalCents: 5500 }] });
  assert.equal(shop.get('SELECT status FROM purchase_orders WHERE id = ?', po).status, 'received');
});
