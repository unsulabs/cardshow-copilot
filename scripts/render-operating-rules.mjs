#!/usr/bin/env node
// Prints (or writes) the operating rules that exactly match a business profile.
//   node scripts/render-operating-rules.mjs --profile business-profile.json [--out operating-rules.md]
import { parseArgs } from 'node:util';
import { readFileSync, writeFileSync } from 'node:fs';
import { validateProfile } from '../server/profile.mjs';
import { renderOperatingRules } from '../server/rules.mjs';

const { values: o } = parseArgs({ options: { profile: { type: 'string', default: 'business-profile.json' }, out: { type: 'string' } } });
const v = validateProfile(JSON.parse(readFileSync(o.profile, 'utf8')));
if (!v.ok) { for (const e of v.errors) console.error('✖ ' + e.path + ': ' + e.message); process.exit(2); }
const md = renderOperatingRules(v.profile);
if (o.out) { writeFileSync(o.out, md); console.log('Wrote ' + o.out); } else process.stdout.write(md);
