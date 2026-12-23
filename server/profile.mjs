import { createHash } from 'node:crypto';
import { UNITS, UNIT_IDS } from './units.mjs';

export const PAYMENT_KINDS = ['cash', 'card', 'transfer', 'store_credit', 'trade'];
export const TERM_TYPES = ['cash', 'net_days', 'note_on_note'];
export const ROLES = ['owner', 'cashier'];
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,47}$/;

export const DEFAULT_SHIFT = {
  startingFloatCents: 0,
  blindCount: true,
  discrepancyToleranceCents: 0,
  autoCloseWithinTolerance: true,
  requireNoteOverTolerance: true,
};

export const DEFAULT_LIMITS = {
  cashierMaxExpenseCents: 0,
  cashierMaxDiscountPct: 0,
  cashierCanVoid: false,
  cashierVoidMaxCents: 0,
  cashierMaxWasteCents: 0,
  cashierCanReceivePurchases: true,
  storeCreditLimitCents: 0,
  allowNegativeStock: false,
};

export const DEFAULT_REORDER = { targetDaysOfCover: 3, velocityWindowDays: 7 };

export const slug = (s) => String(s).toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'item';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function canonical(v) {
  if (Array.isArray(v)) return '[' + v.map(canonical).join(',') + ']';
  if (isObj(v)) return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonical(v[k])).join(',') + '}';
  return JSON.stringify(v);
}

// Staff PINs are credentials: they never live inside the stored profile or its hash.
export function stripSecrets(profile) {
  const p = structuredClone(profile);
  if (Array.isArray(p.staff)) p.staff = p.staff.map(({ pin, ...rest }) => rest);
  return p;
}

export function profileHash(profile) {
  return createHash('sha256').update(canonical(stripSecrets(profile))).digest('hex');
}

/**
 * Validates a business-profile.json document and fills in safe defaults.
 * Returns { ok, errors: [{path, message}], warnings: [{path, message}], profile }.
 */
export function validateProfile(input) {
  const errors = [];
  const warnings = [];
  const err = (path, message) => errors.push({ path, message });
  const warn = (path, message) => warnings.push({ path, message });
  if (!isObj(input)) return { ok: false, errors: [{ path: '', message: 'The profile must be a JSON object' }], warnings, profile: null };
  const p = structuredClone(input);

  const str = (v, path, { min = 1, max = 120, optional = false } = {}) => {
    if (v === undefined || v === null || v === '') { if (!optional) err(path, 'Required'); return false; }
    if (typeof v !== 'string' || v.trim().length < min || v.length > max) { err(path, 'Must be text between ' + min + ' and ' + max + ' characters'); return false; }
    return true;
  };
  const int = (obj, key, path, def, { min = 0, max = 1e12 } = {}) => {
    if (obj[key] === undefined) { obj[key] = def; return; }
    if (!Number.isInteger(obj[key]) || obj[key] < min || obj[key] > max) err(path, 'Must be a whole number between ' + min + ' and ' + max);
  };
  const numb = (obj, key, path, def, { min = 0, max = 1e9 } = {}) => {
    if (obj[key] === undefined) { obj[key] = def; return; }
    if (typeof obj[key] !== 'number' || !Number.isFinite(obj[key]) || obj[key] < min || obj[key] > max) err(path, 'Must be a number between ' + min + ' and ' + max);
  };
  const bool = (obj, key, path, def) => {
    if (obj[key] === undefined) { obj[key] = def; return; }
    if (typeof obj[key] !== 'boolean') err(path, 'Must be true or false');
  };
  const list = (key, { min = 1 } = {}) => {
    if (p[key] === undefined) p[key] = [];
    if (!Array.isArray(p[key])) { err(key, 'Must be a list'); p[key] = []; }
    if (p[key].length < min) err(key, 'Needs at least ' + min + ' item' + (min === 1 ? '' : 's'));
    return p[key];
  };
  const uniqueIds = (items, key) => {
    const seen = new Set();
    items.forEach((it, i) => {
      if (!isObj(it)) { err(key + '[' + i + ']', 'Must be an object'); return; }
      if (it.id === undefined && typeof it.name === 'string') it.id = slug(it.name);
      if (typeof it.id !== 'string' || !ID_RE.test(it.id)) err(key + '[' + i + '].id', 'Use lowercase letters, numbers, - or _ (max 48)');
      else if (seen.has(it.id)) err(key + '[' + i + '].id', 'Duplicate id "' + it.id + '"');
      seen.add(it.id);
    });
    return seen;
  };

  if (p.schemaVersion !== 1) err('schemaVersion', 'Must be 1');

  // Business
  if (!isObj(p.business)) { err('business', 'Required'); p.business = {}; }
  const b = p.business;
  str(b.name, 'business.name', { max: 80 });
  str(b.type, 'business.type', { max: 40 });
  if (b.currency === undefined) b.currency = 'USD';
  if (typeof b.currency !== 'string' || !/^[A-Z]{3}$/.test(b.currency)) err('business.currency', 'Use a 3-letter ISO currency code such as USD, MXN or EUR');
  if (b.locale === undefined) b.locale = 'en-US';
  if (b.timezone === undefined) b.timezone = 'UTC';
  try { new Intl.DateTimeFormat(b.locale, { timeZone: b.timezone }); } catch { err('business.timezone', 'Unknown locale or IANA timezone (for example America/Chicago)'); }
  str(b.address, 'business.address', { optional: true, max: 200 });

  // Units
  const usedUnits = new Set();
  (Array.isArray(p.categories) ? p.categories : []).forEach((c) => isObj(c) && c.defaultUnit && usedUnits.add(c.defaultUnit));
  (Array.isArray(p.products) ? p.products : []).forEach((x) => isObj(x) && x.unit && usedUnits.add(x.unit));
  if (p.units === undefined) p.units = [...usedUnits];
  if (!Array.isArray(p.units) || p.units.length === 0) err('units', 'List the units this shop uses, for example ["kg","piece"]');
  else {
    p.units.forEach((u, i) => { if (!UNITS[u]) err('units[' + i + ']', 'Unknown unit "' + u + '". Supported: ' + UNIT_IDS.join(', ')); });
    for (const u of usedUnits) if (!p.units.includes(u)) err('units', 'Unit "' + u + '" is used by a category or product but is not listed in units');
  }

  // Categories
  const categories = list('categories');
  const categoryIds = uniqueIds(categories, 'categories');
  categories.forEach((c, i) => {
    if (!isObj(c)) return;
    const path = 'categories[' + i + ']';
    str(c.name, path + '.name', { max: 60 });
    if (!UNITS[c.defaultUnit]) err(path + '.defaultUnit', 'Pick one of: ' + UNIT_IDS.join(', '));
    bool(c, 'perishable', path + '.perishable', false);
    numb(c, 'expectedShrinkPct', path + '.expectedShrinkPct', 0, { max: 60 });
  });

  // Payment methods
  if (p.trade !== undefined) {
    for (const key of ['tradeCreditPct','cashBuyPct','targetMarginPct','helperCapCents']) {
      const v = p.trade?.[key];
      if (!Number.isSafeInteger(v) || v<0 || v>(key==='helperCapCents'?100000000:100)) err('trade.'+key,'Enter a valid integer');
    }
  }
  const methods = list('paymentMethods');
  uniqueIds(methods, 'paymentMethods');
  methods.forEach((m, i) => {
    if (!isObj(m)) return;
    if (!PAYMENT_KINDS.includes(m.kind)) err('paymentMethods[' + i + '].kind', 'Must be one of: ' + PAYMENT_KINDS.join(', '));
    if (m.label === undefined) m.label = m.id;
    str(m.label, 'paymentMethods[' + i + '].label', { max: 40 });
  });
  if (!methods.some((m) => m?.kind === 'cash')) warn('paymentMethods', 'No cash method: shifts will still open and close, but there is no cash drawer to count');

  // Shift rules
  if (p.shift === undefined) p.shift = {};
  if (!isObj(p.shift)) { err('shift', 'Must be an object'); p.shift = {}; }
  int(p.shift, 'startingFloatCents', 'shift.startingFloatCents', DEFAULT_SHIFT.startingFloatCents);
  bool(p.shift, 'blindCount', 'shift.blindCount', DEFAULT_SHIFT.blindCount);
  if (p.shift.blindCount === false) warn('shift.blindCount', 'Blind count is OFF: cashiers will see how much cash the system expects before they count. Keep it on unless the owner explicitly asked for this; say it in the summary');
  int(p.shift, 'discrepancyToleranceCents', 'shift.discrepancyToleranceCents', DEFAULT_SHIFT.discrepancyToleranceCents);
  bool(p.shift, 'autoCloseWithinTolerance', 'shift.autoCloseWithinTolerance', DEFAULT_SHIFT.autoCloseWithinTolerance);
  bool(p.shift, 'requireNoteOverTolerance', 'shift.requireNoteOverTolerance', DEFAULT_SHIFT.requireNoteOverTolerance);

  // Role limits
  if (p.limits === undefined) p.limits = {};
  if (!isObj(p.limits)) { err('limits', 'Must be an object'); p.limits = {}; }
  const L = p.limits;
  int(L, 'cashierMaxExpenseCents', 'limits.cashierMaxExpenseCents', DEFAULT_LIMITS.cashierMaxExpenseCents);
  numb(L, 'cashierMaxDiscountPct', 'limits.cashierMaxDiscountPct', DEFAULT_LIMITS.cashierMaxDiscountPct, { max: 100 });
  bool(L, 'cashierCanVoid', 'limits.cashierCanVoid', DEFAULT_LIMITS.cashierCanVoid);
  int(L, 'cashierVoidMaxCents', 'limits.cashierVoidMaxCents', DEFAULT_LIMITS.cashierVoidMaxCents);
  int(L, 'cashierMaxWasteCents', 'limits.cashierMaxWasteCents', DEFAULT_LIMITS.cashierMaxWasteCents);
  bool(L, 'cashierCanReceivePurchases', 'limits.cashierCanReceivePurchases', DEFAULT_LIMITS.cashierCanReceivePurchases);
  int(L, 'storeCreditLimitCents', 'limits.storeCreditLimitCents', DEFAULT_LIMITS.storeCreditLimitCents);
  bool(L, 'allowNegativeStock', 'limits.allowNegativeStock', DEFAULT_LIMITS.allowNegativeStock);
  for (const k of Object.keys(L)) if (!(k in DEFAULT_LIMITS)) warn('limits.' + k, 'Unknown limit, ignored');
  if (methods.some((m) => m?.kind === 'store_credit') && L.storeCreditLimitCents === 0) warn('limits.storeCreditLimitCents', 'Store credit is enabled but the default credit limit is 0: every credit sale will need owner approval');

  // Suppliers
  const suppliers = list('suppliers', { min: 0 });
  const supplierIds = uniqueIds(suppliers, 'suppliers');
  suppliers.forEach((s, i) => {
    if (!isObj(s)) return;
    const path = 'suppliers[' + i + ']';
    str(s.name, path + '.name', { max: 80 });
    if (s.terms === undefined) s.terms = { type: 'cash', days: 0 };
    if (!isObj(s.terms) || !TERM_TYPES.includes(s.terms.type)) err(path + '.terms.type', 'Must be one of: ' + TERM_TYPES.join(', '));
    else {
      if (s.terms.days === undefined) s.terms.days = s.terms.type === 'cash' ? 0 : 7;
      if (!Number.isInteger(s.terms.days) || s.terms.days < 0 || s.terms.days > 180) err(path + '.terms.days', 'Must be 0 to 180 days');
    }
    int(s, 'leadTimeDays', path + '.leadTimeDays', 1, { max: 60 });
    str(s.phone, path + '.phone', { optional: true, max: 40 });
  });

  // Waste reasons and expense categories
  const wasteReasons = list('wasteReasons');
  uniqueIds(wasteReasons, 'wasteReasons');
  wasteReasons.forEach((w, i) => isObj(w) && str(w.label, 'wasteReasons[' + i + '].label', { max: 60 }));
  const expenseCategories = list('expenseCategories');
  uniqueIds(expenseCategories, 'expenseCategories');
  expenseCategories.forEach((w, i) => isObj(w) && str(w.label, 'expenseCategories[' + i + '].label', { max: 60 }));

  // Reorder
  if (p.reorder === undefined) p.reorder = {};
  if (!isObj(p.reorder)) { err('reorder', 'Must be an object'); p.reorder = {}; }
  numb(p.reorder, 'targetDaysOfCover', 'reorder.targetDaysOfCover', DEFAULT_REORDER.targetDaysOfCover, { min: 0.5, max: 60 });
  int(p.reorder, 'velocityWindowDays', 'reorder.velocityWindowDays', DEFAULT_REORDER.velocityWindowDays, { min: 1, max: 60 });

  // Staff
  const staff = list('staff');
  uniqueIds(staff, 'staff');
  staff.forEach((s, i) => {
    if (!isObj(s)) return;
    const path = 'staff[' + i + ']';
    str(s.name, path + '.name', { max: 60 });
    if (!ROLES.includes(s.role)) err(path + '.role', 'Must be owner or cashier');
    if (s.pin !== undefined && (typeof s.pin !== 'string' || !/^\d{4,8}$/.test(s.pin))) err(path + '.pin', 'PIN must be 4 to 8 digits (as text)');
  });
  if (!staff.some((s) => s?.role === 'owner')) err('staff', 'At least one person must have the owner role');

  // Products
  const products = list('products', { min: 0 });
  if (products.length === 0) warn('products', 'No products yet: add them in the app or re-apply the profile later');
  uniqueIds(products, 'products');
  products.forEach((x, i) => {
    if (!isObj(x)) return;
    const path = 'products[' + i + ']';
    str(x.name, path + '.name', { max: 80 });
    if (!categoryIds.has(x.category)) err(path + '.category', 'Unknown category "' + x.category + '"');
    const cat = categories.find((c) => c?.id === x.category);
    if (x.unit === undefined && cat) x.unit = cat.defaultUnit;
    if (!UNITS[x.unit]) err(path + '.unit', 'Pick one of: ' + UNIT_IDS.join(', '));
    int(x, 'priceCents', path + '.priceCents', undefined);
    if (x.priceCents === undefined) err(path + '.priceCents', 'Required (price per ' + (x.unit || 'unit') + ' in cents)');
    int(x, 'costCents', path + '.costCents', 0);
    numb(x, 'minStock', path + '.minStock', 0);
    numb(x, 'openingStock', path + '.openingStock', 0);
    numb(x, 'packSize', path + '.packSize', 1, { min: 0.001 });
    if (x.supplier !== undefined && !supplierIds.has(x.supplier)) err(path + '.supplier', 'Unknown supplier "' + x.supplier + '"');
    if (UNITS[x.unit]?.whole && !Number.isInteger(x.openingStock)) err(path + '.openingStock', 'Must be a whole number for ' + x.unit);
    if (Number.isInteger(x.priceCents) && x.priceCents === 0) warn(path + '.priceCents', x.name + ' has no price yet');
    if (Number.isInteger(x.priceCents) && Number.isInteger(x.costCents) && x.costCents > x.priceCents) warn(path, x.name + ' is priced below its cost');
    str(x.sku, path + '.sku', { optional: true, max: 40 });
  });

  return { ok: errors.length === 0, errors, warnings, profile: p };
}

// Settings the owner may change later without re-running onboarding.
export const EDITABLE_SETTINGS = [
  'shift.startingFloatCents', 'shift.blindCount', 'shift.discrepancyToleranceCents', 'shift.autoCloseWithinTolerance', 'shift.requireNoteOverTolerance',
  ...Object.keys(DEFAULT_LIMITS).map((k) => 'limits.' + k),
  'reorder.targetDaysOfCover', 'reorder.velocityWindowDays',
];
