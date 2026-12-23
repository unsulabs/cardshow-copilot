#!/usr/bin/env node
// Forgot the owner PIN? The owner runs this in a terminal on the shop computer:
//
//   npm run reopen-pin-setup -- --data-dir .shop-data/live
//
// It clears only the owner's PIN and reopens the one-time first-visit setup, so the owner chooses a new PIN in the
// shop app (browser). Nothing else changes and the reset is written to the audit log. An assistant never runs this:
// the shop's database lives on the host, outside every OpenShell sandbox.
import { parseArgs } from 'node:util';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Shop } from '../server/shop.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const { values: o } = parseArgs({ options: { 'data-dir': { type: 'string', default: join(here, '..', '.shop-data', 'live') }, port: { type: 'string', default: '4174' } } });
try {
  const shop = Shop.open(join(resolve(o['data-dir']), 'shop.db'));
  const r = shop.reopenPinSetup();
  shop.close();
  console.log('Owner PIN cleared for ' + r.owner + '. Restart the shop app if it is running, then open http://127.0.0.1:' + o.port + '/?role=owner and choose a new PIN.');
} catch (e) { console.error('✖ ' + e.message); process.exit(1); }
