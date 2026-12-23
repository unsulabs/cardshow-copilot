import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Shop } from '../server/shop.mjs';

const root = new URL('..', import.meta.url).pathname;
// What an onboarding assistant writes: the bakery profile with no PINs (people choose them in the shop app).
const fixture = join(root, 'test/fixtures/bakery-onboarded.json');
const withPins = join(root, 'test/fixtures/bakery-profile.json');
const dir = mkdtempSync(join(tmpdir(), 'sc-apply-'));
test.after(() => rmSync(dir, { recursive: true, force: true }));
const run = (...args) => spawnSync(process.execPath, [join(root, 'scripts/apply-business-profile.mjs'), ...args], { encoding: 'utf8' });

test('an invalid profile is refused with clear, fixable errors (exit 2)', () => {
  const bad = JSON.parse(readFileSync(fixture, 'utf8'));
  bad.business.currency = 'DOLLARS';
  bad.products[0].unit = 'parsec';
  bad.staff = bad.staff.filter((s) => s.role !== 'owner');
  const f = join(dir, 'bad.json');
  writeFileSync(f, JSON.stringify(bad));
  const r = run('--profile', f, '--data-dir', join(dir, 'bad'), '--json');
  assert.equal(r.status, 2, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  const paths = out.errors.map((e) => e.path).join(' ');
  assert.match(paths, /business\.currency/);
  assert.match(paths, /products\[0\]\.unit/);
  assert.match(paths, /staff/);
  assert.equal(existsSync(join(dir, 'bad', 'shop.db')), false);
});

test('dry run shows what would happen without creating anything', () => {
  const r = run('--profile', fixture, '--data-dir', join(dir, 'dry'), '--write-rules', '--dry-run', '--json');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).action, 'would_create');
  assert.equal(JSON.parse(r.stdout).dryRun, true);
  assert.equal(existsSync(join(dir, 'dry', 'shop.db')), false);
});

test('a profile that carries PINs is refused: PINs are never written by an assistant', () => {
  const data = join(dir, 'with-pins');
  const r = run('--profile', withPins, '--rules', join(dir, 'rules-with-pins.md'), '--write-rules', '--data-dir', data, '--json');
  assert.equal(r.status, 2, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.deepEqual(out.errors.map((e) => e.path), ['staff[0].pin', 'staff[1].pin', 'staff[2].pin']);
  assert.match(out.errors[0].message, /chosen in the shop app/);
  assert.equal(existsSync(join(data, 'shop.db')), false);
  assert.ok(!r.stdout.includes('1111'), 'the PIN is not echoed back');
});

test('a valid profile creates the shop, the rules file and private assistant tokens (--issue-tokens)', () => {
  const data = join(dir, 'live');
  const rules = join(dir, 'operating-rules.md');
  const r = run('--profile', fixture, '--rules', rules, '--write-rules', '--data-dir', data, '--issue-tokens', '--json');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.action, 'created');
  assert.match(readFileSync(rules, 'utf8'), /## Cash Register & Shifts/);
  assert.equal(existsSync(join(data, 'credentials.json')), false, 'no credentials file');
  const creds = join(data, 'assistant-tokens.json');
  assert.equal((statSync(creds).mode & 0o777).toString(8), '600');
  const c = JSON.parse(readFileSync(creds, 'utf8'));
  assert.equal(c.pins, undefined, 'never a PIN');
  assert.equal(Object.keys(c.agentTokens).length, 3);
  assert.equal(out.pinSetup, true, 'the owner chooses their PIN on first visit');
  assert.equal(r.stdout.includes(c.agentTokens.tom.token), false, 'tokens are never printed');
  const shop = Shop.open(join(data, 'shop.db'));
  assert.equal(shop.profile.business.name, 'Sunrise Corner Bakery');
  assert.equal(shop.get('SELECT COUNT(*) AS n FROM products').n, 6);
  assert.ok(shop.agentActor(c.agentTokens.tom.token));
  shop.close();
});

test('onboarding writes no PIN and no credentials file; --launch needs the owner\'s yes', () => {
  const data = join(dir, 'pins-only');
  const rules = join(dir, 'rules-pins-only.md');
  const refused = run('--profile', fixture, '--rules', rules, '--write-rules', '--data-dir', data, '--launch', '--detach', '--json');
  assert.equal(refused.status, 2, refused.stdout + refused.stderr);
  assert.equal(JSON.parse(refused.stdout).errors[0].path, '--owner-approved');
  assert.equal(existsSync(join(data, 'shop.db')), false, 'nothing is created before the owner says yes');
  const r = run('--profile', fixture, '--rules', rules, '--write-rules', '--data-dir', data, '--json');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const out = JSON.parse(r.stdout);
  assert.equal(out.pinSetup, true);
  assert.deepEqual(readdirSync(data).filter((f) => !/^shop\.db(-wal|-shm)?$/.test(f)), [], 'only the database: no PIN file, no token file');
  assert.match(out.next[0], /first visit/);
  const shop = Shop.open(join(data, 'shop.db'));
  assert.deepEqual(shop.team().map((s) => s.pinSet), [false, false, false], 'nobody has a PIN until it is chosen in the app');
  assert.equal(shop.pinSetupState().needed, true);
  shop.close();
});

test('re-applying adapts the running shop and keeps every bit of history', () => {
  const data = join(dir, 'live');
  const rules = join(dir, 'operating-rules.md');
  const shop = Shop.open(join(data, 'shop.db'));
  const owner = { ...shop.staffList().find((s) => s.role === 'owner'), channel: 'ui' };
  const tom = { ...shop.staffList().find((s) => s.id === 'tom'), channel: 'ui' };
  shop.execute(tom, { type: 'shift.open' });
  shop.execute(tom, { type: 'sale.create', lines: [{ productId: 'sourdough', qty: 3 }], paymentMethod: 'cash', cashReceivedCents: 2000 });
  shop.close();

  const p = JSON.parse(readFileSync(fixture, 'utf8'));
  p.products.find((x) => x.id === 'sourdough').priceCents = 650;
  p.products.push({ id: 'muffin', name: 'Blueberry Muffin', category: 'pastries', unit: 'piece', priceCents: 250, costCents: 90, minStock: 6, supplier: 'mill', openingStock: 24 });
  const f = join(dir, 'v2.json');
  writeFileSync(f, JSON.stringify(p));

  const stale = run('--profile', f, '--rules', rules, '--data-dir', data, '--json');
  assert.equal(stale.status, 2, 'old rules for a changed profile are rejected');
  assert.match(stale.stdout, /different version of the business profile/);

  const r = run('--profile', f, '--rules', rules, '--write-rules', '--data-dir', data, '--json');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(JSON.parse(r.stdout).action, 'adapted');
  const again = Shop.open(join(data, 'shop.db'));
  assert.equal(again.get('SELECT COUNT(*) AS n FROM sales').n, 1, 'the sale survives');
  assert.equal(again.get("SELECT price_cents FROM products WHERE id = 'sourdough'").price_cents, 650);
  assert.equal(again.get('SELECT total_cents FROM sales').total_cents, 1800, 'past receipts keep their old price');
  assert.equal(again.stockOf('muffin'), 24);
  assert.equal(again.get("SELECT COUNT(*) AS n FROM shifts WHERE status = 'open'").n, 1);
  assert.equal(again.verifyAudit().ok, true);
  assert.ok(again.get("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'profile.applied'").n >= 1);
  again.close();
});
