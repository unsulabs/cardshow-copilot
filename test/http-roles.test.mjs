import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { ShopManager } from '../server/manager.mjs';
import { createHumanServer, createAgentServer } from '../server/http.mjs';

const dir = mkdtempSync(join(tmpdir(), 'sc-http-'));
const manager = new ShopManager({ dataDir: dir, demo: true, preset: 'green-valley-produce' });
const creds = JSON.parse(readFileSync(manager.file + '.credentials.json', 'utf8'));
const human = createHumanServer({ manager, publicDir: new URL('../public', import.meta.url).pathname });
const agent = createAgentServer({ manager });
await new Promise((r) => human.listen(0, '127.0.0.1', r));
await new Promise((r) => agent.listen(0, '127.0.0.1', r));
const H = 'http://127.0.0.1:' + human.address().port;
const G = 'http://127.0.0.1:' + agent.address().port;
test.after(() => { human.close(); agent.close(); manager.close(); rmSync(dir, { recursive: true, force: true }); });

const cashierId = manager.shop.get("SELECT cashier_id FROM shifts WHERE status = 'open'").cashier_id;
const CASHIER = creds.agentTokens[cashierId];
const OWNER = creds.agentTokens[Object.keys(creds.pins).find((k) => creds.pins[k].role === 'owner')];
const ag = (method, path, token, body) => fetch(G + path, { method, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => ({ status: r.status, body: await r.json() }));

test('agent door: tokens are required', async () => {
  assert.equal((await ag('GET', '/api/agent/health')).status, 200);
  assert.equal((await ag('GET', '/api/agent/cashier/catalog')).status, 401);
  assert.equal((await ag('GET', '/api/agent/cashier/catalog', 'sc_csh_nope')).status, 401);
});

test('cashier assistant: sees prices and stock but never costs or margins', async () => {
  const r = await ag('GET', '/api/agent/cashier/catalog', CASHIER);
  assert.equal(r.status, 200);
  assert.ok(r.body.length > 10);
  assert.ok(r.body.every((p) => p.costCents === undefined && p.marginPct === undefined && p.stockValueCents === undefined));
  const shift = await ag('GET', '/api/agent/cashier/shift', CASHIER);
  assert.equal(shift.body.open, true);
  assert.equal(shift.body.expectedCashCents, undefined, 'blind count holds through the assistant too');
});

test('cashier assistant: can ring up sales, log waste, and propose a close', async () => {
  const sale = await ag('POST', '/api/agent/cashier/sales', CASHIER, { lines: [{ productId: 'bananas', qty: 1.2 }, { productId: 'cilantro', qty: 2 }], paymentMethod: 'cash', cashReceivedCents: 1000 });
  assert.equal(sale.status, 200, JSON.stringify(sale.body));
  assert.equal(sale.body.status, 'done');
  assert.equal(sale.body.result.totalCents, Math.round(1.2 * 149) + 2 * 99);
  assert.equal(manager.shop.get('SELECT channel FROM sales WHERE id = ?', sale.body.result.saleId).channel, 'agent');
  const waste = await ag('POST', '/api/agent/cashier/waste', CASHIER, { productId: 'kale', qty: 1, reason: 'wilted' });
  assert.equal(waste.body.status, 'done');
  const p = await ag('POST', '/api/agent/cashier/preview', CASHIER, { type: 'sale.create', lines: [{ productId: 'mangoes', qty: 2 }], paymentMethod: 'card', discountPct: 40 });
  assert.equal(p.body.decision, 'needs_owner_approval');
});

test('cashier assistant: every owner capability is closed', async () => {
  for (const path of ['/api/agent/owner/dashboard', '/api/agent/owner/analytics/margin', '/api/agent/owner/audit', '/api/agent/owner/payables']) {
    const r = await ag('GET', path, CASHIER);
    assert.equal(r.status, 403, path);
    assert.equal(r.body.error.code, 'wrong_role');
  }
  for (const path of ['/api/agent/cashier/analytics/margin', '/api/agent/cashier/payables', '/api/agent/cashier/audit']) assert.equal((await ag('GET', path, CASHIER)).status, 404, path);
  for (const path of ['/api/agent/cashier/approvals/x', '/api/agent/cashier/backup', '/api/agent/cashier/restore', '/api/agent/cashier/price-change', '/api/agent/cashier/shifts/delete']) assert.equal((await ag('POST', path, CASHIER, {})).status, 404, path);
  const r = await ag('POST', '/api/agent/owner/proposals/price-change', CASHIER, { productId: 'bananas', newPriceCents: 1 });
  assert.equal(r.status, 403);
  const sneaky = await ag('POST', '/api/agent/cashier/sales', CASHIER, { type: 'price.change', productId: 'bananas', newPriceCents: 1 });
  assert.notEqual(sneaky.body.result?.newPriceCents, 1, 'the route decides the action, not the body');
  assert.equal(manager.shop.get("SELECT price_cents FROM products WHERE id = 'bananas'").price_cents, 149);
  assert.ok(manager.shop.get("SELECT COUNT(*) AS n FROM audit_log WHERE outcome = 'denied' AND channel = 'agent'").n >= 5);
});

test('owner assistant: full read access, but money moves and approvals wait for the human owner', async () => {
  const m = await ag('GET', '/api/agent/owner/analytics/margin?days=7', OWNER);
  assert.equal(m.status, 200);
  assert.ok(m.body.totals.revenueCents > 0);
  assert.ok((await ag('GET', '/api/agent/owner/analytics/leaks', OWNER)).body.findings.length > 0);
  assert.equal((await ag('GET', '/api/agent/owner/audit/verify', OWNER)).body.ok, true);
  const pc = await ag('POST', '/api/agent/owner/proposals/price-change', OWNER, { productId: 'avocados', newPriceCents: 189, reason: 'cost up' });
  assert.equal(pc.body.status, 'pending_approval', JSON.stringify(pc));
  const payables = (await ag('GET', '/api/agent/owner/payables', OWNER)).body;
  assert.ok(payables.totals.overdueNotes >= 1);
  const note = payables.open.find((n) => n.status === 'overdue');
  const pay = await ag('POST', '/api/agent/owner/proposals/supplier-payment', OWNER, { purchaseId: note.id, amountCents: 100, method: 'transfer' });
  assert.equal(pay.body.status, 'pending_approval', JSON.stringify(pay.body));
  assert.equal((await ag('GET', '/api/agent/owner/payables', OWNER)).body.totals.outstandingCents, payables.totals.outstandingCents, 'no money moved yet');
  for (const path of ['/api/agent/owner/approvals/' + pc.body.approvalId, '/api/agent/owner/approve', '/api/agent/owner/backup', '/api/agent/owner/restore', '/api/agent/owner/agent-tokens', '/api/agent/owner/demo/switch']) assert.equal((await ag('POST', path, OWNER, { decision: 'approve' })).status, 404, path);
  assert.equal((await ag('GET', '/api/agent/owner/backup', OWNER)).status, 404);
  assert.equal(manager.shop.get('SELECT status FROM approvals WHERE id = ?', pc.body.approvalId).status, 'pending');
});

// ---- human door ----
const jar = {};
async function hu(method, path, body, who = 'x', headers = {}) {
  const r = await fetch(H + path, { method, headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(jar[who] ? { Cookie: jar[who] } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const set = r.headers.get('set-cookie');
  if (set) jar[who] = set.split(';')[0];
  return { status: r.status, body: await r.json().catch(() => null) };
}

test('human door: PIN sign-in, role-filtered views, owner-only approvals and backups', async () => {
  assert.equal((await hu('GET', '/api/public')).body.demo.presets.length, 3);
  assert.equal((await hu('GET', '/api/data/catalog')).status, 401);
  assert.equal((await hu('POST', '/api/session', { staffId: cashierId, pin: '0000' }, 'c')).status, 403);
  assert.equal((await hu('POST', '/api/session', { staffId: cashierId, pin: creds.pins[cashierId].pin }, 'c')).status, 200);
  assert.equal((await hu('GET', '/api/data/margin', null, 'c')).status, 403);
  assert.equal((await hu('GET', '/api/backup', null, 'c')).status, 403);
  const ap = manager.shop.approvals()[0];
  assert.equal((await hu('POST', '/api/approvals/' + ap.id, { decision: 'approve' }, 'c')).status, 403);
  const ownerId = Object.keys(creds.pins).find((k) => creds.pins[k].role === 'owner');
  await hu('POST', '/api/session', { staffId: ownerId, pin: creds.pins[ownerId].pin }, 'o');
  assert.equal((await hu('GET', '/api/data/dashboard', null, 'o')).status, 200);
  const d = await hu('POST', '/api/approvals/' + ap.id, { decision: 'approve' }, 'o');
  assert.equal(d.status, 200, JSON.stringify(d.body));
  const b = await hu('GET', '/api/backup', null, 'o');
  assert.equal(b.body.format, 'shopkeepers-copilot-backup');
  assert.equal((await hu('POST', '/api/restore', { pin: '9999', backup: b.body }, 'o')).status, 403, 'restore asks for the PIN again');
});

test('human door: rejects foreign hosts and cross-site writes', async () => {
  const status = await new Promise((ok, no) => request(H + '/api/health', { headers: { Host: 'evil.example' } }, (res) => { res.resume(); ok(res.statusCode); }).on('error', no).end());
  assert.equal(status, 403, 'DNS-rebinding style Host is refused');
  assert.equal((await hu('POST', '/api/command', { type: 'shift.open' }, 'o', { Origin: 'http://evil.example' })).status, 403);
  assert.equal((await hu('POST', '/api/command', { type: 'shift.open' }, 'o', { 'Sec-Fetch-Site': 'cross-site' })).status, 403);
});

test('demo switch changes the whole business in one call', async () => {
  const r = await hu('POST', '/api/demo/switch', { preset: 'golden-rooster-poultry' });
  assert.equal(r.status, 200);
  assert.equal((await hu('GET', '/api/public')).body.business.currency, 'MXN');
  assert.equal((await hu('GET', '/api/data/dashboard', null, 'o')).status, 401, 'old sessions end when the business changes');
  assert.equal((await hu('POST', '/api/demo/switch', { preset: 'nope' })).status, 400);
  assert.equal((await ag('GET', '/api/agent/cashier/catalog', CASHIER)).status, 401, 'tokens belong to one business');
});
