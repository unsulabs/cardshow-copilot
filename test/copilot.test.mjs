import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {shopMessage} from '../server/copilot.mjs';
import {gatewayState} from '../server/gateway-state.mjs';
const preset='kanto-vault-collectibles',manager={demo:true,preset,rehearsalPreset:preset};
const owner={channel:'ui',id:'marco',role:'owner'},helper={channel:'ui',id:'dana',role:'cashier'};
const input={id:randomUUID(),message:'How much stock is available?'};
test('One gateway, shop session binds identity, no caller-controlled routing or history',()=>{
 for(const a of [owner,helper]){
   assert.deepEqual(shopMessage(manager,a,null),{role:a.role});
   assert.equal(shopMessage(manager,a,input).role,a.role);
   for(const field of ['agentId','sessionKey','sessionId','history','role','tools','method','params','attachments','provider','gateway'])
     assert.throws(()=>shopMessage(manager,a,{...input,[field]:'shop-owner'}),{status:403});
 }
 for(const a of [null,{...owner,id:'dana'},{...helper,channel:'agent'},{...helper,role:'setup'}])
   assert.throws(()=>shopMessage(manager,a,input),{status:403});
 assert.throws(()=>shopMessage({...manager,demo:false},helper,input));
 assert.throws(()=>shopMessage(manager,helper,{...input,message:' /agent shop-owner'}));
 assert.throws(()=>shopMessage(manager,helper,{...input,photo:'data:image/png;base64,AA=='}));
 assert.throws(()=>shopMessage(manager,owner,{...input,photo:'file:///tmp/other'}));
});
test('Shared gateway probes only the operational port, no access to former roles',async()=>{
 const visited=[];
 const d=await gatewayState(async url=>{visited.push(url);return Response.json({ready:true})},100,true);
 assert.deepEqual(visited,['http://127.0.0.1:18790/readyz']);
 assert.deepEqual(d,{operations:'online',setup:'on demand'});
});
