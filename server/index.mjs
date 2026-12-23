#!/usr/bin/env node
// Starts Shopkeeper's Copilot.
//   node server/index.mjs --demo [--preset green-valley-produce]
//   node server/index.mjs --data-dir .shop-data/live
import { parseArgs } from 'node:util';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ShopManager } from './manager.mjs';
import {checkDisk} from './storage.mjs';
import {guard} from '../scripts/demo-guard.mjs';
import { createHumanServer, createAgentServer } from './http.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const { values: o } = parseArgs({ options: {
  demo: { type: 'boolean', default: false }, preset: { type: 'string' },
  'data-dir': { type: 'string' }, port: { type: 'string', default: process.env.SHOP_PORT || '4174' },
  'agent-port': { type: 'string', default: process.env.SHOP_AGENT_PORT || '4175' }, 'agent-host': { type: 'string', default: process.env.SHOP_AGENT_HOST || '127.0.0.1' },
  'no-agent': { type: 'boolean', default: false },
} });

const major = Number(process.versions.node.split('.')[0]);
if (major < 26) { console.error('CardShow Copilot needs Node.js 26 or newer (found ' + process.version + ').'); process.exit(1); }

const dataDir = resolve(o['data-dir'] || join(here, '..', '.shop-data', o.demo ? '' : 'live'));
let manager;
const disk=process.env.CARDSHOW_HOME||process.env.CARDSHOW_REHEARSAL||dataDir.startsWith('/Volumes/CardShow/')?checkDisk(dataDir):null;
if(process.env.CARDSHOW_REHEARSAL){
  guard({demo:o.demo,dir:dataDir,app:o.port,agent:o['agent-port'],preset:o.preset});
  if(o['agent-host']!=='127.0.0.1')throw Error('Rehearsal requires loopback');
}
try { manager = new ShopManager({ dataDir, demo: o.demo, preset: o.preset }); }
catch (e) { console.error(e.message); process.exit(1); }

if(disk)manager.checkDisk=()=>checkDisk(dataDir,disk);
if(process.env.CARDSHOW_REHEARSAL)manager.rehearsalPreset=o.preset;
const human = createHumanServer({ manager, publicDir: join(here, '..', 'public') });
human.listen(Number(o.port), '127.0.0.1', () => {
  console.log('CardShow Copilot · ' + manager.shop.profile.business.name + ' (' + manager.mode + ')');
  console.log('  Booth app:   http://127.0.0.1:' + human.address().port);
});
// The agent door can listen on several addresses, e.g. "127.0.0.1,172.17.0.1" so OpenShell sandboxes
// reach it through host.openshell.internal while it stays off public interfaces.
const agents = [];
if (!o['no-agent']) {
  for (const host of o['agent-host'].split(',').map((x) => x.trim()).filter(Boolean)) {
    const agent = createAgentServer({ manager });
    agent.listen(Number(o['agent-port']), host, () => console.log('  Agent API:  http://' + host + ':' + agent.address().port + '/api/agent/{owner|cashier}/…'));
    agents.push(agent);
  }
}
const stop = () => { human.close(); for (const a of agents) a.close(); manager.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
