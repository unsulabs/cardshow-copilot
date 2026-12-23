// Builds the three fictional demo shops with 14 days of realistic, internally consistent history.
// Every row is created through Shop.execute, so the demo obeys exactly the same rules as a real shop.
import { readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Shop } from './shop.mjs';
import { expectedCash, stockOf } from './commands.mjs';
import { reorder } from './analytics.mjs';

export const PRESETS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'presets');

import { booths,seedBooth } from './booths.mjs';
import { randomInt } from 'node:crypto';
const legacy = {
  'prime-cut-butcher': { file: 'prime-cut-butcher.json', icon: '🥩', tagline: 'Butcher · lb & kg · high-value cuts', salesPerDay: 38, leaky: 'leo', belowCost: 'short-ribs', highShrink: 'poultry', missing: { product: 'tenderloin', qty: 1.6 }, overdueSupplier: 'heartland-beef', lowItem: 'baby-backs', pendingExpense: { category: 'repairs', description: 'Walk-in cooler door gasket', amountCents: 6500 }, discountItem: 'brisket' },
  'green-valley-produce': { file: 'green-valley-produce.json', icon: '🥬', tagline: 'Fruit & produce · kg, bunch & box · daily perishables', salesPerDay: 70, leaky: 'priya', belowCost: 'avocados', highShrink: 'greens', missing: { product: 'strawberries', qty: 5 }, overdueSupplier: 'valley-wholesale', lowItem: 'lemons', pendingExpense: { category: 'ice', description: 'Extra ice for the berry display', amountCents: 2800 }, discountItem: 'mangoes' },
  'golden-rooster-poultry': { file: 'golden-rooster-poultry.json', icon: '🐓', tagline: 'Poultry · kg & piece · daily supplier notes, MXN', salesPerDay: 55, leaky: 'luis', belowCost: 'wings', highShrink: 'marinated', missing: { product: 'fillet', qty: 1.2 }, overdueSupplier: 'huevo-dorado', lowItem: 'milanesa', pendingExpense: { category: 'gas', description: 'Gas refill for the rotisserie', amountCents: 45000 }, discountItem: 'adobado' },
};

export const PRESETS=Object.fromEntries(Object.entries(booths).map(([id,v])=>[id,{...v,file:id+'.json'}]));
export function presetList() {
  return Object.entries(PRESETS).map(([id, p]) => {
    const profile = loadPreset(id);
    return { id, name: profile.business.name, type: profile.business.type, icon: p.icon, tagline: p.tagline, currency: profile.business.currency };
  });
}

export function loadPreset(id) {
  const p = PRESETS[id]||legacy[id];
  if (!p) throw new Error('Unknown demo business: ' + id + '. Choose one of: ' + Object.keys(PRESETS).join(', '));
  return JSON.parse(readFileSync(join(PRESETS_DIR, p.file), 'utf8'));
}

function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const hashStr = (s) => [...s].reduce((h, c) => (Math.imul(h, 31) + c.charCodeAt(0)) | 0, 7);

function tzOffsetMs(tz, utcMs) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]));
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - utcMs;
}
function localToUtc(date, hours, tz) {
  const [y, m, d] = date.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d) + Math.round(hours * 3_600_000);
  return guess - tzOffsetMs(tz, guess);
}
function localHours(utcMs, tz) { const off = tzOffsetMs(tz, utcMs); const d = new Date(utcMs + off); return d.getUTCHours() + d.getUTCMinutes() / 60; }

const TYPICAL = { lb: [0.75, 3.5], kg: [0.4, 2.5], g: [250, 900], piece: [1, 6], bunch: [1, 3], box: [1, 2], pack: [1, 3], liter: [1, 3], ml: [250, 1000] };

/** Creates a demo shop database at file. Returns { shop, credentials }. */
export function seedDemo(file, presetId, { now = new Date(), days = 14, seed = seedBooth } = {}) {
  const cfg = PRESETS[presetId]||legacy[presetId];
  const profile = loadPreset(presetId);
  if (existsSync(file)) for (const f of [file, file + '-wal', file + '-shm']) rmSync(f, { force: true });
  if (Object.hasOwn(booths,presetId)) {
    for(const x of profile.staff) x.pin=String(randomInt(100000,1000000));
    const shop=Shop.create(file,profile);
    seed(shop,profile,presetId);
    const credentials={pins:{},agentTokens:{}};
    for(const x of shop.staffList()) credentials.agentTokens[x.id]=shop.issueAgentToken({id:'system',role:'owner',channel:'system',name:'Demo'},x.id,'Demo').token;
    writeFileSync(file+'.credentials.json',JSON.stringify(credentials),{mode:0o600});
    return {shop,credentials};
  }
  const tz = profile.business.timezone;
  const rnd = mulberry32(hashStr(presetId));
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const between = (a, b) => a + rnd() * (b - a);
  const nowMs = now.getTime();
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(now);
  const addDays = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const start = addDays(today, -days);
  let t = localToUtc(start, 6, tz);
  const shop = Shop.create(file, profile, undefined, { clock: () => new Date(t) });
  // Bulk-load only the old, disposable test fixtures without flushing every simulated sale.
  // Real booths and the three CardShow demos keep their original durability settings.
  const fastFixture = process.env.NODE_TEST_CONTEXT && file!==':memory:';
  if(fastFixture) shop.db.exec('PRAGMA synchronous=NORMAL');
  const L = profile.limits, S = profile.shift;
  const staff = shop.staffList();
  const ownerRow = staff.find((s) => s.role === 'owner');
  const owner = { ...ownerRow, channel: 'ui' };
  const ownerAgent = { ...ownerRow, channel: 'agent' };
  const cashiers = staff.filter((s) => s.role === 'cashier').map((s) => ({ ...s, channel: 'ui' }));
  const ex = (actor, cmd) => shop.execute(actor, cmd);
  const tryEx = (actor, cmd) => { try { return ex(actor, cmd); } catch (e) { if (e.status >= 400 && e.status < 500) return null; throw e; } };
  const methods = profile.paymentMethods;
  const cash = methods.find((m) => m.kind === 'cash');
  const card = methods.find((m) => m.kind === 'card') ?? cash;
  const transfer = methods.find((m) => m.kind === 'transfer') ?? card;
  const credit = methods.find((m) => m.kind === 'store_credit');
  const products = shop.all('SELECT * FROM products WHERE active = 1');
  const cats = new Map(profile.categories.map((c) => [c.id, c]));
  const weight = new Map(products.map((p) => [p.id, between(0.5, 2)]));
  const totalW = [...weight.values()].reduce((a, b) => a + b, 0);
  const avgQty = (u) => (TYPICAL[u][0] + TYPICAL[u][1]) / 2;
  const est = new Map(products.map((p) => [p.id, (cfg.salesPerDay * 1.8 * weight.get(p.id) / totalW) * avgQty(p.unit) * (TYPICAL[p.unit][0] > 100 ? 0.001 : 1)]));
  const pickProduct = () => { let r = rnd() * totalW; for (const p of products) { r -= weight.get(p.id); if (r <= 0) return p; } return products[0]; };

  const customers = credit ? ['Mrs. Alvarez', 'Corner Diner', 'J. Thompson'].map((name) => ex(owner, { type: 'customer.create', name }).result.customerId) : [];
  const supplierRows = shop.all('SELECT * FROM suppliers');
  let noteCounter = 4100;
  let pendingYesterday = null;

  for (let d = 0; d <= days; d++) {
    const date = addDays(start, d);
    const isToday = d === days;
    const nowH = isToday ? localHours(nowMs, tz) : 19.5;
    const openH = isToday ? Math.min(8, Math.max(0.2, nowH - 3)) : 8;
    const endH = isToday ? Math.max(openH + 0.5, nowH - 0.05) : 19.5;
    const weekday = new Date(date + 'T12:00:00Z').getUTCDay();
    const dayFactor = weekday === 6 ? 1.35 : weekday === 0 ? 1.15 : weekday === 1 ? 0.8 : 1;

    // Morning: owner confirms yesterday's disputed shift close (except the most recent one, left for the demo).
    t = localToUtc(date, openH - 0.9, tz);
    for (const ap of shop.approvals({ status: 'pending' })) {
      if (ap.kind === 'shift.confirm' && !(d === days && ap.id === pendingYesterday)) shop.decideApproval(owner, ap.id, 'approve', 'Discussed with the cashier');
    }

    // Deliveries
    for (const s of supplierRows) {
      if (s.lead_time_days >= 2 && d % s.lead_time_days !== 0) continue;
      const lines = [];
      for (const p of products.filter((x) => x.supplier_id === s.id)) {
        if (p.id === cfg.lowItem && d >= days - 4) continue;
        const cover = s.lead_time_days + 1.5;
        const stock = stockOf(shop, p.id);
        const want = est.get(p.id) * (cover + 1) - stock;
        if (want <= 0 && stock > p.min_stock) continue;
        const qty = Math.max(p.pack_size, Math.ceil(Math.max(want, p.min_stock) / p.pack_size) * p.pack_size);
        let unitCost = Math.round(p.cost_cents * between(0.96, 1.04));
        if (p.id === cfg.belowCost && d >= days - 3) {
          const cur = shop.get('SELECT cost_cents, price_cents FROM products WHERE id = ?', p.id);
          const before = Math.max(0, stock);
          unitCost = Math.ceil(((cur.price_cents * 1.06) * (before + qty) - before * cur.cost_cents) / qty);
        }
        lines.push({ productId: p.id, qty: Math.round(qty * 1000) / 1000, lineTotalCents: Math.round(unitCost * qty) });
      }
      if (!lines.length) continue;
      t += 60_000 * 7;
      const cmd = { type: 'purchase.receive', supplierId: s.id, noteNumber: String(noteCounter++), lines };
      if (s.terms_type === 'cash') cmd.paidNow = { amountCents: lines.reduce((a, l) => a + l.lineTotalCents, 0), method: cash.id };
      ex(owner, cmd);
    }

    // Pay notes that are due (one supplier is left overdue on purpose; some payments are partial).
    t += 60_000 * 5;
    for (const n of shop.all('SELECT p.*, (SELECT COALESCE(SUM(amount_cents),0) FROM supplier_payments x WHERE x.purchase_id = p.id) AS paid FROM purchases p WHERE p.due_date <= ?', date)) {
      const balance = n.total_cents - n.paid;
      if (balance <= 0) continue;
      if (n.supplier_id === cfg.overdueSupplier && n.local_date <= addDays(start, 3)) continue;
      const amount = rnd() < 0.2 ? Math.round(balance * 0.5) : balance;
      ex(owner, { type: 'supplier.pay', purchaseId: n.id, amountCents: amount, method: rnd() < 0.7 ? transfer.id : cash.id });
    }

    // Stock count that finds missing stock (a leak to discover).
    if (d === days - 3) {
      const p = products.find((x) => x.id === cfg.missing.product);
      const have = stockOf(shop, p.id);
      ex(owner, { type: 'stock.count', productId: p.id, countedQty: Math.max(0, Math.round((have - cfg.missing.qty) * 1000) / 1000), note: 'Weekly count' });
    }

    // Shift
    const cashier = cashiers[d % cashiers.length];
    const agentCashier = { ...cashier, channel: 'agent' };
    t = localToUtc(date, openH, tz);
    const shiftId = ex(cashier, { type: 'shift.open' }).result.shiftId;

    // Sales through the day
    const fraction = isToday ? Math.max(0.15, (endH - openH) / 11.5) : 1;
    const n = Math.max(6, Math.round(cfg.salesPerDay * dayFactor * fraction * between(0.85, 1.15)));
    const times = Array.from({ length: n }, () => between(openH + 0.1, endH - 0.1)).sort((a, b) => a - b);
    let wasteDone = false, expenseDone = false;
    const recentSales = [];
    for (const h of times) {
      t = localToUtc(date, h, tz);
      const lineCount = rnd() < 0.5 ? 1 : rnd() < 0.7 ? 2 : 3;
      const seen = new Set();
      const lines = [];
      for (let i = 0; i < lineCount; i++) {
        const p = pickProduct();
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        let unit = p.unit;
        if (p.unit === 'lb' && rnd() < 0.1) unit = 'kg';
        if (p.unit === 'kg' && profile.units.includes('g') && rnd() < 0.15) unit = 'g';
        const [a, b] = TYPICAL[unit];
        const whole = ['piece', 'bunch', 'box', 'pack'].includes(unit);
        const qty = whole ? Math.max(1, Math.round(between(a, b))) : unit === 'g' ? Math.round(between(a, b) / 50) * 50 : Math.round(between(a, b) * 100) / 100;
        if (stockOf(shop, p.id) < (unit === 'g' ? qty / 1000 : unit === 'kg' && p.unit === 'lb' ? qty * 2.21 : qty) + 0.5) continue;
        lines.push({ productId: p.id, qty, unit });
      }
      if (!lines.length) continue;
      const r = rnd();
      let method = r < 0.45 ? cash : r < 0.85 ? card : r < 0.95 ? transfer : (credit ?? cash);
      const cmd = { type: 'sale.create', lines, paymentMethod: method.id };
      if (method.kind === 'store_credit') cmd.customerId = pick(customers);
      if (rnd() < 0.04 && L.cashierMaxDiscountPct >= 5) cmd.discountPct = 5;
      const actor = rnd() < 0.12 ? agentCashier : cashier;
      let res = tryEx(actor, cmd);
      if (res?.status === 'pending_approval') { shop.decideApproval(owner, res.approvalId, rnd() < 0.8 ? 'approve' : 'reject', 'Regular customer'); res = null; }
      if (res?.status === 'done') recentSales.push(res.result);

      // Midday: waste and small expenses
      if (!wasteDone && h > 13) {
        wasteDone = true;
        for (const p of products) {
          const c = cats.get(p.category_id);
          if (!c.perishable) continue;
          const factor = p.category_id === cfg.highShrink ? 3.2 : 1;
          if (rnd() > 0.45 * factor) continue;
          const base = est.get(p.id) * (c.expectedShrinkPct / 100) * factor * between(1.2, 2.6);
          const whole = ['piece', 'bunch', 'box', 'pack'].includes(p.unit);
          const qty = whole ? Math.max(1, Math.round(base)) : Math.max(0.1, Math.round(base * 100) / 100);
          if (stockOf(shop, p.id) < qty + 0.1) continue;
          const reason = pick(profile.wasteReasons).id;
          const wres = tryEx(rnd() < 0.6 ? cashier : owner, { type: 'waste.log', productId: p.id, qty, reason });
          if (wres?.status === 'pending_approval') shop.decideApproval(owner, wres.approvalId, 'approve', 'Checked the product');
        }
      }
      if (!expenseDone && h > 11 && rnd() < 0.6) {
        expenseDone = true;
        const cat = profile.expenseCategories[0];
        tryEx(cashier, { type: 'expense.create', category: cat.id, description: cat.label + ' for the counter', amountCents: Math.round(L.cashierMaxExpenseCents * between(0.3, 0.8)), method: cash.id });
      }
    }

    // A void now and then (cashier asks, owner decides per the rules).
    if (recentSales.length > 3 && rnd() < 0.35) {
      t += 60_000 * 3;
      const s = recentSales[recentSales.length - 2];
      const res = tryEx(cashier, { type: 'sale.void', saleId: s.saleId, reason: pick(['Customer changed their mind', 'Rang up the wrong item', 'Wrong weight entered']) });
      if (res?.status === 'pending_approval') shop.decideApproval(owner, res.approvalId, 'approve', 'OK');
    }
    if (customers.length && rnd() < 0.3) {
      t += 60_000 * 4;
      const c = pick(customers);
      const owed = shop.get("SELECT COALESCE(SUM(s.total_cents),0) - (SELECT COALESCE(SUM(amount_cents),0) FROM customer_payments WHERE customer_id = ?) AS v FROM sales s LEFT JOIN sale_voids v ON v.sale_id = s.id WHERE s.customer_id = ? AND v.id IS NULL", c, c).v;
      if (owed > 0) tryEx(cashier, { type: 'customer.payment', customerId: c, amountCents: owed, method: cash.id });
    }
    if (weekday === 1 && !isToday) {
      t += 60_000 * 2;
      ex(owner, { type: 'expense.create', category: profile.expenseCategories.find((c) => c.id === 'utilities')?.id ?? profile.expenseCategories[profile.expenseCategories.length - 1].id, description: 'Electricity (weekly share)', amountCents: Math.round(S.startingFloatCents * between(0.25, 0.4)), method: transfer.id });
    }

    // Close the shift with a blind count.
    if (!isToday) {
      t = localToUtc(date, endH, tz);
      const expected = expectedCash(shop, shiftId);
      const tol = S.discrepancyToleranceCents;
      let counted = expected;
      let note;
      if (cashier.id === cfg.leaky) { counted = expected - Math.round(tol * between(1.6, 4.5)); note = 'Counted twice, same result'; }
      else if (rnd() < 0.3) counted = expected + Math.round(between(-tol, tol) * 0.8);
      const res = ex(cashier, { type: 'shift.close', countedCents: counted, note });
      if (res.status === 'pending_approval' && d === days - 1) pendingYesterday = res.approvalId;
    }
  }

  // Today's open requests for the owner to decide (the demo starts with a realistic queue).
  const todayCashier = { ...cashiers[days % cashiers.length], channel: 'ui' };
  t = Math.min(nowMs - 120_000, t + 60_000 * 3);
  tryEx(todayCashier, { type: 'expense.create', ...cfg.pendingExpense, method: cash.id });
  t += 30_000;
  const dp = products.find((p) => p.id === cfg.discountItem);
  tryEx(todayCashier, { type: 'sale.create', lines: [{ productId: dp.id, qty: dp.unit === 'piece' || dp.unit === 'box' ? 6 : 3 }], paymentMethod: cash.id, discountPct: Math.min(100, L.cashierMaxDiscountPct + 10) });
  t += 30_000;
  const bc = shop.get('SELECT * FROM products WHERE id = ?', cfg.belowCost);
  tryEx(ownerAgent, { type: 'price.change', productId: bc.id, newPriceCents: Math.ceil((bc.cost_cents * 1.35) / 10) * 10, reason: 'Supplier cost went up; keep a 26% margin' });
  t += 30_000;
  const sug = reorder(shop).suggestions.find((g) => g.supplierId);
  if (sug) tryEx(ownerAgent, { type: 'purchase.order', supplierId: sug.supplierId, lines: sug.lines.slice(0, 4).map((l) => ({ productId: l.productId, qty: l.suggestQty })), note: 'Suggested by the reorder report' });

  const credentials = { shop: profile.business.name, preset: presetId, pins: Object.fromEntries(profile.staff.map((s) => [s.id, { name: s.name, role: s.role, pin: s.pin }])), agentTokens: {} };
  t = nowMs;
  for (const s of staff) credentials.agentTokens[s.id] = shop.issueAgentToken({ id: 'system', name: 'Demo setup', role: 'owner', channel: 'system' }, s.id, s.name + ' (demo assistant)').token;
  if(fastFixture) shop.db.exec('PRAGMA wal_checkpoint(FULL); PRAGMA synchronous=FULL');
  shop.clock = () => new Date();
  writeFileSync(file + '.credentials.json', JSON.stringify(credentials, null, 2), { mode: 0o600 });
  return { shop, credentials };
}
