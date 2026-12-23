import test from 'node:test';
import assert from 'node:assert/strict';
import {booth,raw} from './booth.mjs';
test('Quote decisions and extra cash round up to the next five dollars',()=>{
 const {add,quote}=booth(),id=add();
 assert.equal(quote(id,{incomingCashCents:2500}).result.decision,'TAKE');
 assert.equal(quote(id,{incomingCashCents:123}).result.suggested_counter_cash_cents,2500);
 assert.equal(quote(add(26000),{incomingCashCents:2000,incoming:[{...raw,compCents:9000},{...raw,compCents:3000}]}).result.decision,'PASS');
 const q=quote(add(26000),{incomingCashCents:2000,incoming:[{...raw,compCents:18000},{...raw,compCents:8000}]}).result;
 assert.equal(q.decision,'COUNTER');assert.equal(q.suggested_counter_cash_cents,4500);
});
test('A $600 helper quote requires the human owner, even with a favorable offer',()=>{
 const {s,o,a,run,add,quote}=booth(),q=quote(add(60000),{incoming:[{...raw,compCents:80000}]},a);
 assert.equal(q.result.status,'pending_owner'); const close=()=>run('trade.complete',{tradeId:q.result.id},a);
 assert.throws(close);assert.throws(()=>s.decideApproval({...o,channel:'agent'},q.approvalId,'approve'));
 s.decideApproval(o,q.approvalId,'approve');assert.equal(close().status,'done');assert.throws(close);
});
test('Rejection is durable and blocks checkout',()=>{
 const {s,o,a,run,add,quote}=booth(),q=quote(add(60000),{},a);
 s.decideApproval(o,q.approvalId,'reject');assert.equal(s.get('SELECT status FROM trades').status,'declined');
 assert.throws(()=>run('trade.complete',{tradeId:q.result.id}));
});
test('An assistant can propose settlement but only a person can commit it',()=>{
 const {s,o,add,quote,run}=booth(),id=add(7500),t=quote(id).result;
 const proposal=run('trade.complete',{tradeId:t.id},{...o,channel:'agent'});
 assert.equal(proposal.status,'pending_approval');assert.equal(s.stockOf(id),1);
 s.decideApproval(o,proposal.approvalId,'approve');assert.equal(s.stockOf(id),0);
 s.close();
});
