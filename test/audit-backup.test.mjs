import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Shop } from '../server/shop.mjs';
import { makeShop, sell, bakery } from './helpers.mjs';

test('every action and every blocked attempt lands in a hash-chained audit log', () => {
  const { shop, tom, owner } = makeShop();
  shop.execute(tom, { type: 'shift.open' });
  sell(shop, tom, [{ productId: 'baguette', qty: 1 }]);
  assert.throws(() => shop.execute(tom, { type: 'price.change', productId: 'baguette', newPriceCents: 1 }));
  const rows = shop.all('SELECT * FROM audit_log ORDER BY seq');
  assert.deepEqual(rows.map((r) => r.action), ['shop.created', 'shift.open', 'sale.create', 'price.change']);
  assert.equal(rows[3].outcome, 'denied');
  assert.equal(rows[2].actor_name, 'Tom Reed');
  assert.equal(rows[2].role, 'cashier');
  assert.equal(rows[1].prev_hash, rows[0].hash);
  assert.equal(shop.verifyAudit().ok, true);
  assert.throws(() => shop.run('UPDATE audit_log SET summary = ? WHERE seq = 2', 'nothing happened'), /append-only/);
  assert.throws(() => shop.run('DELETE FROM audit_log'), /append-only/);
});

test('tampering with the database file is detected by the audit chain', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sc-'));
  try {
    const file = join(dir, 'shop.db');
    const shop = Shop.create(file, bakery());
    const owner = { ...shop.staffList().find((s) => s.role === 'owner'), channel: 'ui' };
    shop.execute(owner, { type: 'expense.create', category: 'utilities', description: 'Power', amountCents: 5000, method: 'transfer' });
    shop.close();
    const raw = new DatabaseSync(file);
    raw.exec('DROP TRIGGER audit_log_no_update');
    raw.exec("UPDATE audit_log SET summary = 'Expense $1.00' WHERE action = 'expense.create'");
    raw.close();
    const reopened = Shop.open(file);
    const v = reopened.verifyAudit();
    assert.equal(v.ok, false);
    assert.equal(v.brokenAtSeq, 2);
    reopened.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('backups are owner-only and restore into a verified copy', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sc-'));
  try {
    const { shop, tom, owner, ownerAgent } = makeShop();
    shop.execute(tom, { type: 'shift.open' });
    sell(shop, tom, [{ productId: 'sourdough', qty: 2 }]);
    assert.throws(() => shop.backup(tom), /owner-only/);
    assert.throws(() => shop.backup(ownerAgent), /owner-only/);
    const b = shop.backup(owner);
    assert.equal(b.format, 'shopkeepers-copilot-backup');
    const restored = Shop.restoreInto(join(dir, 'restored.db'), structuredClone(b));
    assert.equal(restored.get('SELECT COUNT(*) AS n FROM sales').n, 1);
    assert.equal(restored.stockOf('sourdough'), 38);
    assert.equal(restored.verifyAudit().ok, true);
    assert.throws(() => restored.run('DELETE FROM sales'), /append-only/, 'triggers are back after restore');
    restored.close();
    const tampered = structuredClone(b);
    tampered.tables.sales[0].total_cents = 1;
    assert.throws(() => Shop.restoreInto(join(dir, 'bad.db'), tampered), /damaged or was edited/);
    assert.throws(() => Shop.restoreInto(join(dir, 'bad2.db'), { format: 'other' }), /not a Shopkeeper/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('assistant tokens are hashed, scoped to a person and revocable', () => {
  const { shop, owner, tom } = makeShop();
  assert.throws(() => shop.issueAgentToken(tom, 'tom'), /Only the owner/);
  const t = shop.issueAgentToken(owner, 'tom');
  assert.match(t.token, /^sc_csh_/);
  assert.equal(shop.get('SELECT COUNT(*) AS n FROM agent_tokens WHERE token_hash = ?', t.token).n, 0, 'only the hash is stored');
  const a = shop.agentActor(t.token);
  assert.deepEqual([a.id, a.role, a.channel], ['tom', 'cashier', 'agent']);
  shop.revokeAgentToken(owner, t.tokenId);
  assert.equal(shop.agentActor(t.token), null);
});

test('wrong PINs are rejected, audited and rate limited', () => {
  const { shop } = makeShop();
  assert.equal(shop.verifyPin('tom', '2222').role, 'cashier');
  for (let i = 0; i < 5; i++) assert.throws(() => shop.verifyPin('tom', '0000'), /Wrong PIN/);
  assert.throws(() => shop.verifyPin('tom', '2222'), /Too many wrong PINs/);
  assert.equal(shop.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'session.login' AND outcome = 'denied'").n, 5);
});
