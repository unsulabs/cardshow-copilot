import test from 'node:test';
import assert from 'node:assert/strict';
import {booth,raw} from './booth.mjs';
import {pnl} from '../server/shows.mjs';
test('GL-15 real closing value and resale potential are separate',()=>{
 const {add,quote,run,s,a}=booth(),id=add(26000,{buyCostCents:17000});
 const offer={incoming:[{...raw,compCents:5154},{...raw,compCents:20925}],incomingCashCents:2000};
 const original=quote(id,offer).result;
 assert.equal(original.delta_cents,-4441);assert.equal(original.suggested_counter_cash_cents,4500);
 const revised=run('trade.quote',{counterOf:original.id}).result;
 assert.equal(revised.projected_profit_cents,9059);assert.equal(revised.resale_potential_cents,6520);
 assert.equal(revised.incoming_cash_cents,6500);
 assert.equal(quote(id,offer,a).result.resale_potential_cents,undefined);
 run('trade.complete',{tradeId:revised.id});assert.equal(pnl(s).net,8859);s.close();
});
test('GL-15 exact 25 percent boundary, one cent over, protection independent of role',()=>{
 const {s,a,add,quote}=booth(),id=add(10000);
 assert.equal(quote(id).result.decision,'COUNTER');
 assert.equal(quote(id,{incoming:[{...raw,compCents:9999}]}).result.decision,'PASS');
 const costly=add(10000,{buyCostCents:9500});
 for(const who of [a,undefined])assert.equal(quote(costly,{incomingCashCents:2500},who).result.decision,'COUNTER');
 s.close();
});
test('GL-15 sealed both ways, owner cash and no duplicate settlement',()=>{
 const {s,run,quote}=booth();
 const pack={name:'Aurora box',format:'ETB',seal:'intact',setName:'North',qty:2,units:9,stickerPriceCents:6000,buyCostCents:4000};
 const id=run('sealed.buy',pack).result.productId;
 const q=quote(id,{incoming:[{...pack,name:'Other box',qty:1,compCents:10000}],outgoingCashCents:1500}).result;
 assert.equal(q.decision,'TAKE');assert.equal(q.projected_profit_cents,2000);
 run('trade.complete',{tradeId:q.id});assert.equal(s.stockOf(id),1);
 assert.equal(s.get("SELECT cost_cents FROM products WHERE name='Other box'").cost_cents,7500);
 assert.throws(()=>run('trade.complete',{tradeId:q.id}));s.close();
});
