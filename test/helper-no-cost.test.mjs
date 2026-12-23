import test from 'node:test';
import assert from 'node:assert/strict';
import {booth,raw} from './booth.mjs';
import {readView,AGENT_ROUTES} from '../server/http.mjs';
import {execFileSync} from 'node:child_process';
test('No owner economics in helper showcase, trade history or approval preview',()=>{
 const {s,a,add,quote}=booth(),q=quote(add(60000),{},a);
 const read=name=>readView({shop:s},a,name,new URLSearchParams());
 assert.doesNotMatch(JSON.stringify([q,read('cards'),read('trades'),read('booth-rules')]),/cost|margin|profit/i);
 assert.throws(()=>read('show-pnl'));assert.throws(()=>read('cards-cost'));
});
test('cardctl routes match the HTTP route registry for both roles',()=>{
 for(const [role,r] of Object.entries(AGENT_ROUTES)){
 const lines=execFileSync('openshell/cardctl',['routes'],{encoding:'utf8',env:{...process.env,SHOP_ROLE:role}}).trim().split(/\s+POST\s+/);
 assert.deepEqual(lines[0].split(/\s+/).slice(1).sort(),Object.keys(r.reads).sort());
 assert.deepEqual(lines[1].split(/\s+/).sort(),[...Object.keys(r.writes),'preview'].sort());
 }
});
