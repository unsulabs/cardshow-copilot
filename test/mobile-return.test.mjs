import test from 'node:test';
import assert from 'node:assert/strict';
import {booth} from './booth.mjs';
import {pnl} from '../server/shows.mjs';
test('GL-19 refund one unit once after show close, immutable snapshot',()=>{
 const {s,run,a,show}=booth();
 const id=run('sealed.buy',{name:'Orbit',setName:'Moon',format:'Booster pack',seal:'intact',qty:2,stickerPriceCents:600,buyCostCents:400}).result.productId;
 const {saleId}=run('sale.create',{lines:[{productId:id,qty:2}],paymentMethod:'cash'}).result;
 run('shift.close',{countedCents:11200});run('shift.close',{countedCents:10000},a);run('show.close',{showId:show});
 const before=pnl(s,show);
 const cmd={saleId,lineId:s.get('SELECT id FROM sale_lines WHERE sale_id=?',saleId).id,unit:1,reason:'Changed mind',account:'cash'};
 assert.throws(()=>run('sale.return',cmd,a));
 assert.equal(run('sale.return',cmd).result.refund,600);assert.equal(s.stockOf(id),1);
 assert.throws(()=>run('sale.return',cmd));
 assert.deepEqual(pnl(s,show),before);assert(s.verifyAudit().ok);s.close();
});
test('GL-19 reverse whole trade, never reverse after resale',()=>{
 for(const resell of [false,true]){
   const {s,run,add,quote}=booth(),id=add(7500),t=quote(id).result;
   const {saleId}=run('trade.complete',{tradeId:t.id}).result;
   const received=s.get("SELECT id FROM cards WHERE acquired_via='trade'").id;
   const undo=()=>run('sale.return',{saleId,reason:'Agreement reversed',account:'cash'});
   if(resell){run('sale.create',{lines:[{productId:received,qty:1}],paymentMethod:'cash'});assert.throws(undo);assert.equal(s.stockOf(id),0)}
   else{undo();assert.equal(s.stockOf(id),1);assert.equal(s.stockOf(received),0);assert.throws(undo);assert.equal(pnl(s).net,-200)}
   s.close();
 }
});
