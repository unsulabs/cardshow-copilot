import {newId,fail} from './errors.mjs';
import {current,shift,label,insert} from './cards.mjs';
import {record} from './activity.mjs';
import {restrict} from './access.mjs';

export function returnOptions(s){
 return s.all(`SELECT id,number,total_cents,trade_id FROM sales WHERE id NOT IN (SELECT sale_id FROM sale_voids)
   AND payment_kind!='store_credit' ORDER BY rowid DESC LIMIT 200`)
 .map(sale=>({...sale,lines:s.all('SELECT id,name,qty_base FROM sale_lines WHERE sale_id=?',sale.id),
   returns:s.all('SELECT line_id,unit,refund FROM returns_log WHERE sale_id=?',sale.id)}));
}
export function refund(s,a,c){
 const sale=s.get('SELECT * FROM sales WHERE id=?',c.saleId??'');
 if(!s.profile.trade||!sale||sale.payment_kind==='store_credit'||s.get('SELECT id FROM sale_voids WHERE sale_id=?',sale.id))throw fail.conflict('Review the original receipt');
 const reason=label(c.reason),id=newId('return'),show=current(s),drawer=show&&shift(s,a);
 const account=c.account==='bank'?'bank':c.account==='cash'?(show?'drawer':'cash'):null;
 if(!account||account==='drawer'&&drawer?.show_id!==show.id)throw fail.conflict('Select a payment account and check your shift');
 const trade=Boolean(sale.trade_id),unit=trade?0:c.unit,lineId=trade?'all':c.lineId;
 if(!Number.isSafeInteger(unit)||!lineId||s.get('SELECT id FROM returns_log WHERE sale_id=? AND line_id=? AND unit=?',sale.id,lineId,unit))throw fail.conflict('Check the original unit. It may already be returned.');
 const move=(product_id,qty,cost)=>{
   insert(s,'stock_moves',{id:newId('mv'),product_id,qty,unit_cost_cents:cost,at:s.nowIso(),kind:'void',ref_id:id,by_id:a.id});
   s.run('UPDATE cards SET status=? WHERE product_id=?',qty>0?'in_stock':'traded_out',product_id);
 };
 const lines=s.all('SELECT * FROM sale_lines WHERE sale_id=? ORDER BY rowid',sale.id);
 let value=0,cost=0,offset=0,found=false;
 if(trade){
   const incoming=s.all("SELECT coalesce(l.card_id,p.product_id) product,l.cost_cents FROM trade_lines l LEFT JOIN trade_products p ON l.id=p.line_id WHERE l.trade_id=? AND side='in'",sale.trade_id);
   for(const x of incoming){
     restrict(s,x.product);
     if(s.stockOf(x.product)!==1||s.get("SELECT 1 FROM stock_moves WHERE product_id=? AND qty<0",x.product))throw fail.conflict('Received item already moved. Reconcile manually.');
     move(x.product,-1,x.cost_cents);
   }
 }
 for(const l of lines){
   if(!trade&&l.id!==lineId){offset+=l.line_total_cents;continue}
   if(!trade&&(unit<1||unit>l.qty_base||!Number.isInteger(l.qty_base)))throw fail.bad('Select the returned unit');
   const n=trade?l.qty_base:1;
   const amountAt=k=>sale.subtotal_cents?Math.round((offset+l.line_total_cents*k/l.qty_base)*sale.total_cents/sale.subtotal_cents):0;
   value+=trade?l.line_total_cents:amountAt(unit)-amountAt(unit-1);
   cost+=n*l.unit_cost_cents;found=true;
   move(l.product_id,n,l.unit_cost_cents);
 }
 if(!found)throw fail.bad('Select a receipt line');
 const money=trade?sale.total_cents-sale.trade_credit_in_cents:value;
 insert(s,'returns_log',{id,sale_id:sale.id,line_id:lineId,unit,reason,refund:money,value,cost,show_id:show?.id??null,
   shift_id:account==='drawer'?drawer.id:null,local_date:s.today(),account});
 record(s,a,'return',id,account,-money);
 return {result:{id,refund:money},summary:'Correction for '+sale.number+' · '+s.money(money)+' · '+reason};
}
