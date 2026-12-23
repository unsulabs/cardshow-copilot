// Read models: catalog, shifts, payables, margins, leaks and reports. Role-aware.
import { compatibleUnits, round3 } from './units.mjs';
import { expectedCash, customerBalance } from './commands.mjs';

const pct = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : 0);

export function stockMap(shop) {
  const m = new Map();
  for (const r of shop.all('SELECT product_id, SUM(qty) AS q FROM stock_moves GROUP BY product_id')) m.set(r.product_id, round3(r.q));
  return m;
}

function range(shop, days, endDate) {
  const to = endDate || shop.today();
  return { from: shop.addDays(to, -(days - 1)), to };
}

/** Units sold per day over the reorder window (completed days before today, plus today). */
export function velocityMap(shop, days = shop.profile.reorder.velocityWindowDays) {
  const today = shop.today();
  const from = shop.addDays(today, -days);
  const rows = shop.all('SELECT l.product_id, SUM(l.qty_base) AS q, COUNT(DISTINCT s.local_date) AS d FROM sale_lines l JOIN sales s ON s.id = l.sale_id LEFT JOIN sale_voids v ON v.sale_id = s.id WHERE v.id IS NULL AND s.local_date >= ? AND s.local_date < ? GROUP BY l.product_id', from, today);
  const m = new Map();
  for (const r of rows) m.set(r.product_id, round3(r.q / days));
  return m;
}

export function catalog(shop, role) {
  const pending=new Set(shop.all('SELECT product_id FROM pending_cost').map(x=>x.product_id));
  const stock = stockMap(shop);
  const vel = velocityMap(shop);
  const cats = new Map(shop.all('SELECT * FROM categories').map((c) => [c.id, c]));
  return shop.all('SELECT * FROM products WHERE active = 1 AND id NOT IN (SELECT product_id FROM personal_stock) ORDER BY category_id, name').map((p) => {
    const qty = stock.get(p.id) ?? 0;
    const v = vel.get(p.id) ?? 0;
    const item = {
      id: p.id, sku: p.sku, name: p.name, categoryId: p.category_id, category: cats.get(p.category_id)?.name ?? p.category_id,
      unit: p.unit, sellUnits: compatibleUnits(p.unit, shop.profile.units), priceCents: p.price_cents,
      price: shop.money(p.price_cents) + ' / ' + p.unit, // ready to say: assistants never convert cents themselves
      stock: qty, minStock: p.min_stock, low: p.min_stock > 0 && qty <= p.min_stock, outOfStock: qty <= 0,
    };
    if (role === 'owner') Object.assign(item, {
      costCents: p.cost_cents, marginPct: pct(p.price_cents - p.cost_cents, p.price_cents), belowCost: p.cost_cents > p.price_cents,
      stockValueCents: Math.round(Math.max(0, qty) * p.cost_cents), velocityPerDay: v, daysOfCover: v > 0 ? Math.round((qty / v) * 10) / 10 : null,
      supplierId: p.supplier_id, packSize: p.pack_size, perishable: Boolean(cats.get(p.category_id)?.perishable),
    });
    if(role==='owner'&&pending.has(p.id))Object.assign(item,{costCents:null,marginPct:null,stockValueCents:null,belowCost:null});
    return item;
  });
}

export function categories(shop) {
  return shop.all('SELECT id, name, default_unit AS defaultUnit, perishable, expected_shrink_pct AS expectedShrinkPct FROM categories WHERE active = 1 ORDER BY sort').map((c) => ({ ...c, perishable: Boolean(c.perishable) }));
}

function shiftTotals(shop, shiftId) {
  const byMethod = shop.all('SELECT s.payment_method AS method, COUNT(*) AS tickets, SUM(s.total_cents) AS total FROM sales s LEFT JOIN sale_voids v ON v.sale_id = s.id WHERE s.shift_id = ? AND v.id IS NULL GROUP BY s.payment_method', shiftId);
  const voids = shop.get('SELECT COUNT(*) AS n, COALESCE(SUM(s.total_cents),0) AS total FROM sale_voids v JOIN sales s ON s.id = v.sale_id WHERE s.shift_id = ?', shiftId);
  return { byMethod, voids, tickets: byMethod.reduce((a, r) => a + r.tickets, 0), salesCents: byMethod.reduce((a, r) => a + r.total, 0) };
}

/** What a cashier may see about their own shift: no expected cash when the count is blind. */
export function myShift(shop, actor) {
  const shift = shop.get("SELECT * FROM shifts WHERE cashier_id = ? AND status IN ('open','pending_review') ORDER BY opened_at DESC LIMIT 1", actor.id);
  const last = shop.get("SELECT id, status, closed_at, counted_cents FROM shifts WHERE cashier_id = ? AND status = 'closed' ORDER BY closed_at DESC LIMIT 1", actor.id);
  if (!shift) return { open: false, lastClosed: last ?? null, startingFloatCents: shop.profile.shift.startingFloatCents };
  const t = shiftTotals(shop, shift.id);
  const blind = shop.profile.shift.blindCount && actor.role !== 'owner';
  const kinds = new Map(shop.profile.paymentMethods.map((m) => [m.id, m]));
  const out = {
    open: shift.status === 'open', status: shift.status, shiftId: shift.id, openedAt: shift.opened_at, openingFloatCents: shift.opening_float_cents,
    tickets: t.tickets, voids: t.voids.n,
    nonCash: t.byMethod.filter((r) => kinds.get(r.method)?.kind !== 'cash').map((r) => ({ method: kinds.get(r.method)?.label ?? r.method, tickets: r.tickets, totalCents: r.total })),
    blindCount: shop.profile.shift.blindCount,
  };
  if (!blind) Object.assign(out, { byMethod: t.byMethod, salesCents: t.salesCents, expectedCashCents: expectedCash(shop, shift.id) });
  return out;
}

export function shifts(shop, { limit = 60 } = {}) {
  return shop.all('SELECT sh.*, st.name AS cashier FROM shifts sh JOIN staff st ON st.id = sh.cashier_id ORDER BY sh.opened_at DESC LIMIT ?', limit).map((s) => {
    const t = shiftTotals(shop, s.id);
    return { ...s, tickets: t.tickets, salesCents: t.salesCents, voids: t.voids.n, expected_now_cents: s.status === 'open' ? expectedCash(shop, s.id) : s.expected_cents };
  });
}

export function sales(shop, actor, { date, limit = 200 } = {}) {
  const d = date || shop.today();
  const own = actor.role === 'cashier';
  const rows = shop.all('SELECT s.*, st.name AS cashier, v.reason AS void_reason, v.at AS voided_at FROM sales s JOIN staff st ON st.id = s.cashier_id LEFT JOIN sale_voids v ON v.sale_id = s.id WHERE s.local_date = ? ' + (own ? 'AND s.cashier_id = ? ' : '') + 'ORDER BY s.at DESC LIMIT ?', ...(own ? [d, actor.id, limit] : [d, limit]));
  return rows.map((s) => {
    const lines = shop.all('SELECT name, qty, unit, qty_base, base_unit, unit_price_cents, line_total_cents' + (own ? '' : ', unit_cost_cents') + ' FROM sale_lines WHERE sale_id = ?', s.id);
    return { id: s.id, number: s.number, at: s.at, cashier: s.cashier, channel: s.channel, paymentMethod: s.payment_method, totalCents: s.total_cents, discountCents: s.discount_cents, changeCents: s.change_cents, voided: Boolean(s.voided_at), voidReason: s.void_reason, lines };
  });
}

export function wasteLog(shop, actor, { days = 14 } = {}) {
  const { from } = range(shop, days);
  const reasons = new Map(shop.profile.wasteReasons.map((w) => [w.id, w.label]));
  return shop.all('SELECT w.*, p.name AS product, st.name AS by_name FROM waste w JOIN products p ON p.id = w.product_id JOIN staff st ON st.id = w.by_id WHERE w.local_date >= ? ORDER BY w.at DESC', from)
    .map((w) => ({ id: w.id, at: w.at, product: w.product, qty: w.qty, unit: w.unit, reason: reasons.get(w.reason) ?? w.reason, note: w.note, by: w.by_name, ...(actor.role === 'owner' ? { costCents: w.cost_cents } : {}) }));
}

export function expenses(shop, { days = 14 } = {}) {
  const { from } = range(shop, days);
  const cats = new Map(shop.profile.expenseCategories.map((c) => [c.id, c.label]));
  return shop.all('SELECT e.*, st.name AS by_name FROM expenses e JOIN staff st ON st.id = e.by_id WHERE e.local_date >= ? ORDER BY e.at DESC', from)
    .map((e) => ({ id: e.id, at: e.at, category: cats.get(e.category) ?? e.category, description: e.description, amountCents: e.amount_cents, method: e.method, fromRegister: Boolean(e.shift_id), by: e.by_name }));
}

export function customers(shop) {
  return shop.all('SELECT * FROM customers ORDER BY name').map((c) => ({ id: c.id, name: c.name, creditLimitCents: c.credit_limit_cents, owedCents: customerBalance(shop, c.id) }));
}

export function suppliers(shop) {
  return shop.all('SELECT * FROM suppliers WHERE active = 1 ORDER BY name').map((s) => ({ id: s.id, name: s.name, terms: s.terms_type, termsDays: s.terms_days, leadTimeDays: s.lead_time_days, phone: s.phone }));
}

export function payables(shop) {
  const today = shop.today();
  const rows = shop.all('SELECT p.*, s.name AS supplier, (SELECT COALESCE(SUM(amount_cents),0) FROM supplier_payments sp WHERE sp.purchase_id = p.id) AS paid FROM purchases p JOIN suppliers s ON s.id = p.supplier_id ORDER BY p.due_date, p.at');
  const notes = rows.map((p) => {
    const balance = p.total_cents - p.paid;
    const daysToDue = Math.round((Date.parse(p.due_date) - Date.parse(today)) / 86_400_000);
    const status = balance <= 0 ? 'paid' : daysToDue < 0 ? 'overdue' : daysToDue <= 2 ? 'due_soon' : 'open';
    return { id: p.id, supplierId: p.supplier_id, supplier: p.supplier, noteNumber: p.note_number, receivedOn: p.local_date, dueDate: p.due_date, totalCents: p.total_cents, paidCents: p.paid, balanceCents: balance, daysToDue, status };
  });
  const open = notes.filter((n) => n.balanceCents > 0);
  const bySupplier = {};
  for (const n of open) bySupplier[n.supplier] = (bySupplier[n.supplier] || 0) + n.balanceCents;
  return {
    notes, open,
    totals: {
      outstandingCents: open.reduce((a, n) => a + n.balanceCents, 0),
      overdueCents: open.filter((n) => n.status === 'overdue').reduce((a, n) => a + n.balanceCents, 0),
      dueNext7Cents: open.filter((n) => n.daysToDue >= 0 && n.daysToDue <= 7).reduce((a, n) => a + n.balanceCents, 0),
      overdueNotes: open.filter((n) => n.status === 'overdue').length,
    },
    bySupplier: Object.entries(bySupplier).map(([supplier, cents]) => ({ supplier, balanceCents: cents })),
  };
}

export function purchases(shop, { days = 30 } = {}) {
  const { from } = range(shop, days);
  return shop.all('SELECT p.*, s.name AS supplier FROM purchases p JOIN suppliers s ON s.id = p.supplier_id WHERE p.local_date >= ? ORDER BY p.at DESC', from).map((p) => ({
    id: p.id, supplier: p.supplier, noteNumber: p.note_number, receivedOn: p.local_date, totalCents: p.total_cents, dueDate: p.due_date,
    lines: shop.all('SELECT l.qty, l.unit_cost_cents, l.line_total_cents, pr.name, pr.unit FROM purchase_lines l JOIN products pr ON pr.id = l.product_id WHERE l.purchase_id = ?', p.id),
  }));
}

export function purchaseOrders(shop) {
  return shop.all('SELECT o.*, s.name AS supplier FROM purchase_orders o JOIN suppliers s ON s.id = o.supplier_id ORDER BY o.at DESC LIMIT 50').map((o) => ({ ...o, lines: JSON.parse(o.lines) }));
}

/** Suggested orders per supplier, from stock on hand, sales velocity, lead time and target cover. */
export function reorder(shop) {
  const stock = stockMap(shop);
  const vel = velocityMap(shop);
  const target = shop.profile.reorder.targetDaysOfCover;
  const sup = new Map(shop.all('SELECT * FROM suppliers').map((s) => [s.id, s]));
  const groups = new Map();
  for (const p of shop.all('SELECT * FROM products WHERE active = 1 AND id NOT IN (SELECT product_id FROM personal_stock)')) {
    const qty = stock.get(p.id) ?? 0;
    const v = vel.get(p.id) ?? 0;
    const s = sup.get(p.supplier_id);
    const lead = s?.lead_time_days ?? 1;
    const need = v * (target + lead) - qty;
    const belowMin = p.min_stock > 0 && qty <= p.min_stock;
    if (need <= 0 && !belowMin) continue;
    const raw = Math.max(need, belowMin ? p.min_stock * 2 - qty : 0);
    if (raw <= 0) continue;
    const suggest = round3(Math.ceil(raw / p.pack_size) * p.pack_size);
    const key = s?.id ?? 'none';
    if (!groups.has(key)) groups.set(key, { supplierId: s?.id ?? null, supplier: s?.name ?? 'No supplier set', leadTimeDays: lead, lines: [], estTotalCents: 0 });
    const g = groups.get(key);
    const est = Math.round(suggest * p.cost_cents);
    g.lines.push({ productId: p.id, name: p.name, unit: p.unit, stock: qty, velocityPerDay: v, daysOfCover: v > 0 ? Math.round((qty / v) * 10) / 10 : null, suggestQty: suggest, estCostCents: est, reason: belowMin ? 'below minimum stock' : 'will run out before the next delivery' });
    g.estTotalCents += est;
  }
  return { targetDaysOfCover: target, suggestions: [...groups.values()].sort((a, b) => b.estTotalCents - a.estTotalCents) };
}

export function lowStock(shop) {
  return catalog(shop, 'owner').filter((p) => p.low || p.outOfStock || (p.daysOfCover !== null && p.daysOfCover < 1));
}

function saleLineRows(shop, from, to) {
  return shop.all('SELECT l.*, s.total_cents, s.subtotal_cents, s.local_date, p.category_id FROM sale_lines l JOIN sales s ON s.id = l.sale_id JOIN products p ON p.id = l.product_id LEFT JOIN sale_voids v ON v.sale_id = s.id WHERE v.id IS NULL AND s.local_date BETWEEN ? AND ?', from, to);
}

export function margin(shop, { days = 7, from, to } = {}) {
  if (!from) ({ from, to } = range(shop, days, to));
  const cats = new Map(categories(shop).map((c) => [c.id, c.name]));
  const byItem = new Map(), byCat = new Map();
  let revenue = 0, cogs = 0;
  for (const l of saleLineRows(shop, from, to)) {
    const rev = l.subtotal_cents ? Math.round((l.line_total_cents * l.total_cents) / l.subtotal_cents) : 0;
    const cost = Math.round(l.qty_base * l.unit_cost_cents);
    revenue += rev; cogs += cost;
    for (const [map, key, label] of [[byItem, l.product_id, l.name], [byCat, l.category_id, cats.get(l.category_id) ?? l.category_id]]) {
      const r = map.get(key) || { id: key, name: label, qty: 0, unit: l.base_unit, revenueCents: 0, cogsCents: 0 };
      r.qty = round3(r.qty + l.qty_base); r.revenueCents += rev; r.cogsCents += cost;
      map.set(key, r);
    }
  }
  const finish = (r) => ({ ...r, grossCents: r.revenueCents - r.cogsCents, marginPct: pct(r.revenueCents - r.cogsCents, r.revenueCents) });
  const items = [...byItem.values()].map(finish).sort((a, b) => b.grossCents - a.grossCents);
  return {
    from, to,
    totals: { revenueCents: revenue, cogsCents: cogs, grossCents: revenue - cogs, marginPct: pct(revenue - cogs, revenue) },
    byCategory: [...byCat.values()].map((r) => { const f = finish(r); delete f.unit; delete f.qty; return f; }).sort((a, b) => b.grossCents - a.grossCents),
    byItem: items,
    belowCost: items.filter((i) => i.grossCents < 0),
  };
}

export function shrinkage(shop, { days = 14, from, to } = {}) {
  if (!from) ({ from, to } = range(shop, days, to));
  const reasons = new Map(shop.profile.wasteReasons.map((w) => [w.id, w.label]));
  const cats = categories(shop);
  const rows = shop.all('SELECT w.*, p.category_id, p.name FROM waste w JOIN products p ON p.id = w.product_id WHERE w.local_date BETWEEN ? AND ?', from, to);
  const cogsByCat = new Map();
  for (const l of saleLineRows(shop, from, to)) cogsByCat.set(l.category_id, (cogsByCat.get(l.category_id) || 0) + Math.round(l.qty_base * l.unit_cost_cents));
  const byReason = {}, byItem = {};
  for (const w of rows) {
    byReason[w.reason] = (byReason[w.reason] || 0) + w.cost_cents;
    byItem[w.name] = (byItem[w.name] || 0) + w.cost_cents;
  }
  const byCategory = cats.map((c) => {
    const waste = rows.filter((w) => w.category_id === c.id).reduce((a, w) => a + w.cost_cents, 0);
    const base = (cogsByCat.get(c.id) || 0) + waste;
    const actual = pct(waste, base);
    const excess = Math.max(0, waste - Math.round((base * c.expectedShrinkPct) / 100));
    return { categoryId: c.id, category: c.name, wasteCents: waste, shrinkPct: actual, expectedPct: c.expectedShrinkPct, excessCents: excess, overExpected: base > 0 && actual > c.expectedShrinkPct };
  });
  return {
    from, to,
    totalCents: rows.reduce((a, w) => a + w.cost_cents, 0),
    byReason: Object.entries(byReason).map(([id, c]) => ({ reason: reasons.get(id) ?? id, costCents: c })).sort((a, b) => b.costCents - a.costCents),
    byCategory,
    topItems: Object.entries(byItem).map(([name, c]) => ({ name, costCents: c })).sort((a, b) => b.costCents - a.costCents).slice(0, 8),
  };
}

export function discrepancies(shop, { days = 14, from, to } = {}) {
  if (!from) ({ from, to } = range(shop, days, to));
  const tol = shop.profile.shift.discrepancyToleranceCents;
  const rows = shop.all("SELECT sh.*, st.name AS cashier FROM shifts sh JOIN staff st ON st.id = sh.cashier_id WHERE sh.status <> 'open' AND sh.local_date BETWEEN ? AND ? ORDER BY sh.opened_at DESC", from, to);
  const per = {};
  for (const s of rows) {
    const p = per[s.cashier_id] || (per[s.cashier_id] = { cashierId: s.cashier_id, cashier: s.cashier, shifts: 0, shortages: 0, overages: 0, netCents: 0, worstCents: 0 });
    p.shifts += 1; p.netCents += s.discrepancy_cents;
    if (s.discrepancy_cents < -tol) p.shortages += 1;
    if (s.discrepancy_cents > tol) p.overages += 1;
    if (s.discrepancy_cents < p.worstCents) p.worstCents = s.discrepancy_cents;
  }
  return {
    from, to, toleranceCents: tol,
    shifts: rows.map((s) => ({ shiftId: s.id, date: s.local_date, cashier: s.cashier, status: s.status, expectedCents: s.expected_cents, countedCents: s.counted_cents, discrepancyCents: s.discrepancy_cents, note: s.close_note, overTolerance: Math.abs(s.discrepancy_cents) > tol })),
    byCashier: Object.values(per).sort((a, b) => a.netCents - b.netCents),
  };
}

export function slowMovers(shop, { days = 7 } = {}) {
  const vel = velocityMap(shop, days);
  return catalog(shop, 'owner').filter((p) => p.stock > 0 && ((vel.get(p.id) ?? 0) === 0 || (p.daysOfCover ?? 0) > (p.perishable ? 6 : 21)))
    .map((p) => ({ id: p.id, name: p.name, stock: p.stock, unit: p.unit, daysOfCover: p.daysOfCover, perishable: p.perishable, stockValueCents: p.stockValueCents }))
    .sort((a, b) => b.stockValueCents - a.stockValueCents);
}

/** Ranked list of places where the shop is losing money, each with an estimated amount. */
export function leaks(shop, { days = 14 } = {}) {
  const findings = [];
  const m = margin(shop, { days });
  const vel = velocityMap(shop);
  for (const p of catalog(shop, 'owner').filter((x) => x.belowCost)) {
    const weekly = Math.round((vel.get(p.id) ?? 0) * 7 * (p.costCents - p.priceCents));
    findings.push({ kind: 'below_cost', severity: 'high', title: p.name + ' sells below cost', detail: 'Costs ' + shop.money(p.costCents) + ' per ' + p.unit + ' but sells for ' + shop.money(p.priceCents) + '. Every sale loses money.', impactCents: weekly, action: 'Raise the price or change supplier', productId: p.id });
  }
  for (const c of discrepancies(shop, { days }).byCashier) if (c.shortages >= 2) {
    findings.push({ kind: 'cash_shortage', severity: c.shortages >= 3 ? 'high' : 'medium', title: c.cashier + ' is short at close repeatedly', detail: c.shortages + ' of ' + c.shifts + ' shifts were short (net ' + shop.money(c.netCents) + ', worst ' + shop.money(c.worstCents) + ').', impactCents: Math.max(0, -c.netCents), action: 'Review their voids and count the drawer together at the next close', cashierId: c.cashierId });
  }
  const s = shrinkage(shop, { days });
  for (const c of s.byCategory.filter((x) => x.overExpected && x.excessCents > 0)) {
    findings.push({ kind: 'shrink', severity: c.shrinkPct > c.expectedPct * 2 ? 'high' : 'medium', title: c.category + ' waste is above normal', detail: 'Waste is ' + c.shrinkPct + '% against an expected ' + c.expectedPct + '%.', impactCents: c.excessCents, action: 'Buy smaller batches more often, or discount items before they spoil', categoryId: c.categoryId });
  }
  const voids = shop.all('SELECT s.cashier_id, st.name, COUNT(v.id) AS voids, COUNT(s.id) AS sales, COALESCE(SUM(CASE WHEN v.id IS NOT NULL THEN s.total_cents END),0) AS voided FROM sales s JOIN staff st ON st.id = s.cashier_id LEFT JOIN sale_voids v ON v.sale_id = s.id WHERE s.local_date >= ? GROUP BY s.cashier_id', shop.addDays(shop.today(), -(days - 1)));
  for (const v of voids) if (v.voids >= 3 && v.voids / v.sales > 0.04) findings.push({ kind: 'voids', severity: 'medium', title: v.name + ' voids many sales', detail: v.voids + ' voids out of ' + v.sales + ' sales (' + shop.money(v.voided) + ').', impactCents: v.voided, action: 'Ask for the reason on each void', cashierId: v.cashier_id });
  const counts = shop.all('SELECT c.*, p.name, p.cost_cents FROM stock_counts c JOIN products p ON p.id = c.product_id WHERE c.local_date >= ? AND c.delta < 0', shop.addDays(shop.today(), -(days - 1)));
  const missing = counts.reduce((a, c) => a + Math.round(-c.delta * c.cost_cents), 0);
  if (missing > 0) findings.push({ kind: 'missing_stock', severity: 'medium', title: 'Stock missing at physical counts', detail: counts.length + ' count(s) found less stock than the system expected: ' + counts.map((c) => c.name).slice(0, 4).join(', ') + '.', impactCents: missing, action: 'Weigh deliveries on arrival and log all waste' });
  const pay = payables(shop);
  if (pay.totals.overdueNotes > 0) findings.push({ kind: 'overdue', severity: 'medium', title: pay.totals.overdueNotes + ' supplier note(s) overdue', detail: shop.money(pay.totals.overdueCents) + ' is past due. Late payments can cost you credit and better prices.', impactCents: 0, action: 'Pay or agree a new date with the supplier' });
  const slow = slowMovers(shop).filter((x) => x.perishable).slice(0, 3);
  if (slow.length) findings.push({ kind: 'slow_perishables', severity: 'low', title: 'Perishables that are not moving', detail: slow.map((x) => x.name + ' (' + x.stock + ' ' + x.unit + ')').join(', ') + '.', impactCents: slow.reduce((a, x) => a + x.stockValueCents, 0), action: 'Feature them today or lower the next order' });
  findings.sort((a, b) => ({ high: 0, medium: 1, low: 2 }[a.severity] - { high: 0, medium: 1, low: 2 }[b.severity]) || b.impactCents - a.impactCents);
  return { days, marginPct: m.totals.marginPct, findings, estimatedLossCents: findings.filter((f) => f.kind !== 'overdue' && f.kind !== 'slow_perishables').reduce((a, f) => a + f.impactCents, 0) };
}

export function dailyReport(shop, date) {
  const d = date || shop.today();
  const methods = new Map(shop.profile.paymentMethods.map((m) => [m.id, m.label]));
  const sale = shop.all('SELECT s.*, v.id AS void_id FROM sales s LEFT JOIN sale_voids v ON v.sale_id = s.id WHERE s.local_date = ?', d);
  const kept = sale.filter((s) => !s.void_id);
  const byMethod = {};
  for (const s of kept) byMethod[s.payment_method] = (byMethod[s.payment_method] || 0) + s.total_cents;
  const m = margin(shop, { from: d, to: d });
  const w = shop.get('SELECT COALESCE(SUM(cost_cents),0) AS c, COUNT(*) AS n FROM waste WHERE local_date = ?', d);
  const e = shop.get('SELECT COALESCE(SUM(amount_cents),0) AS c, COUNT(*) AS n FROM expenses WHERE local_date = ?', d);
  const pur = shop.get('SELECT COALESCE(SUM(total_cents),0) AS c, COUNT(*) AS n FROM purchases WHERE local_date = ?', d);
  const paid = shop.get('SELECT COALESCE(SUM(amount_cents),0) AS c FROM supplier_payments WHERE local_date = ?', d);
  const sh = shop.all('SELECT sh.*, st.name AS cashier FROM shifts sh JOIN staff st ON st.id = sh.cashier_id WHERE sh.local_date = ? ORDER BY sh.opened_at', d);
  return {
    date: d, business: shop.profile.business.name,
    sales: { tickets: kept.length, grossCents: kept.reduce((a, s) => a + s.total_cents, 0), discountsCents: kept.reduce((a, s) => a + s.discount_cents, 0), averageTicketCents: kept.length ? Math.round(kept.reduce((a, s) => a + s.total_cents, 0) / kept.length) : 0, voids: sale.length - kept.length, voidedCents: sale.filter((s) => s.void_id).reduce((a, s) => a + s.total_cents, 0) },
    byPaymentMethod: Object.entries(byMethod).map(([id, c]) => ({ method: methods.get(id) ?? id, totalCents: c })),
    margin: m.totals, topItems: m.byItem.slice(0, 5),
    waste: { entries: w.n, costCents: w.c }, expenses: { entries: e.n, totalCents: e.c },
    purchases: { notes: pur.n, totalCents: pur.c, paidToSuppliersCents: paid.c },
    shifts: sh.map((s) => ({ cashier: s.cashier, status: s.status, openingFloatCents: s.opening_float_cents, expectedCents: s.status === 'open' ? expectedCash(shop, s.id) : s.expected_cents, countedCents: s.counted_cents, discrepancyCents: s.discrepancy_cents, note: s.close_note })),
    netAfterWasteAndExpensesCents: m.totals.grossCents - w.c - e.c,
  };
}

export function weeklyReport(shop, endDate) {
  const to = endDate || shop.today();
  const from = shop.addDays(to, -6);
  const days = [];
  for (let i = 0; i < 7; i++) {
    const r = dailyReport(shop, shop.addDays(from, i));
    days.push({ date: r.date, tickets: r.sales.tickets, salesCents: r.sales.grossCents, grossCents: r.margin.grossCents, wasteCents: r.waste.costCents, expensesCents: r.expenses.totalCents, cashDiffCents: r.shifts.reduce((a, s) => a + (s.discrepancyCents || 0), 0) });
  }
  const sum = (k) => days.reduce((a, d) => a + d[k], 0);
  const m = margin(shop, { from, to });
  return {
    from, to, business: shop.profile.business.name, days,
    totals: { tickets: sum('tickets'), salesCents: sum('salesCents'), grossCents: sum('grossCents'), marginPct: m.totals.marginPct, wasteCents: sum('wasteCents'), expensesCents: sum('expensesCents'), cashDiffCents: sum('cashDiffCents') },
    topItems: m.byItem.slice(0, 5), worstItems: [...m.byItem].sort((a, b) => a.marginPct - b.marginPct).slice(0, 3),
    leaks: leaks(shop, { days: 7 }).findings.slice(0, 5),
    payables: payables(shop).totals,
  };
}

export function dashboard(shop) {
  const today = dailyReport(shop);
  const pay = payables(shop);
  const lk = leaks(shop);
  return {
    business: shop.profile.business, today,
    openShifts: shifts(shop, { limit: 20 }).filter((s) => s.status !== 'closed').map((s) => ({ shiftId: s.id, cashier: s.cashier, status: s.status, openedAt: s.opened_at, tickets: s.tickets, expectedCashCents: s.expected_now_cents })),
    pendingApprovals: shop.get("SELECT COUNT(*) AS n FROM approvals WHERE status = 'pending'").n,
    payables: pay.totals,
    lowStock: lowStock(shop).slice(0, 8).map((p) => ({ id: p.id, name: p.name, stock: p.stock, unit: p.unit, minStock: p.minStock, daysOfCover: p.daysOfCover })),
    leaks: lk.findings.slice(0, 4), estimatedLossCents: lk.estimatedLossCents,
    stockValueCents: catalog(shop, 'owner').reduce((a, p) => a + p.stockValueCents, 0),
  };
}

export function auditLog(shop, { limit = 100, before } = {}) {
  const rows = before ? shop.all('SELECT * FROM audit_log WHERE seq < ? ORDER BY seq DESC LIMIT ?', before, limit) : shop.all('SELECT * FROM audit_log ORDER BY seq DESC LIMIT ?', limit);
  return rows.map((r) => ({ seq: r.seq, at: r.at, actor: r.actor_name, role: r.role, channel: r.channel, action: r.action, outcome: r.outcome, summary: r.summary, hash: r.hash.slice(0, 12) }));
}
