import {createHash} from 'node:crypto';
import {accept} from './pocket.mjs';
import {fail} from './errors.mjs';
import {upload} from './cards.mjs';
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
function previous(s,a,file){
 if(a.role!=='owner'||a.channel!=='ui')throw fail.forbidden('Owner only');
 const saved=s.get('SELECT * FROM mobile_receipts WHERE grant_id=?',file.id);
 if(!saved)return null;
 if(saved.file_hash!==digest(file))throw fail.conflict('Already reconciled with another file. Review receipts.');
 return {...JSON.parse(saved.receipt),replayed:true};
}
export function review(s,a,file){
 const prior=previous(s,a,file);
 if(prior)return prior;
 const x=accept(s,a,file),r=s.get('SELECT * FROM mobile_grants WHERE id=?',x.id),g=JSON.parse(r.grant_json);
 const ids=new Set(),sold=new Set(),expired=s.nowIso()>=r.expires;
 const rows=x.queue.map(q=>{
  if(!/^[0-9a-f-]{36}$/.test(q.id)||ids.has(q.id)||!['cash','buy','photo','quote'].includes(q.kind))throw fail.bad('Invalid queue');
  ids.add(q.id);
  const item=g.items.find(i=>i.id===q.product);
  const row={id:q.id,kind:q.kind,at:q.at,name:item?.name||String(q.name||'Unassigned').slice(0,80),state:'draft'};
  if(q.kind==='cash'&&q.state==='allocated'){
   if(!item||sold.has(item.id)||q.price!==item.price||g.role==='helper'&&q.price>g.cap)throw fail.bad('Invalid allocation');
   sold.add(item.id);
   const current=s.get('SELECT price_cents FROM products WHERE id=?',item.id)?.price_cents;
   Object.assign(row,{price:q.price,current,state:current!==q.price||s.stockOf(item.id)<1?'conflict':'sale'});
  }
  if(q.kind==='buy'){
   if(!Number.isInteger(q.qty)||q.qty<1||q.qty>100||!Number.isSafeInteger(q.total)||q.total<=0)throw fail.bad('Check ETB quantity and total');
   Object.assign(row,{qty:q.qty,total:q.total,state:'ETB purchase'});
  }
  if(q.kind==='photo')row.state='intake photo';
  if(q.kind==='quote')row.credit=q.credit;
  return row;
 });
 return {rows,expired,role:r.role,label:r.label,digest:digest([file,rows,expired])};
}
export function settle(s,a,file,approval){
 const prior=previous(s,a,file);
 if(prior)return prior;
 return s.tx(()=>{
  const view=review(s,a,file);
  if(!approval||view.digest!==approval||view.rows.some(r=>r.state==='conflict'))throw fail.conflict('Check current stock and restore the agreed price before accepting');
  const x=accept(s,a,file);
  s.run("UPDATE mobile_grants SET status='closed',shared='' WHERE id=?",x.id);
  const results=x.queue.map((q,i)=>{
   const row=view.rows[i],commandId='pocket-'+q.id;
   let cmd;
   if(row.state==='sale')cmd={type:'sale.create',paymentMethod:'cash',lines:[{productId:q.product,qty:1}],expectedTotalCents:q.price};
   if(q.kind==='buy')cmd={type:'lot.buy',account:'cash',source:'Pocket '+x.id,totalCents:q.total,items:[{name:row.name,setName:row.name,qty:q.qty,format:'ETB',seal:'intact',units:1,stickerPriceCents:Math.ceil(q.total/q.qty)}]};
   if(cmd){
    const result=s.execute(a,{...cmd,commandId});
    if(result.replayed||result.status!=='done')throw fail.conflict('Duplicate or pending entry');
    return {...row,result:result.result};
   }
   if(q.kind==='photo')return {...row,photoId:upload(s,a,{data:q.data}).id};
   return row;
  });
  const receipt={id:x.id,results};
  s.run('INSERT INTO mobile_receipts VALUES(?,?,?)',x.id,digest(file),JSON.stringify(receipt));
  s.audit(a,'phone.return','Owner reconciled offline activity',{id:x.id,entries:results.map(r=>r.id)});
  return receipt;
 });
}
export function recount(s,a,id,note){
 if(a.role!=='owner'||a.channel!=='ui'||typeof note!=='string'||note.trim().length<8)throw fail.bad('Owner recount and reconciliation note required');
 return s.tx(()=>{
  if(!s.get("SELECT 1 FROM mobile_grants WHERE id=? AND status='revoked'",id))throw fail.conflict('Revoke missing device first');
  s.run("UPDATE mobile_grants SET status='closed' WHERE id=?",id);
  s.audit(a,'phone.recount','Manual reconciliation after revocation',{id,note:note.slice(0,300)});
  return {id};
 });
}
