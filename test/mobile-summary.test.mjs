import test from 'node:test';
import assert from 'node:assert/strict';
import {booth} from './booth.mjs';
import {buyerTerms} from '../server/customer.mjs';
test('GL-14 buyer terms name both sides, reverse cash and exclude private fields',()=>{
 const {s,add,quote,o}=booth(),id=add();
 for(const cash of [-500,0,500]){
   const t=quote(id,{incomingCashCents:Math.max(cash,0),outgoingCashCents:Math.max(-cash,0)}).result;
   const terms=buyerTerms(s,o,t.id);
   assert.equal(terms.buyerPays,cash);
   assert.deepEqual(terms.give,['Comet']);assert.deepEqual(terms.receive,['Comet']);
   assert.doesNotMatch(JSON.stringify(terms),/profit|cost|margin|decision|target|comp/i);
 }
 s.close();
});
