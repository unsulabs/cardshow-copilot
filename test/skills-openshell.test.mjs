import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync, mkdtempSync, rmSync, writeFileSync, chmodSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { AGENT_ROUTES, createAgentServer } from '../server/http.mjs';
import { ShopManager } from '../server/manager.mjs';
import { Shop } from '../server/shop.mjs';
import { statSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), 'utf8');
const which = (bin) => { const r = spawnSync('sh', ['-c', 'command -v ' + bin], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : null; };
const OPENSHELL = process.env.OPENSHELL_BIN || which('openshell') || (existsSync('/workspace/tools/openshell/current/bin/openshell') ? '/workspace/tools/openshell/current/bin/openshell' : null);
const OPENCLAW = process.env.OPENCLAW_BIN || which('openclaw') || (existsSync('/workspace/tools/openclaw-cli/bin/openclaw') ? '/workspace/tools/openclaw-cli/bin/openclaw' : null);

// ---------- skills ----------
function skill(name) {
  const md = read('skills/' + name + '/SKILL.md');
  const m = md.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  assert.ok(m, name + ': frontmatter');
  const fm = Object.fromEntries(m[1].split('\n').map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
  return { fm, body: m[2], md };
}
const usedRoutes = (body) => [...body.matchAll(/cardctl (get|post) ([a-z0-9/-]+)/g)].map(([, verb, route]) => ({ verb, route }));

test('three OpenClaw skills in AgentSkills format, named after their folders', () => {
  const dirs = readdirSync(join(root, 'skills')).filter((d) => existsSync(join(root, 'skills', d, 'SKILL.md'))).sort();
  assert.deepEqual(dirs, ['cardshow-helper', 'cardshow-owner', 'onboard-booth']);
  for (const d of dirs) {
    const { fm, body } = skill(d);
    assert.equal(fm.name, d);
    assert.ok(fm.description.length > 80, d + ' description says when to use it');
    assert.doesNotThrow(() => JSON.parse(fm.metadata), d + ' metadata is valid JSON');
    assert.ok(JSON.parse(fm.metadata).openclaw, d + ' metadata.openclaw');
    assert.ok(body.length > 3000, d + ' is a full playbook, not a stub');
  }
});

test('cashier skill only uses cashier routes, and every one exists', () => {
  const { body } = skill('cardshow-helper');
  const used = usedRoutes(body);
  assert.ok(used.length >= 10);
  for (const { verb, route } of used) {
    const ok = verb === 'get' ? AGENT_ROUTES.cashier.reads[route] : AGENT_ROUTES.cashier.writes[route];
    assert.ok(ok, 'cashier skill uses unknown route: ' + verb + ' ' + route);
  }
  for (const owner of ['dashboard', 'analytics/', 'payables', 'proposals/', 'audit', 'reorder']) assert.ok(!used.some((u) => u.route.startsWith(owner)), 'cashier skill must not use ' + owner);
  assert.match(body, /blind/i);
  assert.match(body, /recount_or_note/);
  assert.match(body, /commandId/);
});

test('owner skill uses existing owner routes and never claims it can approve', () => {
  const { body } = skill('cardshow-owner');
  for (const { verb, route } of usedRoutes(body)) {
    const ok = verb === 'get' ? AGENT_ROUTES.owner.reads[route] : AGENT_ROUTES.owner.writes[route];
    assert.ok(ok, 'owner skill uses unknown route: ' + verb + ' ' + route);
  }
  for (const k of ['below_cost', 'cash_shortage', 'shrink', 'voids', 'missing_stock', 'overdue', 'slow_perishables']) assert.ok(body.includes(k), 'explains leak kind ' + k);
  for (const r of ['proposals/purchase-order', 'proposals/supplier-payment', 'proposals/price-change', 'proposals/settings', 'get reorder', 'analytics/shrinkage', 'payables']) assert.ok(body.includes(r), r);
  assert.match(body, /never approve/i);
});

test('onboarding skill covers the whole interview and the launch hand-off', () => {
  const { body } = skill('onboard-booth');
  for (const field of ['business.currency', 'units', 'categories', 'priceCents', 'costCents', 'paymentMethods', 'startingFloatCents', 'discrepancyToleranceCents', 'cashierMaxExpenseCents', 'note_on_note', 'wasteReasons', 'staff']) assert.ok(body.includes(field), 'asks about ' + field);
  assert.match(body, /--dry-run --json/);
  assert.match(body, /--launch --detach --json/);
  assert.match(body, /explicit yes/i);
  assert.match(body, /urls\.ownerApp/);
  assert.match(body, /urls\.cashierApp/);
  assert.match(body, /setup\.sh employee/);
});

// ---------- OpenShell policies ----------
function policy(file) {
  const y = read('openshell/' + file);
  const allow = [...y.matchAll(/- allow: \{ method: (\S+), path: ([^ }]+) \}/g)].map(([, method, path]) => ({ method, path }));
  const deny = [...y.matchAll(/- \{ method: "?([^",]+)"?, path: "?([^" }]+)"? \}/g)].map(([, method, path]) => ({ method, path }));
  const hosts = [...y.matchAll(/- host: (\S+)/g)].map((m) => m[1]);
  return { y, allow, deny, hosts };
}
// Same matching idea as OpenShell's REST rules: * is one path segment, ** is any number of segments; deny wins.
const glob = (pattern, path) => new RegExp('^' + pattern.split('/').map((s) => s === '**' ? '.*' : s.replace(/[.+?^$()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')).join('/').replace(/\/\.\*/g, '(/.*)?') + '$').test(path);
const decide = (p, method, path) => p.deny.some((d) => (d.method === '*' || d.method === method) && glob(d.path, path)) ? 'deny'
  : p.allow.some((a) => (a.method === '*' || a.method === method) && glob(a.path, path)) ? 'allow' : 'deny';

test('cashier policy allows exactly the cashier routes and nothing of the owner', () => {
  const p = policy('helper-policy.yaml');
  assert.deepEqual([...new Set(p.hosts)].sort(), ['host.openshell.internal'], 'only the shop door: the model is called from the host, never from the sandbox');
  for (const r of Object.keys(AGENT_ROUTES.cashier.reads)) assert.equal(decide(p, 'GET', '/api/agent/cashier/' + r), 'allow', 'GET ' + r);
  for (const r of [...Object.keys(AGENT_ROUTES.cashier.writes), 'preview']) assert.equal(decide(p, 'POST', '/api/agent/cashier/' + r), 'allow', 'POST ' + r);
  for (const r of Object.keys(AGENT_ROUTES.owner.reads)) assert.equal(decide(p, 'GET', '/api/agent/owner/' + r), 'deny', 'owner GET ' + r);
  for (const r of Object.keys(AGENT_ROUTES.owner.writes)) assert.equal(decide(p, 'POST', '/api/agent/owner/' + r), 'deny', 'owner POST ' + r);
  for (const [m, path] of [['GET', '/api/agent/cashier/analytics/margin'], ['POST', '/api/agent/cashier/approvals/apr_1'], ['POST', '/api/agent/cashier/restore'], ['GET', '/api/agent/cashier/backup'], ['DELETE', '/api/agent/cashier/sales'], ['POST', '/api/agent/cashier/demo/switch'], ['PUT', '/api/agent/cashier/sales']]) assert.equal(decide(p, m, path), 'deny', m + ' ' + path);
  assert.ok(!p.allow.some((a) => a.path.includes('/owner/')));
  assert.match(p.y, /enforcement: enforce/);
  assert.match(p.y, /provider: shop-cashier-token/);
  assert.match(p.y, /port: 4175/);
  assert.match(p.y, /compatibility: hard_requirement/);
  assert.ok(!/read_(only|write):.*shop-data/.test(p.y), 'never mounts the shop data');
});

test('owner policy allows full reads and proposals, never approvals, backups, restores, tokens or deletes', () => {
  const p = policy('owner-policy.yaml');
  assert.deepEqual([...new Set(p.hosts)].sort(), ['host.openshell.internal'], 'only the shop door: the model is called from the host, never from the sandbox');
  for (const r of Object.keys(AGENT_ROUTES.owner.reads)) assert.equal(decide(p, 'GET', '/api/agent/owner/' + r), 'allow', 'GET ' + r);
  for (const r of [...Object.keys(AGENT_ROUTES.owner.writes), 'preview']) assert.equal(decide(p, 'POST', '/api/agent/owner/' + r), 'allow', 'POST ' + r);
  for (const [m, path] of [['POST', '/api/agent/owner/approvals/apr_1'], ['GET', '/api/agent/owner/approvals/apr_1'], ['POST', '/api/agent/owner/backup'], ['GET', '/api/agent/owner/backup'], ['POST', '/api/agent/owner/restore'], ['POST', '/api/agent/owner/agent-tokens'], ['DELETE', '/api/agent/owner/sales'], ['POST', '/api/agent/owner/demo/switch'], ['POST', '/api/agent/cashier/sales']]) assert.equal(decide(p, m, path), 'deny', m + ' ' + path);
  assert.equal(decide(p, 'GET', '/api/agent/owner/approvals'), 'allow', 'listing what is waiting is fine');
  assert.match(p.y, /provider: shop-owner-token/);
});

test('policies and the token profile pass OpenShell\'s own linter', { skip: !OPENSHELL && 'openshell CLI not installed' }, () => {
  for (const f of ['helper-policy.yaml', 'owner-policy.yaml']) {
    const r = spawnSync(OPENSHELL, ['policy', 'lint', join(root, 'openshell', f)], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout + r.stderr, /Policy is valid/);
  }
  const r = spawnSync(OPENSHELL, ['profile', 'lint', '--file', join(root, 'openshell', 'shopkeeper-assistant.profile.yaml')], { encoding: 'utf8' });
  // Lint also asks the gateway; once setup.sh has imported the profile, "already exists" is the only acceptable diagnostic.
  const diags = (r.stdout + r.stderr).split('\n').filter((l) => /^\s*error /.test(l));
  assert.ok(r.status === 0 || (diags.length > 0 && diags.every((l) => l.includes('already exists'))), r.stdout + r.stderr);
});

// ---------- OpenClaw wiring ----------
test('OpenClaw configs give each role only its skill and its own sandbox policy', () => {
  const owner = read('openclaw/owner.openclaw.json5');
  const cashier = read('openclaw/cashier.openclaw.json5');
  assert.match(owner, /"shop-setup": \{[\s\S]*?skills: \["onboard-booth"\]/);
  assert.match(owner, /"shop-owner": \{[\s\S]*?skills: \["cardshow-owner"\][\s\S]*?mode: "all",\s*backend: "openshell"/);
  assert.match(owner, /policy: "__REPO__\/openshell\/owner-policy\.yaml"/);
  assert.match(owner, /providers: \["shop-owner-token"\]/);
  assert.match(cashier, /"shop-cashier": \{[\s\S]*?skills: \["cardshow-helper"\][\s\S]*?mode: "all",\s*backend: "openshell"/);
  assert.match(cashier, /policy: "__REPO__\/openshell\/helper-policy\.yaml"/);
  assert.match(cashier, /providers: \["shop-cashier-token"\]/);
  assert.ok(!/onboard-booth|cardshow-owner/.test(cashier.replace(/\/\/.*$/gm, '')), 'the employee never gets owner skills');
  assert.ok(!/token"?\s*:\s*"sc_/.test(owner + cashier), 'no tokens in configs');
});

test('rendered OpenClaw configs pass openclaw config validate', { skip: !OPENCLAW && 'openclaw CLI not installed', timeout: 240_000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'sc-oc-'));
  try {
    for (const role of ['owner', 'cashier']) {
      const state = join(dir, role);
      execFileSync('mkdir', ['-p', state]);
      const cfg = read('openclaw/' + role + '.openclaw.json5').replaceAll('__REPO__', root.replace(/\/$/, '')).replaceAll('__STATE__', state).replaceAll('__AGENT_PORT__', '4175').replaceAll('__MODEL__', 'opencode-go/deepseek-v4.1-flash');
      writeFileSync(join(state, 'openclaw.json'), cfg);
      const r = spawnSync(OPENCLAW, ['config', 'validate', '--json'], { encoding: 'utf8', env: { ...process.env, OPENCLAW_STATE_DIR: state, OPENCLAW_CONFIG_PATH: join(state, 'openclaw.json') } });
      const out = JSON.parse(r.stdout.slice(r.stdout.indexOf('{')));
      assert.equal(out.valid, true, role + ': ' + r.stdout + r.stderr);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------- tokens never travel in arguments or files ----------
test('render and providers keep tokens out of files, command lines, policies and configs', () => {
  // This fake provider tests a fresh shop, outside the mobile demo namespace.
  const base = tmpdir().startsWith('/Volumes/CardShow/evidence/mobile-')
    ? '/Volumes/CardShow/tmp' : tmpdir();
  assert.equal(statSync(base).dev, statSync(tmpdir()).dev);
  const dir = mkdtempSync(join(base, 'sc-os-'));
  try {
    const data = join(dir, 'live');
    const ap = spawnSync(process.execPath, [join(root, 'scripts/apply-business-profile.mjs'), '--profile', join(root, 'test/fixtures/bakery-onboarded.json'), '--rules', join(dir, 'rules.md'), '--write-rules', '--data-dir', data, '--json'], { encoding: 'utf8' });
    assert.equal(ap.status, 0, ap.stdout + ap.stderr);
    assert.equal(existsSync(join(data, 'credentials.json')) || existsSync(join(data, 'assistant-tokens.json')), false, 'a real shop keeps no PIN or assistant token on disk');
    // A stand-in openshell that records how it was called.
    const stub = join(dir, 'openshell');
    writeFileSync(stub, '#!/bin/sh\necho "ARGS $*" >> "' + join(dir, 'calls.log') + '"\n[ "$1 $2" = "provider get" ] && exit 1\n[ -n "$SHOP_AGENT_TOKEN" ] && echo "ENV $SHOP_AGENT_TOKEN" >> "' + join(dir, 'env.log') + '"\nexit 0\n');
    chmodSync(stub, 0o755);
    const pr = spawnSync(process.execPath, [join(root, 'scripts/openshell.mjs'), 'providers', '--data-dir', data, '--openshell', stub], { encoding: 'utf8' });
    assert.equal(pr.status, 0, pr.stdout + pr.stderr);
    const calls = readFileSync(join(dir, 'calls.log'), 'utf8');
    assert.match(calls, /provider create --name shop-owner-token --type shopkeeper-assistant --credential SHOP_AGENT_TOKEN/);
    assert.match(calls, /provider create --name shop-cashier-token/);
    const env = readFileSync(join(dir, 'env.log'), 'utf8');
    // Fresh tokens are minted for the owner (olga) and one cashier (tom) and only ever travel in the environment.
    const tokens = env.split('\n').filter(Boolean).map((l) => l.replace(/^ENV /, ''));
    assert.equal(tokens.length, 2);
    const shop = Shop.open(join(data, 'shop.db'));
    assert.deepEqual(tokens.map((t) => shop.agentActor(t)?.role).sort(), ['cashier', 'owner'], 'the minted tokens work');
    shop.close();
    assert.equal(existsSync(join(data, 'credentials.json')) || existsSync(join(data, 'assistant-tokens.json')), false, 'tokens are never written to a file');
    // Running it again rotates: the old OpenShell tokens stop working.
    spawnSync(process.execPath, [join(root, 'scripts/openshell.mjs'), 'providers', '--data-dir', data, '--openshell', stub], { encoding: 'utf8' });
    const shop2 = Shop.open(join(data, 'shop.db'));
    assert.equal(shop2.agentActor(tokens[0]), null, 'previous token revoked on rotation');
    shop2.close();
    for (const t of tokens) {
      assert.ok(!calls.includes(t), 'token never in arguments');
      assert.ok(!pr.stdout.includes(t), 'token never printed');
    }
    const rr = spawnSync(process.execPath, [join(root, 'scripts/openshell.mjs'), 'render', '--data-dir', data, '--agent-port', '4199', '--staff', 'mia', '--openclaw-home', join(dir, 'ops')], { encoding: 'utf8' });
    assert.equal(rr.status, 0, rr.stdout + rr.stderr);
    const files = JSON.parse(rr.stdout).files;
    const pol = readFileSync(files.cashierPolicy, 'utf8');
    assert.match(pol, /port: 4199/);
    assert.match(pol, /provider: shop-cashier-mia-token/);
    const cfg = readFileSync(files.cashierOpenClaw.config, 'utf8');
    assert.ok(cfg.includes(files.cashierPolicy) && cfg.includes('"shop-cashier-mia-token"') && cfg.includes('host.openshell.internal:4199'));
    for (const t of tokens) assert.ok(!pol.includes(t) && !cfg.includes(t));
    // OpenClaw only creates a sandbox from operator-owned files: private, outside the repo and every agent workspace.
    assert.ok(files.cashierPolicy.startsWith(join(dir, 'ops')) && !files.cashierPolicy.startsWith(root));
    assert.equal((statSync(files.cashierPolicy).mode & 0o777).toString(8), '600');
    assert.equal((statSync(files.cashierOpenClaw.config).mode & 0o777).toString(8), '600');
    assert.equal((statSync(join(dir, 'ops')).mode & 0o777).toString(8), '700');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------- shopctl against a live agent door ----------
test('shopctl talks to the agent door with the role in the URL and the token in the header', { skip: !which('curl') && 'curl not installed' }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sc-ctl-'));
  const manager = new ShopManager({ dataDir: dir, demo: true, preset: 'golden-rooster-poultry' });
  const creds = JSON.parse(readFileSync(manager.file + '.credentials.json', 'utf8'));
  const server = createAgentServer({ manager });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + server.address().port;
  const cashierId = manager.shop.get("SELECT cashier_id FROM shifts WHERE status = 'open'").cashier_id;
  try {
    // shopctl runs as a child process; spawn (not spawnSync) keeps this process free to answer it.
    const { spawn } = await import('node:child_process');
    const call = (args, role, token) => new Promise((resolve) => {
      const c = spawn('sh', [join(root, 'openshell/shopctl'), ...args], { env: { ...process.env, SHOP_URL: url, SHOP_ROLE: role, SHOP_AGENT_TOKEN: token } });
      let out = ''; c.stdout.on('data', (d) => (out += d)); c.stderr.on('data', (d) => (out += d));
      c.on('close', (code) => resolve({ code, out }));
    });
    const me = await call(['get', 'me'], 'cashier', creds.agentTokens[cashierId]);
    assert.equal(JSON.parse(me.out).role, 'cashier');
    const cat = await call(['get', 'catalog'], 'cashier', creds.agentTokens[cashierId]);
    assert.ok(!cat.out.includes('costCents'));
    const wrong = await call(['get', 'dashboard'], 'owner', creds.agentTokens[cashierId]);
    assert.match(wrong.out, /wrong_role/);
    const bad = await call(['get', 'me'], 'admin', 'x');
    assert.equal(bad.code, 2);
    const routes = await call(['routes'], 'owner', 'x');
    assert.match(routes.out, /proposals\/purchase-order/);
  } finally { server.close(); manager.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('apply-business-profile --launch --detach starts the shop and reports the owner and register links', { timeout: 60_000 }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'sc-launch-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  let pid;
  try {
    const r = spawnSync(process.execPath, [join(root, 'scripts/apply-business-profile.mjs'), '--profile', join(root, 'examples/business-profile.example.json'), '--rules', join(dir, 'rules.md'), '--write-rules', '--data-dir', join(dir, 'live'), '--owner-approved', '--launch', '--detach', '--json', '--port', String(port), '--agent-port', String(port + 1)], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const out = JSON.parse(r.stdout);
    pid = out.server.pid;
    assert.equal(out.server.running, true);
    assert.equal(out.urls.ownerApp, 'http://127.0.0.1:' + port + '/?role=owner');
    assert.equal(out.urls.cashierApp, 'http://127.0.0.1:' + port + '/?role=cashier');
    assert.equal(out.urls.agentDoorFromOpenShell, 'http://host.openshell.internal:' + (port + 1) + '/api/agent');
    assert.ok(out.next.some((n) => n.includes('setup.sh employee')));
    const h = await (await fetch('http://127.0.0.1:' + port + '/api/health')).json();
    assert.equal(h.shop, 'Sunrise Corner Bakery');
    assert.equal((await fetch('http://127.0.0.1:' + (port + 1) + '/api/agent/health')).status, 200);
  } finally {
    if (pid) try { process.kill(pid, 'SIGTERM'); } catch {}
    await new Promise((r) => setTimeout(r, 300));
    rmSync(dir, { recursive: true, force: true });
  }
});
