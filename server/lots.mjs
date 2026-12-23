import {amount,insert,intake,label} from './cards.mjs';
import {quantity,receiveSealed} from './sealed.mjs';
import {record} from './activity.mjs';
import {fail,newId} from './errors.mjs';
import {restrict} from './access.mjs';

// Allocate the largest fractional remainders first, with original item order as tie-break.
export function allocate(total,weights){
 const sum=weights.reduce((n,x)=>n+x,0);
 if(!sum)throw fail.bad('At least one weight is required');
 const parts=weights.map((w,i)=>({i,cost:Math.floor(w*total/sum),rem:(w*total)%sum}));
 const left=total-parts.reduce((n,x)=>n+x.cost,0);
 for(const p of [...parts].sort((a,b)=>b.rem-a.rem).slice(0,left))p.cost++;
 return parts.map(p=>p.cost);
}
const getLot=(s,c)=>{
 const row=s.get('SELECT * FROM purchase_lots WHERE id=?',c.lotId??'');
 if(!row)throw fail.bad('Select a lot');
 return row;
};
export function buyLot(s,a,c){
 return receiveLot(s,a,c,false);
}
export function openPackage(s,a,c){
 const id=c.productId;
 if(typeof id!=='string'||!c.commandId)throw fail.bad('Choose a package and action ID');
 restrict(s,id);
 const parent=s.get(`SELECT p.name,p.cost_cents FROM sealed_lots l JOIN products p ON p.id=l.product_id
   WHERE p.id=? AND p.id NOT IN (SELECT product_id FROM pending_cost)`,id);
 const next=s.get('SELECT COUNT(*)+1 n FROM package_openings WHERE parent=?',id).n;
 if(!parent||c.unit!==next||s.stockOf(id)<1)throw fail.conflict('Package unavailable or already opened');
 const result=receiveLot(s,a,{totalCents:parent.cost_cents,source:parent.name,items:c.items,account:'due',manual:c.manual},true);
 const lot=result.result.lotId;
 insert(s,'package_openings',{parent:id,unit:next,child_lot:lot});
 insert(s,'stock_moves',{id:newId('mv'),product_id:id,at:s.nowIso(),qty:-1,kind:'count',ref_id:lot,unit_cost_cents:parent.cost_cents,by_id:a.id});
 record(s,a,'opened',lot,'none',0);
 return {...result,summary:'Opened '+parent.name+' · '+result.result.units+' items'};
}
function receiveLot(s,a,c,opening){
 if(!s.profile.trade||!Array.isArray(c.items)||!c.items.length||c.items.length>100)throw fail.bad('Choose 1–100 items');
 const id=newId('lot'),date=c.date||s.today(),shipping=amount(c.shippingCents??0);
 if(!/^\d{4}-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||date>s.today())throw fail.bad('Check purchase date');
 const unknown=c.totalCents===null;
 if(!['cash','bank','due'].includes(c.account)||unknown&&(c.account!=='due'||shipping||c.manual))throw fail.bad('Use unpaid weighted allocation for unknown cost');
 const total=unknown?null:amount(amount(c.totalCents)+shipping);
 if(c.items.reduce((n,x)=>n+quantity(x.qty),0)>500)throw fail.bad('Limit 500 units per purchase');
 const rows=c.items.flatMap(x=>Array(x.qty).fill(x));
 const weights=rows.map(x=>amount(c.manual?x.unitCostCents:x.weight??1));
 if(weights.some(x=>x>10000000))throw fail.bad('Reduce weight');
 if(c.manual&&weights.reduce((n,x)=>n+x,0)!==total)throw fail.bad('Manual amounts must equal purchase plus shipping');
 const costs=c.manual?weights:allocate(total??0,weights);
 insert(s,'purchase_lots',{id,source:c.source?label(c.source):null,local_date:date,total,shipping,account:opening?'conversion':c.account});
 for(let i=0;i<rows.length;i++){
   const x=rows[i],cost=costs[i];
   if(x.fromDrawer||x.attachmentId)throw fail.bad('Use the lot payment details');
   const data={...x,qty:1,buyCostCents:cost};
   let product;
   if(x.format)product=receiveSealed(s,a,data,id).result.productId;
   else product=intake(s,a,data,opening?'opening':'buy',id).result.cardId;
   insert(s,'lot_members',{lot:id,product_id:product,weight:weights[i],position:i});
 }
 if(c.account!=='due')record(s,a,'lot',id,c.account,-total,date);
 return {result:{lotId:id,total,units:rows.length},summary:'Received '+rows.length+' units · '+(unknown?'Cost pending':s.money(total))};
}
export function payLot(s,a,c){
 const lot=getLot(s,c);
 if(lot.account!=='due'||lot.total===null||!['cash','bank'].includes(c.account))throw fail.conflict('Check the unpaid lot and account');
 s.run('UPDATE purchase_lots SET account=? WHERE id=?',c.account,lot.id);
 record(s,a,'payment',lot.id,c.account,-lot.total);
 return {result:{paid:lot.total},summary:'Paid '+s.money(lot.total)};
}
export function resolveLot(s,a,c){
 const lot=getLot(s,c),total=amount(c.totalCents);
 if(lot.total!==null)throw fail.conflict('Cost already assigned');
 const members=s.all('SELECT * FROM lot_members WHERE lot=? ORDER BY position',lot.id);
 const costs=allocate(total,members.map(x=>x.weight));
 members.forEach(({product_id:id},i)=>{
   if(s.stockOf(id)!==1)throw fail.conflict('Inventory changed');
   s.run('UPDATE products SET cost_cents=? WHERE id=?',costs[i],id);
   s.run('UPDATE cards SET buy_cost_cents=? WHERE product_id=?',costs[i],id);
 });
 s.run('UPDATE purchase_lots SET total=? WHERE id=?',total,lot.id);
 return {result:{total},summary:'Lot cost confirmed · '+s.money(total)};
}
