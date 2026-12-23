import test from 'node:test';
import assert from 'node:assert/strict';
import {booth,raw} from './booth.mjs';
import {inventory} from '../server/cards.mjs';
import {history} from '../server/trades.mjs';
import {pnl} from '../server/shows.mjs';
import {readView} from '../server/http.mjs';

for(const mode of ['visitor','seller','team'])test('GL-35 simulated '+mode+' purchase, search, negotiate, sell, correct and reconcile',()=>{
 const {s,o,a,show,run,add,quote}=booth();
 const who=mode==='team'?a:o;
 try {
  if(mode==='visitor'){
   for(const actor of [a,o])run('shift.close',{countedCents:10000},actor);
   run('show.close',{showId:show});
   assert.equal(run('context.set',{mode:'visiting'}).result.mode,'visiting');
  }
  const id=add(5200,{name:'Pikachu',cardNumber:'173/165',buyCostCents:3200});
  const found=inventory(s,who,new URLSearchParams('q=Pikachu'));
  assert.equal(found.length,1);assert.equal(found[0].id,id);
  if(who===a)assert.equal(found[0].buy_cost_cents,undefined);
  const pack={name:'Aurora',setName:'North',format:'ETB',seal:'intact',qty:1,units:9,compCents:8000};
  const trade=quote(id,{incoming:mode==='visitor'?[pack]:[{...raw,compCents:8000}]},who).result;
  assert.equal(trade.decision,'TAKE');
  assert.equal(history(s,who)[0].id,trade.id);
  assert.equal(history(s,a)[0].projected_profit_cents,undefined);
  assert.equal(s.stockOf(id),1);
  const productId=run('sealed.buy',{...pack,qty:2,buyCostCents:4000,stickerPriceCents:6000}).result.productId;
  const sale={commandId:'rehearsal-'+mode,paymentMethod:'cash',lines:[{productId,qty:1}]};
  const {saleId}=run('sale.create',sale,who).result;
  assert.ok(run('sale.create',sale,who).replayed);
  assert.equal(s.stockOf(productId),1);
  const reverse={saleId,lineId:s.get('select id from sale_lines where sale_id=?',saleId).id,unit:1,reason:'Wrong ETB',account:'cash'};
  assert.throws(()=>run('sale.return',reverse,a));
  assert.equal(run('sale.return',reverse,o).result.refund,6000);
  assert.throws(()=>run('sale.return',reverse,o));
  assert.equal(s.stockOf(productId),2);
  assert.equal(s.get('select count(*) n from sales').n,1);
  assert.equal(pnl(s,show).net,-200);
  if(mode==='visitor'){
   const visits=readView({shop:s},o,'ledger',new URLSearchParams('mode=visiting'));
   assert.equal(visits.net,0);
   assert.equal(s.get("select count(*) n from activity where mode='visiting' and show_id is null").n>=4,true);
  }
  assert.ok(s.verifyAudit().ok);
 }finally{s.close()}
});
