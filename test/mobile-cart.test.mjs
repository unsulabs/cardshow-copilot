import test from 'node:test';
import assert from 'node:assert/strict';
import {booth,raw} from './booth.mjs';
test('GL-17 card + two packs, rejected final line, exact discount and helper approval',()=>{
 const {s,o,a,add,run}=booth(),id=add(5000);
 const pack=run('sealed.buy',{name:'Packs',setName:'Wave',format:'Booster pack',qty:4,seal:'intact',stickerPriceCents:500,buyCostCents:250}).result.productId;
 const lines=[{productId:pack,qty:2},{productId:id,qty:1}];
 const order={commandId:'test-till-17',lines,paymentMethod:'cash',discountPct:20,expectedTotalCents:4800};
 assert.throws(()=>run('sale.create',{...order,expectedTotalCents:4750}));
 assert.throws(()=>run('sale.create',{...order,lines:[lines[0],{productId:id,qty:2}]}));
 assert.equal(s.stockOf(pack),4);assert.equal(s.get('SELECT count(*) n FROM receipts').n,0);
 const q=run('sale.create',order,a);
 assert.equal(q.status,'pending_approval');assert.equal(s.stockOf(pack),4);
 const r=s.decideApproval(o,q.approvalId,'approve');
 assert.equal(r.result.totalCents,4800);assert.equal(s.stockOf(pack),2);assert.equal(s.stockOf(id),0);
 assert.equal(s.get('SELECT COUNT(*) n FROM sale_lines').n,2);
 s.close();
});
test('GL-17 box for slab settles in a single transaction and records no cash',()=>{
 const {s,quote,run}=booth();
 const id=run('sealed.buy',{name:'Aurora',setName:'Wave',format:'Booster box',qty:1,seal:'intact',stickerPriceCents:7500,buyCostCents:5000}).result.productId;
 const q=quote(id,{incoming:[{...raw,grading:'graded',condition:null,grader:'PSA',grade:'9',certNumber:'DEMO-99'}]}).result;
 assert.equal(q.decision,'TAKE');run('trade.complete',{tradeId:q.id});
 assert.equal(s.stockOf(id),0);assert.equal(s.get("SELECT buy_cost_cents FROM cards WHERE cert_number='DEMO-99'").buy_cost_cents,7500);
 assert.equal(s.get("SELECT amount FROM activity WHERE kind='trade'").amount,0);s.close();
});
