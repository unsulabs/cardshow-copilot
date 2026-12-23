import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seedDemo, PRESETS, presetList } from '../server/demo.mjs';
import * as A from '../server/analytics.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sc-presets-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));

const EXPECT = {
  'prime-cut-butcher': { name: 'Prime Cut Butcher Shop', currency: 'USD', units: ['lb', 'kg'], cats: ['Beef', 'Pork'], symbol: '$' },
  'green-valley-produce': { name: 'Green Valley Produce Market', currency: 'USD', units: ['kg', 'bunch', 'box'], cats: ['Fruit', 'Greens & Herbs'], symbol: '$' },
  'golden-rooster-poultry': { name: 'Golden Rooster Poultry Shop', currency: 'MXN', units: ['kg', 'piece'], cats: ['Chicken Cuts', 'Eggs'], symbol: 'MX$' },
};

test('three switchable demo businesses are listed', () => {
  assert.deepEqual(presetList().map((p) => p.id), Object.keys(PRESETS));
});

for (const [id, exp] of Object.entries(EXPECT)) {
  test('demo preset ' + id + ': 14 days of consistent history that obeys the rules', () => {
    const file = join(dir, id + '.db');
    const { shop, credentials } = seedDemo(file, id);
    const p = shop.profile;
    assert.equal(p.business.name, exp.name);
    assert.equal(p.business.currency, exp.currency);
    for (const u of exp.units) assert.ok(p.units.includes(u), 'unit ' + u);
    const cats = A.categories(shop).map((c) => c.name);
    for (const c of exp.cats) assert.ok(cats.includes(c), 'category ' + c);
    assert.ok(shop.money(12345).startsWith(exp.symbol), shop.money(12345));
    const n = (t) => shop.get('SELECT COUNT(*) AS n FROM ' + t).n;
    assert.ok(n('sales') > 300, 'sales: ' + n('sales'));
    assert.ok(n('waste') > 30);
    assert.ok(n('purchases') > 15);
    assert.equal(n('shifts'), 15);
    assert.equal(shop.get("SELECT COUNT(*) AS n FROM shifts WHERE status = 'open'").n, 1, 'today\'s shift is open');
    assert.equal(shop.verifyAudit().ok, true);
    const stockNegative = A.catalog(shop, 'owner').filter((x) => x.stock < 0);
    assert.equal(stockNegative.length, 0, 'never negative stock');
    const kinds = A.leaks(shop).findings.map((f) => f.kind);
    for (const k of ['cash_shortage', 'below_cost', 'shrink', 'missing_stock']) assert.ok(kinds.includes(k), id + ' should surface ' + k + ' (got ' + kinds + ')');
    const pending = shop.approvals().map((a) => a.kind);
    for (const k of ['expense.create', 'sale.create', 'price.change']) assert.ok(pending.includes(k), id + ' pending ' + k);
    assert.ok(A.payables(shop).totals.overdueNotes >= 1, 'an overdue supplier note to chase');
    assert.ok(A.lowStock(shop).length >= 1, 'something running low');
    assert.ok(A.dailyReport(shop).sales.tickets > 0, 'sales today');
    assert.ok(shop.all("SELECT DISTINCT channel FROM sales").map((r) => r.channel).includes('agent'), 'some sales came through the cashier assistant');
    assert.equal(Object.keys(credentials.agentTokens).length, 3);
    assert.ok(shop.agentActor(credentials.agentTokens[Object.keys(credentials.agentTokens)[1]]));
    assert.equal((statSync(file + '.credentials.json').mode & 0o777).toString(8), '600');
    shop.close();
  });
}

test('presets are fully separate: no product leaks between businesses', () => {
  const { shop: a } = seedDemo(join(dir, 'a.db'), 'prime-cut-butcher');
  const { shop: b } = seedDemo(join(dir, 'b.db'), 'green-valley-produce');
  const names = (s) => new Set(s.all('SELECT name FROM products').map((r) => r.name));
  const overlap = [...names(a)].filter((x) => names(b).has(x));
  assert.deepEqual(overlap, []);
  a.close(); b.close();
});
