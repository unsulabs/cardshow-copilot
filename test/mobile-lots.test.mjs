import test from 'node:test';
import assert from 'node:assert/strict';
import {booth,raw} from './booth.mjs';
import {inventory} from '../server/cards.mjs';
const card={...raw,qty:1,stickerPriceCents:6500,weight:1};
test('GL-06 manual allocation must include shipping',()=>{
 const {s,run}=booth();
 const c={items:[{...card,unitCostCents:1100}],account:'cash',totalCents:1000,shippingCents:100,manual:true};
 assert.throws(()=>run('lot.buy',{...c,shippingCents:99}));
 assert.equal(run('lot.buy',c).result.total,1100);s.close();
});
const pack={format:'Booster pack',seal:'intact',qty:2,name:'Foil',setName:'Aurora',stickerPriceCents:4000,weight:1};
test('GL-06 mixed purchase splits cents, settles once and rolls back an invalid last item',()=>{
 const {s,o,a,run}=booth();
 const c={items:[card,pack],account:'due',totalCents:9900,shippingCents:100};
 assert.throws(()=>run('lot.buy',c,a));
 assert.throws(()=>run('lot.buy',{...c,items:[card,{...pack,seal:'bad'}]}));
 assert.equal(inventory(s,o).length,0);
 const {lotId}=run('lot.buy',c).result;
 const rows=()=>s.all('SELECT unit_cost_cents,qty FROM stock_moves WHERE ref_id=? ORDER BY rowid',lotId);
 assert.deepEqual(rows().flatMap(x=>Array(x.qty).fill(x.unit_cost_cents)),[3334,3333,3333]);
 const before=rows();
 run('lot.pay',{lotId,account:'bank'});
 assert.throws(()=>run('lot.pay',{lotId,account:'bank'}));
 assert.deepEqual(rows(),before);
 assert.equal(s.get("SELECT sum(amount) amount FROM activity WHERE ref=? AND account='bank'",lotId).amount,-10000);
 s.close();
});
test('GL-06 unknown cost differs from zero, owner resolves before checkout',()=>{
 const {s,o,run}=booth();
 const {lotId}=run('lot.buy',{items:[card],totalCents:null,account:'due'}).result;
 const item=()=>inventory(s,o)[0];
 assert.equal(item().marginPct,null);
 const sale={lines:[{productId:item().id,qty:1}],paymentMethod:'cash'};
 assert.throws(()=>run('sale.create',sale));
 run('lot.resolve',{lotId,totalCents:0});
 assert.equal(item().marginPct,100);run('sale.create',sale);
 s.close();
});
