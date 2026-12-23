import test from 'node:test';
import assert from 'node:assert/strict';
import {collector} from '../server/collector.mjs';
function solo(file=':memory:'){
 const s=collector(file,{name:'Blue Sky',owner:'Ash'});
 const o={...s.staffList()[0],channel:'ui'};
 const run=(op,c={})=>s.execute(o,{type:'binder.change',op,...c}).result;
 return {s,o,run};
}
test('GL-41 private solo onboarding',()=>{
 const {s}=solo();
 assert.equal(s.staffList().length,1);assert(s.pinSetupState().needed);
 for(const table of ['shows','products','sales'])assert.equal(s.all('SELECT * FROM '+table).length,0);
 s.close();
});
import {binderView} from '../server/binder.mjs';
import {watch} from '../server/watch.mjs';
test('GL-42 switching navigation preserves records',()=>{
 const {s,o,run}=solo();
 const id=s.execute(o,{type:'card.intake',name:'Nova',grading:'raw',condition:'NM',setName:'Sky',buyCostCents:10,stickerPriceCents:100}).result.cardId;
 for(const mode of ['business','personal']){
  run('mode',{mode});const view=binderView(s,o);assert.equal(view.mode,mode);assert.equal(view.cards[0].id,id);
 }
 assert.throws(()=>binderView(s,{role:'cashier'}));s.close();
});
const sample={name:'Luna',setName:'Orbit',cardNumber:'12'};
test('GL-43 personal from first save',()=>{
 const {s,o,run}=solo();const {id}=run('add',sample);
 assert.equal(binderView(s,o).cards[0].availability,'personal');assert.equal(s.stockOf(id),1);
 assert.throws(()=>s.execute({...o,role:'cashier'},{type:'binder.change',op:'add',...sample}));s.close();
});
test('GL-44 Independent binders',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;for(const name of ['Sky','Land','Sea'])run('folder',{name});assert.equal(view().folders.length,3);assert.throws(()=>run('folder',{name:'sea'}));s.close()});
test('GL-45 Physical slots and history',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;const id=add(),folder=run('folder',{name:'One'}).id;for(let slot of [1,2])run('move',{id,folder,page:3,slot});assert.equal(view().cards[0].moves.length,2);const other=add();assert.throws(()=>run('move',{id:other,folder,page:3,slot:2}));s.close()});
test('GL-46 Collections without duplicate stock',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;const id=add();run('tags',{id,tags:'Cats, Blue, Cats'});assert.deepEqual(view().cards[0].tags,['Cats','Blue']);assert.equal(s.stockOf(id),1);s.close()});
test('GL-47 Favorite guard',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;const id=add();run('favorite',{id,on:true});assert.throws(()=>s.execute(o,{type:'stock.access',state:'available',productId:id,reason:'Sell'}));run('favorite',{id,on:false});assert.equal(view().cards[0].availability,'personal');s.close()});
test('GL-48 Copies keep distinct costs',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;add({cost:300});add({cost:400});add({variant:'holo'});assert.deepEqual(view().cards.map(x=>x.copies),[1,2,2]);assert.deepEqual(view().cards.slice(1).map(x=>x.cost),[400,300]);s.close()});
test('GL-49 Unique set checklist',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;add();add();run('set',{set:'Orbit',numbers:'12,13,14'});assert.deepEqual(view().goals[0].missing,['13','14']);s.close()});
test('GL-50 Master variants',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;add();run('set',{set:'Orbit',numbers:'12:normal,12:holo,12:reverse_holo'});add({variant:'holo'});assert.deepEqual(view().goals[0].missing,['12:reverse_holo']);s.close()});
test('GL-51 Unknown values remain distinct from zero',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;add();add({cost:0});assert.equal(view().cards[1].cost,null);assert.equal(view().cards[0].cost,0);assert.equal(view().cards[0].value,null);assert.equal(s.all('SELECT * FROM sales').length,0);s.close()});
test('GL-52 CSV atomic replay and conflicts',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;const csv='id,name,set,market\n1,"Blue, Star",Sky,12.50\n2,Moon,Sky,';assert.equal(run('import',{csv}).added,2);assert.equal(run('import',{csv}).skipped,2);assert.throws(()=>run('import',{csv:csv.replace('1,','3,').replace('Moon','Sun')}));assert.equal(view().cards.length,2);assert.equal(view().cards[1].value,1250);s.close()});
test('GL-53 Search independent catalog',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;const csv='id,name,set,number\nx,Luna,Orbit,12';run('catalog',{csv});run('catalog',{csv});assert.equal(view().catalog[0].name,'Luna');assert.equal(view().catalog.length,1);assert.equal(view().cards.length,0);s.close()});
test('GL-55 Dated source by variant and currency',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;const id=add({cost:400}),price=(value,date='2025-01-01')=>run('price',{id,value,date,source:'Manual',currency:'USD',variant:'normal'});price(600);assert.equal(view().cards[0].reference.source,'Manual');assert.throws(()=>price(800,'2099-01-01'));assert.throws(()=>run('price',{id,currency:'EUR',date:'2025-01-01',variant:'normal',source:'Manual',value:500}));s.close()});
test('GL-56 Retain earlier values',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;const id=add({cost:400}),price=(value,date='2025-01-01')=>run('price',{id,value,date,source:'Manual',currency:'USD',variant:'normal'});price(600);price(900,'2025-01-03');assert.deepEqual(view().prices.map(x=>x.value),[600,900]);assert.throws(()=>price(100));s.close()});
test('GL-57 Portfolio by physical unit',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;add({value:100});add({value:200});const id=s.execute(o,{type:'sealed.buy',name:'Aurora',setName:'North',sku:'N-1',format:'ETB',seal:'intact',units:9,qty:3,storageSlot:'Box 3',buyCostCents:4000,stickerPriceCents:6000}).result.productId;run('sealedPrice',{id,value:5000,source:'Local'});assert.equal(view().portfolio.value,15300);assert.equal(view().portfolio.units,5);s.close()});
test('GL-58 Historical reference changes',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;const id=add({cost:400}),price=(value,date='2025-01-01')=>run('price',{id,value,date,source:'Manual',currency:'USD',variant:'normal'});price(600);price(850,'2025-01-02');assert.deepEqual(view().portfolio.trend.map(x=>x.total),[600,850]);s.close()});
test('GL-59 Realized versus unrealized',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;add({cost:600,value:800});assert.equal(view().portfolio.latent,200);assert.equal(view().portfolio.net,0);s.close()});
test('GL-60 Missing price coverage',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;add();add({value:0});add({value:200});assert.equal(view().portfolio.covered,2);assert.equal(view().portfolio.units,3);assert.equal(view().portfolio.value,200);s.close()});
test('GL-61 Persist personal strategy',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;run('preferences',{strategy:'trade',focus:'Orbit'});assert.equal(JSON.parse(s.meta('binder_v1')).prefs.focus,'Orbit');assert.equal(view().prefs.strategy,'trade');s.close()});
test('GL-62 Goal progress by set',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;run('set',{set:'Orbit',numbers:'12,13'});assert.equal(view().goals[0].percent,0);add();add();assert.equal(view().goals[0].percent,50);s.close()});
test('GL-63 Monthly purchase budget',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;run('budget',{limit:5000});s.execute(o,{type:'sealed.buy',name:'Aurora',setName:'North',sku:'N-1',format:'ETB',seal:'intact',units:9,qty:3,storageSlot:'Box 3',buyCostCents:4000,stickerPriceCents:6000}).result.productId;assert.equal(view().remaining,-7000);s.close()});
test('GL-64 Personal copies count toward wishlist',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;add();s.execute(o,{type:'watch.add',...sample,grading:'raw',condition:'NM',quantity:2,maxCents:500,floorCents:0,days:7});assert.equal(watch(s).items[0].owned,1);s.close()});
test('GL-65 Buying advice uses goals and budget',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;run('set',{set:'Orbit',numbers:'12,13'});const q={set:'Orbit',number:'13',ask:500,market:600};assert.equal(run('advise',q).decision,'PRIORITIZE');run('budget',{limit:300});assert.equal(run('advise',q).reason,'Over budget');s.close()});
test('GL-66 Personal trade recommendation',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;const id=add({value:1000});const q={id,set:'Stars',number:'1',market:1000,cash:0};assert.equal(run('swap',q).decision,'TAKE');run('preferences',{strategy:'sell'});assert.equal(run('swap',q).decision,'COUNTER');assert.equal(s.stockOf(id),1);run('favorite',{id,on:true});assert.throws(()=>run('swap',q));s.close()});
test('GL-67 Only suggest spare copies',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;const id=add();add();run('favorite',{id,on:true});assert.equal(view().spares.length,1);assert.notEqual(view().spares[0].id,id);s.close()});
test('GL-68 Automatic in-app alerts without purchases',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;add();run('alerts',{enabled:true});assert(view().alerts.length);assert.equal(s.all('SELECT * FROM sales').length,0);run('alerts',{enabled:false});assert.deepEqual(view().alerts,[]);s.close()});
import {AGENT_ROUTES,readView} from '../server/http.mjs';
test('GL-69 OpenShell owner reads and proposes, helper cannot read or approve',()=>{
 const {s,o,run}=solo(),id=run('add',sample).id;
 const agent={...o,channel:'agent'};
 assert.equal(AGENT_ROUTES.cashier.reads.binder,undefined);
 assert.equal(readView({shop:s},agent,'binder',new URLSearchParams()).cards[0].id,id);
 const r=s.execute(agent,{type:'binder.change',op:'tags',tags:'Moon',id});
 assert(r.approvalId||s.all('SELECT * FROM approvals').length);
 assert.equal(binderView(s,o).cards[0].tags,undefined);
 assert.throws(()=>s.execute(agent,{type:'binder.change',op:'mode',mode:'business'}));s.close();
});
import {Shop} from '../server/shop.mjs';
import {tmpdir} from 'node:os';
import {mkdtempSync} from 'node:fs';
test('GL-70 agent sees goal and budget after reopen',()=>{
 const dir=mkdtempSync(tmpdir()+'/juniper-'),file=dir+'/binder.db';
 const {s,o,run}=solo(file);run('preferences',{strategy:'collect',focus:'Orbit'});
 run('budget',{limit:9000});run('set',{set:'Orbit',numbers:'2,3'});s.close();
 const shop=Shop.open(file);
 const state=readView({shop},{...o,channel:'agent'},'binder',new URLSearchParams());
 assert.equal(state.prefs.focus,'Orbit');assert.equal(state.goals[0].missing.length,2);assert.equal(state.remaining,9000);shop.close();
});
test('GL-76 Transfer retains basis and stock',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;const id=add({cost:600});run('list',{id,price:1000});assert.equal(view().cards[0].buy_cost_cents,600);assert.equal(s.stockOf(id),1);assert.equal(s.all('SELECT * FROM sales').length,0);const gift=add();assert.throws(()=>run('list',{id:gift,price:500}));run('list',{id:gift,cost:0,price:500});assert.equal(view().cards[0].availability,'available');s.close()});
test('GL-78 Optional helper with browser activation',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;assert.throws(()=>run('helper',{name:'River'}));run('mode',{mode:'business'});const id=run('helper',{name:'River'}).id;assert.equal(s.team().find(x=>x.id===id).pinSet,false);assert.equal(s.profile.staff.length,2);assert.throws(()=>run('helper',{name:'River'}));s.close()});
test('GL-79 Two everyday selling days',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;run('mode',{mode:'business'});for(const date of ['2026-02-02','2026-02-03']){s.clock=()=>new Date(date+'T15:00:00Z');const id=add({cost:400});run('list',{id,price:1000});s.execute(o,{type:'sale.create',paymentMethod:'cash',lines:[{productId:id,qty:1}]});assert.equal(view().portfolio.net,600)}assert.equal(s.all('SELECT * FROM shows').length,0);assert.equal(s.get('SELECT count(distinct local_date) n FROM sales').n,2);s.close()});
test('GL-80 Private and sale valuations',()=>{const {s,o,run}=solo();const view=()=>binderView(s,o);const add=(v={})=>run('add',{...sample,...v}).id;add({value:300});const id=add({value:600,cost:200});run('list',{id,price:700});const p=view().portfolio;assert.equal(p.business,600);assert.equal(p.personal,300);assert.equal(p.net,0);s.close()});
