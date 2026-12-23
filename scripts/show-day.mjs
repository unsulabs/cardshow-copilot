import {join} from 'node:path';
import assert from 'node:assert/strict';
import {Shop} from '../server/shop.mjs';
import {pnl} from '../server/shows.mjs';
import {intake} from '../server/cards.mjs';

const target=process.argv[2]||'unified';
assert(/^[a-z0-9-]+$/.test(target));
const s=Shop.open(join(process.env.CARDSHOW_HOME,'data/demo',target,'demo/kanto-vault-collectibles.db'));
const owner={...s.staffList().find(x=>x.role==='owner'),channel:'ui'};
const run=(type,body,key)=>s.execute(owner,{type,...body,commandId:'show-day-'+key}).result;
function add(referenceId,cost,price,key,extra={}){
 const body={referenceId,buyCostCents:cost,stickerPriceCents:price,storageKind:'case',storageSlot:'Counter',...extra};
 if(body.fromDrawer)return run('card.intake',body,key).cardId;
 return s.tx(()=>{
   if(s.meta(key))return s.meta(key);
   const id=intake(s,owner,body,'opening').result.cardId;
   s.setMeta(key,id);s.audit(owner,'demo.opening','Opening stock for the show',{id});return id;
 });
}
const sale=(id,paymentMethod,key)=>run('sale.create',{lines:[{productId:id,qty:1}],paymentMethod},key);
sale(add('raw-502556',5200,8500,'charmander',{fromDrawer:true}),'cash','cash-sale');
sale(add('PSA-10-517045',75000,102000,'slab-sale-stock',{certNumber:'DEMO-SOLD-10'}),'card','card-sale');
run('expense.create',{category:'supplies',method:'cash',amountCents:1200,description:'Penny sleeves'},'sleeves');
run('expense.create',{category:'supplies',method:'card',amountCents:800,description:'Team bags'},'bags');
const outgoing=add('raw-513721',4900,5200,'trade-stock');
const t=run('trade.quote',{outgoing:[outgoing],incoming:[{referenceId:'raw-517048',storageKind:'box',storageSlot:'Trade tray'}]},'quote');
assert.equal(t.decision,'TAKE');
run('trade.complete',{tradeId:t.id},'settle');
const p=pnl(s);
assert.equal(p.expected,32100);assert.equal(p.expenses,2000);
assert.equal(p.revenue,143515);assert.equal(p.net,31215);
assert(s.verifyAudit().ok);
console.log(JSON.stringify({...p,show:p.show.name}));
s.close();
