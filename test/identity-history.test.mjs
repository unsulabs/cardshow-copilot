import test from 'node:test';
import assert from 'node:assert/strict';
import {identityHistory} from '../scripts/identity-history.mjs';
const args={sessionKey:'demo',agentId:'shop-owner'};
test('A slow history read retries the same conversation, never the message',async()=>{
 const calls=[],pauses=[],notes=[];
 const result=await identityHistory(async(method,data)=>{
   calls.push([method,data]);if(calls.length===1)throw Error('WorkerTaskError: worker task timed out');
   return {messages:[{role:'assistant'}]};
 },args,ms=>pauses.push(ms),s=>notes.push(s));
 assert.deepEqual(calls,[1,2].map(()=>['chat.history',{...args,limit:40}]));
 assert.deepEqual(pauses,[5000]);assert.equal(notes.at(-1),'History recovered');
 assert.equal(result.messages[0].role,'assistant');
});
test('Stop on denied history and limit repeated timeouts to two reads',async()=>{
 for(const [error,count] of [['Denied',1],['gateway timeout',2]]){
   let calls=0;
   await assert.rejects(identityHistory(async()=>{calls++;throw Error(error)},args,()=>{},()=>{}));
   assert.equal(calls,count);
 }
});
