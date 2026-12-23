#!/usr/bin/env node
// Demo businesses from the command line.
//   node scripts/demo.mjs list
//   node scripts/demo.mjs switch green-valley-produce   (asks the running app to switch)
//   node scripts/demo.mjs reset prime-cut-butcher        (rebuilds the 14-day history)
import { presetList } from '../server/demo.mjs';

const [cmd = 'list', preset] = process.argv.slice(2);
const url = process.env.SHOP_URL || 'http://127.0.0.1:4174';
if (cmd === 'list') {
  for (const p of presetList()) console.log(p.icon + '  ' + p.id.padEnd(24) + p.name + ' — ' + p.tagline);
} else if (cmd === 'switch' || cmd === 'reset') {
  if (!preset) { console.error('Usage: node scripts/demo.mjs ' + cmd + ' <preset-id>'); process.exit(2); }
  const r = await fetch(url + '/api/demo/switch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ preset, reset: cmd === 'reset' }) });
  const j = await r.json();
  if (!r.ok) { console.error(j.error?.message || 'Failed'); process.exit(1); }
  console.log('Now showing ' + j.business + (j.reseeded ? ' (fresh 14-day history)' : ''));
} else { console.error('Commands: list | switch <preset> | reset <preset>'); process.exit(2); }
