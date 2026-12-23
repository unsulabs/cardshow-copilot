// The Shop: one SQLite database per business. Every change goes through execute().
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { existsSync } from 'node:fs';
import { backfillCatalog, migrate, SCHEMA_TABLES, SCHEMA_TRIGGERS, TABLES } from './db.mjs';
import { ShopError, fail, newId } from './errors.mjs';
import { validateProfile, stripSecrets, profileHash } from './profile.mjs';
import { renderOperatingRules, moneyFormatter } from './rules.mjs';
import { decide } from './policy.mjs';
import { HANDLERS, stockOf } from './commands.mjs';
import { round3 } from './units.mjs';

export { ShopError, fail };

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  return JSON.stringify(v ?? null);
}
const SECRET_KEYS = new Set(['pin', 'token', 'password']);
function redact(v) {
  if (Array.isArray(v)) return v.map(redact);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([k]) => !SECRET_KEYS.has(k)).map(([k, x]) => [k, redact(x)]));
  return v;
}
const hashPin = (pin, salt) => scryptSync(String(pin), salt, 32).toString('hex');
const PIN_RE = /^\d{4,8}$/;
// A person added without a PIN has an empty salt and hash: nobody can sign in as them until a PIN is chosen
// in the shop app (the owner on first visit, cashiers from Settings → Team). PINs are never generated, printed or
// written to a file, so no assistant can ever read one.
const UNSET_PIN = Object.freeze({ salt: '', hash: '' });
const newPinHash = (pin) => { const salt = randomBytes(16).toString('hex'); return { salt, hash: hashPin(pin, salt) }; };
const samePin = (row, pin) => Boolean(row.pin_hash) && timingSafeEqual(Buffer.from(hashPin(pin, row.pin_salt), 'hex'), Buffer.from(row.pin_hash, 'hex'));
const dateFormatters = new Map();

export const SYSTEM = Object.freeze({ id: 'system', name: 'System', role: 'owner', channel: 'system' });

export class Shop {
  constructor(file, { clock } = {}) {
    this.file = file;
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA foreign_keys = ON;');
    if (file !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec(SCHEMA_TABLES);
    migrate(this.db);
    this.db.exec(SCHEMA_TRIGGERS);
    this.clock = clock || (() => new Date());
    this._profile = null;
    this._pinFailures = new Map();
    this.money = (c) => moneyFormatter(this.profile)(c);
  }

  static open(file, opts) {
    if (!existsSync(file)) throw fail.notFound('No shop database at ' + file);
    return new Shop(file, opts);
  }

  /** Creates a brand-new shop from a validated profile. People without a PIN in the profile get one in the app:
   *  when the owner has none, the shop starts in one-time PIN setup (see pinSetupState / completePinSetup). */
  static create(file, profileInput, rulesMarkdown, opts = {}) {
    if (file !== ':memory:' && existsSync(file)) throw fail.conflict('A shop database already exists at ' + file);
    const v = validateProfile(profileInput);
    if (!v.ok) throw fail.bad('The business profile is not valid', v.errors);
    const shop = new Shop(file, opts);
    shop.tx(() => {
      const now = shop.nowIso();
      shop.setMeta('created_at', now);
      shop.setMeta('schema_version', '1');
      shop._syncProfile(v.profile, rulesMarkdown ?? renderOperatingRules(v.profile), SYSTEM, { initial: true });
      shop.audit(SYSTEM, 'shop.created', 'Shop created for ' + v.profile.business.name + ' (' + v.profile.business.type + ')', { products: v.profile.products.length, staff: v.profile.staff.length });
      const ownerNeedsPin = v.profile.staff.some((x) => x.role === 'owner' && !x.pin);
      if (ownerNeedsPin) {
        shop.setMeta('pin_setup', 'open');
        shop.audit(SYSTEM, 'pin_setup.opened', 'Waiting for the owner to choose their PIN in the shop app (first visit)');
      }
    });
    return shop;
  }

  close() { this.db.close(); }
  all(sql, ...p) { return this.db.prepare(sql).all(...p); }
  get(sql, ...p) { return this.db.prepare(sql).get(...p); }
  run(sql, ...p) { return this.db.prepare(sql).run(...p); }
  meta(key) { return this.get('SELECT value FROM meta WHERE key = ?', key)?.value ?? null; }
  setMeta(key, value) {
    this.run('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value);
    if (key === 'profile') this._profile = null;
  }
  get profile() {
    if (!this._profile) {
      const raw = this.meta('profile');
      if (!raw) throw fail.conflict('This shop has no business profile yet');
      this._profile = JSON.parse(raw);
    }
    return this._profile;
  }
  get operatingRules() { return this.meta('operating_rules'); }

  nowIso() { return this.clock().toISOString(); }
  localDate(iso) {
    const tz = this.profile.business.timezone;
    if (!dateFormatters.has(tz)) dateFormatters.set(tz, new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }));
    return dateFormatters.get(tz).format(iso ? new Date(iso) : this.clock());
  }
  today() { return this.localDate(); }
  addDays(date, n) { const d = new Date(date + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

  tx(fn) {
    if(this.db.isTransaction){
      this.db.exec('SAVEPOINT shop_nested');
      try{const value=fn();this.db.exec('RELEASE shop_nested');return value}
      catch(e){this.db.exec('ROLLBACK TO shop_nested; RELEASE shop_nested');throw translate(e)}
    }
    this.db.exec('BEGIN IMMEDIATE');
    try { const r = fn(); this.db.exec('COMMIT'); return r; }
    catch (e) { try { this.db.exec('ROLLBACK'); } catch {} throw translate(e); }
  }

  // ---------- profile ----------
  /** Inserts or adapts categories, suppliers, staff and products from a profile. Never deletes history. */
  _syncProfile(profile, rulesMarkdown, actor, { initial = false } = {}) {
    const now = this.nowIso();
    const changes = [];
    profile.categories.forEach((c, i) => {
      const ex = this.get('SELECT * FROM categories WHERE id = ?', c.id);
      if (!ex) { this.run('INSERT INTO categories (id, name, default_unit, perishable, expected_shrink_pct, sort, active) VALUES (?,?,?,?,?,?,1)', c.id, c.name, c.defaultUnit, c.perishable ? 1 : 0, c.expectedShrinkPct, i); changes.push('Added category ' + c.name); }
      else { this.run('UPDATE categories SET name = ?, default_unit = ?, perishable = ?, expected_shrink_pct = ?, sort = ?, active = 1 WHERE id = ?', c.name, c.defaultUnit, c.perishable ? 1 : 0, c.expectedShrinkPct, i, c.id); }
    });
    for (const ex of this.all('SELECT id, name FROM categories WHERE active = 1')) if (!profile.categories.some((c) => c.id === ex.id)) { this.run('UPDATE categories SET active = 0 WHERE id = ?', ex.id); changes.push('Archived category ' + ex.name); }
    for (const s of profile.suppliers) {
      const ex = this.get('SELECT * FROM suppliers WHERE id = ?', s.id);
      if (!ex) { this.run('INSERT INTO suppliers (id, name, terms_type, terms_days, lead_time_days, phone, active) VALUES (?,?,?,?,?,?,1)', s.id, s.name, s.terms.type, s.terms.days, s.leadTimeDays, s.phone ?? null); changes.push('Added supplier ' + s.name); }
      else this.run('UPDATE suppliers SET name = ?, terms_type = ?, terms_days = ?, lead_time_days = ?, phone = ?, active = 1 WHERE id = ?', s.name, s.terms.type, s.terms.days, s.leadTimeDays, s.phone ?? null, s.id);
    }
    for (const s of profile.staff) {
      const ex = this.get('SELECT * FROM staff WHERE id = ?', s.id);
      if (!ex) {
        const p = s.pin ? newPinHash(s.pin) : UNSET_PIN;
        this.run('INSERT INTO staff (id, name, role, pin_salt, pin_hash, active, created_at) VALUES (?,?,?,?,?,1,?)', s.id, s.name, s.role, p.salt, p.hash, now);
        changes.push('Added ' + s.role + ' ' + s.name + (s.pin ? '' : ' (chooses a PIN in the shop app)'));
      } else {
        this.run('UPDATE staff SET name = ?, role = ?, active = 1 WHERE id = ?', s.name, s.role, s.id);
        if (s.pin) { const p = newPinHash(s.pin); this.run('UPDATE staff SET pin_salt = ?, pin_hash = ? WHERE id = ?', p.salt, p.hash, s.id); }
      }
    }
    for (const ex of this.all('SELECT id, name FROM staff WHERE active = 1')) if (!profile.staff.some((s) => s.id === ex.id)) {
      this.run('UPDATE staff SET active = 0 WHERE id = ?', ex.id);
      this.run('UPDATE agent_tokens SET revoked_at = ? WHERE staff_id = ? AND revoked_at IS NULL', now, ex.id);
      changes.push('Deactivated ' + ex.name + ' and revoked their assistant access');
    }
    for (const x of profile.products) {
      const ex = this.get('SELECT * FROM products WHERE id = ?', x.id);
      if (!ex) {
        this.run('INSERT INTO products (id, sku, name, category_id, unit, price_cents, cost_cents, min_stock, supplier_id, pack_size, active, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,1,?,?)',
          x.id, x.sku ?? null, x.name, x.category, x.unit, x.priceCents, x.costCents, x.minStock, x.supplier ?? null, x.packSize, now, now);
        if (x.openingStock > 0) this.run("INSERT INTO stock_moves (id, product_id, at, qty, kind, ref_id, unit_cost_cents, by_id) VALUES (?,?,?,?,'opening',NULL,?,?)", newId('mv'), x.id, now, round3(x.openingStock), x.costCents, actor.id);
        if (!initial) changes.push('Added product ' + x.name);
        continue;
      }
      if (ex.unit !== x.unit && this.get('SELECT 1 AS x FROM stock_moves WHERE product_id = ? LIMIT 1', ex.id)) throw fail.conflict('The unit of ' + ex.name + ' cannot change from ' + ex.unit + ' to ' + x.unit + ' because it already has history. Give the new version a different id.');
      if (ex.price_cents !== x.priceCents) {
        this.run('INSERT INTO price_changes (id, product_id, at, old_price_cents, new_price_cents, reason, by_id, approval_id) VALUES (?,?,?,?,?,?,?,NULL)', newId('pc'), ex.id, now, ex.price_cents, x.priceCents, 'business profile update', actor.id);
        changes.push('Price of ' + x.name + ': ' + this.money(ex.price_cents) + ' → ' + this.money(x.priceCents));
      }
      this.run('UPDATE products SET sku = ?, name = ?, category_id = ?, unit = ?, price_cents = ?, min_stock = ?, supplier_id = ?, pack_size = ?, active = 1, updated_at = ? WHERE id = ?',
        x.sku ?? null, x.name, x.category, x.unit, x.priceCents, x.minStock, x.supplier ?? null, x.packSize, now, ex.id);
    }
    for (const ex of this.all('SELECT id, name FROM products WHERE active = 1 AND id NOT IN (SELECT product_id FROM cards)')) if (!profile.products.some((x) => x.id === ex.id)) { this.run('UPDATE products SET active = 0, updated_at = ? WHERE id = ?', now, ex.id); changes.push('Archived product ' + ex.name + ' (history kept)'); }
    this.setMeta('profile', JSON.stringify(stripSecrets(profile)));
    this.setMeta('profile_sha256', profileHash(profile));
    this.setMeta('operating_rules', rulesMarkdown);
    return { changes };
  }

  /** Adapts an existing shop to a new profile (from onboarding or a later re-run). */
  applyProfile(profileInput, rulesMarkdown, { dryRun = false, actor = SYSTEM } = {}) {
    const v = validateProfile(profileInput);
    if (!v.ok) throw fail.bad('The business profile is not valid', v.errors);
    const rules = rulesMarkdown ?? renderOperatingRules(v.profile);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out = this._syncProfile(v.profile, rules, actor);
      if (dryRun) { this.db.exec('ROLLBACK'); this._profile = null; return { ...out, dryRun: true, warnings: v.warnings }; }
      this.audit(actor, 'profile.applied', 'Business profile applied: ' + (out.changes.length ? out.changes.length + ' change(s)' : 'no catalog changes'), { changes: out.changes });
      this.db.exec('COMMIT');
      return { ...out, dryRun: false, warnings: v.warnings };
    } catch (e) { try { this.db.exec('ROLLBACK'); } catch {} this._profile = null; throw translate(e); }
  }

  // ---------- people and sessions ----------
  staffList() { return this.all('SELECT id, name, role FROM staff WHERE active = 1 ORDER BY role DESC, name'); }

  /** Who has a PIN yet. Booleans only: never a PIN or a hash. */
  team() { return this.all("SELECT id, name, role, pin_hash <> '' AS pinSet FROM staff WHERE active = 1 ORDER BY role DESC, name").map((r) => ({ ...r, pinSet: Boolean(r.pinSet) })); }

  /** First-visit PIN setup: open from shop creation until the owner chooses a PIN, then locked for good. */
  pinSetupState() {
    const needed = this.meta('pin_setup') === 'open';
    return { needed, locked: this.meta('pin_setup') === 'locked', team: needed ? this.team() : undefined };
  }

  /** Runs once, from the shop app in a browser: the owner chooses their PIN (and optionally the cashiers'). */
  completePinSetup({ ownerPin, cashierPins = {} } = {}) {
    return this.tx(() => {
      if (this.meta('pin_setup') !== 'open') throw fail.conflict('PIN setup is already done. Sign in with your PIN; cashier PINs are changed in Settings → Team.', 'setup_locked');
      const owner = this.get("SELECT * FROM staff WHERE role = 'owner' AND active = 1 ORDER BY created_at LIMIT 1");
      if (!owner) throw fail.conflict('This shop has no active owner');
      const errors = [];
      const ownerPinOk = typeof ownerPin === 'string' && PIN_RE.test(ownerPin);
      if (!ownerPinOk) errors.push({ path: 'ownerPin', message: 'Your PIN must be 4 to 8 digits' });
      if (!cashierPins || typeof cashierPins !== 'object' || Array.isArray(cashierPins)) throw fail.bad('cashierPins must be an object of staffId → PIN');
      const cashiers = [];
      for (const [id, pin] of Object.entries(cashierPins)) {
        if (pin === '' || pin === null || pin === undefined) continue;
        const c = this.get("SELECT * FROM staff WHERE id = ? AND role = 'cashier' AND active = 1", id);
        if (!c) { errors.push({ path: 'cashierPins.' + id, message: 'Unknown cashier' }); continue; }
        if (typeof pin !== 'string' || !PIN_RE.test(pin)) { errors.push({ path: 'cashierPins.' + id, message: c.name + ': PIN must be 4 to 8 digits' }); continue; }
        if (ownerPinOk && pin === ownerPin) { errors.push({ path: 'cashierPins.' + id, message: c.name + ' cannot share the owner PIN' }); continue; }
        cashiers.push({ c, pin });
      }
      if (errors.length) throw fail.bad('Some PINs need fixing', errors);
      const op = newPinHash(ownerPin);
      this.run('UPDATE staff SET pin_salt = ?, pin_hash = ? WHERE id = ?', op.salt, op.hash, owner.id);
      for (const { c, pin } of cashiers) { const p = newPinHash(pin); this.run('UPDATE staff SET pin_salt = ?, pin_hash = ? WHERE id = ?', p.salt, p.hash, c.id); }
      this.setMeta('pin_setup', 'locked');
      const actor = { id: owner.id, name: owner.name, role: 'owner', channel: 'ui' };
      this.audit(actor, 'pin_setup.completed', owner.name + ' chose the owner PIN in the shop app' + (cashiers.length ? ' and set PINs for ' + cashiers.map((x) => x.c.name).join(', ') : '') + '. First-visit setup is now locked.', { cashiers: cashiers.map((x) => x.c.id) });
      return { id: owner.id, name: owner.name, role: 'owner' };
    });
  }

  /** The owner, signed in to the app, sets or resets a cashier PIN, or changes their own (needs the current one). */
  setStaffPin(actor, staffId, pin, { currentPin } = {}) {
    if (actor.role !== 'owner' || actor.channel !== 'ui') throw fail.forbidden('Only the owner, in the shop app, can set PINs');
    const s = this.get('SELECT * FROM staff WHERE id = ? AND active = 1', staffId);
    if (!s) throw fail.notFound('Unknown staff member');
    if (typeof pin !== 'string' || !PIN_RE.test(pin)) throw fail.bad('A PIN must be 4 to 8 digits');
    const self = s.id === actor.id;
    if (s.role === 'owner' && !self) throw fail.forbidden('Each owner chooses their own PIN');
    if (self) this.verifyPin(actor.id, String(currentPin ?? ''));
    else {
      const owner = this.get('SELECT * FROM staff WHERE id = ?', actor.id);
      if (samePin(owner, pin)) throw fail.bad('A cashier cannot share the owner PIN');
    }
    const p = newPinHash(pin);
    this.run('UPDATE staff SET pin_salt = ?, pin_hash = ? WHERE id = ?', p.salt, p.hash, s.id);
    this._pinFailures.delete(s.id);
    this.audit(actor, 'staff.pin_set', (self ? actor.name + ' changed their own PIN' : actor.name + ' set a new PIN for ' + s.name), { staffId: s.id });
    return { staffId: s.id, name: s.name, pinSet: true };
  }

  /** Recovery for a forgotten owner PIN, run by the owner in a terminal on the shop computer (never by an assistant). */
  reopenPinSetup() {
    return this.tx(() => {
      const owner = this.get("SELECT * FROM staff WHERE role = 'owner' AND active = 1 ORDER BY created_at LIMIT 1");
      if (!owner) throw fail.conflict('This shop has no active owner');
      this.run('UPDATE staff SET pin_salt = ?, pin_hash = ? WHERE id = ?', UNSET_PIN.salt, UNSET_PIN.hash, owner.id);
      this.setMeta('pin_setup', 'open');
      this.audit(SYSTEM, 'pin_setup.reopened', 'Owner PIN cleared from the shop computer; the owner chooses a new one in the shop app');
      return { owner: owner.name };
    });
  }

  verifyPin(staffId, pin) {
    const s = this.get('SELECT * FROM staff WHERE id = ? AND active = 1', staffId);
    if (!s) throw fail.forbidden('Unknown staff member');
    if (!s.pin_hash) throw new ShopError(409, 'pin_not_set', s.role === 'owner' ? s.name + ' has not chosen a PIN yet. Open the shop app on this computer to choose it.' : s.name + ' has no PIN yet. The owner sets it in Settings → Team.');
    const f = this._pinFailures.get(staffId) || { n: 0, until: 0 };
    if (f.until > Date.now()) throw new ShopError(429, 'locked', 'Too many wrong PINs. Wait a minute and try again.');
    const ok = typeof pin === 'string' && PIN_RE.test(pin) && samePin(s, pin);
    if (!ok) {
      f.n += 1;
      if (f.n >= 5) { f.until = Date.now() + 60_000; f.n = 0; }
      this._pinFailures.set(staffId, f);
      this.audit({ id: s.id, name: s.name, role: s.role, channel: 'ui' }, 'session.login', 'Wrong PIN for ' + s.name, {}, 'denied');
      throw fail.forbidden('Wrong PIN');
    }
    this._pinFailures.delete(staffId);
    return { id: s.id, name: s.name, role: s.role };
  }

  issueAgentToken(actor, staffId, label) {
    if (actor.role !== 'owner' || actor.channel === 'agent') throw fail.forbidden('Only the owner, in the app, can create assistant access');
    const s = this.get('SELECT * FROM staff WHERE id = ? AND active = 1', staffId);
    if (!s) throw fail.notFound('Unknown staff member');
    const token = 'sc_' + (s.role === 'owner' ? 'own' : 'csh') + '_' + randomBytes(24).toString('base64url');
    const id = newId('tok');
    this.run('INSERT INTO agent_tokens (id, staff_id, role, token_hash, label, created_at) VALUES (?,?,?,?,?,?)', id, s.id, s.role, sha256(token), label ?? (s.name + ' assistant'), this.nowIso());
    this.audit(actor, 'agent_token.issued', 'Assistant access created for ' + s.name + ' (' + s.role + ')', { staffId: s.id, tokenId: id });
    return { tokenId: id, token, role: s.role, staffId: s.id, name: s.name };
  }

  revokeAgentToken(actor, tokenId) {
    if (actor.role !== 'owner' || actor.channel === 'agent') throw fail.forbidden('Only the owner, in the app, can revoke assistant access');
    const t = this.get('SELECT * FROM agent_tokens WHERE id = ?', tokenId);
    if (!t || t.revoked_at) throw fail.notFound('Active access not found');
    this.run('UPDATE agent_tokens SET revoked_at = ? WHERE id = ?', this.nowIso(), tokenId);
    this.audit(actor, 'agent_token.revoked', 'Assistant access revoked', { tokenId });
    return { revoked: tokenId };
  }

  agentTokens() { return this.all('SELECT t.id, t.role, t.label, t.created_at, t.revoked_at, s.name AS staff_name FROM agent_tokens t JOIN staff s ON s.id = t.staff_id ORDER BY t.created_at DESC'); }

  agentActor(token) {
    if (typeof token !== 'string' || !token.startsWith('sc_')) return null;
    const r = this.get('SELECT t.id AS token_id, t.role, s.id, s.name FROM agent_tokens t JOIN staff s ON s.id = t.staff_id WHERE t.token_hash = ? AND t.revoked_at IS NULL AND s.active = 1', sha256(token));
    return r ? { id: r.id, name: r.name, role: r.role, channel: 'agent', tokenId: r.token_id } : null;
  }

  // ---------- audit ----------
  audit(actor, action, summary, payload = {}, outcome = 'ok') {
    const prev = this.get('SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1')?.hash ?? 'GENESIS';
    const row = { at: this.nowIso(), actor_id: actor.id, actor_name: actor.name, role: actor.role, channel: actor.channel, action, outcome, summary: String(summary).slice(0, 500), payload: JSON.stringify(redact(payload ?? {})).slice(0, 4000) };
    const hash = sha256(prev + '|' + canonical(row));
    this.run('INSERT INTO audit_log (at, actor_id, actor_name, role, channel, action, outcome, summary, payload, prev_hash, hash) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
      row.at, row.actor_id, row.actor_name, row.role, row.channel, action, outcome, row.summary, row.payload, prev, hash);
  }

  verifyAudit() {
    let prev = 'GENESIS';
    let n = 0;
    for (const r of this.db.prepare('SELECT * FROM audit_log ORDER BY seq').iterate()) {
      const row = { at: r.at, actor_id: r.actor_id, actor_name: r.actor_name, role: r.role, channel: r.channel, action: r.action, outcome: r.outcome, summary: r.summary, payload: r.payload };
      if (r.prev_hash !== prev || sha256(prev + '|' + canonical(row)) !== r.hash) return { ok: false, entries: n, brokenAtSeq: r.seq };
      prev = r.hash;
      n += 1;
    }
    return { ok: true, entries: n, head: prev };
  }

  // ---------- commands ----------
  stageIntent(actor,cmd) {
    if (!['sale.create','trade.complete'].includes(cmd?.type) ||
        typeof cmd.commandId!=='string'||!/^[A-Za-z0-9_.:-]{8,80}$/.test(cmd.commandId)||
        canonical(redact(cmd))!==canonical(cmd)) throw fail.bad('Invalid checkout draft');
    const open=this.pendingIntent(actor);
    if(open && canonical(open.command)===canonical(cmd))return open;
    if(open || this.get('SELECT id FROM checkout_intents WHERE id=?',cmd.commandId) ||
       this.get('SELECT command_id FROM receipts WHERE command_id=?',cmd.commandId))
      throw fail.conflict('Review the previous checkout first');
    this.run("INSERT INTO checkout_intents VALUES(?,?,?,?,'open',?)",cmd.commandId,actor.id,actor.role,JSON.stringify(cmd),this.nowIso());
    return this.pendingIntent(actor);
  }

  intentStatus(actor,id){
    const row=this.get('SELECT i.state,r.response FROM checkout_intents i LEFT JOIN receipts r ON r.command_id=i.id WHERE i.actor_id=? AND i.role=? AND i.id=?',actor.id,actor.role,id);
    return row ? {status:row.response?JSON.parse(row.response).status:row.state} : null;
  }

  rememberCheckout(actor,cmd){
    if(!cmd.commandId||!['sale.create','trade.complete'].includes(cmd.type))return;
    this.run("INSERT INTO checkout_intents VALUES(?,?,?,?,'ack',?) ON CONFLICT(id) DO NOTHING",
      cmd.commandId,actor.id,actor.role,JSON.stringify(redact(cmd)),this.nowIso());
  }

  pendingIntent(actor){
    const row=this.get("SELECT i.body,r.response FROM checkout_intents i LEFT JOIN receipts r ON r.command_id=i.id WHERE actor_id=? AND role=? AND state='open'",actor.id,actor.role);
    return row ? {command:JSON.parse(row.body),receipt:JSON.parse(row.response)} : null;
  }

  finishIntent(actor,id,action){
    const draft=this.pendingIntent(actor);
    if(!draft||draft.command.commandId!==id||action!==(draft.receipt?'ack':'cancel'))
      throw fail.conflict('Check the current receipt before continuing');
    this.run('UPDATE checkout_intents SET state=? WHERE id=?',action,id);
    return {ok:true};
  }

  execute(actor, cmd, opts = {}) {
    if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd) || typeof cmd.type !== 'string') throw fail.bad('An action needs a "type"');
    const handler = HANDLERS[cmd.type];
    if(cmd.currency!==undefined&&cmd.currency!==this.profile.business.currency)throw fail.bad('Convert to booth currency first');
    if (!handler) throw fail.bad('Unknown action "' + cmd.type + '"');
    const { commandId } = cmd;
    if (commandId !== undefined && (typeof commandId !== 'string' || !/^[A-Za-z0-9_.:-]{8,80}$/.test(commandId))) throw fail.bad('commandId must be 8 to 80 letters, numbers or _.:-');
    const hash = sha256(canonical({ actor: actor.id, cmd }));
    if (commandId && !opts.approved) {
      const draft=this.get('SELECT * FROM checkout_intents WHERE id=?',commandId);
      if(draft && (draft.actor_id!==actor.id||draft.role!==actor.role||draft.state==='cancel'||canonical(JSON.parse(draft.body))!==canonical(cmd)))
        throw fail.conflict('Checkout changed or cancelled','idempotency_conflict');
      const r = this.get('SELECT * FROM receipts WHERE command_id = ?', commandId);
      if (r) {
        if (r.hash !== hash) throw fail.conflict('This commandId was already used for a different action', 'idempotency_conflict');
        return { ...JSON.parse(r.response), replayed: true };
      }
    }
    if (!opts.approved&&['sale.create','trade.complete'].includes(cmd.type)){
      const open=this.pendingIntent(actor);
      if(open&&open.command.commandId!==commandId)throw fail.conflict('Review the previous checkout first');
    }
    const approved = opts.approved ?? null;
    const decision = approved ? { effect: 'allow' } : decide(this, actor, cmd);
    if (decision.effect === 'deny') {
      this.audit(actor, cmd.type, 'Blocked: ' + decision.reason, cmd, 'denied');
      throw fail.forbidden(decision.reason);
    }
    if (decision.effect === 'approval') {
      return this.tx(() => {
        const preview = this._dryRun(actor, cmd);
        const { commandId: _drop, ...payload } = cmd;
        const id = this._createApproval(actor, cmd.type, payload, decision.reason, preview);
        const resp = { status: 'pending_approval', approvalId: id, reason: decision.reason, preview: preview.result, summary: preview.summary };
        if (commandId) this.run('INSERT INTO receipts (command_id, hash, response, at) VALUES (?,?,?,?)', commandId, hash, JSON.stringify(resp), this.nowIso());
        this.rememberCheckout(actor,cmd);
        return resp;
      });
    }
    return this.tx(() => {
      const out = handler(this, actor, cmd, { approved });
      let resp = { status: 'done', result: out.result, summary: out.summary };
      this.audit(actor, cmd.type, out.summary, cmd, approved ? 'approved' : 'ok');
      if (out.review) {
        const id = this._createApproval(actor, out.review.kind, out.review.payload, out.review.reason, { result: out.review.preview, summary: out.summary });
        if(out.review.kind==='trade_over_cap')this.run('UPDATE trades SET approval_id=? WHERE id=?',id,out.result.id);
        resp = { status: 'pending_approval', approvalId: id, reason: out.review.reason, result: out.result, summary: out.summary };
      }
      if (approved && !approved.dry) {
        this.run("UPDATE approvals SET status = 'approved', decided_by = ?, decided_at = ?, decision_note = ?, result = ? WHERE id = ?", approved.by.id, this.nowIso(), approved.note ?? null, JSON.stringify(out.result ?? null), approved.id);
        this.audit(approved.by, 'approval.approved', 'Approved: ' + out.summary, { approvalId: approved.id });
      }
      if (commandId && !approved) this.run('INSERT INTO receipts (command_id, hash, response, at) VALUES (?,?,?,?)', commandId, hash, JSON.stringify(resp), this.nowIso());
      if(!approved)this.rememberCheckout(actor,cmd);
      return resp;
    });
  }

  /** Runs a command and rolls it back: shows exactly what would change. Must run inside a transaction. */
  _dryRun(actor, cmd) {
    this.db.exec('SAVEPOINT preview');
    try {
      const out = HANDLERS[cmd.type](this, actor, cmd, { approved: { dry: true } });
      return { result: out.result, summary: out.summary };
    } finally {
      this.db.exec('ROLLBACK TO preview');
      this.db.exec('RELEASE preview');
      this._profile = null;
    }
  }

  /** Preview without saving anything, plus what the rules would decide. */
  preview(actor, cmd) {
    if (!cmd || typeof cmd.type !== 'string' || !HANDLERS[cmd.type]) throw fail.bad('Unknown action');
    const decision = decide(this, actor, cmd);
    if (decision.effect === 'deny') return { decision: 'deny', reason: decision.reason };
    this.db.exec('BEGIN');
    try {
      const p = this._dryRun(actor, cmd);
      return { decision: decision.effect === 'approval' ? 'needs_owner_approval' : 'allowed', reason: decision.reason ?? null, wouldDo: p.summary, result: p.result };
    } catch (e) { throw translate(e); }
    finally { this.db.exec('ROLLBACK'); }
  }

  _createApproval(actor, kind, payload, reason, preview) {
    const id = newId('apr');
    this.run("INSERT INTO approvals (id, kind, status, requested_by, requested_by_name, requested_role, channel, created_at, reason, payload, preview) VALUES (?,?,'pending',?,?,?,?,?,?,?,?)",
      id, kind, actor.id, actor.name, actor.role, actor.channel, this.nowIso(), reason, JSON.stringify(payload), JSON.stringify(preview ?? null));
    this.audit(actor, 'approval.requested', 'Needs owner approval: ' + (preview?.summary ?? kind) + ' — ' + reason, { approvalId: id, kind });
    return id;
  }

  approvals({ status = 'pending', limit = 100 } = {}) {
    const rows = status === 'all'
      ? this.all('SELECT * FROM approvals ORDER BY created_at DESC LIMIT ?', limit)
      : this.all('SELECT * FROM approvals WHERE status = ? ORDER BY created_at DESC LIMIT ?', status, limit);
    return rows.map((r) => ({ ...r, payload: JSON.parse(r.payload), preview: JSON.parse(r.preview), result: r.result ? JSON.parse(r.result) : null }));
  }

  decideApproval(actor, approvalId, decision, note, extra={}) {
    if (actor.role !== 'owner') throw fail.forbidden('Only the owner can approve or reject requests');
    if (actor.channel !== 'ui' && actor.channel !== 'system') throw fail.forbidden('Approvals must be confirmed by the owner in the shop app, never by an assistant');
    const ap = this.get('SELECT * FROM approvals WHERE id = ?', approvalId);
    if (!ap) throw fail.notFound('Request not found');
    if (ap.status !== 'pending') throw fail.conflict('This request was already ' + ap.status, 'already_decided');
    const requester = { id: ap.requested_by, name: ap.requested_by_name, role: ap.requested_role, channel: ap.channel };
    const payload = JSON.parse(ap.payload);
    if(ap.kind==='card_intake_cost') Object.assign(payload,{buyCostCents:extra.buyCostCents,stickerPriceCents:extra.stickerPriceCents});
    if (decision === 'approve') return this.execute(requester, payload, { approved: { id: ap.id, by: actor, note } });
    if (decision !== 'reject') throw fail.bad('Decision must be approve or reject');
    return this.tx(() => {
      if (ap.kind === 'trade_over_cap') this.run("UPDATE trades SET status='declined' WHERE approval_id=?",ap.id);
      if (payload.type === 'shift.confirm') HANDLERS['shift.reopen'](this, actor, payload, {});
      this.run("UPDATE approvals SET status = 'rejected', decided_by = ?, decided_at = ?, decision_note = ? WHERE id = ?", actor.id, this.nowIso(), note ?? null, ap.id);
      this.audit(actor, 'approval.rejected', 'Rejected: ' + (JSON.parse(ap.preview)?.summary ?? ap.kind) + (note ? ' — ' + note : ''), { approvalId: ap.id });
      return { status: 'rejected', approvalId: ap.id };
    });
  }

  // ---------- backups ----------
  backup(actor) {
    if (actor.role !== 'owner' || actor.channel === 'agent') throw fail.forbidden('Backups are owner-only, from the app');
    const tables = {};
    for (const t of TABLES) tables[t] = this.all('SELECT * FROM ' + t).map((r) => ({ ...r }));
    this.audit(actor, 'backup.created', 'Backup downloaded', { rows: Object.values(tables).reduce((a, r) => a + r.length, 0) });
    tables.audit_log = this.all('SELECT * FROM audit_log').map((r) => ({ ...r }));
    return { format: 'shopkeepers-copilot-backup', version: 1, createdAt: this.nowIso(), shop: this.profile.business.name, checksum: sha256(canonical(tables)), tables };
  }

  /** Writes a backup into a NEW database file, verifying checksum, profile and audit chain. */
  static restoreInto(file, backup) {
    if (!backup || backup.format !== 'shopkeepers-copilot-backup' || backup.version !== 1 || !backup.tables) throw fail.bad('This is not a Shopkeeper\'s Copilot backup');
    if (sha256(canonical(backup.tables)) !== backup.checksum) throw fail.bad('The backup is damaged or was edited (checksum does not match)');
    const profileRow = (backup.tables.meta || []).find((r) => r.key === 'profile');
    if (!profileRow || !validateProfile(JSON.parse(profileRow.value)).ok) throw fail.bad('The backup has no valid business profile');
    if (existsSync(file)) throw fail.conflict('Restore target already exists');
    const db = new DatabaseSync(file);
    try {
      db.exec('PRAGMA foreign_keys = ON;');
      db.exec(SCHEMA_TABLES);
      migrate(db);
      db.exec('BEGIN');
      for (const t of TABLES) {
        const cols = new Set(db.prepare('PRAGMA table_info(' + t + ')').all().map((c) => c.name));
        for (const row of backup.tables[t] || []) {
          const keys = Object.keys(row);
          if (!keys.every((k) => cols.has(k))) throw fail.bad('Unexpected column in ' + t);
          db.prepare('INSERT INTO ' + t + ' (' + keys.join(',') + ') VALUES (' + keys.map(() => '?').join(',') + ')').run(...keys.map((k) => row[k]));
        }
      }
      db.exec(backfillCatalog);
      db.exec('COMMIT');
      db.exec(SCHEMA_TRIGGERS);
    } finally { db.close(); }
    const shop = new Shop(file);
    const chain = shop.verifyAudit();
    if (!chain.ok) { shop.close(); throw fail.bad('The audit log inside the backup is broken at entry ' + chain.brokenAtSeq); }
    return shop;
  }

  stockOf(productId) { return stockOf(this, productId); }
}

function translate(e) {
  if (e instanceof ShopError) return e;
  const msg = String(e?.message || e);
  if (/append-only|immutable|cannot be deleted|shift is not open/.test(msg)) return new ShopError(409, 'immutable', msg.replace(/^.*?:\s*/, '').trim() || 'History cannot be changed');
  if (/UNIQUE constraint/.test(msg)) return new ShopError(409, 'duplicate', 'That record already exists');
  if (/FOREIGN KEY/.test(msg)) return new ShopError(400, 'invalid_reference', 'Something referenced does not exist');
  return e;
}
