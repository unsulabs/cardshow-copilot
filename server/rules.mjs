import { profileHash } from './profile.mjs';

export const REQUIRED_SECTIONS = [
  '## Business',
  '## Cash Register & Shifts',
  '## Roles & Limits',
  '## Sales & Payments',
  '## Inventory & Waste',
  '## Suppliers & Payables',
  '## Owner Approvals',
];

export function moneyFormatter(profile) {
  const f = new Intl.NumberFormat(profile.business.locale || 'en-US', { style: 'currency', currency: profile.business.currency || 'USD' });
  return (cents) => f.format((cents || 0) / 100);
}

const yes = (b) => (b ? 'Yes' : 'No');

/** Renders the human-readable operating rules that match a business profile exactly. */
export function renderOperatingRules(profile) {
  const m = moneyFormatter(profile);
  const S = profile.shift, L = profile.limits;
  const lines = [];
  const push = (...x) => lines.push(...x);
  push('# Operating Rules — ' + profile.business.name, '');
  push('These rules were generated from the shop\'s business profile. The app enforces every rule below. To change a rule, change the profile (or ask your OpenClaw assistant) and apply it again.', '');
  push('## Business', '');
  push('- Business: **' + profile.business.name + '** (' + profile.business.type + ')');
  push('- Currency: ' + profile.business.currency + ' · Time zone: ' + profile.business.timezone);
  push('- Product categories: ' + profile.categories.map((c) => c.name + ' (' + c.defaultUnit + (c.perishable ? ', perishable' : '') + ')').join(', '));
  push('- Units in use: ' + profile.units.join(', '), '');
  push('## Cash Register & Shifts', '');
  push('- Every shift starts with a float of **' + m(S.startingFloatCents) + '** in the drawer.');
  push('- Sales can only be rung up inside an open shift. One open shift per person.');
  push(S.blindCount ? '- Closing is a **blind count**: the cashier counts the drawer without seeing the expected amount.' : '- Closing shows the expected amount to the cashier before counting.');
  push('- Expected cash = float + cash sales − voided cash sales − cash expenses − cash supplier payments from the drawer + cash collected on store credit.');
  push('- Allowed difference: **' + m(S.discrepancyToleranceCents) + '**.' + (S.requireNoteOverTolerance ? ' Above it the cashier must recount or explain with a note.' : ''));
  push(S.autoCloseWithinTolerance ? '- Counts within the allowed difference close the shift automatically. Bigger differences wait for the owner.' : '- Every cashier close waits for the owner\'s confirmation.');
  push('- **A closed shift can never be edited or deleted.** Corrections are recorded as new entries.', '');
  push('## Roles & Limits', '');
  push('- **Owner**: full access — costs, margins, payables, audit log, backups, approvals and settings.');
  push('- **Cashier**: sells, opens and closes their own shift, logs waste and small expenses. Cashiers never see costs or margins.');
  push('- Cashier discount limit: **' + L.cashierMaxDiscountPct + '%**. Bigger discounts need owner approval.');
  push('- Cashier voids: ' + (L.cashierCanVoid ? 'allowed up to **' + m(L.cashierVoidMaxCents) + '** per sale; bigger voids need approval.' : '**always need owner approval**.'));
  push('- Cashier cash expenses: up to **' + m(L.cashierMaxExpenseCents) + '** without approval.');
  push('- Cashier waste entries: up to **' + m(L.cashierMaxWasteCents) + '** of cost without approval.');
  push('- Cashiers can receive supplier deliveries: ' + yes(L.cashierCanReceivePurchases) + ' (they can never pay suppliers).');
  push('- Price changes, supplier payments, purchase orders, stock adjustments and setting changes prepared by an AI assistant always wait for the owner.', '');
  push('## Sales & Payments', '');
  push('- Payment methods: ' + profile.paymentMethods.map((p) => p.label + ' (' + p.kind + ')').join(', ') + '.');
  if (profile.paymentMethods.some((p) => p.kind === 'store_credit')) push('- Store credit needs a named customer. Default credit limit: **' + m(L.storeCreditLimitCents) + '**; going over needs owner approval.');
  push('- Every sale is permanent. Mistakes are fixed with a void (with a reason), only while the shift is open.');
  push('- Stock can go negative: ' + yes(L.allowNegativeStock) + '.', '');
  push('## Inventory & Waste', '');
  push('- Waste reasons: ' + profile.wasteReasons.map((w) => w.label).join(', ') + '.');
  for (const c of profile.categories) if (c.expectedShrinkPct > 0) push('- Expected shrinkage for ' + c.name + ': ' + c.expectedShrinkPct + '%. More than that is flagged as a leak.');
  push('- Reorder target: ' + profile.reorder.targetDaysOfCover + ' days of stock, based on the last ' + profile.reorder.velocityWindowDays + ' days of sales.');
  push('- Only the owner can adjust stock after a physical count.', '');
  push('## Suppliers & Payables', '');
  if (profile.suppliers.length === 0) push('- No suppliers yet.');
  for (const s of profile.suppliers) {
    const terms = s.terms.type === 'cash' ? 'pay on delivery' : s.terms.type === 'net_days' ? 'pay within ' + s.terms.days + ' days' : 'note-on-note (pay each note at the next delivery, about ' + s.terms.days + ' days)';
    push('- ' + s.name + ': ' + terms + '; delivery takes ' + s.leadTimeDays + ' day' + (s.leadTimeDays === 1 ? '' : 's') + '.');
  }
  push('- Every delivery note is recorded with its number. Payments can be partial. Overdue notes show as alerts.', '');
  if(profile.trade){
    const r=profile.trade;
    push('## Booth rules','', '- Trade credit '+r.tradeCreditPct+'% of market. Cash buy '+r.cashBuyPct+'%.',
      '- Target margin '+r.targetMarginPct+'%. The owner must review trades above '+m(r.helperCapCents)+'.',
      '- Count each physical copy once. Close all shifts before closing the show.', '');
  }
  push('## Owner Approvals', '');
  push('- Requests above a cashier limit, shift closes with a difference, price changes, supplier payments and purchase orders prepared by an assistant go to the **Pending Approvals** queue.');
  push('- Each request shows a preview of exactly what will change. Only the owner, signed in to the app, can approve or reject.');
  push('- Every action, approved or blocked, is written to an append-only, hash-chained audit log.', '');
  push('<!-- profile-sha256: ' + profileHash(profile) + ' -->', '');
  return lines.join('\n');
}

/** Checks an operating-rules.md document against the profile it claims to describe. */
export function validateOperatingRules(markdown, profile) {
  const errors = [];
  const warnings = [];
  if (typeof markdown !== 'string' || markdown.trim().length < 40) return { ok: false, errors: [{ path: 'operating-rules.md', message: 'The operating rules document is empty' }], warnings };
  if (!/^#\s+\S/m.test(markdown)) errors.push({ path: 'operating-rules.md', message: 'Missing a top-level title (# Operating Rules — Shop name)' });
  for (const section of REQUIRED_SECTIONS) {
    if (!markdown.split('\n').some((l) => l.trim().toLowerCase() === section.toLowerCase())) errors.push({ path: 'operating-rules.md', message: 'Missing section "' + section + '"' });
  }
  const match = markdown.match(/<!--\s*profile-sha256:\s*([a-f0-9]{64})\s*-->/);
  if (!match) warnings.push({ path: 'operating-rules.md', message: 'No profile fingerprint: the rules were written by hand, so make sure they say the same as the profile' });
  else if (profile && match[1] !== profileHash(profile)) errors.push({ path: 'operating-rules.md', message: 'These rules were written for a different version of the business profile. Regenerate them (npm run rules) and have the owner re-approve.' });
  return { ok: errors.length === 0, errors, warnings };
}
