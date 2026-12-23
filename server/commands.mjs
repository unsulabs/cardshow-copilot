// Command handlers: each validates input, writes rows, and returns { result, summary, review? }.
// They run inside a transaction opened by Shop.execute; the policy layer has already decided.
import {intakeFromChat} from './attachments.mjs';
import {binderChange} from './binder.mjs';
import { ShopError, fail, newId } from './errors.mjs';
import { UNITS, convert, checkQuantity, round3 } from './units.mjs';
import { profileHash, validateProfile, EDITABLE_SETTINGS, slug } from './profile.mjs';
import { renderOperatingRules } from './rules.mjs';

import { intake, update, current, fields, saveDraft } from './cards.mjs';
import { quote, approve, complete, release } from './trades.mjs';
import { openShow, closeShow } from './shows.mjs';
import {record,setContext} from './activity.mjs';
import {buySealed} from './sealed.mjs';
import {refund} from './returns.mjs';
import {exportReport,closeDay,payFee} from './ledger.mjs';
import {addWatch,stopWatch} from './watch.mjs';
import {pack,arrive,reconcile,requireTable} from './manifest.mjs';
import {setAccess,restrict} from './access.mjs';
import {buyLot,payLot,resolveLot,openPackage} from './lots.mjs';
// ---------- helpers shared with policy and analytics ----------
const isInt = (v) => Number.isInteger(v);
function cents(v, label, { min = 0, max = 100_000_000_00 } = {}) {
  if (!isInt(v) || v < min || v > max) throw fail.bad(label + ' must be a whole number of cents' + (min > 0 ? ' greater than zero' : ''));
  return v;
}
function text(v, label, { max = 200, optional = false } = {}) {
  if (v === undefined || v === null || v === '') { if (optional) return null; throw fail.bad(label + ' is required'); }
  if (typeof v !== 'string' || !v.trim() || v.length > max) throw fail.bad(label + ' must be text up to ' + max + ' characters');
  return v.trim();
}

export function getProduct(shop, id, { activeOnly = true } = {}) {
  if (typeof id !== 'string') throw fail.bad('productId is required');
  const p = shop.get('SELECT * FROM products WHERE id = ?', id);
  if (!p) throw fail.notFound('Product not found: ' + id);
  if (activeOnly && !p.active) throw fail.conflict(p.name + ' is no longer active');
  return p;
}
export function stockOf(shop, productId) {
  return round3(shop.get('SELECT COALESCE(SUM(qty), 0) AS q FROM stock_moves WHERE product_id = ?', productId).q);
}
export const openShiftOf = (shop, staffId) => shop.get("SELECT * FROM shifts WHERE cashier_id = ? AND status = 'open'", staffId);
export const activeShiftOf = (shop, staffId) => shop.get("SELECT * FROM shifts WHERE cashier_id = ? AND status IN ('open','pending_review')", staffId);
export const findSale = (shop, id) => (typeof id === 'string' ? shop.get('SELECT * FROM sales WHERE id = ? OR number = ?', id, id) : null);

function paymentMethod(shop, id) {
  const m = shop.profile.paymentMethods.find((x) => x.id === id);
  if (!m) throw fail.bad('Unknown payment method "' + id + '". Use one of: ' + shop.profile.paymentMethods.map((x) => x.id).join(', '));
  return m;
}
function getSupplier(shop, id) {
  const s = typeof id === 'string' ? shop.get('SELECT * FROM suppliers WHERE id = ?', id) : null;
  if (!s) throw fail.notFound('Supplier not found: ' + id);
  return s;
}
function unitFor(shop, product, unit) {
  const u = unit ?? product.unit;
  if (!UNITS[u]) throw fail.bad('Unknown unit "' + u + '"');
  if (u !== product.unit && !shop.profile.units.includes(u)) throw fail.bad('This shop does not use "' + u + '". Use ' + product.unit);
  return u;
}

export function expectedCash(shop, shiftId) {
  const shift = shop.get('SELECT * FROM shifts WHERE id = ?', shiftId);
  const one = (sql) => shop.get(sql, shiftId).v || 0;
  const cashSales = one("SELECT SUM(total_cents) AS v FROM sales WHERE shift_id = ? AND payment_kind = 'cash'")+
    one("SELECT SUM(t.cash) v FROM tenders t JOIN sales s ON s.id=t.sale_id LEFT JOIN sale_voids v ON s.id=v.sale_id WHERE s.shift_id=? AND v.id IS NULL");
  const voidedCash = one("SELECT SUM(s.total_cents) AS v FROM sales s JOIN sale_voids v ON v.sale_id = s.id WHERE s.shift_id = ? AND s.payment_kind = 'cash'");
  const expenses = one('SELECT SUM(amount_cents) AS v FROM expenses WHERE shift_id = ?');
  const supplier = one('SELECT SUM(amount_cents) AS v FROM supplier_payments WHERE shift_id = ?');
  const collected = one('SELECT SUM(amount_cents) AS v FROM customer_payments WHERE shift_id = ?');
  const booth = one("SELECT SUM(incoming_cash_cents-outgoing_cash_cents) v FROM trades WHERE shift_id=? AND status='completed'") - one('SELECT SUM(amount) v FROM show_buys WHERE shift_id=?');
  const fees=one('SELECT sum(h.table_fee_cents) v FROM fee_drawers f JOIN shows h ON h.id=f.show_id WHERE f.shift_id=?');
  return booth + shift.opening_float_cents + cashSales - voidedCash - expenses - supplier + collected - fees - one('SELECT SUM(refund) v FROM returns_log WHERE shift_id=?');
}

export function customerBalance(shop, customerId) {
  const owed = shop.get("SELECT COALESCE(SUM(s.total_cents),0) AS v FROM sales s LEFT JOIN sale_voids v ON v.sale_id = s.id WHERE s.customer_id = ? AND s.payment_kind = 'store_credit' AND v.id IS NULL", customerId).v;
  const paid = shop.get('SELECT COALESCE(SUM(amount_cents),0) AS v FROM customer_payments WHERE customer_id = ?', customerId).v;
  return owed - paid;
}

export function priceLines(shop, lines) {
  if (!Array.isArray(lines) || lines.length === 0) throw fail.bad('Add at least one item');
  if (lines.length > 200) throw fail.bad('Too many items in one sale');
  return lines.map((line, i) => {
    if (!line || typeof line !== 'object') throw fail.bad('Item ' + (i + 1) + ' is not valid');
    if(typeof line.productId==='string')restrict(shop,line.productId);
    const product = getProduct(shop, line.productId);
    if(shop.get('SELECT 1 FROM pending_cost WHERE product_id=?',product.id))throw fail.conflict('Resolve lot cost before selling');
    const unit = unitFor(shop, product, line.unit);
    const qty = checkQuantity(line.qty, unit, 'Quantity of ' + product.name);
    const qtyBase = convert(qty, unit, product.unit);
    if (qtyBase <= 0) throw fail.bad('Quantity of ' + product.name + ' is too small');
    return { product, unit, qty, qtyBase, lineTotal: Math.round(qtyBase * product.price_cents) };
  });
}

export function estimateSaleTotal(shop, cmd) {
  try {
    const sub = priceLines(shop, cmd.lines).reduce((a, l) => a + l.lineTotal, 0);
    return sub - Math.round((sub * Number(cmd.discountPct || 0)) / 100);
  } catch { return 0; }
}
export function estimateWasteCost(shop, cmd) {
  try {
    const p = getProduct(shop, cmd.productId);
    return Math.round(convert(cmd.qty, cmd.unit ?? p.unit, p.unit) * p.cost_cents);
  } catch { return 0; }
}

function ensureStock(shop, needs) {
  if (shop.profile.limits.allowNegativeStock) return;
  for (const { product, qty } of needs.values()) {
    const have = stockOf(shop, product.id);
    if (qty > have + 1e-9) throw fail.conflict('Only ' + have + ' ' + product.unit + ' of ' + product.name + ' in stock', 'insufficient_stock');
  }
}
const move = (shop, productId, qty, kind, refId, unitCost, byId) => {
  if(kind!=='void')restrict(shop,productId);
  if(shop.get('SELECT id FROM cards WHERE product_id=?',productId)){
    if(kind==='purchase'||(kind!=='void'&&(qty!==-1||stockOf(shop,productId)!==1))) throw fail.conflict('Use card intake for each unique copy');
    shop.run('UPDATE cards SET status=? WHERE product_id=?',kind==='sale'?'sold':kind==='void'?'in_stock':'damaged',productId);
  }
  shop.run('INSERT INTO stock_moves (id, product_id, at, qty, kind, ref_id, unit_cost_cents, by_id) VALUES (?,?,?,?,?,?,?,?)', newId('mv'), productId, shop.nowIso(), round3(qty), kind, refId, unitCost, byId);
};

function dueDate(shop, supplier, localDate) {
  if (supplier.terms_type === 'cash') return localDate;
  return shop.addDays(localDate, supplier.terms_days || 7);
}

function payPurchase(shop, actor, purchase, amount, methodId, fromRegister, approvalId) {
  const m = paymentMethod(shop, methodId);
  if (m.kind === 'store_credit') throw fail.bad('Suppliers cannot be paid with store credit');
  const paid = shop.get('SELECT COALESCE(SUM(amount_cents),0) AS v FROM supplier_payments WHERE purchase_id = ?', purchase.id).v;
  const balance = purchase.total_cents - paid;
  cents(amount, 'Payment amount', { min: 1 });
  if (amount > balance) throw fail.bad('Payment of ' + shop.money(amount) + ' is more than the ' + shop.money(balance) + ' still owed on note ' + purchase.note_number);
  let shiftId = null;
  if (fromRegister) {
    if (m.kind !== 'cash') throw fail.bad('Only cash payments can come out of the register');
    const shift = openShiftOf(shop, actor.id);
    if (!shift) throw fail.conflict('Open a shift to pay from the register', 'no_open_shift');
    shiftId = shift.id;
  }
  const id = newId('pay');
  const at = shop.nowIso();
  shop.run('INSERT INTO supplier_payments (id, purchase_id, at, local_date, amount_cents, method, shift_id, by_id, approval_id) VALUES (?,?,?,?,?,?,?,?,?)', id, purchase.id, at, shop.localDate(at), amount, m.id, shiftId, actor.id, approvalId);
  return { paymentId: id, amountCents: amount, remainingCents: balance - amount };
}

// ---------- handlers ----------
export const HANDLERS = {
  'binder.change':binderChange,
  'report.export':exportReport,'day.close':closeDay,'fee.pay':payFee,
  'sale.return':refund,
  'watch.add':addWatch,'watch.stop':stopWatch,
  'card.intake': intakeFromChat,
  'intake.draft':saveDraft,
  'card.update':update, 'card.reprice':update,
  'card.suggest'(s,a,c) {
    if(c.buyCostCents!=null)throw fail.bad('Leave purchase details for the owner');
    const draft=fields({...c,stickerPriceCents:c.stickerPriceCents??0});
    const summary='Complete intake for '+draft.name;
    return {result:draft,summary,review:{kind:'card_intake_cost',reason:'Owner must supply purchase details before intake',preview:draft,payload:{type:'card.accept',draft}}};
  },
  'card.accept'(s,a,c,ctx) {
    const d=c.draft;
    return intake(s,ctx.approved.by,{name:d.name,setName:d.set_name,cardNumber:d.card_number,grading:d.grading,condition:d.condition,grade:d.grade,grader:d.grader,certNumber:d.cert_number,variant:d.variant,language:d.language,setCode:d.set_code,storageKind:d.storage_kind,storageSlot:d.storage_slot,marketCompCents:d.market_comp_cents,buyCostCents:c.buyCostCents,stickerPriceCents:c.stickerPriceCents});
  },
  'trade.quote':quote,'trade.propose':quote,'trade.approve':approve,'trade.complete':complete,
  'show.open':openShow,'show.close':closeShow,
  'context.set':setContext,
  'manifest.pack':pack,'manifest.arrive':arrive,'manifest.return':reconcile,
  'stock.access':setAccess,
  'trade.release':release,
  'sealed.buy':buySealed,
  'sealed.open':openPackage,
  'lot.buy':buyLot,'lot.pay':payLot,'lot.resolve':resolveLot,
  'trade.rules'(s,a,c) {
    const {tradeCreditPct,cashBuyPct,targetMarginPct,helperCapCents}=c;
    const trade={tradeCreditPct,cashBuyPct,targetMarginPct,helperCapCents};
    const profile={...s.profile,trade};
    if(!validateProfile(profile).ok)throw fail.bad('Invalid booth rules');
    s.setMeta('profile',JSON.stringify(profile));
    s.setMeta('profile_sha256',profileHash(profile));
    s.setMeta('operating_rules',renderOperatingRules(profile));
    return {result:trade,summary:'Updated booth trade rules'};
  },
  'shift.open'(shop, actor, cmd) {
    const show=current(shop);
    if(shop.profile.trade&&!show)throw fail.conflict('Open a show first');
    const existing = activeShiftOf(shop, actor.id);
    if (existing) throw fail.conflict(existing.status === 'open' ? 'You already have an open shift' : 'Your last shift is waiting for the owner\'s review', 'shift_exists');
    const float = cmd.floatCents === undefined ? shop.profile.shift.startingFloatCents : cents(cmd.floatCents, 'Starting float');
    const id = newId('shift');
    const at = shop.nowIso();
    shop.run("INSERT INTO shifts (id, cashier_id, opened_at, local_date, opening_float_cents, status, show_id) VALUES (?,?,?,?,?,'open',?)", id, actor.id, at, shop.localDate(at), float,show?.id??null);
    const note = float !== shop.profile.shift.startingFloatCents ? ' (rule says ' + shop.money(shop.profile.shift.startingFloatCents) + ')' : '';
    return { result: { shiftId: id, openingFloatCents: float, openedAt: at }, summary: actor.name + ' opened a shift with ' + shop.money(float) + note };
  },

  'sale.create'(shop, actor, cmd, ctx) {
    const away=shop.profile.trade&&!current(shop)&&actor.role==='owner';
    const shift = away?{id:null,show_id:null}:openShiftOf(shop, actor.id);
    if (!shift) throw fail.conflict('Open a cash shift before ringing up sales', 'no_open_shift');
    if(shop.profile.trade && !away && shift.show_id!==current(shop)?.id)throw fail.conflict('Open your show shift');
    const priced = priceLines(shop, cmd.lines);
    const needs = new Map();
    for (const l of priced) {
      const n = needs.get(l.product.id) || { product: l.product, qty: 0 };
      n.qty = round3(n.qty + l.qtyBase);
      needs.set(l.product.id, n);
    }
    for(const [id,x] of needs)requireTable(shop,id,x.qty);
    ensureStock(shop, needs);
    const subtotal = priced.reduce((a, l) => a + l.lineTotal, 0);
    const pct = cmd.discountPct === undefined || cmd.discountPct === null ? 0 : Number(cmd.discountPct);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) throw fail.bad('Discount must be between 0 and 100%');
    const discount = Math.round((subtotal * pct) / 100);
    const total = subtotal - discount;
    if(cmd.expectedTotalCents!==undefined&&cmd.expectedTotalCents!==total)
      throw fail.conflict('The order total changed. Refresh and review before taking payment.');
    const m = paymentMethod(shop, cmd.paymentMethod);
    if(m.kind==='trade')throw fail.bad('Quote a trade first');
    const electronic=['transfer','card'].includes(m.kind);
    const cash=electronic?cents(cmd.cashPartCents??0,'Cash portion'):m.kind==='cash'?total:0;
    const fee=cents(cmd.feeCents??0,'Fee');
    if(!electronic&&(cmd.cashPartCents||fee)||cash>total||fee>total-cash)throw fail.bad('Check cash portion and fee');
    if(electronic&&(cmd.confirmed===false||((cmd.cashPartCents||fee)&&cmd.confirmed!==true)))throw fail.conflict('Confirm the external payment first');
    let received = null, change = null, customerId = null;
    if (cmd.cashReceivedCents !== undefined && cmd.cashReceivedCents !== null) {
      if (m.kind !== 'cash'&&!cash) throw fail.bad('Cash received only applies to cash payments');
      received = cents(cmd.cashReceivedCents, 'Cash received');
      if (received < cash) throw fail.bad('Cash received (' + shop.money(received) + ') is less than the total (' + shop.money(cash) + ')');
      change = received - cash;
    }
    if (m.kind === 'store_credit') {
      const c = typeof cmd.customerId === 'string' ? shop.get('SELECT * FROM customers WHERE id = ?', cmd.customerId) : null;
      if (!c) throw fail.bad('Store credit needs a customer. Pick or add the customer first.');
      customerId = c.id;
    }
    const id = newId('sale');
    const number = 'S-' + String(shop.get('SELECT COUNT(*) AS n FROM sales').n + 1).padStart(6, '0');
    const at = shop.nowIso();
    shop.run('INSERT INTO sales (id, number, shift_id, cashier_id, channel, at, local_date, payment_method, payment_kind, subtotal_cents, discount_pct, discount_cents, total_cents, cash_received_cents, change_cents, customer_id, approval_id, show_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, number, shift.id, actor.id, actor.channel, at, shop.localDate(at), m.id, m.kind, subtotal, pct, discount, total, received, change, customerId, ctx.approved?.id ?? null,shift.show_id);
    if(electronic){
      shop.run('INSERT INTO tenders VALUES(?,?,?,?,?)',id,cash,total-cash,fee,actor.id);
      record(shop,actor,'sale',id,'bank',total-cash-fee);
    }
    if(cash)record(shop,actor,'sale',id,away?'cash':'drawer',cash);
    if(m.kind==='store_credit')record(shop,actor,'sale',id,'credit',total);
    for (const l of priced) {
      shop.run('INSERT INTO sale_lines (id, sale_id, product_id, name, qty, unit, qty_base, base_unit, unit_price_cents, unit_cost_cents, line_total_cents) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
        newId('ln'), id, l.product.id, l.product.name, l.qty, l.unit, l.qtyBase, l.product.unit, l.product.price_cents, l.product.cost_cents, l.lineTotal);
      move(shop, l.product.id, -l.qtyBase, 'sale', id, l.product.cost_cents, actor.id);
    }
    return {
      result: {
        saleId: id, number, at, paymentMethod: m.id, subtotalCents: subtotal, discountPct: pct, discountCents: discount, totalCents: total,
        customerReceipt:{number,at,totalCents:total,cashCents:cash,externalCents:electronic?total-cash:0,method:m.label,changeCents:change??0,items:priced.map(x=>({name:x.product.name,qty:x.qty}))},
        cashReceivedCents: received, changeCents: change, customerId,
        // Ready-to-say receipt text, so an assistant reads the shop's own numbers instead of doing the math.
        receipt: { total: shop.money(total), ...(discount ? { discount: shop.money(discount) } : {}), ...(received ? { cashReceived: shop.money(received), change: shop.money(change) } : {}),
          lines: priced.map((l) => l.qty + ' ' + l.unit + ' ' + l.product.name + ' × ' + shop.money(l.product.price_cents) + ' = ' + shop.money(l.lineTotal)) },
        lines: priced.map((l) => ({ productId: l.product.id, name: l.product.name, qty: l.qty, unit: l.unit, qtyBase: l.qtyBase, baseUnit: l.product.unit, unitPriceCents: l.product.price_cents, lineTotalCents: l.lineTotal })),
      },
      summary: 'Sale ' + number + ' · ' + shop.money(total) + ' · ' + m.label + ' · ' + priced.length + ' item' + (priced.length === 1 ? '' : 's') + (discount ? ' · ' + pct + '% off' : ''),
    };
  },

  'sale.void'(shop, actor, cmd, ctx) {
    const sale = findSale(shop, cmd.saleId);
    if(sale?.trade_id)throw fail.conflict('Trades cannot be voided as cash sales');
    if(sale&&shop.get('SELECT id FROM returns_log WHERE sale_id=?',sale.id))throw fail.conflict('Receipt has returns');
    if (!sale) throw fail.notFound('Sale not found: ' + cmd.saleId);
    if(!sale.shift_id)throw fail.conflict('Use a return for a sale outside a shift');
    const reason = text(cmd.reason, 'A reason for the void', { max: 200 });
    if (shop.get('SELECT id FROM sale_voids WHERE sale_id = ?', sale.id)) throw fail.conflict('Sale ' + sale.number + ' is already voided', 'already_voided');
    if (actor.role === 'cashier' && sale.cashier_id !== actor.id) throw fail.forbidden('You can only void sales from your own shift');
    const shift = shop.get('SELECT * FROM shifts WHERE id = ?', sale.shift_id);
    if (shift.status !== 'open') throw fail.conflict('Sale ' + sale.number + ' belongs to a closed shift. Closed shifts cannot be changed — record a refund as an expense instead.', 'shift_closed');
    const id = newId('void');
    const at = shop.nowIso();
    shop.run('INSERT INTO sale_voids (id, sale_id, at, local_date, reason, by_id, approval_id) VALUES (?,?,?,?,?,?,?)', id, sale.id, at, shop.localDate(at), reason, actor.id, ctx.approved?.id ?? null);
    for(const x of shop.all("SELECT account,amount FROM activity WHERE ref=? AND kind='sale'",sale.id))record(shop,actor,'void',id,x.account,-x.amount);
    for (const l of shop.all('SELECT * FROM sale_lines WHERE sale_id = ?', sale.id)) move(shop, l.product_id, l.qty_base, 'void', id, l.unit_cost_cents, actor.id);
    return { result: { voidId: id, saleId: sale.id, number: sale.number, refundedCents: sale.total_cents, paymentMethod: sale.payment_method }, summary: 'Voided sale ' + sale.number + ' (' + shop.money(sale.total_cents) + '): ' + reason };
  },

  'shift.close'(shop, actor, cmd) {
    const S = shop.profile.shift;
    let shift;
    if (cmd.shiftId !== undefined) {
      shift = shop.get('SELECT * FROM shifts WHERE id = ?', cmd.shiftId);
      if (!shift) throw fail.notFound('Shift not found');
      if (actor.role !== 'owner' && shift.cashier_id !== actor.id) throw fail.forbidden('You can only close your own shift');
    } else shift = activeShiftOf(shop, actor.id);
    if (!shift) throw fail.conflict('You have no open shift', 'no_open_shift');
    if (shift.status === 'closed') throw fail.conflict('This shift is already closed and can no longer be changed', 'shift_closed');
    if (shift.status === 'pending_review') throw fail.conflict('This shift is already waiting for the owner\'s review', 'shift_pending');
    const counted = cents(cmd.countedCents, 'Counted cash');
    const note = text(cmd.note, 'Note', { max: 300, optional: true });
    const expected = expectedCash(shop, shift.id);
    const diff = counted - expected;
    const over = Math.abs(diff) > S.discrepancyToleranceCents;
    if (over && S.requireNoteOverTolerance && !note) throw new ShopError(422, 'recount_or_note', 'The count does not match what the system expects. Please count the drawer again. If your count is right, close again and add a short note.');
    const ownerUi = actor.role === 'owner' && actor.channel === 'ui';
    const status = ownerUi || (!over && S.autoCloseWithinTolerance) ? 'closed' : 'pending_review';
    const at = shop.nowIso();
    shop.run('UPDATE shifts SET status = ?, counted_cents = ?, expected_cents = ?, discrepancy_cents = ?, close_note = ?, submitted_at = ?, closed_at = ?, closed_by = ? WHERE id = ?',
      status, counted, expected, diff, note, at, status === 'closed' ? at : null, status === 'closed' ? actor.id : null, shift.id);
    const cashierName = shop.get('SELECT name FROM staff WHERE id = ?', shift.cashier_id)?.name;
    const full = { shiftId: shift.id, cashier: cashierName, status, countedCents: counted, expectedCents: expected, discrepancyCents: diff, withinTolerance: !over, note };
    const blind = { shiftId: shift.id, status, countedCents: counted, message: status === 'closed' ? 'Shift closed. Thank you!' : 'Count submitted. The owner will review it and confirm the close.' };
    const reveal = actor.role === 'owner' || !S.blindCount;
    return {
      result: reveal ? full : blind,
      summary: (status === 'closed' ? 'Closed' : 'Submitted for review') + ' shift of ' + cashierName + ': counted ' + shop.money(counted) + ', expected ' + shop.money(expected) + ', difference ' + shop.money(diff),
      review: status === 'pending_review' ? {
        kind: 'shift.confirm',
        payload: { type: 'shift.confirm', shiftId: shift.id },
        reason: over ? 'Cash difference of ' + shop.money(diff) + ' (allowed: ' + shop.money(S.discrepancyToleranceCents) + ')' : 'This shop requires the owner to confirm every close',
        preview: full,
      } : null,
    };
  },

  'shift.confirm'(shop, actor, cmd, ctx) {
    const shift = shop.get('SELECT * FROM shifts WHERE id = ?', cmd.shiftId);
    if (!shift || shift.status !== 'pending_review') throw fail.conflict('This shift is not waiting for review');
    const at = shop.nowIso();
    shop.run("UPDATE shifts SET status = 'closed', closed_at = ?, closed_by = ? WHERE id = ?", at, ctx.approved?.by?.id ?? actor.id, shift.id);
    return { result: { shiftId: shift.id, status: 'closed', discrepancyCents: shift.discrepancy_cents }, summary: 'Owner confirmed shift close with difference ' + shop.money(shift.discrepancy_cents) };
  },

  'shift.reopen'(shop, actor, cmd) {
    const shift = shop.get('SELECT * FROM shifts WHERE id = ?', cmd.shiftId);
    if (!shift || shift.status !== 'pending_review') throw fail.conflict('This shift is not waiting for review');
    shop.run("UPDATE shifts SET status = 'open', counted_cents = NULL, expected_cents = NULL, discrepancy_cents = NULL, close_note = NULL, submitted_at = NULL WHERE id = ?", shift.id);
    return { result: { shiftId: shift.id, status: 'open' }, summary: 'Owner sent the shift back for a recount' };
  },

  'waste.log'(shop, actor, cmd, ctx) {
    const p = getProduct(shop, cmd.productId);
    const unit = unitFor(shop, p, cmd.unit);
    const qty = checkQuantity(cmd.qty, unit);
    const qtyBase = convert(qty, unit, p.unit);
    const reason = shop.profile.wasteReasons.find((w) => w.id === cmd.reason);
    if (!reason) throw fail.bad('Pick a waste reason: ' + shop.profile.wasteReasons.map((w) => w.id).join(', '));
    const note = text(cmd.note, 'Note', { max: 300, optional: true });
    ensureStock(shop, new Map([[p.id, { product: p, qty: qtyBase }]]));
    const cost = Math.round(qtyBase * p.cost_cents);
    const shift = openShiftOf(shop, actor.id);
    const id = newId('waste');
    const at = shop.nowIso();
    shop.run('INSERT INTO waste (id, product_id, at, local_date, qty, unit, entered_qty, entered_unit, reason, cost_cents, note, by_id, shift_id, approval_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      id, p.id, at, shop.localDate(at), qtyBase, p.unit, qty, unit, reason.id, cost, note, actor.id, shift?.id ?? null, ctx.approved?.id ?? null);
    move(shop, p.id, -qtyBase, 'waste', id, p.cost_cents, actor.id);
    record(shop,actor,'loss',id,'none',0);
    const result = { wasteId: id, product: p.name, qty: qtyBase, unit: p.unit, reason: reason.label };
    if (actor.role === 'owner') result.costCents = cost;
    return { result, summary: 'Waste: ' + qtyBase + ' ' + p.unit + ' of ' + p.name + ' (' + reason.label + ')' + (note ? ' — ' + note : '') };
  },

  'expense.create'(shop, actor, cmd, ctx) {
    const cat = shop.profile.expenseCategories.find((c) => c.id === cmd.category);
    if (!cat) throw fail.bad('Pick an expense category: ' + shop.profile.expenseCategories.map((c) => c.id).join(', '));
    const description = text(cmd.description, 'Description', { max: 200 });
    const amount = cents(cmd.amountCents, 'Amount', { min: 1 });
    const m = paymentMethod(shop, cmd.method ?? shop.profile.paymentMethods.find((x) => x.kind === 'cash')?.id);
    if (m.kind==='trade')throw fail.bad('Select a payment method for this expense');
    const event=current(shop);
    if (m.kind === 'store_credit') throw fail.bad('Expenses cannot be paid with store credit');
    if (actor.role === 'cashier' && m.kind !== 'cash') throw fail.forbidden('Cashiers can only record cash expenses paid from the register');
    let shiftId = null;
    if (m.kind === 'cash') {
      const shift = openShiftOf(shop, actor.id);
      if ((actor.role === 'cashier'||event) && !shift) throw fail.conflict('Open your shift first: cash expenses come out of the register', 'no_open_shift');
      shiftId = shift?.id ?? null;
    }
    const id = newId('exp');
    const at = shop.nowIso();
    shop.run('INSERT INTO expenses (id, at, local_date, category, description, amount_cents, method, shift_id, by_id, approval_id) VALUES (?,?,?,?,?,?,?,?,?,?)', id, at, shop.localDate(at), cat.id, description, amount, m.id, shiftId, actor.id, ctx.approved?.id ?? null);
    if(event)shop.run('INSERT INTO show_expenses(expense_id,show_id) VALUES (?,?)',id,event.id);
    record(shop,actor,'expense',id,m.kind==='cash'?(shiftId?'drawer':'cash'):'bank',-amount);
    return { result: { expenseId: id, amountCents: amount, category: cat.label, fromRegister: Boolean(shiftId) }, summary: 'Expense ' + shop.money(amount) + ' · ' + cat.label + ' · ' + description + (shiftId ? ' (from register)' : '') };
  },

  'customer.create'(shop, actor, cmd) {
    const name = text(cmd.name, 'Customer name', { max: 80 });
    if (shop.get('SELECT id FROM customers WHERE lower(name) = lower(?)', name)) throw fail.conflict('A customer named ' + name + ' already exists');
    const limit = actor.role === 'owner' && cmd.creditLimitCents !== undefined ? cents(cmd.creditLimitCents, 'Credit limit') : shop.profile.limits.storeCreditLimitCents;
    const id = newId('cust');
    shop.run('INSERT INTO customers (id, name, credit_limit_cents, created_at) VALUES (?,?,?,?)', id, name, limit, shop.nowIso());
    return { result: { customerId: id, name, creditLimitCents: limit }, summary: 'New store-credit customer ' + name + ' (limit ' + shop.money(limit) + ')' };
  },

  'customer.payment'(shop, actor, cmd) {
    const c = typeof cmd.customerId === 'string' ? shop.get('SELECT * FROM customers WHERE id = ?', cmd.customerId) : null;
    if (!c) throw fail.notFound('Customer not found');
    const amount = cents(cmd.amountCents, 'Amount', { min: 1 });
    const owed = customerBalance(shop, c.id);
    if (amount > owed) throw fail.bad(c.name + ' only owes ' + shop.money(owed));
    const m = paymentMethod(shop, cmd.method ?? 'cash');
    if (m.kind === 'store_credit') throw fail.bad('Pay store credit with cash, card or transfer');
    let shiftId = null;
    if (m.kind === 'cash') {
      const shift = openShiftOf(shop, actor.id);
      if (!shift) throw fail.conflict('Open a shift to take cash', 'no_open_shift');
      shiftId = shift.id;
    }
    const at = shop.nowIso();
    const id = newId('cpay');
    shop.run('INSERT INTO customer_payments (id, customer_id, at, local_date, amount_cents, method, shift_id, by_id) VALUES (?,?,?,?,?,?,?,?)', id, c.id, at, shop.localDate(at), amount, m.id, shiftId, actor.id);
    return { result: { paymentId: id, customer: c.name, amountCents: amount, stillOwedCents: owed - amount }, summary: c.name + ' paid ' + shop.money(amount) + ' of store credit (' + m.label + ')' };
  },

  'purchase.receive'(shop, actor, cmd, ctx) {
    const supplier = getSupplier(shop, cmd.supplierId);
    const noteNumber = text(cmd.noteNumber, 'Supplier note number', { max: 40 });
    if (shop.get('SELECT id FROM purchases WHERE supplier_id = ? AND note_number = ?', supplier.id, noteNumber)) throw fail.conflict('Note ' + noteNumber + ' from ' + supplier.name + ' is already recorded', 'duplicate_note');
    if (!Array.isArray(cmd.lines) || cmd.lines.length === 0) throw fail.bad('Add at least one line from the delivery note');
    const lines = cmd.lines.map((l, i) => {
      const p = getProduct(shop, l?.productId);
      const unit = unitFor(shop, p, l.unit);
      const qty = checkQuantity(l.qty, unit, 'Quantity on line ' + (i + 1));
      const qtyBase = convert(qty, unit, p.unit);
      let total;
      if (l.lineTotalCents !== undefined) total = cents(l.lineTotalCents, 'Line total on line ' + (i + 1));
      else total = Math.round(qty * cents(l.unitCostCents, 'Unit cost on line ' + (i + 1)));
      return { p, qtyBase, total, unitCost: Math.round(total / qtyBase) };
    });
    let po = null;
    if (cmd.purchaseOrderId !== undefined) {
      po = shop.get('SELECT * FROM purchase_orders WHERE id = ?', cmd.purchaseOrderId);
      if (!po || po.status !== 'ordered' || po.supplier_id !== supplier.id) throw fail.bad('That purchase order is not open for this supplier');
    }
    const total = lines.reduce((a, l) => a + l.total, 0);
    const id = newId('pur');
    const at = shop.nowIso();
    const local = shop.localDate(at);
    const due = dueDate(shop, supplier, local);
    shop.run('INSERT INTO purchases (id, supplier_id, note_number, at, local_date, total_cents, due_date, received_by, purchase_order_id) VALUES (?,?,?,?,?,?,?,?,?)', id, supplier.id, noteNumber, at, local, total, due, actor.id, po?.id ?? null);
    const costChanges = [];
    for (const l of lines) {
      const before = Math.max(0, stockOf(shop, l.p.id));
      const current = shop.get('SELECT cost_cents, price_cents FROM products WHERE id = ?', l.p.id);
      const newCost = before > 0 ? Math.round((before * current.cost_cents + l.qtyBase * l.unitCost) / (before + l.qtyBase)) : l.unitCost;
      shop.run('INSERT INTO purchase_lines (id, purchase_id, product_id, qty, unit_cost_cents, line_total_cents) VALUES (?,?,?,?,?,?)', newId('pl'), id, l.p.id, l.qtyBase, l.unitCost, l.total);
      shop.run('UPDATE products SET cost_cents = ?, updated_at = ? WHERE id = ?', newCost, at, l.p.id);
      move(shop, l.p.id, l.qtyBase, 'purchase', id, l.unitCost, actor.id);
      if (newCost !== current.cost_cents) costChanges.push({ productId: l.p.id, name: l.p.name, oldCostCents: current.cost_cents, newCostCents: newCost, priceCents: current.price_cents, belowCost: current.price_cents < newCost });
    }
    if (po) shop.run("UPDATE purchase_orders SET status = 'received' WHERE id = ?", po.id);
    let payment = null;
    if (cmd.paidNow) payment = payPurchase(shop, actor, { id, total_cents: total, note_number: noteNumber }, cmd.paidNow.amountCents, cmd.paidNow.method, cmd.paidNow.fromRegister, ctx.approved?.id ?? null);
    const result = { purchaseId: id, supplier: supplier.name, noteNumber, totalCents: total, dueDate: due, lines: lines.length, payment };
    if (actor.role === 'owner') {
      result.costChanges = costChanges;
      result.warnings = costChanges.filter((c) => c.belowCost).map((c) => c.name + ' now costs ' + shop.money(c.newCostCents) + ' but sells for ' + shop.money(c.priceCents) + '. Consider a price change.');
    }
    return { result, summary: 'Received note ' + noteNumber + ' from ' + supplier.name + ': ' + shop.money(total) + ', due ' + due + (payment ? ', paid ' + shop.money(payment.amountCents) : '') };
  },

  'supplier.pay'(shop, actor, cmd, ctx) {
    const purchase = typeof cmd.purchaseId === 'string' ? shop.get('SELECT * FROM purchases WHERE id = ?', cmd.purchaseId) : null;
    if (!purchase) throw fail.notFound('Supplier note not found');
    const supplier = getSupplier(shop, purchase.supplier_id);
    const out = payPurchase(shop, actor, purchase, cmd.amountCents, cmd.method, cmd.fromRegister, ctx.approved?.id ?? null);
    return { result: { ...out, supplier: supplier.name, noteNumber: purchase.note_number }, summary: 'Paid ' + shop.money(out.amountCents) + ' to ' + supplier.name + ' for note ' + purchase.note_number + ' (' + shop.money(out.remainingCents) + ' left)' };
  },

  'price.change'(shop, actor, cmd, ctx) {
    const p = getProduct(shop, cmd.productId);
    const price = cents(cmd.newPriceCents, 'New price', { min: 1 });
    if (price === p.price_cents) throw fail.bad(p.name + ' already costs ' + shop.money(price));
    const reason = text(cmd.reason, 'Reason', { max: 200, optional: true });
    const at = shop.nowIso();
    shop.run('INSERT INTO price_changes (id, product_id, at, old_price_cents, new_price_cents, reason, by_id, approval_id) VALUES (?,?,?,?,?,?,?,?)', newId('pc'), p.id, at, p.price_cents, price, reason, actor.id, ctx.approved?.id ?? null);
    shop.run('UPDATE products SET price_cents = ?, updated_at = ? WHERE id = ?', price, at, p.id);
    shop.run('UPDATE cards SET sticker_price_cents=? WHERE product_id=?',price,p.id);
    const marginPct = price > 0 ? Math.round(((price - p.cost_cents) / price) * 1000) / 10 : 0;
    return {
      result: { productId: p.id, name: p.name, unit: p.unit, oldPriceCents: p.price_cents, newPriceCents: price, costCents: p.cost_cents, marginPct, warning: price < p.cost_cents ? 'The new price is below cost' : null },
      summary: 'Price of ' + p.name + ': ' + shop.money(p.price_cents) + ' → ' + shop.money(price) + ' per ' + p.unit + (reason ? ' (' + reason + ')' : ''),
    };
  },

  'product.upsert'(shop, actor, cmd, ctx) {
    const name = text(cmd.name, 'Product name', { max: 80 });
    const cat = shop.get('SELECT * FROM categories WHERE id = ?', cmd.categoryId);
    if (!cat) throw fail.bad('Unknown category "' + cmd.categoryId + '"');
    const unit = cmd.unit ?? cat.default_unit;
    if (!shop.profile.units.includes(unit)) throw fail.bad('This shop does not use "' + unit + '"');
    const price = cents(cmd.priceCents, 'Price');
    const minStock = cmd.minStock === undefined ? 0 : Number(cmd.minStock);
    if (!Number.isFinite(minStock) || minStock < 0) throw fail.bad('Minimum stock must be zero or more');
    const packSize = cmd.packSize === undefined ? 1 : Number(cmd.packSize);
    if (!Number.isFinite(packSize) || packSize <= 0) throw fail.bad('Pack size must be greater than zero');
    if (cmd.supplierId !== undefined && cmd.supplierId !== null) getSupplier(shop, cmd.supplierId);
    const at = shop.nowIso();
    const existing = cmd.id ? shop.get('SELECT * FROM products WHERE id = ?', cmd.id) : null;
    if (existing) {
      if(shop.get('SELECT id FROM cards WHERE product_id=?',existing.id))throw fail.conflict('Edit this copy from Show Case');
      const hasHistory = shop.get('SELECT 1 AS x FROM stock_moves WHERE product_id = ? LIMIT 1', existing.id);
      if (unit !== existing.unit && hasHistory) throw fail.conflict('The unit of ' + existing.name + ' cannot change because it already has history. Create a new product instead.');
      if (price !== existing.price_cents) shop.run('INSERT INTO price_changes (id, product_id, at, old_price_cents, new_price_cents, reason, by_id, approval_id) VALUES (?,?,?,?,?,?,?,?)', newId('pc'), existing.id, at, existing.price_cents, price, 'catalog update', actor.id, ctx.approved?.id ?? null);
      shop.run('UPDATE products SET name = ?, category_id = ?, unit = ?, price_cents = ?, min_stock = ?, supplier_id = ?, pack_size = ?, active = ?, updated_at = ? WHERE id = ?',
        name, cat.id, unit, price, minStock, cmd.supplierId ?? existing.supplier_id, packSize, cmd.active === false ? 0 : 1, at, existing.id);
      return { result: { productId: existing.id, created: false }, summary: 'Updated product ' + name };
    }
    let id = cmd.id || slug(name);
    if (shop.get('SELECT id FROM products WHERE id = ?', id)) id = id + '-' + newId('p').slice(2, 6);
    const cost = cmd.costCents === undefined ? 0 : cents(cmd.costCents, 'Cost');
    shop.run('INSERT INTO products (id, sku, name, category_id, unit, price_cents, cost_cents, min_stock, supplier_id, pack_size, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)',
      id, cmd.sku ?? null, name, cat.id, unit, price, cost, minStock, cmd.supplierId ?? null, packSize, at, at);
    return { result: { productId: id, created: true }, summary: 'Added product ' + name + ' at ' + shop.money(price) + ' per ' + unit };
  },

  'stock.count'(shop, actor, cmd, ctx) {
    const p = getProduct(shop, cmd.productId);
    const unit = unitFor(shop, p, cmd.unit);
    if (typeof cmd.countedQty !== 'number' || !Number.isFinite(cmd.countedQty) || cmd.countedQty < 0) throw fail.bad('Counted quantity must be zero or more');
    const counted = convert(cmd.countedQty, unit, p.unit);
    const system = stockOf(shop, p.id);
    const delta = round3(counted - system);
    const note = text(cmd.note, 'Note', { max: 300, optional: true });
    const id = newId('cnt');
    const at = shop.nowIso();
    shop.run('INSERT INTO stock_counts (id, product_id, at, local_date, counted_qty, system_qty, delta, note, by_id, approval_id) VALUES (?,?,?,?,?,?,?,?,?,?)', id, p.id, at, shop.localDate(at), counted, system, delta, note, actor.id, ctx.approved?.id ?? null);
    if (delta !== 0) move(shop, p.id, delta, 'count', id, p.cost_cents, actor.id);
    const value = Math.round(delta * p.cost_cents);
    return { result: { countId: id, product: p.name, unit: p.unit, systemQty: system, countedQty: counted, delta, valueCents: value }, summary: 'Stock count ' + p.name + ': system ' + system + ', counted ' + counted + ' ' + p.unit + ' (' + (delta >= 0 ? '+' : '') + delta + ', ' + shop.money(value) + ')' };
  },

  'purchase.order'(shop, actor, cmd, ctx) {
    const supplier = getSupplier(shop, cmd.supplierId);
    if (!Array.isArray(cmd.lines) || cmd.lines.length === 0) throw fail.bad('Add at least one product to the order');
    const lines = cmd.lines.map((l) => {
      const p = getProduct(shop, l?.productId);
      const qty = checkQuantity(l.qty, p.unit, 'Quantity of ' + p.name);
      return { productId: p.id, name: p.name, qty, unit: p.unit, estCostCents: Math.round(qty * p.cost_cents) };
    });
    const est = lines.reduce((a, l) => a + l.estCostCents, 0);
    const note = text(cmd.note, 'Note', { max: 300, optional: true });
    const id = newId('po');
    shop.run("INSERT INTO purchase_orders (id, supplier_id, at, lines, est_total_cents, note, status, by_id, approval_id) VALUES (?,?,?,?,?,?,'ordered',?,?)", id, supplier.id, shop.nowIso(), JSON.stringify(lines), est, note, actor.id, ctx.approved?.id ?? null);
    return { result: { purchaseOrderId: id, supplier: supplier.name, lines, estTotalCents: est }, summary: 'Purchase order to ' + supplier.name + ': ' + lines.map((l) => l.qty + ' ' + l.unit + ' ' + l.name).join(', ') + ' (≈' + shop.money(est) + ')' };
  },

  'settings.update'(shop, actor, cmd) {
    if (!cmd.changes || typeof cmd.changes !== 'object' || Array.isArray(cmd.changes) || Object.keys(cmd.changes).length === 0) throw fail.bad('List the settings to change');
    const next = structuredClone(shop.profile);
    const applied = [];
    for (const [path, value] of Object.entries(cmd.changes)) {
      if (!EDITABLE_SETTINGS.includes(path)) throw fail.bad('"' + path + '" cannot be changed here. Editable: ' + EDITABLE_SETTINGS.join(', '));
      const [group, key] = path.split('.');
      applied.push({ path, from: next[group][key], to: value });
      next[group][key] = value;
    }
    const v = validateProfile(next);
    if (!v.ok) throw fail.bad('Those settings are not valid', v.errors);
    shop.setMeta('profile', JSON.stringify(v.profile));
    shop.setMeta('operating_rules', renderOperatingRules(v.profile));
    return { result: { applied }, summary: 'Rules changed: ' + applied.map((a) => a.path + ' ' + JSON.stringify(a.from) + ' → ' + JSON.stringify(a.to)).join('; ') };
  },
};
