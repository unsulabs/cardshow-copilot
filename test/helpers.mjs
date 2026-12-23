import { readFileSync } from 'node:fs';
import { Shop } from '../server/shop.mjs';

export const bakery = () => JSON.parse(readFileSync(new URL('./fixtures/bakery-profile.json', import.meta.url), 'utf8'));

/** A fresh in-memory shop with a controllable clock. */
export function makeShop(patch = (p) => p, start = '2026-12-10T15:00:00Z') {
  const clock = { t: Date.parse(start) };
  const shop = Shop.create(':memory:', patch(bakery()), undefined, { clock: () => new Date(clock.t) });
  const staff = Object.fromEntries(shop.staffList().map((s) => [s.id, s]));
  const ui = (id) => ({ ...staff[id], channel: 'ui' });
  const agent = (id) => ({ ...staff[id], channel: 'agent' });
  const tick = (minutes = 5) => { clock.t += minutes * 60_000; };
  return { shop, clock, tick, owner: ui('olga'), tom: ui('tom'), mia: ui('mia'), ownerAgent: agent('olga'), tomAgent: agent('tom') };
}

export const sell = (shop, actor, lines, extra = {}) => shop.execute(actor, { type: 'sale.create', lines, paymentMethod: 'cash', ...extra });
export const stock = (shop, id) => shop.stockOf(id);
