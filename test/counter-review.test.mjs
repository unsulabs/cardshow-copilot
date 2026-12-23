import test from 'node:test';
import assert from 'node:assert/strict';
import {booth,raw} from './booth.mjs';
test('Owner reviews the saved agent counter and settles just the revised terms',()=>{
 const {add,quote,run,s,o,a}=booth(),id=add(26000);
 const first=quote(id,{incomingCashCents:2000,incoming:[{...raw,compCents:5154},{...raw,compCents:20925}]},{...o,channel:'agent'}).result;
 const c={counterOf:first.id};
 assert.throws(()=>run('trade.quote',c,a));
 assert.throws(()=>run('trade.quote',c,{...o,channel:'agent'}));
 const revised=run('trade.quote',c).result;
 assert.equal(first.decision,'COUNTER');assert.equal(revised.decision,'TAKE');
 assert.equal(revised.incoming_cash_cents,6500);assert.equal(revised.incoming_credit_cents,19559);
 assert.equal(revised.projected_profit_cents-first.projected_profit_cents,4500);
 assert.equal(run('trade.complete',{tradeId:revised.id}).result.cashIn,6500);
 assert.equal(s.get('SELECT status FROM trades WHERE id=?',first.id).status,'quoted');
 assert.throws(()=>run('trade.quote',c));
});
