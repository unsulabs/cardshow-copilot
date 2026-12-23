import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeShop, sell, stock } from './helpers.mjs';
import { expectedCash } from '../server/commands.mjs';

test('a sale needs an open shift', () => {
  const { shop, tom } = makeShop();
  assert.throws(() => sell(shop, tom, [{ productId: 'baguette', qty: 1 }]), (e) => e.code === 'no_open_shift');
});

test('POS sale: line items, unit conversion, cash change and stock', () => {
  const { shop, tom } = makeShop();
  shop.execute(tom, { type: 'shift.open' });
  const r = sell(shop, tom, [{ productId: 'sourdough', qty: 2 }, { productId: 'flour', qty: 500, unit: 'g' }], { cashReceivedCents: 2000 });
  assert.equal(r.status, 'done');
  assert.equal(r.result.number, 'S-000001');
  assert.equal(r.result.totalCents, 2 * 600 + 125);
  assert.equal(r.result.changeCents, 2000 - 1325);
  assert.equal(r.result.lines[1].qtyBase, 0.5);
  assert.equal(r.result.lines[1].baseUnit, 'kg');
  assert.equal(stock(shop, 'sourdough'), 38);
  assert.equal(stock(shop, 'flour'), 49.5);
  assert.equal(r.result.lines[0].unitCostCents, undefined, 'cashier results never contain costs');
});

test('POS rejects bad input with clear messages', () => {
  const { shop, tom } = makeShop();
  shop.execute(tom, { type: 'shift.open' });
  assert.throws(() => sell(shop, tom, [{ productId: 'cake', qty: 7 }]), /Only 6 box of Chocolate Cake/);
  assert.throws(() => sell(shop, tom, [{ productId: 'croissant', qty: 1.5 }]), /whole number/);
  assert.throws(() => sell(shop, tom, [{ productId: 'flour', qty: 1, unit: 'piece' }]), /Cannot convert/);
  assert.throws(() => sell(shop, tom, [{ productId: 'nope', qty: 1 }]), /Product not found/);
  assert.throws(() => sell(shop, tom, [{ productId: 'baguette', qty: 1 }], { paymentMethod: 'bitcoin' }), /Unknown payment method/);
  assert.throws(() => sell(shop, tom, [{ productId: 'baguette', qty: 1 }], { cashReceivedCents: 100 }), /less than the total/);
  assert.throws(() => sell(shop, tom, []), /at least one item/);
});

test('every payment method is tracked; only cash counts toward the drawer', () => {
  const { shop, tom } = makeShop();
  const shift = shop.execute(tom, { type: 'shift.open' }).result.shiftId;
  sell(shop, tom, [{ productId: 'baguette', qty: 2 }]);
  sell(shop, tom, [{ productId: 'baguette', qty: 1 }], { paymentMethod: 'card' });
  sell(shop, tom, [{ productId: 'baguette', qty: 1 }], { paymentMethod: 'transfer' });
  const cust = shop.execute(tom, { type: 'customer.create', name: 'Mrs. Alvarez' }).result.customerId;
  sell(shop, tom, [{ productId: 'baguette', qty: 1 }], { paymentMethod: 'tab', customerId: cust });
  assert.equal(expectedCash(shop, shift), 10000 + 600);
  assert.throws(() => sell(shop, tom, [{ productId: 'baguette', qty: 1 }], { paymentMethod: 'tab' }), /needs a customer/);
});

test('cashier discount within the limit is allowed; above it goes to the owner', () => {
  const { shop, tom, owner } = makeShop();
  shop.execute(tom, { type: 'shift.open' });
  assert.equal(sell(shop, tom, [{ productId: 'sourdough', qty: 1 }], { discountPct: 10 }).result.totalCents, 540);
  const r = sell(shop, tom, [{ productId: 'sourdough', qty: 1 }], { discountPct: 25 });
  assert.equal(r.status, 'pending_approval');
  assert.match(r.reason, /above the cashier limit of 10%/);
  assert.equal(r.preview.totalCents, 450);
  assert.equal(stock(shop, 'sourdough'), 39, 'nothing happens before the owner decides');
  const done = shop.decideApproval(owner, r.approvalId, 'approve');
  assert.equal(done.status, 'done');
  assert.equal(stock(shop, 'sourdough'), 38);
});

test('store credit over the customer limit needs approval', () => {
  const { shop, tom } = makeShop();
  shop.execute(tom, { type: 'shift.open' });
  const cust = shop.execute(tom, { type: 'customer.create', name: 'Corner Diner' }).result.customerId;
  assert.equal(sell(shop, tom, [{ productId: 'sourdough', qty: 4 }], { paymentMethod: 'tab', customerId: cust }).status, 'done');
  const r = sell(shop, tom, [{ productId: 'sourdough', qty: 2 }], { paymentMethod: 'tab', customerId: cust });
  assert.equal(r.status, 'pending_approval');
  assert.match(r.reason, /credit limit/);
  const pay = shop.execute(tom, { type: 'customer.payment', customerId: cust, amountCents: 2400, method: 'cash' });
  assert.equal(pay.result.stillOwedCents, 0);
});

test('commandId makes retries safe (idempotent) and rejects reuse for a different action', () => {
  const { shop, tom } = makeShop();
  shop.execute(tom, { type: 'shift.open' });
  const cmd = { type: 'sale.create', commandId: 'phone-retry-0001', lines: [{ productId: 'baguette', qty: 1 }], paymentMethod: 'cash' };
  const a = shop.execute(tom, cmd);
  const b = shop.execute(tom, cmd);
  assert.equal(b.replayed, true);
  assert.equal(a.result.saleId, b.result.saleId);
  assert.equal(stock(shop, 'baguette'), 29);
  assert.throws(() => shop.execute(tom, { ...cmd, lines: [{ productId: 'baguette', qty: 2 }] }), (e) => e.code === 'idempotency_conflict');
});

test('voids return stock and money while the shift is open, within cashier void rules', () => {
  const { shop, tom, mia, owner } = makeShop();
  const shift = shop.execute(tom, { type: 'shift.open' }).result.shiftId;
  const small = sell(shop, tom, [{ productId: 'baguette', qty: 2 }]).result;
  const big = sell(shop, tom, [{ productId: 'cake', qty: 1 }]).result;
  assert.equal(shop.execute(tom, { type: 'sale.void', saleId: small.saleId, reason: 'Wrong item' }).status, 'done');
  assert.equal(stock(shop, 'baguette'), 30);
  assert.equal(expectedCash(shop, shift), 10000 + 3200);
  const r = shop.execute(tom, { type: 'sale.void', saleId: big.saleId, reason: 'Customer changed mind' });
  assert.equal(r.status, 'pending_approval', 'voids above the cashier limit wait for the owner');
  assert.throws(() => shop.execute(tom, { type: 'sale.void', saleId: small.saleId, reason: 'again' }), (e) => e.code === 'already_voided');
  shop.execute(mia, { type: 'shift.open' });
  const miaSale = sell(shop, mia, [{ productId: 'baguette', qty: 1 }]).result;
  assert.throws(() => shop.execute(tom, { type: 'sale.void', saleId: miaSale.saleId, reason: 'x' }), /own shift/);
  assert.throws(() => shop.execute(tom, { type: 'sale.void', saleId: small.saleId }), /reason/);
  shop.decideApproval(owner, r.approvalId, 'approve');
  assert.equal(stock(shop, 'cake'), 6);
});
