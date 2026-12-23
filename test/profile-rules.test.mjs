import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateProfile, profileHash, stripSecrets } from '../server/profile.mjs';
import { renderOperatingRules, validateOperatingRules, REQUIRED_SECTIONS } from '../server/rules.mjs';
import { convert, checkQuantity, compatibleUnits } from '../server/units.mjs';
import { bakery } from './helpers.mjs';

const preset = (id) => JSON.parse(readFileSync(new URL('../presets/' + id + '.json', import.meta.url), 'utf8'));

test('all three demo presets and the test fixture are valid profiles', () => {
  for (const id of ['prime-cut-butcher', 'green-valley-produce', 'golden-rooster-poultry']) {
    const v = validateProfile(preset(id));
    assert.equal(v.ok, true, id + ': ' + JSON.stringify(v.errors));
  }
  assert.equal(validateProfile(bakery()).ok, true);
});

test('profile validation reports precise, fixable errors', () => {
  const p = bakery();
  p.products[0].unit = 'gallon';
  p.products[1].category = 'meat';
  p.staff = p.staff.filter((s) => s.role !== 'owner');
  p.business.currency = 'dollars';
  p.business.timezone = 'Mars/Olympus';
  p.paymentMethods.push({ id: 'cash', label: 'Cash again', kind: 'cash' });
  p.paymentMethods.push({ id: 'crypto', label: 'Crypto', kind: 'bitcoin' });
  const v = validateProfile(p);
  assert.equal(v.ok, false);
  const paths = v.errors.map((e) => e.path);
  for (const expected of ['products[0].unit', 'products[1].category', 'staff', 'business.currency', 'business.timezone', 'paymentMethods[4].id', 'paymentMethods[5].kind']) assert.ok(paths.includes(expected), 'missing error for ' + expected + ' in ' + paths.join(', '));
});

test('defaults are filled in and warnings flag risky setups', () => {
  const p = bakery();
  delete p.limits;
  delete p.shift;
  p.products[0].costCents = 900;
  const v = validateProfile(p);
  assert.equal(v.ok, true);
  assert.equal(v.profile.limits.cashierCanVoid, false);
  assert.equal(v.profile.shift.blindCount, true);
  assert.ok(v.warnings.some((w) => /below its cost/.test(w.message)));
  assert.ok(v.warnings.some((w) => /credit limit is 0/.test(w.message)));
});

test('PINs never enter the stored profile or its fingerprint', () => {
  const p = bakery();
  assert.ok(!JSON.stringify(stripSecrets(p)).includes('"pin"'));
  const q = bakery(); q.staff[0].pin = '9999';
  assert.equal(profileHash(p), profileHash(q));
});

test('operating rules render every section and are tied to the exact profile', () => {
  const v = validateProfile(bakery());
  const md = renderOperatingRules(v.profile);
  for (const s of REQUIRED_SECTIONS) assert.ok(md.includes(s), s);
  assert.match(md, /blind count/);
  assert.match(md, /\$100\.00/);
  assert.equal(validateOperatingRules(md, v.profile).ok, true);
  const changed = validateProfile({ ...bakery(), limits: { ...bakery().limits, cashierMaxDiscountPct: 50 } }).profile;
  const stale = validateOperatingRules(md, changed);
  assert.equal(stale.ok, false);
  assert.match(stale.errors[0].message, /different version/);
  const missing = validateOperatingRules(md.replace('## Owner Approvals', '## Something else'), v.profile);
  assert.ok(missing.errors.some((e) => /Owner Approvals/.test(e.message)));
  const handWritten = validateOperatingRules(md.replace(/<!--.*-->/, ''), v.profile);
  assert.equal(handWritten.ok, true);
  assert.ok(handWritten.warnings.length > 0);
});

test('units convert within a dimension and reject impossible conversions', () => {
  assert.equal(convert(500, 'g', 'kg'), 0.5);
  assert.equal(convert(1, 'kg', 'lb'), 2.205);
  assert.equal(convert(2, 'liter', 'ml'), 2000);
  assert.throws(() => convert(1, 'kg', 'piece'), /Cannot convert/);
  assert.throws(() => checkQuantity(1.5, 'bunch'), /whole number/);
  assert.throws(() => checkQuantity(-1, 'kg'), /greater than zero/);
  assert.deepEqual(compatibleUnits('kg', ['kg', 'g', 'piece', 'lb']), ['kg', 'g', 'lb']);
});
