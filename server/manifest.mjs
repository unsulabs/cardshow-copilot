import {newId,fail} from './errors.mjs';
import {current,insert,label} from './cards.mjs';
import {restrict} from './access.mjs';

const active=s=>s.get("SELECT * FROM travel WHERE status!='returned'");
export function atTable(s,id){
 const m=active(s);
 if(!m)return s.stockOf(id);
 if(m.status!=='arrived')return 0;
 const line=s.get('SELECT home FROM travel_lines WHERE trip=? AND product_id=?',m.id,id);
 return line?Math.max(0,s.stockOf(id)-line.home):0;
}
export function requireTable(s,id,n){
 if(active(s)&&atTable(s,id)<n)throw fail.conflict('Not enough units at this table');
}
export function manifest(s){
 const m=active(s);
 if(!m)return null;
 const lines=s.all('SELECT l.*,p.name FROM travel_lines l JOIN products p ON p.id=l.product_id WHERE trip=?',m.id);
 return {...m,lines:lines.map(x=>({...x,expected:s.stockOf(x.product_id)-x.home}))};
}
export function pack(s,a,c){
 if(active(s)||!Array.isArray(c.lines)||!c.lines.length||c.lines.length>5000)throw fail.conflict('Select inventory or reconcile the previous trip');
 const id=newId('trip');
 insert(s,'travel',{id,status:'packed',destination:label(c.destination),show_id:current(s)?.id??null});
 for(const x of c.lines){
   const p=x.productId,n=x.qty;
   restrict(s,p,true);
   const stock=s.stockOf(p);
   if(!Number.isSafeInteger(n)||n<1||n>stock||s.get('SELECT 1 FROM pending_cost WHERE product_id=?',p))throw fail.bad('Check quantities and costs');
   insert(s,'travel_lines',{trip:id,product_id:p,qty:n,home:stock-n});
 }
 return {result:{manifestId:id},summary:'Packed for '+c.destination};
}
export function arrive(s,a,c){
 const m=active(s);
 if(!m||m.id!==c.manifestId||m.status!=='packed')throw fail.conflict('Review packing list');
 s.run("UPDATE travel SET status='arrived',show_id=? WHERE id=?",current(s)?.id??null,m.id);
 return {result:{manifestId:m.id},summary:'Arrived at '+m.destination};
}
export function reconcile(s,a,c){
 const m=manifest(s);
 if(!m||m.id!==c.manifestId||m.status!=='arrived'||c.counts?.length!==m.lines.length)throw fail.conflict('Check the current trip');
 let difference=0;
 for(const line of m.lines){
   const id=line.product_id,x=c.counts.find(r=>r.productId===id);
   if(!x||!Number.isSafeInteger(x.qty)||x.qty<0||x.qty>10000)throw fail.bad('Count each line');
   const delta=x.qty-line.expected;
   const p=s.get('SELECT cost_cents FROM products WHERE id=?',id);
   if(delta){
     if(delta<0?!['damaged','missing'].includes(x.reason):x.reason!=='found')throw fail.bad('Explain each difference');
     if(s.get('SELECT id FROM cards WHERE product_id=?',id)){
       if(delta>0)throw fail.conflict('Intake found cards individually');
       s.run("UPDATE cards SET status='damaged' WHERE product_id=?",id);
     }
     insert(s,'stock_moves',{id:newId('mv'),at:s.nowIso(),product_id:id,kind:'count',ref_id:m.id,qty:delta,unit_cost_cents:p.cost_cents,by_id:a.id});
   }
   s.run('UPDATE travel_lines SET returned=?,reason=?,loss=? WHERE trip=? AND product_id=?',
     x.qty,delta?x.reason:null,Math.max(0,-delta)*p.cost_cents,m.id,id);
   difference+=delta;
 }
 s.run("UPDATE travel SET status='returned' WHERE id=?",m.id);
 return {result:{difference},summary:'Returned from '+m.destination+' · net difference '+difference};
}
