import { current, amount, label, insert, inventory } from './cards.mjs';
import { newId,fail } from './errors.mjs';
import { expectedCash } from './commands.mjs';

export const shows=s=>s.all('SELECT id,name,venue,status,local_date,table_fee_cents FROM shows ORDER BY rowid DESC');
export function pnl(s,id) {
  const show=s.get('SELECT * FROM shows WHERE id=?',id||shows(s)[0]?.id||'');
  if(!show) return null;
  if(show.snapshot)return JSON.parse(show.snapshot);
  const rows=sql=>s.all(sql,show.id);
  const total=sql=>rows(sql)[0].v||0;
  const drawers=rows('SELECT * FROM shifts WHERE show_id=?');
  const sales=rows('SELECT s.* FROM sales s LEFT JOIN sale_voids v ON v.sale_id=s.id WHERE v.id IS NULL AND s.show_id=?');
  const lines=rows('SELECT l.*,c.grading,c.market_comp_cents,s.discount_pct FROM sale_lines l JOIN sales s ON s.id=l.sale_id LEFT JOIN cards c ON c.id=l.product_id LEFT JOIN sale_voids v ON v.sale_id=s.id WHERE v.id IS NULL AND s.show_id=?');
  const trades=rows("SELECT * FROM trades WHERE show_id=? AND status='completed'");
  const sum=(arr,fn)=>arr.reduce((v,x)=>v+fn(x),0);
  const returns=rows('SELECT * FROM returns_log WHERE show_id=?');
  const revenue=sum(sales,x=>x.total_cents)-sum(returns,x=>x.value);
  const payments=rows('SELECT t.* FROM tenders t JOIN sales s ON s.id=t.sale_id LEFT JOIN sale_voids v ON v.sale_id=s.id WHERE s.show_id=? AND v.id IS NULL');
  const paymentFees=sum(payments,x=>x.fee);
  const cogs=sum(lines,x=>Math.round(x.qty_base*x.unit_cost_cents))-sum(returns,x=>x.cost);
  const cashExpenses=total('SELECT sum(e.amount_cents) v FROM expenses e JOIN shifts d ON d.id=e.shift_id WHERE d.show_id=?');
  const expenses=total('SELECT sum(e.amount_cents) v FROM expenses e LEFT JOIN shifts d ON d.id=e.shift_id LEFT JOIN show_expenses x ON x.expense_id=e.id WHERE coalesce(x.show_id,d.show_id)=?');
  const supplierCash=total('SELECT sum(e.amount_cents) v FROM supplier_payments e JOIN shifts d ON d.id=e.shift_id WHERE d.show_id=?');
  const collectedCash=total('SELECT sum(e.amount_cents) v FROM customer_payments e JOIN shifts d ON d.id=e.shift_id WHERE d.show_id=?');
  const losses=total('SELECT sum(w.cost_cents) v FROM waste w JOIN shifts d ON d.id=w.shift_id WHERE d.show_id=?')+total('SELECT sum(l.loss) v FROM travel_lines l JOIN travel t ON t.id=l.trip WHERE t.show_id=?');
  const expected=sum(drawers,x=>expectedCash(s,x.id));
  const counted=drawers.length&&drawers.every(d=>d.counted_cents!==null)?sum(drawers,d=>d.counted_cents):null;
  const difference=counted===null?null:counted-expected;
  const leaks=[
    ...lines.filter(x=>x.grading==='graded'&&x.line_total_cents*(100-x.discount_pct)/100<x.market_comp_cents).map(x=>x.name+' · below market'),
    ...inventory(s,{role:'owner'}).filter(c=>c.availability!=='personal'&&c.status==='in_stock'&&c.storage_kind==='binder'&&c.days>60).map(c=>c.name+' · '+c.days+' days in binder'),
    ...trades.filter(t=>(t.incoming_credit_cents+t.incoming_cash_cents-t.outgoing_cash_cents-t.outgoing_cost_cents)*100<t.target_pct*t.outgoing_cost_cents).map(t=>t.number+' · below target')
  ];
  return {show,paymentFees,cashExpenses,supplierCash,collectedCash,saleCount:sales.length-trades.length,tradeCount:trades.length,opening:sum(drawers,x=>x.opening_float_cents),cashSales:sum(sales.filter(x=>x.payment_kind==='cash'),x=>x.total_cents)+sum(payments,x=>x.cash),
    cashBuys:total('SELECT sum(amount) v FROM show_buys WHERE show_id=?'),
    cashTradeIn:sum(trades,t=>t.incoming_cash_cents),cashTradeOut:sum(trades,t=>t.outgoing_cash_cents),
    inventoryAdded:total("SELECT sum(buy_cost_cents) v FROM cards WHERE product_id NOT IN (SELECT product_id FROM personal_stock) AND acquired_via IN ('buy','trade') AND show_id=?"),
    expected,counted,difference,revenue,cogs,expenses,losses,fee:show.table_fee_cents,
    net:revenue-cogs-expenses-paymentFees-losses-show.table_fee_cents+(difference??0),leaks};
}
export function openShow(s,a,c) {
  if(current(s)||s.get("SELECT id FROM shifts WHERE status!='closed'")) throw fail.conflict('Close existing shifts and show first');
  const id=newId('show');
  insert(s,'shows',{id,name:label(c.name),venue:c.venue||'',local_date:s.today(),table_fee_cents:amount(c.tableFeeCents??0),status:'open',opened_at:s.nowIso()});
  s.run("UPDATE travel SET show_id=? WHERE show_id IS NULL AND status!='returned'",id);
  return {result:{showId:id},summary:'Opened '+c.name};
}
export function closeShow(s,a,c) {
  if(s.get("SELECT 1 FROM mobile_grants WHERE status!='closed'"))throw fail.conflict('Reconcile the phone first');
  if(s.get("SELECT 1 FROM checkout_intents WHERE state='open'"))throw fail.conflict('Resolve checkout first');
  if(s.get("SELECT 1 FROM approvals WHERE status='pending'"))throw fail.conflict('Resolve approvals first');
  const show=current(s);
  if(s.get("SELECT id FROM travel WHERE status!='returned' AND show_id=?",show?.id??null))throw fail.conflict('Reconcile the packing list first');
  if(!show||show.id!==c.showId)throw fail.conflict('Select the open show');
  if(s.get("SELECT id FROM shifts WHERE show_id=? AND status!='closed'",show.id))throw fail.conflict('Close and confirm each shift first');
  if(s.get("SELECT id FROM trades WHERE show_id=? AND status='pending_owner'",show.id))throw fail.conflict('Review pending trades first');
  s.run("UPDATE shows SET status='closed',closed_at=? WHERE id=?",s.nowIso(),show.id);
  const result=pnl(s,show.id);
  s.run('UPDATE shows SET snapshot=? WHERE id=?',JSON.stringify(result),show.id);
  return {result,summary:'Closed '+show.name+' · net '+s.money(result.net)};
}
