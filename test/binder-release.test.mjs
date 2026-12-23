import test from 'node:test';
import assert from 'node:assert/strict';
import {collector} from '../server/collector.mjs';
import {binderView} from '../server/binder.mjs';
import {target} from '../scripts/binder-target.mjs';
function fixture(){
 const s=collector(':memory:',{name:'Tidepool',owner:'Owen'});
 const o={...s.staffList()[0],channel:'ui'};
 const run=(op,c={})=>s.execute(o,{type:'binder.change',op,...c}).result;
 const add=(n=1)=>run('add',{name:'Pearl',setName:'Bay',cardNumber:String(n),value:1200,cost:400}).id;
 return {s,o,run,add,view:()=>binderView(s,o)};
}
test('Private provisioning never accepts a regular live directory',()=>{
 for(const path of ['/Volumes/CardShow/data/live','/Volumes/CardShow/data/binder-one/../live','/tmp'])assert.throws(()=>target(path));
});
test('Collector can import, organize and protect one copy',()=>{
 const {s,o,run,view}=fixture();
 run('import',{csv:'id,name,set,number,cost,market\n1,Pearl,Bay,1,4,12'});
 const id=view().cards[0].id;
 const actor={...o,channel:'agent'};
 const proposal=s.execute(actor,{type:'binder.change',op:'folder',name:'Coast'});
 assert.equal(proposal.status,'pending_approval');assert.equal(view().folders.length,0);
 assert.throws(()=>s.decideApproval(actor,proposal.approvalId,'approve'));
 s.decideApproval(o,proposal.approvalId,'approve');
 const folder=view().folders[0].id;
 run('move',{id,folder,page:1,slot:1});run('favorite',{id,on:true});
 assert.equal(view().cards[0].storage_slot,'Coast / 1 / 1');
 assert.throws(()=>run('list',{id,price:1500}));s.close();
});
test('Trader can compare a spare without settling or losing the protected original',()=>{
 const {s,run,add,view}=fixture();const id=add();run('favorite',{id,on:true});const spare=add();
 run('set',{set:'Bay',numbers:'1,2'});run('preferences',{strategy:'trade'});
 const out=run('swap',{id:spare,set:'Bay',number:'2',cash:0,market:1200});
 assert.equal(out.decision,'TAKE');assert.equal(view().cards.length,2);assert.equal(view().spares[0].id,spare);s.close();
});
test('Occasional seller releases only the selected copy and separates realized income',()=>{
 const {s,o,run,add,view}=fixture();add();const id=add(2);run('mode',{mode:'business'});
 run('list',{id,price:1100});const cmd={type:'sale.create',commandId:'receipt-tidepool-001',paymentMethod:'cash',lines:[{productId:id,qty:1}]};
 s.execute(o,cmd);s.execute(o,cmd);assert.equal(view().portfolio.net,700);assert.equal(view().portfolio.personal,1200);assert.equal(view().cards.length,1);s.close();
});
test('Table helper can sell available stock without seeing private holdings',()=>{
 const {s,o,run,add,view}=fixture();const privateId=add(),id=add(2);run('mode',{mode:'business'});run('list',{id,price:1200});
 run('helper',{name:'Sky'});const helper={...s.staffList().find(x=>x.role==='cashier'),channel:'ui'};
 s.execute(o,{type:'show.open',name:'Harbor',tableFeeCents:300});s.execute(helper,{type:'shift.open'});
 const sell=productId=>s.execute(helper,{type:'sale.create',lines:[{productId,qty:1}],paymentMethod:'cash'});
 assert.throws(()=>sell(privateId));sell(id);assert.equal(view().portfolio.personal,1200);assert.throws(()=>binderView(s,helper));s.close();
});
test('Slab import validates grader and prevents duplicate certificates',()=>{
 const {s,run,view}=fixture();
 const csv='id,name,set,grader,grade,certificate\na,Comet,Night,PSA,10,fiction-1';
 run('import',{csv});assert.equal(view().cards[0].grade,'10');
 assert.throws(()=>run('import',{csv:csv.replace('a,Comet','b,Comet')}));
 assert.equal(view().cards.length,1);s.close();
});
