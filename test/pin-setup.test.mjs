// First-visit PIN setup: a newly onboarded shop never writes a PIN anywhere an assistant could read it.
// The owner chooses their PIN (and optionally the cashiers') in the shop app; the setup then locks for good.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { ShopManager } from '../server/manager.mjs';
import { createHumanServer, createAgentServer } from '../server/http.mjs';
import { Shop } from '../server/shop.mjs';

const root = new URL('..', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'sc-pin-'));
const data = join(dir, 'live');
const onboard = spawnSync(process.execPath, [join(root, 'scripts/apply-business-profile.mjs'), '--profile', join(root, 'test/fixtures/bakery-onboarded.json'), '--rules', join(dir, 'rules.md'), '--write-rules', '--data-dir', data, '--json'], { encoding: 'utf8' });
const manager = new ShopManager({ dataDir: data });
const human = createHumanServer({ manager, publicDir: join(root, 'public') });
const agent = createAgentServer({ manager });
await new Promise((r) => human.listen(0, '127.0.0.1', r));
await new Promise((r) => agent.listen(0, '127.0.0.1', r));
const port = human.address().port;
test.after(() => { human.close(); agent.close(); manager.close(); rmSync(dir, { recursive: true, force: true }); });

const jar = {};
// Talks to the shop app like a browser tab (same-origin), or like a script/assistant would (browser: false).
function hu(method, path, body, { who = 'tab', browser = true } = {}) {
  return new Promise((resolve, reject) => {
    const headers = { Host: '127.0.0.1:' + port };
    if (body) headers['Content-Type'] = 'application/json';
    if (browser) { headers['Sec-Fetch-Site'] = 'same-origin'; headers.Origin = 'http://127.0.0.1:' + port; }
    if (jar[who]) headers.Cookie = 'sc_session=' + jar[who];
    const req = request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      let s = ''; res.on('data', (d) => (s += d));
      res.on('end', () => {
        const c = (res.headers['set-cookie'] || []).join(';').match(/sc_session=([^;]*)/);
        if (c) jar[who] = c[1];
        resolve({ status: res.statusCode, body: s ? JSON.parse(s) : null });
      });
    });
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

test('onboarding writes no PIN to disk: only the shop database, and the app opens in first-visit setup', async () => {
  assert.equal(onboard.status, 0, onboard.stdout + onboard.stderr);
  const out = JSON.parse(onboard.stdout);
  assert.equal(out.pinSetup, true);
  assert.deepEqual(readdirSync(data).filter((f) => !/^shop\.db(-wal|-shm)?$/.test(f)), []);
  const pub = await hu('GET', '/api/public');
  assert.equal(pub.body.setup.needed, true);
  assert.deepEqual(pub.body.staff.map((s) => [s.id, s.pinSet]), [['olga', false], ['mia', false], ['tom', false]]);
  assert.equal(JSON.stringify(pub.body).match(/pin_hash|pin_salt/), null, 'no hashes leave the server');
  const st = await hu('GET', '/api/setup');
  assert.equal(st.body.needed, true);
});

test('nobody can sign in before a PIN is chosen', async () => {
  const r = await hu('POST', '/api/session', { staffId: 'olga', pin: '0000' });
  assert.equal(r.status, 409);
  assert.equal(r.body.error.code, 'pin_not_set');
});

test('setup is browser-only: a script or assistant cannot choose the owner PIN', async () => {
  const r = await hu('POST', '/api/setup', { ownerPin: '4321' }, { browser: false });
  assert.equal(r.status, 403);
  assert.equal(r.body.error.code, 'browser_only');
  assert.equal((await hu('GET', '/api/setup')).body.needed, true, 'still waiting for the owner');
  const a = await fetch('http://127.0.0.1:' + agent.address().port + '/api/agent/owner/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"ownerPin":"4321"}' });
  assert.equal(a.status, 401, 'the agent door has no setup route at all');
});

test('bad PINs are refused with fixable messages and nothing is saved', async () => {
  const r = await hu('POST', '/api/setup', { ownerPin: '12', cashierPins: { tom: '12ab', mia: '' } });
  assert.equal(r.status, 400);
  assert.deepEqual(r.body.error.details.map((d) => d.path), ['ownerPin', 'cashierPins.tom']);
  const same = await hu('POST', '/api/setup', { ownerPin: '480913', cashierPins: { tom: '480913' } });
  assert.equal(same.status, 400);
  assert.match(same.body.error.details[0].message, /cannot share the owner PIN/);
  assert.equal((await hu('GET', '/api/setup')).body.needed, true);
});

test('the owner sets their PIN once in the browser and is signed in; setup then locks for good', async () => {
  const r = await hu('POST', '/api/setup', { ownerPin: '480913', cashierPins: { tom: '7351' } }, { who: 'owner' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.me.role, 'owner');
  assert.equal(r.body.me.id, 'olga');
  assert.equal((await hu('GET', '/api/data/dashboard', null, { who: 'owner' })).status, 200, 'signed in right away');
  const again = await hu('POST', '/api/setup', { ownerPin: '999999' }, { who: 'intruder' });
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, 'setup_locked');
  const st = await hu('GET', '/api/setup');
  assert.deepEqual([st.body.needed, st.body.locked, st.body.team], [false, true, undefined]);
  assert.equal((await hu('GET', '/api/public')).body.setup.needed, false);
});

test('sign-in works with the chosen PINs, and only with them', async () => {
  assert.equal((await hu('POST', '/api/session', { staffId: 'olga', pin: '999999' })).status, 403, 'the second setup attempt changed nothing');
  const ok = await hu('POST', '/api/session', { staffId: 'olga', pin: '480913' }, { who: 'owner2' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.me.role, 'owner');
  const tom = await hu('POST', '/api/session', { staffId: 'tom', pin: '7351' }, { who: 'tom' });
  assert.equal(tom.status, 200);
  assert.equal(tom.body.me.role, 'cashier');
  const mia = await hu('POST', '/api/session', { staffId: 'mia', pin: '7351' });
  assert.equal(mia.body.error.code, 'pin_not_set', 'Mia waits for the owner to set her PIN');
});

test('the owner sets and resets cashier PINs from Settings; cashiers and assistants cannot', async () => {
  const team = await hu('GET', '/api/data/team', null, { who: 'owner' });
  assert.deepEqual(team.body.map((s) => [s.id, s.pinSet]), [['olga', true], ['mia', false], ['tom', true]]);
  assert.equal((await hu('GET', '/api/data/team', null, { who: 'tom' })).status, 403);
  assert.equal((await hu('POST', '/api/staff/pin', { staffId: 'mia', pin: '2580' }, { who: 'tom' })).status, 403, 'a cashier cannot set PINs');
  assert.equal((await hu('POST', '/api/staff/pin', { staffId: 'mia', pin: '480913' }, { who: 'owner' })).status, 400, 'never the owner PIN');
  assert.equal((await hu('POST', '/api/staff/pin', { staffId: 'mia', pin: '2580' }, { who: 'owner' })).status, 200);
  assert.equal((await hu('POST', '/api/session', { staffId: 'mia', pin: '2580' }, { who: 'mia' })).status, 200);
  assert.equal((await hu('POST', '/api/staff/pin', { staffId: 'tom', pin: '8642' }, { who: 'owner' })).status, 200, 'reset');
  assert.equal((await hu('POST', '/api/session', { staffId: 'tom', pin: '7351' })).status, 403, 'the old PIN stops working');
  assert.equal((await hu('POST', '/api/staff/pin', { staffId: 'olga', pin: '112233', currentPin: '000000' }, { who: 'owner' })).status, 403, 'changing your own PIN needs the current one');
  assert.equal((await hu('POST', '/api/staff/pin', { staffId: 'olga', pin: '112233', currentPin: '480913' }, { who: 'owner' })).status, 200);
  assert.equal((await hu('POST', '/api/session', { staffId: 'olga', pin: '112233' }, { who: 'owner3' })).status, 200);
});

test('no PIN in plaintext anywhere: database, audit log or data folder; the audit chain holds', () => {
  const shop = Shop.open(join(data, 'shop.db'));
  try {
    const dump = JSON.stringify([shop.all('SELECT * FROM audit_log'), shop.all('SELECT * FROM meta'), shop.all('SELECT * FROM staff')]);
    for (const pin of ['480913', '7351', '2580', '8642', '112233']) assert.ok(!dump.includes('"' + pin + '"') && !dump.includes(' ' + pin + ' '), 'PIN ' + pin + ' not stored in plaintext');
    const actions = shop.all('SELECT action, outcome FROM audit_log').map((r) => r.action + ':' + r.outcome);
    for (const a of ['pin_setup.opened:ok', 'pin_setup.blocked:denied', 'pin_setup.completed:ok', 'staff.pin_set:ok']) assert.ok(actions.includes(a), a);
    assert.equal(shop.verifyAudit().ok, true);
  } finally { shop.close(); }
  for (const f of readdirSync(data)) if (!f.startsWith('shop.db')) assert.fail('unexpected file ' + f);
});

test('a forgotten owner PIN is reset only from the shop computer, and setup reopens for the owner alone', () => {
  const tmp = join(dir, 'reopen');
  const ap = spawnSync(process.execPath, [join(root, 'scripts/apply-business-profile.mjs'), '--profile', join(root, 'test/fixtures/bakery-onboarded.json'), '--rules', join(dir, 'rules2.md'), '--write-rules', '--data-dir', tmp, '--json'], { encoding: 'utf8' });
  assert.equal(ap.status, 0);
  let shop = Shop.open(join(tmp, 'shop.db'));
  shop.completePinSetup({ ownerPin: '5555', cashierPins: { tom: '6666' } });
  assert.throws(() => shop.completePinSetup({ ownerPin: '7777' }), /already done/);
  shop.close();
  const r = spawnSync(process.execPath, [join(root, 'scripts/reopen-pin-setup.mjs'), '--data-dir', tmp], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  shop = Shop.open(join(tmp, 'shop.db'));
  assert.equal(shop.pinSetupState().needed, true);
  assert.throws(() => shop.verifyPin('olga', '5555'), /not chosen a PIN/);
  assert.equal(shop.verifyPin('tom', '6666').role, 'cashier', 'cashier PINs are untouched');
  shop.completePinSetup({ ownerPin: '8080' });
  assert.equal(shop.verifyPin('olga', '8080').role, 'owner');
  shop.close();
});

test('the fictional demo shops skip setup and keep their documented demo PINs', () => {
  const ddir = mkdtempSync(join(tmpdir(), 'sc-pin-demo-'));
  try {
    for (const preset of ['prime-cut-butcher', 'green-valley-produce', 'golden-rooster-poultry']) {
      const m = new ShopManager({ dataDir: ddir, demo: true, preset });
      assert.equal(m.shop.pinSetupState().needed, false, preset);
      const owner = m.shop.staffList().find((s) => s.role === 'owner');
      assert.equal(m.shop.verifyPin(owner.id, '1234').role, 'owner', preset);
      const creds = JSON.parse(readFileSync(m.file + '.credentials.json', 'utf8'));
      assert.deepEqual(Object.values(creds.pins).map((p) => p.pin).sort(), ['1234', '1357', '2468']);
      m.close();
    }
  } finally { rmSync(ddir, { recursive: true, force: true }); }
});
