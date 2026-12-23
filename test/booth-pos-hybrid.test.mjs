import test from 'node:test';
import assert from 'node:assert/strict';
import {booth,raw} from './booth.mjs';
import {expectedCash} from '../server/commands.mjs';
import {shift} from '../server/cards.mjs';
for(const [get,give] of [[0,0],[500,0],[0,500]])test('Trade cash in '+get+' out '+give,()=>{
 const {s,o,add,quote,run}=booth(),id=add(7500+get-give),drawer=shift(s,o);
 const q=quote(id,{incomingCashCents:get,outgoingCashCents:give}).result;
 const receipt=run('trade.complete',{tradeId:q.id}).result;
 assert.equal(receipt.creditCents,7500);assert.equal(s.stockOf(id),0);
 assert.equal(s.get("SELECT buy_cost_cents n FROM cards WHERE acquired_via='trade'").n,7500);
 assert.equal(expectedCash(s,drawer.id),drawer.opening_float_cents+get-give);
 assert.throws(()=>run('sale.void',{saleId:receipt.saleId,reason:'test'}));
});
test('Selling an outgoing card prevents stale trade completion and double sale',()=>{
 const {s,run,add,quote}=booth(),id=add(),t=quote(id).result;
 const sale=()=>run('sale.create',{paymentMethod:'venmo',lines:[{productId:id,qty:1}]});
 sale();assert.throws(sale);assert.throws(()=>run('trade.complete',{tradeId:t.id}));
 assert.equal(s.get('SELECT count(*) n FROM sales').n,1);
 assert.equal(s.get('SELECT status FROM cards').status,'sold');
});
