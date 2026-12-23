import test from 'node:test';
import assert from 'node:assert/strict';
import {probe} from '../scripts/readiness.mjs';
const good={app:()=>true,door:()=>true,gateway:()=>true,session:()=>true,provider:()=>true,sandbox:()=>true,identity:()=>true};
test('GL-29 read only probe reports failed hop, deadline, identity mismatch and onboarding isolation',async()=>{
 for(const [stage,fn] of [['gateway',()=>{throw Error()}],['provider',()=>new Promise(()=>{})],['sandbox',()=>false],['identity',()=>false]]){
  const x=await probe('owner',{...good,[stage]:fn},20);
  assert.equal(x.failed,stage);assert.equal(x.manual,true);assert.equal(x.ready,false);
 }
 assert.equal((await probe('cashier',good)).ready,true);
 const setup=await probe('setup',good);
 assert.equal(setup.operational,false);assert(!setup.steps.some(x=>x.stage==='door'));
 assert.equal((await probe('owner',{})).ready,false);
 await assert.rejects(probe('unknown',good));
});
