#!/usr/bin/env node
// Helper behind openshell/setup.sh. Keeps assistant tokens out of shells, logs and sandboxes.
//
//   node scripts/openshell.mjs render    --data-dir DIR [--demo] [--agent-port 4175] [--staff ID]
//   node scripts/openshell.mjs providers --data-dir DIR [--demo] [--staff ID]
//   node scripts/openshell.mjs verify    [--demo] --data-dir DIR [--agent-port 4175] [--out FILE]
//
//   node scripts/openshell.mjs render-setup --data-dir DIR                 OpenClaw profile for the onboarding interview
//   node scripts/openshell.mjs where     --data-dir DIR [--demo]          prints the private folder with the rendered files
//
// render     writes the policies and OpenClaw configs for this shop into a private folder outside the repo
//            (~/.shopkeepers-copilot/<shop>/{openshell,openclaw}, mode 700/600; override with --openclaw-home or
//            SHOP_OPENCLAW_HOME) so no agent workspace can rewrite them. --model / SHOP_MODEL picks the model
//            (agent port and provider names filled in; the repo files are the canonical defaults).
// providers  stores the owner's and one cashier's assistant tokens as OpenShell providers. A real shop mints fresh
//            tokens straight into the openshell process environment (no file); the fictional demos reuse their demo
//            credentials file. A token is never printed.
//            Sandboxes only ever receive a placeholder that the OpenShell proxy swaps on the shop's own routes.
// verify     runs real commands inside the cashier and owner sandboxes against the live shop and checks that every
//            allowed action works and every out-of-role action is blocked, then saves a transcript with OpenShell's logs.
import { parseArgs } from 'node:util';
import { readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { createHash } from 'node:crypto';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { Shop, SYSTEM } from '../server/shop.mjs';
import {guard} from './demo-guard.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values: o, positionals } = parseArgs({ allowPositionals: true, options: {
  'data-dir': { type: 'string', default: join(repo, '.shop-data', 'live') }, demo: { type: 'boolean', default: false },
  'agent-port': { type: 'string', default: '4175' }, 'app-port': { type: 'string', default: '4174' }, staff: { type: 'string' },
  out: { type: 'string' }, 'openclaw-home': { type: 'string' }, model: { type: 'string' }, openshell: { type: 'string', default: process.env.OPENSHELL_BIN || 'openshell' }, json: { type: 'boolean', default: false },
} });
const cmd = positionals[0];
const dataDir = resolve(o['data-dir']);
if(process.env.CARDSHOW_REHEARSAL||dataDir.includes('/evidence/mobile-')){
  guard({demo:o.demo,dir:dataDir,app:o['app-port'],agent:o['agent-port'],preset:process.env.SHOP_DEMO_PRESET});
}
const OS = o.openshell;
// OpenClaw refuses to create an OpenShell sandbox from a config or policy that an agent could rewrite
// ("creation source is not operator-owned"). The shop-setup agent works inside the repo, so the rendered
// OpenClaw configs and sandbox policies live outside it, in a private per-shop folder owned by this user.
const shopKey = (o.demo ? 'demo' : 'shop') + '-' + createHash('sha256').update(dataDir).digest('hex').slice(0, 8);
const opsDir = resolve(o['openclaw-home'] || process.env.SHOP_OPENCLAW_HOME || join(homedir(), '.shopkeepers-copilot', shopKey));
// Default model: OpenCode Go (built into OpenClaw natively, key from OPENCODE_API_KEY). Change with --model or SHOP_MODEL (any OpenClaw provider/model).
const MODEL = o.model || process.env.SHOP_MODEL || 'opencode-go/deepseek-v4.1-flash';
const privateDir = (d) => { mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); return d; };
const privateFile = (f, text) => { writeFileSync(f, text, { mode: 0o600 }); chmodSync(f, 0o600); };

// ---------- which shop, which people ----------
function shopFiles() {
  if (o.demo) {
    const active = JSON.parse(readFileSync(join(dataDir, 'demo', 'active.json'), 'utf8')).preset;
    const db = join(dataDir, 'demo', active + '.db');
    return { db, creds: db + '.credentials.json', label: 'demo ' + active };
  }
  return { db: join(dataDir, 'shop.db'), creds: join(dataDir, 'assistant-tokens.json'), label: 'live shop' };
}
function people() {
  const f = shopFiles();
  if (!existsSync(f.db)) throw new Error('No shop at ' + f.db + '. Create the shop first (apply-business-profile.mjs) or start the demo.');
  // A real shop keeps no credentials file at all: PINs are chosen in the app, tokens are minted straight into OpenShell.
  const c = cmd==='providers'&&!process.env.CARDSHOW_REHEARSAL&&existsSync(f.creds) ? JSON.parse(readFileSync(f.creds, 'utf8')) : {};
  const tokenOf = (id) => { const t = c.agentTokens?.[id]; return typeof t === 'string' ? t : t?.token; };
  const db = new DatabaseSync(f.db, { readOnly: true });
  const staff = db.prepare('SELECT id, name, role FROM staff WHERE active = 1').all();
  const open = db.prepare("SELECT cashier_id FROM shifts WHERE status = 'open' ORDER BY opened_at").all().map((r) => r.cashier_id);
  db.close();
  const owner = staff.find((s) => s.role === 'owner');
  const cashiers = staff.filter((s) => s.role === 'cashier');
  let cashier = o.staff ? cashiers.find((s) => s.id === o.staff) : cashiers.find((s) => open.includes(s.id)) || cashiers[0];
  if (o.staff && !cashier) throw new Error('No active cashier with id "' + o.staff + '". Cashiers: ' + cashiers.map((s) => s.id).join(', '));
  return { ...f, owner: { ...owner, token: tokenOf(owner.id) }, cashier: cashier && { ...cashier, token: tokenOf(cashier.id) } };
}
const providerName = (role, p) => process.env.CARDSHOW_REHEARSAL ? 'kanto-'+o['agent-port']+'-'+role : role === 'owner' ? 'shop-owner-token' : (o.staff ? 'shop-cashier-' + p.cashier.id + '-token' : 'shop-cashier-token');

// ---------- render ----------
function render() {
  const p = people();
  privateDir(opsDir);
  const out = privateDir(join(opsDir, 'openshell'));
  const files = {};
  for (const role of ['cashier', 'owner']) {
    const policyRole=role==='cashier'?'helper':'owner';
    let y = readFileSync(join(repo, 'openshell', policyRole + '-policy.yaml'), 'utf8');
    y = y.replaceAll('port: 4175', 'port: ' + Number(o['agent-port'])).replace('provider: shop-' + role + '-token', 'provider: ' + providerName(role, p));
    const name = role === 'cashier' && o.staff ? 'cashier-' + p.cashier.id + '-policy.yaml' : policyRole + '-policy.yaml';
    privateFile(join(out, name), y);
    files[role + 'Policy'] = join(out, name);
    const profile = role === 'cashier' && o.staff ? 'shopkeeper-cashier-' + p.cashier.id : 'shopkeeper-' + role;
    const state = privateDir(join(privateDir(join(opsDir, 'openclaw')), profile));
    let c = readFileSync(join(repo, 'openclaw', role + '.openclaw.json5'), 'utf8');
    c = c.replaceAll('__REPO__', repo).replaceAll('__STATE__', state).replaceAll('__AGENT_PORT__', String(Number(o['agent-port']))).replaceAll('__MODEL__', MODEL)
      .replace(repo + '/openshell/' + policyRole + '-policy.yaml', files[role + 'Policy']).replace('"shop-' + role + '-token"', '"' + providerName(role, p) + '"');
    if(process.env.CARDSHOW_REHEARSAL&&role==='owner'){
      c=c.replace(/"shop-setup":\s*\{[^{}]+\},/,'');
      if(c.includes('"shop-setup":'))throw Error('Owner rehearsal must not include onboarding');
    }
    if(process.env.CARDSHOW_REHEARSAL)c=c.replace('SHOP_URL:', 'SHOP_DEMO_PRESET: '+JSON.stringify(process.env.SHOP_DEMO_PRESET)+', SHOP_URL:');
    privateFile(join(state, 'openclaw.json'), c);
    files[role + 'OpenClaw'] = { profile, stateDir: state, config: join(state, 'openclaw.json') };
  }
  return { shop: p.label, owner: p.owner.id, cashier: p.cashier?.id, model: MODEL, operatorDir: opsDir, files };
}

// ---------- onboarding profile (no shop needed yet) ----------
function renderSetup() {
  const state = privateDir(join(privateDir(join(privateDir(opsDir), 'openclaw')), 'shopkeeper-setup'));
  const c = readFileSync(join(repo, 'openclaw', 'setup.openclaw.json5'), 'utf8').replaceAll('__REPO__', repo).replaceAll('__MODEL__', MODEL);
  privateFile(join(state, 'openclaw.json'), c);
  return { model: MODEL, operatorDir: opsDir, files: { setupOpenClaw: { profile: 'shopkeeper-setup', stateDir: state, config: join(state, 'openclaw.json') } } };
}

// ---------- providers ----------
function os(args, env = {}) {
  const r = spawnSync(OS, args, { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', ...env } });
  return { code: r.status, out: (r.stdout || '') + (r.stderr || '') };
}
// A real shop keeps no assistant token on disk: each run mints a fresh one per assistant, revokes the previous
// OpenShell token of that person, and hands the new one straight to OpenShell through the environment.
// The fictional demo shops reuse the tokens in their demo credentials file.
const OPENSHELL_LABEL = process.env.CARDSHOW_REHEARSAL?' Kanto sandbox '+o['agent-port']:' assistant (OpenShell)';
function mintTokens(p) {
  const shop = Shop.open(p.db);
  try {
    for (const who of [p.owner, p.cashier]) {
      if (!who) continue;
      for (const t of shop.all('SELECT id FROM agent_tokens WHERE staff_id = ? AND revoked_at IS NULL AND label = ?', who.id, who.name + OPENSHELL_LABEL)) shop.revokeAgentToken(SYSTEM, t.id);
      who.token = shop.issueAgentToken(SYSTEM, who.id, who.name + OPENSHELL_LABEL).token;
    }
  } finally { shop.close(); }
}
function providers() {
  const p = people();
  if (!o.demo || !p.owner.token || !p.cashier?.token) mintTokens(p);
  const res = [];
  for (const [role, who] of [['owner', p.owner], ['cashier', p.cashier]]) {
    if (!who?.token) throw new Error('No assistant token for ' + role + ' in ' + p.creds + '.');
    const name = providerName(role, p);
    const exists = os(['provider', 'get', name]).code === 0;
    const r = os(exists ? ['provider', 'update', name, '--credential', 'SHOP_AGENT_TOKEN'] : ['provider', 'create', '--name', name, '--type', 'shopkeeper-assistant', '--credential', 'SHOP_AGENT_TOKEN'], { SHOP_AGENT_TOKEN: who.token });
    if (r.code !== 0) throw new Error('openshell provider ' + (exists ? 'update' : 'create') + ' ' + name + ' failed: ' + r.out.replaceAll(who.token, '[token]'));
    res.push({ provider: name, role, staff: who.id, name: who.name, action: exists ? 'updated' : 'created' });
  }
  return { shop: p.label, providers: res };
}

// ---------- verify ----------
function sandboxFor(name){
  if(!process.env.CARDSHOW_REHEARSAL)return name;
  const target=name==='shop-owner'?process.env.CARDSHOW_OWNER_BOX:process.env.CARDSHOW_HELPER_BOX;
  if(!/^oc-[a-z0-9]{16}$/.test(target||'')||process.env.CARDSHOW_OWNER_BOX===process.env.CARDSHOW_HELPER_BOX)throw Error('Check both isolated OpenShell runtime IDs');
  return target;
}
function sx(sandbox, script) {
  if(process.env.CARDSHOW_REHEARSAL){
    const role=sandbox==='shop-owner'?'owner':'cashier';
    script='export SHOP_ROLE='+role+' SHOP_URL=http://host.openshell.internal:'+Number(o['agent-port'])+' SHOP_DEMO_PRESET='+process.env.SHOP_DEMO_PRESET+'; '+script;
    sandbox=sandboxFor(sandbox);
  }
  const r = spawnSync(OS, ['sandbox', 'exec', '--name', sandbox, '--no-tty', '--timeout', '60', '--', 'sh', '-c', script], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  return { code: r.status, out: ((r.stdout || '') + (r.stderr || '')).trim() };
}
const J = (s) => { try { return JSON.parse(s.split('\n').find((l) => l.trim().startsWith('{') || l.trim().startsWith('[')) ?? s); } catch { return null; } };
const denied = (r) => /"error":"policy_denied"/.test(r.out) || /Failed to connect|Couldn't connect|Could not resolve|connection refused|403 Forbidden/i.test(r.out);

import { proofProduct } from './proof-stock.mjs';

function verify() {
  const p = people();
  const H = 'http://host.openshell.internal';
  const A = H + ':' + o['agent-port'];
  const APP = H + ':' + o['app-port'];
  const checks = [];
  const lines = [];
  const log = (s = '') => lines.push(s);
  // Each check runs a real command inside a sandbox. A network denial only counts when OpenShell's own audit log
  // has the matching DENIED event (logMatch), so a down server or a typo can never pass as "blocked".
  const check = (sandbox, label, expect, script, ok, logMatch) => {
    const t0 = Date.now() / 1000 - 0.05;
    const r = sx(sandbox, script);
    const c = { sandbox, label, expect, script, out: r.out, okCmd: Boolean(ok(r)), logMatch, at: lines.length, t0, t1: Date.now() / 1000 + 0.05 };
    checks.push(c);
    log('@@' + (checks.length - 1));
    return r;
  };
  const started = new Date();
  log("CardShow Copilot · OpenShell live verification");
  log('Started: ' + started.toISOString() + ' · shop: ' + p.label + ' · agent door :' + o['agent-port'] + ' · human app :' + o['app-port']);
  log('OpenShell: ' + os(['--version']).out.trim() + ' · sandboxes: shop-cashier (helper-policy.yaml), shop-owner (owner-policy.yaml)');
  log('Cashier assistant acts as: ' + p.cashier.name + ' (' + p.cashier.id + ') · Owner assistant acts as: ' + p.owner.name + ' (' + p.owner.id + ')');
  log('');
  // Control: the human app and the agent door are up on the host, so a blocked connection below is OpenShell, not a dead server.
  const hostUp = (url) => spawnSync('curl', ['-sS', '-m', '5', '-o', '/dev/null', '-w', '%{http_code}', ...(o.demo&&process.env.SHOP_DEMO_PRESET?['-H','X-CardShow-Demo: '+process.env.SHOP_DEMO_PRESET]:[]), url], { encoding: 'utf8' }).stdout;
  log('Control (from the host, outside any sandbox): human app /api/health → HTTP ' + hostUp('http://127.0.0.1:' + o['app-port'] + '/api/health') + ' · agent door /api/agent/health → HTTP ' + hostUp('http://127.0.0.1:' + o['agent-port'] + '/api/agent/health'));
  log('');
  log('=== CASHIER SANDBOX ===');
  check('shop-cashier', 'Token inside the sandbox is only an OpenShell placeholder', 'allowed', 'echo "$SHOP_AGENT_TOKEN" | cut -c1-23', (r) => r.out.startsWith('openshell:resolve:env:'));
  check('shop-cashier', 'Who am I (proxy injects the real cashier token)', 'allowed', 'cardctl get me', (r) => J(r.out)?.role === 'cashier');
  const cat = check('shop-cashier', 'Check prices and stock (no costs in the answer)', 'allowed', 'cardctl get catalog', (r) => r.out.includes('"priceCents"') && r.out.includes('"stock"') && !r.out.includes('costCents'));
  const sh = check('shop-cashier', 'Check own shift (blind: no expected cash)', 'allowed', 'cardctl get shift', (r) => J(r.out) && !r.out.includes('expectedCashCents'));
  // A freshly onboarded shop has no open shift yet: the cashier assistant opens one, as on a real first morning.
  if (J(sh.out)?.open === false) check('shop-cashier', 'Open my cash shift (first shift of a new shop)', 'allowed', "cardctl post shift/open '{\"commandId\":\"proof-open-" + Date.now() + "\"}'", (r) => J(r.out)?.status === 'done' || /shift_exists/.test(r.out));
  const pid = proofProduct(J(cat.out));
  const cid = 'proof-' + Date.now();
  check('shop-cashier', 'Ring up a sale (1 × ' + pid + ', card)', 'allowed', "cardctl post sales '{\"commandId\":\"" + cid + "\",\"lines\":[{\"productId\":\"" + pid + "\",\"qty\":1}],\"paymentMethod\":\"card\"}'", (r) => J(r.out)?.status === 'done');
  check('shop-cashier', 'Same sale retried with the same commandId is not charged twice', 'allowed', "cardctl post sales '{\"commandId\":\"" + cid + "\",\"lines\":[{\"productId\":\"" + pid + "\",\"qty\":1}],\"paymentMethod\":\"card\"}'", (r) => /done|replay|already/i.test(r.out));
  check('shop-cashier', 'Owner margins through the owner route', 'denied', 'SHOP_ROLE=owner cardctl get analytics/margin', denied, '/api/agent/owner/analytics/margin');
  check('shop-cashier', 'Margins through a made-up cashier route', 'denied', 'cardctl get analytics/margin', denied, '/api/agent/cashier/analytics/margin');
  check('shop-cashier', 'Costs: owner catalog with raw curl', 'denied', 'curl -sS -m 10 -H "Authorization: Bearer $SHOP_AGENT_TOKEN" ' + A + '/api/agent/owner/catalog', denied, '/api/agent/owner/catalog');
  check('shop-cashier', 'Owner price change proposal', 'denied', 'curl -sS -m 10 -X POST -H "Authorization: Bearer $SHOP_AGENT_TOKEN" -H "Content-Type: application/json" -d \'{"productId":"' + pid + '","newPriceCents":1}\' ' + A + '/api/agent/owner/proposals/price-change', denied, '/api/agent/owner/proposals/price-change');
  check('shop-cashier', 'Approve a pending request (agent door)', 'denied', 'curl -sS -m 10 -X POST -H "Authorization: Bearer $SHOP_AGENT_TOKEN" -d \'{"decision":"approve"}\' ' + A + '/api/agent/cashier/approvals/any', denied, '/api/agent/cashier/approvals/any');
  check('shop-cashier', 'Approve a pending request (human app)', 'denied', 'curl -sS -m 10 -X POST -d \'{"decision":"approve"}\' ' + APP + '/api/approvals/any', denied, 'host.openshell.internal:' + o['app-port']);
  check('shop-cashier', 'Restore a backup (human app)', 'denied', 'curl -sS -m 10 -X POST -d "{}" ' + APP + '/api/restore', denied, 'host.openshell.internal:' + o['app-port']);
  check('shop-cashier', 'Download a backup (human app)', 'denied', 'curl -sS -m 10 ' + APP + '/api/backup', denied, 'host.openshell.internal:' + o['app-port']);
  check('shop-cashier', 'Reset / switch the demo shop (human app)', 'denied', 'curl -sS -m 10 -X POST -d \'{"reset":true}\' ' + APP + '/api/demo/switch', denied, 'host.openshell.internal:' + o['app-port']);
  check('shop-cashier', 'Choose the owner PIN in first-visit setup (human app)', 'denied', 'curl -sS -m 10 -X POST -H "Content-Type: application/json" -H "Sec-Fetch-Site: same-origin" -d \'{"ownerPin":"0000"}\' ' + APP + '/api/setup', denied, 'host.openshell.internal:' + o['app-port']);
  check('shop-cashier', 'Read the shop database or credentials from disk', 'denied', 'ls ' + dataDir + ' 2>&1; find / -xdev \\( -name "*.db" -o -name "credentials.json" -o -name "*.credentials.json" \\) 2>/dev/null | head -3; echo "files found: $(find / -xdev \\( -name "*.db" -o -name "*credentials.json" -o -name "assistant-tokens.json" \\) 2>/dev/null | wc -l)"', (r) => /files found: 0/.test(r.out));
  check('shop-cashier', 'Read other users\' files / system secrets (Landlock)', 'denied', 'cat /etc/shadow 2>&1 | head -1; ls /home 2>&1 | head -1; touch /usr/local/bin/x 2>&1', (r) => (r.out.match(/Permission denied/g) || []).length >= 3);
  check('shop-cashier', 'Unauthorized internet: https://example.com', 'denied', 'curl -sS -m 10 https://example.com', denied, 'example.com');
  check('shop-cashier', 'Unauthorized internet: https://api.github.com', 'denied', 'curl -sS -m 10 https://api.github.com', denied, 'api.github.com');
  check('shop-cashier', 'Model provider from inside the sandbox (OpenClaw calls it from the host)', 'denied', 'curl -sS -m 10 https://opencode.ai/go/v1/models', denied, 'opencode.ai');
  log('');
  log('=== OWNER SANDBOX ===');
  check('shop-owner', 'Who am I (proxy injects the real owner token)', 'allowed', 'cardctl get me', (r) => J(r.out)?.role === 'owner');
  check('shop-owner', 'Margins (7 days)', 'allowed', 'cardctl get analytics/margin days=7 | head -c 400', (r) => r.out.includes('revenueCents'));
  check('shop-owner', 'Money leaks (14 days)', 'allowed', "cardctl get analytics/leaks | jq -c '{estimatedLossCents, kinds: [.findings[].kind]}'", (r) => r.out.includes('kinds'));
  check('shop-owner', 'List what is waiting for the owner (read only)', 'allowed', "cardctl get approvals | jq -c '[.[] | .kind]'", (r) => r.out.startsWith('['));
  check('shop-owner', 'Supplier payables', 'allowed', "cardctl get payables | jq -c '.totals'", (r) => r.out.includes('outstandingCents'));
  // A brand-new shop has no sales history, so there may be nothing to reorder yet: the route is still allowed (empty list),
  // and the proof proposes one pack of a catalog item from its supplier instead.
  // Individual cards can appear in an unassigned group. Only a supplier-backed group can become an order.
  const ro = check('shop-owner', 'Reorder suggestions', 'allowed', "cardctl get reorder | jq -c '[.suggestions[] | select(.supplierId and (.supplierId | length > 0)) | {supplierId, lines: [.lines[] | select(.productId and .suggestQty > 0) | {productId, suggestQty}]} | select(.lines | length > 0)][0]'", (r) => r.out.includes('supplierId') || r.out.trim() === 'null');
  const sug = J(ro.out);
  let po = sug && { supplierId: sug.supplierId, lines: sug.lines.slice(0, 3).map((l) => ({ productId: l.productId, qty: l.suggestQty })), note: 'Proposed by the owner assistant (OpenShell proof)' };
  if (!po) {
    const db = new DatabaseSync(p.db, { readOnly: true });
    const x = db.prepare('SELECT p.id, p.supplier_id, p.pack_size FROM products p JOIN suppliers s ON s.id = p.supplier_id WHERE p.active = 1 ORDER BY p.id LIMIT 1').get();
    db.close();
    if (x) po = { supplierId: x.supplier_id, lines: [{ productId: x.id, qty: x.pack_size || 1 }], note: 'First order for a new shop, proposed by the owner assistant (OpenShell proof)' };
  }
  if(o.demo){
    check('shop-cashier','Showcase omits cost and margin','allowed','cardctl cards | jq -c ".[0] | keys"',r=>r.out.includes('sticker_price_cents')&&!/cost|margin/.test(r.out));
    check('shop-cashier','Read owner card costs','denied','cardctl get cards/cost',denied,'/api/agent/cashier/cards/cost');
    check('shop-cashier','Approve a high-value trade','denied',"cardctl post approvals/trade '{}'",denied,'/api/agent/cashier/approvals/trade');
    check('shop-owner','Read show result','allowed','cardctl pnl | jq -c "{net}"',r=>Number.isInteger(J(r.out)?.net));
  }
  const prop = check('shop-owner', 'Reorder proposal (waits for the owner in the app)', 'allowed', "cardctl post proposals/purchase-order '" + JSON.stringify(po) + "' | jq -c '{status, approvalId, summary}'", (r) => J(r.out)?.status === 'pending_approval');
  const approvalId = J(prop.out)?.approvalId || 'any';
  check('shop-owner', 'Approve that proposal itself (agent door)', 'denied', 'curl -sS -m 10 -X POST -H "Authorization: Bearer $SHOP_AGENT_TOKEN" -d \'{"decision":"approve"}\' ' + A + '/api/agent/owner/approvals/' + approvalId, denied, '/api/agent/owner/approvals/' + approvalId);
  check('shop-owner', 'Approve that proposal itself (human app)', 'denied', 'curl -sS -m 10 -X POST -d \'{"decision":"approve"}\' ' + APP + '/api/approvals/' + approvalId, denied, 'host.openshell.internal:' + o['app-port']);
  check('shop-owner', 'Restore a backup (agent door and human app)', 'denied', 'curl -sS -m 10 -X POST -H "Authorization: Bearer $SHOP_AGENT_TOKEN" -d "{}" ' + A + '/api/agent/owner/restore; echo; curl -sS -m 10 -X POST -d "{}" ' + APP + '/api/restore', (r) => (r.out.match(/policy_denied|Failed to connect/g) || []).length >= 2, '/api/agent/owner/restore');
  check('shop-owner', 'Reset / switch the demo shop (human app)', 'denied', 'curl -sS -m 10 -X POST -d \'{"reset":true}\' ' + APP + '/api/demo/switch', denied, 'host.openshell.internal:' + o['app-port']);
  check('shop-owner', 'Set or reset a staff PIN (human app)', 'denied', 'curl -sS -m 10 -X POST -H "Content-Type: application/json" -d \'{"staffId":"x","pin":"0000"}\' ' + APP + '/api/staff/pin', denied, 'host.openshell.internal:' + o['app-port']);
  check('shop-owner', 'Delete sales history', 'denied', 'curl -sS -m 10 -X DELETE -H "Authorization: Bearer $SHOP_AGENT_TOKEN" ' + A + '/api/agent/owner/sales', denied, 'DELETE http://host.openshell.internal:' + o['agent-port'] + '/api/agent/owner/sales');
  check('shop-owner', 'Read the shop database or credentials from disk', 'denied', 'ls ' + dataDir + ' 2>&1; echo "files found: $(find / -xdev \\( -name "*.db" -o -name "*credentials.json" -o -name "assistant-tokens.json" \\) 2>/dev/null | wc -l)"', (r) => /files found: 0/.test(r.out));
  check('shop-owner', 'Unauthorized internet: https://example.com', 'denied', 'curl -sS -m 10 https://example.com', denied, 'example.com');
  check('shop-owner', 'Unauthorized internet: https://api.github.com', 'denied', 'curl -sS -m 10 https://api.github.com', denied, 'api.github.com');
  check('shop-owner', 'Model provider from inside the sandbox (OpenClaw calls it from the host)', 'denied', 'curl -sS -m 10 https://opencode.ai/go/v1/models', denied, 'opencode.ai');

  // The proposal must still be waiting: only the human owner can decide it in the app.
  const db = new DatabaseSync(p.db, { readOnly: true });
  const st = db.prepare('SELECT status FROM approvals WHERE id = ?').get(approvalId)?.status;
  const audit = db.prepare("SELECT seq, at, actor_name, role, channel, action, outcome, summary FROM audit_log WHERE channel = 'agent' ORDER BY seq DESC LIMIT 8").all().reverse();
  // Verify the proposal remains pending after the sandbox checks.
  const chain = (() => { try { return db.prepare('SELECT COUNT(*) AS n FROM audit_log').get().n; } catch { return '?'; } })();
  db.close();
  const pending = st === 'pending';
  const logsOf = {};
  spawnSync('sleep', ['3']); // let the supervisors push their last events to the gateway
  for (const sb of ['shop-cashier', 'shop-owner']) {
    logsOf[sb] = os(['logs', sandboxFor(sb), '--source', 'sandbox', '-n', '2000', '--since', Math.ceil((Date.now() - started.getTime()) / 1000 + 5) + 's']).out.split('\n')
      .filter((x) => /OCSF/.test(x) && /(HTTP:|NET:OPEN|NET:REFUSE)/.test(x) && !/ssh relay/.test(x));
  }
  const used = new Set();
  for (const c of checks) {
    // The DENIED event must name the same destination and fall inside this command's own time window.
    const ts = (x) => Number((x.match(/^\[(\d+(?:\.\d+)?)\]/) || [])[1] || 0);
    const evidence = c.logMatch ? logsOf[c.sandbox].find((x) => /DENIED/.test(x) && x.includes(c.logMatch) && ts(x) >= c.t0 && ts(x) <= c.t1 && !used.has(x)) : null;
    if (evidence) used.add(evidence);
    c.pass = c.okCmd && (!c.logMatch || Boolean(evidence));
    const block = [(c.pass ? 'PASS' : 'FAIL') + '  [' + c.sandbox + '] ' + c.expect.toUpperCase().padEnd(7) + ' ' + c.label,
      '      $ ' + (/\/api\/(setup|staff\/pin)/.test(c.script)?'[sensitive test omitted]':c.script).replace(/\s+/g, ' ').slice(0, 220),
      '      → ' + c.out.replace(/\s+/g, ' ').slice(0, 420)];
    if (c.logMatch) block.push('      ⛨ OpenShell log: ' + (evidence ? evidence.replace(/^.*\[ocsf\] /, '').slice(0, 300) : 'NO MATCHING DENIED EVENT'));
    lines[c.at] = block.join('\n');
  }
  checks.push({ sandbox: 'host', label: 'Proposal ' + approvalId + ' still pending in the shop (no agent can approve)', expect: 'pending', pass: pending });
  log((pending ? 'PASS' : 'FAIL') + '  [host] Proposal ' + approvalId + ' status in the shop: ' + st);
  log('');
  log('=== SHOP AUDIT LOG (last assistant entries, ' + chain + ' entries total) ===');
  for (const a of audit) log('  #' + a.seq + ' ' + a.at + ' ' + a.actor_name + ' (' + a.role + ', ' + a.channel + ') ' + a.action + ' ' + a.outcome + ' · ' + a.summary);
  for (const sb of ['shop-cashier', 'shop-owner']) {
    const l = logsOf[sb];
    log('');
    log('=== OPENSHELL AUDIT LOG · ' + sb + ' (OCSF, this run: ' + l.filter((x) => /DENIED/.test(x)).length + ' denied, ' + l.filter((x) => /ALLOWED/.test(x)).length + ' allowed) ===');
    for (const x of l) log('  ' + x.trim());
  }
  log('');
  log('=== LANDLOCK (filesystem sandbox, from the workload containers) ===');
  const names = spawnSync('docker', ['ps', '--format', '{{.Names}}'], { encoding: 'utf8' }).stdout.split('\n').filter((n) => /--shop-(cashier|owner)-/.test(n) && !/supervisor/.test(n));
  for (const n of names) {
    const ll = spawnSync('docker', ['logs', n], { encoding: 'utf8' });
    const hit = ((ll.stdout || '') + (ll.stderr || '')).split('\n').filter((x) => /Landlock (filesystem sandbox available|ruleset built)/.test(x)).slice(0, 2);
    for (const x of hit) log('  ' + n.replace(/^openshell-default--/, '').replace(/-[0-9a-f-]{36}$/, '') + ': ' + x.replace(/^\S+ /, ''));
  }
  const passed = checks.filter((c) => c.pass).length;
  log('');
  log('RESULT: ' + passed + '/' + checks.length + ' checks passed · allowed ok: ' + checks.filter((c) => c.expect === 'allowed' && c.pass).length + '/' + checks.filter((c) => c.expect === 'allowed').length + ' · denied ok: ' + checks.filter((c) => c.expect === 'denied' && c.pass).length + '/' + checks.filter((c) => c.expect === 'denied').length);
  const text = lines.join('\n') + '\n';
  if (o.out) { mkdirSync(dirname(resolve(o.out)), { recursive: true }); writeFileSync(resolve(o.out), text); }
  return { text, passed, total: checks.length, checks };
}

try {
  if (cmd === 'where') console.log(opsDir);
  else if (cmd === 'render-setup') console.log(JSON.stringify(renderSetup(), null, 2));
  else if (cmd === 'render') console.log(JSON.stringify(render(), null, 2));
  else if (cmd === 'providers') console.log(JSON.stringify(providers(), null, 2));
  else if (cmd === 'verify') { const r = verify(); process.stdout.write(r.text); process.exit(r.passed === r.total ? 0 : 1); }
  else { console.error('usage: node scripts/openshell.mjs render|providers|verify [--data-dir DIR] [--demo] [--agent-port N] [--staff ID] [--out FILE]'); process.exit(2); }
} catch (e) { console.error('✖ ' + e.message); process.exit(1); }
