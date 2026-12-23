import {fail} from './errors.mjs';

export function availability(s,id){
 if(s.get("SELECT 1 FROM mobile_stock m JOIN mobile_grants g ON g.id=m.grant_id WHERE product_id=? AND status!='closed'",id))return 'phone';
 const row=s.get('SELECT state,expires FROM stock_access WHERE product_id=?',id);
 return !row||(row.state==='reserved'&&row.expires<=s.nowIso())?'available':row.state;
}
export function restrict(s,id,trade=false,offer=''){
 if(s.get(`SELECT 1 FROM quote_holds h JOIN trades t ON t.id=h.trade_id WHERE h.product_id=? AND h.trade_id!=?
   AND t.status IN ('quoted','pending_owner','approved') AND h.until>? AND NOT EXISTS (SELECT 1 FROM quote_control WHERE prior=h.trade_id)`,id,offer,s.nowIso()))
   throw fail.conflict('Reserved for another offer');
 const state=availability(s,id);
 if(state!=='available'&&!(trade&&state==='trade'))throw fail.conflict('Item unavailable');
}
export function setAccess(s,a,c){
 const id=c.productId,reason=c.reason?.trim(),location=c.location?.trim();
 if(!['available','personal','trade','reserved','transit'].includes(c.state)||!reason||reason.length>180||location?.length>140)
   throw fail.bad('Choose availability and give a short reason');
 const item=s.get('SELECT p.name,p.cost_cents,u.kind FROM catalog_units u JOIN products p ON p.id=u.product_id WHERE product_id=?',id);
 if(!item||s.stockOf(id)<1||s.get('SELECT 1 FROM pending_cost WHERE product_id=?',id))throw fail.conflict('Review stock and cost first');
 if(c.state!=='personal'&&s.meta('favorite_'+id)==='1')throw fail.conflict('Remove favorite protection first');
 const prior=availability(s,id);
 if(prior==='personal'&&c.state==='available'&&JSON.parse(s.meta('binder_v1')||'{}').items?.[id]?.cost===null&&!s.meta('basis_'+id))throw fail.conflict('Confirm purchase cost in My Binder');
 if(prior==='phone')throw fail.conflict('Reconcile the phone first');
 if(prior==='personal'&&!['available','personal'].includes(c.state))throw fail.conflict('Transfer to business inventory first');
 let until=null;
 if(c.state==='reserved'){
   if(!Number.isInteger(c.minutes)||c.minutes<1||c.minutes>10080)throw fail.bad('Reserve for 1 to 10080 minutes');
   until=new Date(+s.clock()+c.minutes*60000).toISOString();
 }
 s.run('INSERT INTO stock_access VALUES(?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET state=excluded.state,expires=excluded.expires,reason=excluded.reason',id,c.state,until,reason);
 if(location){
   if(item.kind==='sealed')s.run('UPDATE sealed_lots SET storage_slot=? WHERE product_id=?',location,id);
   else s.run('UPDATE cards SET storage_slot=? WHERE product_id=?',location,id);
 }
 return {result:{prior,state:c.state,until},summary:item.name+' · '+prior+' → '+c.state+' · '+s.money(item.cost_cents)+' per unit · '+reason};
}
