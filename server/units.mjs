import { fail } from './errors.mjs';

// Every unit a shop can sell or buy in. Units that share a dimension convert into each other.
export const UNITS = {
  kg:    { dimension: 'mass',   factor: 1000,       whole: false, label: 'kg' },
  g:     { dimension: 'mass',   factor: 1,          whole: false, label: 'g' },
  lb:    { dimension: 'mass',   factor: 453.59237,  whole: false, label: 'lb' },
  liter: { dimension: 'volume', factor: 1000,       whole: false, label: 'L' },
  ml:    { dimension: 'volume', factor: 1,          whole: false, label: 'ml' },
  piece: { dimension: 'piece',  factor: 1,          whole: true,  label: 'pc' },
  bunch: { dimension: 'bunch',  factor: 1,          whole: true,  label: 'bunch' },
  box:   { dimension: 'box',    factor: 1,          whole: true,  label: 'box' },
  pack:  { dimension: 'pack',   factor: 1,          whole: true,  label: 'pack' },
};

export const UNIT_IDS = Object.keys(UNITS);

export const round3 = (n) => Math.round((n + Number.EPSILON) * 1000) / 1000;

export function compatible(a, b) {
  return UNITS[a] && UNITS[b] && UNITS[a].dimension === UNITS[b].dimension;
}

export function compatibleUnits(unit, allowed = UNIT_IDS) {
  return allowed.filter((u) => compatible(u, unit));
}

export function convert(qty, from, to) {
  if (!UNITS[from]) throw fail.bad('Unknown unit: ' + from);
  if (!UNITS[to]) throw fail.bad('Unknown unit: ' + to);
  if (from === to) return round3(qty);
  if (!compatible(from, to)) throw fail.bad('Cannot convert ' + from + ' to ' + to + '. Use a ' + UNITS[to].dimension + ' unit.');
  return round3((qty * UNITS[from].factor) / UNITS[to].factor);
}

export function checkQuantity(qty, unit, label = 'Quantity') {
  if (typeof qty !== 'number' || !Number.isFinite(qty) || qty <= 0) throw fail.bad(label + ' must be a number greater than zero');
  if (qty > 1_000_000) throw fail.bad(label + ' is too large');
  if (UNITS[unit]?.whole && !Number.isInteger(qty)) throw fail.bad(label + ' in ' + unit + ' must be a whole number');
  return round3(qty);
}
