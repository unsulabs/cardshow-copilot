#!/usr/bin/env node
// Validates the business profile + operating rules written during onboarding, then creates or adapts the shop.
//
//   node scripts/apply-business-profile.mjs --profile business-profile.json --rules operating-rules.md
//   node scripts/apply-business-profile.mjs --profile business-profile.json --write-rules --owner-approved --launch
//
// --launch needs --owner-approved: the owner has read the plain-language summary of operating-rules.md and said yes.
// No PIN ever touches this script, the profile on disk or a chat: the owner chooses their PIN (and the cashiers') in the
// shop app on first visit, and that one-time setup locks itself as soon as the owner's PIN is set. A profile that
// carries staff PINs is refused. Assistant tokens are minted by `sh openshell/setup.sh up` and go straight into OpenShell,
// so no file an agent can read ever holds one. --issue-tokens writes assistant-tokens.json (mode 600) for setups without OpenShell.
//
// Exit codes: 0 ok · 2 the profile or rules are not valid · 1 anything else.
import { parseArgs } from 'node:util';
import { readFileSync, writeFileSync, existsSync, mkdirSync, chmodSync, openSync, rmSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { validateProfile } from '../server/profile.mjs';
import { renderOperatingRules, validateOperatingRules } from '../server/rules.mjs';
import { Shop, SYSTEM } from '../server/shop.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const { values: o } = parseArgs({ options: {
  profile: { type: 'string', default: 'business-profile.json' }, rules: { type: 'string', default: 'operating-rules.md' },
  'data-dir': { type: 'string', default: join(here, '..', '.shop-data', 'live') }, 'write-rules': { type: 'boolean', default: false },
  'dry-run': { type: 'boolean', default: false }, launch: { type: 'boolean', default: false }, detach: { type: 'boolean', default: false }, json: { type: 'boolean', default: false },
  'issue-tokens': { type: 'boolean', default: false }, 'owner-approved': { type: 'boolean', default: false }, port: { type: 'string', default: '4174' }, 'agent-port': { type: 'string', default: '4175' }, 'agent-host': { type: 'string', default: '127.0.0.1' },
} });

const report = { ok: false, profile: resolve(o.profile), rules: resolve(o.rules), dataDir: resolve(o['data-dir']), errors: [], warnings: [], changes: [], created: false, dryRun: Boolean(o['dry-run']) };
const done = (code) => {
  if (o.json) console.log(JSON.stringify(report, null, 2));
  else {
    for (const e of report.errors) console.error('  ✖ ' + (e.path ? e.path + ': ' : '') + e.message);
    for (const w of report.warnings) console.log('  ! ' + (w.path ? w.path + ': ' : '') + w.message);
    if (report.ok) {
      console.log((o['dry-run'] ? 'Dry run — nothing saved. ' : '') + (report.created ? 'Created' : 'Updated') + ' "' + report.business + '" in ' + report.dataDir);
      for (const c of report.changes) console.log('  • ' + c);
      if (report.pinSetup) console.log('  PINs: the owner opens ' + (report.urls?.ownerApp || 'the owner app') + ' on this computer and chooses them there (first visit). No PIN is stored in any file.');
      if (report.tokensFile) console.log('  Assistant tokens (no OpenShell): ' + report.tokensFile + ' (private, mode 600)');
    }
  }
  process.exit(code);
};

let raw;
try { raw = JSON.parse(readFileSync(o.profile, 'utf8')); }
catch (e) { report.errors.push({ path: o.profile, message: existsSync(o.profile) ? 'Not valid JSON: ' + e.message : 'File not found' }); done(2); }

const v = validateProfile(raw);
report.errors.push(...v.errors);
report.warnings.push(...v.warnings);
if (!v.ok) done(2);
// PINs are chosen in the browser, never written into a profile an assistant writes or reads.
const withPins = (raw.staff || []).map((s, i) => (s && s.pin !== undefined ? i : -1)).filter((i) => i >= 0);
if (withPins.length) {
  for (const i of withPins) report.errors.push({ path: 'staff[' + i + '].pin', message: 'Remove the PIN from the business profile. Each person\'s PIN is chosen in the shop app (the owner on first visit, cashiers from Settings → Team), never in a chat or a file.' });
  done(2);
}
if (o.launch && !o['dry-run'] && !o['owner-approved']) {
  report.errors.push({ path: '--owner-approved', message: 'Not launched: first show the owner the plain-language summary of operating-rules.md and get an explicit yes. Only after that yes, run this command again with --owner-approved.' });
  done(2);
}
report.business = v.profile.business.name;

let rules;
if (o['write-rules']) {
  rules = renderOperatingRules(v.profile);
  if (!o['dry-run']) writeFileSync(o.rules, rules);
  report.changes.push('Wrote operating rules to ' + resolve(o.rules));
} else {
  if (!existsSync(o.rules)) { report.errors.push({ path: o.rules, message: 'Operating rules not found. Generate them with --write-rules (or npm run rules) and have the owner review them.' }); done(2); }
  rules = readFileSync(o.rules, 'utf8');
}
const rv = validateOperatingRules(rules, v.profile);
report.errors.push(...rv.errors);
report.warnings.push(...rv.warnings);
if (!rv.ok) done(2);

const dbFile = join(o['data-dir'], 'shop.db');
const tokensFile = join(o['data-dir'], 'assistant-tokens.json');
const writeTokens = (shop) => {
  const t = { business: v.profile.business.name, createdAt: new Date().toISOString(), agentTokens: {} };
  for (const s of shop.staffList()) t.agentTokens[s.id] = { name: s.name, role: s.role, token: shop.issueAgentToken(SYSTEM, s.id, s.name + ' assistant').token };
  writeFileSync(tokensFile, JSON.stringify(t, null, 2), { mode: 0o600 });
  chmodSync(tokensFile, 0o600);
  report.tokensFile = tokensFile;
};
// Earlier versions wrote PINs to credentials.json; never leave one lying around for an assistant to read.
const legacyCredFile = join(o['data-dir'], 'credentials.json');
try {
  if (!existsSync(dbFile)) {
    report.created = true;
    report.changes.push(v.profile.categories.length + ' categories, ' + v.profile.products.length + ' products, ' + v.profile.suppliers.length + ' suppliers, ' + v.profile.staff.length + ' people');
    report.changes.push('Units: ' + v.profile.units.join(', ') + ' · Payments: ' + v.profile.paymentMethods.map((m) => m.label).join(', '));
    if (o['dry-run']) { report.ok = true; report.action = 'would_create'; done(0); }
    mkdirSync(o['data-dir'], { recursive: true });
    const shop = Shop.create(dbFile, raw, rules);
    report.pinSetup = shop.pinSetupState().needed;
    if (o['issue-tokens']) writeTokens(shop);
    shop.close();
  } else {
    const shop = Shop.open(dbFile);
    const out = shop.applyProfile(raw, rules, { dryRun: o['dry-run'] });
    report.changes.push(...(out.changes.length ? out.changes : ['No catalog changes; rules and settings refreshed']));
    if (!o['dry-run']) {
      if (o['issue-tokens']) writeTokens(shop);
      report.pinSetup = shop.pinSetupState().needed;
      const noPin = shop.team().filter((s) => !s.pinSet && s.role === 'cashier').map((s) => s.name);
      if (noPin.length) report.warnings.push({ path: 'staff', message: 'No PIN yet for ' + noPin.join(', ') + ': the owner sets it in the shop app, Settings → Team.' });
    }
    shop.close();
  }
  if (!o['dry-run'] && existsSync(legacyCredFile)) { rmSync(legacyCredFile, { force: true }); report.changes.push('Removed the old credentials.json (PINs now live only as hashes in the shop database)'); }
  report.ok = true;
  report.action = report.created ? 'created' : 'adapted';
} catch (e) {
  report.errors.push({ path: '', message: e.message });
  for (const d of e.details || []) report.errors.push(d);
  done(e.status === 400 ? 2 : 1);
}

// Where people and assistants reach the shop once it runs.
const firstAgentHost = o['agent-host'].split(',')[0].trim();
report.urls = {
  ownerApp: 'http://127.0.0.1:' + o.port + '/?role=owner',
  cashierApp: 'http://127.0.0.1:' + o.port + '/?role=cashier',
  agentDoor: 'http://' + firstAgentHost + ':' + o['agent-port'] + '/api/agent',
  agentDoorFromOpenShell: 'http://host.openshell.internal:' + o['agent-port'] + '/api/agent',
};
report.next = [
  report.pinSetup
    ? 'Owner: open ' + report.urls.ownerApp + ' on this computer. On the first visit the app asks the owner to choose their PIN (and, optionally, each cashier\'s). Nobody else sees it: no assistant, no chat, no file. Setup locks itself as soon as the owner PIN is set'
    : 'Owner: open ' + report.urls.ownerApp + ' and sign in with the owner PIN (forgot it? the owner runs: npm run reopen-pin-setup -- --data-dir ' + o['data-dir'] + ')',
  'Cashiers: open ' + report.urls.cashierApp + ' on the register and sign in with the PIN the owner set for them (Settings → Team)',
  'Assistants behind OpenShell (mints their tokens straight into OpenShell): sh openshell/setup.sh up --data-dir ' + o['data-dir'] + ' --agent-port ' + o['agent-port'],
  'Give an employee their register assistant: sh openshell/setup.sh employee --data-dir ' + o['data-dir'] + ' --staff <cashier-id>',
];

const serverArgs = [join(here, '..', 'server', 'index.mjs'), '--data-dir', o['data-dir'], '--port', o.port, '--agent-port', o['agent-port'], '--agent-host', o['agent-host']];
if (o.launch && !o['dry-run'] && o.detach) {
  // Start the shop in the background (what an OpenClaw assistant should use), wait until it answers, then report.
  const logFile = join(o['data-dir'], 'server.log');
  const pidFile = join(o['data-dir'], 'server.pid');
  if (existsSync(pidFile)) { try { process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGTERM'); await new Promise((r) => setTimeout(r, 800)); } catch {} }
  const out = openSync(logFile, 'a');
  const child = spawn(process.execPath, serverArgs, { detached: true, stdio: ['ignore', out, out] });
  child.unref();
  writeFileSync(pidFile, String(child.pid));
  let up = false;
  for (let i = 0; i < 40 && !up; i++) {
    await new Promise((r) => setTimeout(r, 250));
    try { up = (await fetch('http://127.0.0.1:' + o.port + '/api/health')).ok; } catch {}
  }
  report.server = { running: up, pid: child.pid, log: logFile, pidFile };
  if (!up) { report.ok = false; report.errors.push({ path: logFile, message: 'The shop did not start. Read the log for the reason.' }); done(1); }
  if (!o.json) console.log('Shop running in the background (pid ' + child.pid + '). Owner: ' + report.urls.ownerApp + ' · Cashiers: ' + report.urls.cashierApp);
  done(0);
} else if (o.launch && !o['dry-run']) {
  if (o.json) console.log(JSON.stringify(report, null, 2));
  else console.log('Launching the shop app… (Ctrl+C to stop)');
  const child = spawn(process.execPath, serverArgs, { stdio: 'inherit' });
  child.on('exit', (c) => process.exit(c ?? 0));
} else done(0);
