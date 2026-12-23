import {mkdtempSync,writeFileSync,realpathSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {record} from './activity.mjs';
import {current,shift} from './cards.mjs';
import {fail} from './errors.mjs';

export function closeGuide(s){
 const checks=[['phone','mobile_grants',"status!='closed'"],
  ['checkout','checkout_intents',"state='open'"],['approval','approvals',"status='pending'"],
  ['trade','trades',"status='pending_owner'"],['shift','shifts',"status!='closed'"],
  ['packing list','travel',"status!='returned'"],['show','shows',"status='open'"]];
 const blockers=checks.filter(([,t,w])=>s.get('SELECT 1 FROM '+t+' WHERE '+w)).map(([k])=>k);
 return {blockers,reports:s.all('SELECT day,at,snapshot FROM daily_close ORDER BY day DESC LIMIT 30').map(x=>({...x,snapshot:JSON.parse(x.snapshot)}))};
}
export function closeDay(s){
 const {blockers}=closeGuide(s);
 if(blockers.length)throw fail.conflict('Resolve '+blockers.join(', '));
 if(s.get('SELECT 1 FROM daily_close WHERE day=?',s.today()))throw fail.conflict('Day already closed');
 const result=ledger(s,new URLSearchParams());
 s.run('INSERT INTO daily_close VALUES(?,?,?)',s.today(),s.nowIso(),JSON.stringify(result));
 return {result,summary:'Day close '+s.money(result.net)};
}
export function payFee(s,a){
 const show=current(s),drawer=shift(s,a);
 if(!show||drawer?.show_id!==show.id||!show.table_fee_cents)throw fail.conflict('Open your shift and check the table fee');
 if(s.get("SELECT 1 FROM activity WHERE ref=? AND kind='table'",show.id))throw fail.conflict('Table fee already paid');
 record(s,a,'table',show.id,'drawer',-show.table_fee_cents);
 s.run('INSERT INTO fee_drawers VALUES(?,?)',show.id,drawer.id);
 return {result:{paid:show.table_fee_cents},summary:'Table fee from drawer '+s.money(show.table_fee_cents)};
}
export function destination(prefix){
 const home=process.env.CARDSHOW_HOME;
 if(home!=='/Volumes/CardShow'||realpathSync(home)!==home||statSync(home).dev===statSync('/').dev)throw fail.conflict('Mount CardShow');
 const root=process.env.RUN||join(home,'evidence');
 if(!root.startsWith(home+'/evidence')||realpathSync(root)!==root||statSync(root).dev!==statSync(home).dev)throw fail.conflict('Check external destination');
 return mkdtempSync(join(root,prefix+'-'));
}
export function exportReport(s,a,c){
 const x=ledger(s,new URLSearchParams(c.range)),file=join(destination('report'),'items.csv');
 const cell=v=>typeof v==='number'?String(v):'"'+String(v??'').replace(/^([\s]*[=+@-])/,"'$1").replaceAll('"','""')+'"';
 const columns=['date','mode','show','number','lot','name','qty','priceCents','costCents','discountCents','marginCents'];
 writeFileSync(file,[columns.join(','),...x.details.map(r=>columns.map(k=>cell(r[k])).join(','))].join('\r\n'),{mode:0o600,flag:'wx'});
 return {result:{file},summary:'Private item report exported'};
}
export function ledger(s,q){
 const from=q.get('from')||s.today(),to=q.get('to')||s.today(),mode=q.get('mode')||'all';
 if(!['all','booth','everyday','visiting'].includes(mode)||from>to||[from,to].some(x=>!/^\d{4}-\d\d-\d\d$/.test(x)))throw fail.bad('Check date range and activity');
 const events=s.all('SELECT * FROM activity WHERE local_date BETWEEN ? AND ? ORDER BY rowid DESC',from,to).filter(x=>mode==='all'||x.mode===mode);
 const sum=(list,f)=>list.reduce((n,x)=>n+f(x),0);
 const refs=new Set(events.map(x=>x.ref));
 const selected=row=>mode==='all'||refs.has(row.id)||mode==='booth'&&row.show_id!=null;
 const sales=s.all(`SELECT s.*,coalesce(t.fee,0) payment_fee FROM sales s LEFT JOIN tenders t ON t.sale_id=s.id
   WHERE s.local_date BETWEEN ? AND ? AND NOT EXISTS (SELECT 1 FROM sale_voids v WHERE v.sale_id=s.id)`,from,to).filter(selected);
 const returns=s.all('SELECT * FROM returns_log WHERE local_date BETWEEN ? AND ?',from,to).filter(selected);
 const revenue=sum(sales,x=>x.total_cents)-sum(returns,x=>x.value);
 const cogs=sum(sales,x=>s.get('SELECT sum(round(unit_cost_cents*qty_base)) n FROM sale_lines WHERE sale_id=?',x.id).n)-sum(returns,x=>x.cost);
 const fees=sum(sales,x=>x.payment_fee);
 const scalar=sql=>s.get(sql,from,to).n||0;
 const booth=mode==='booth'||mode==='all';
 const table=booth?scalar('SELECT sum(table_fee_cents) n FROM shows WHERE local_date BETWEEN ? AND ?'):0;
 const difference=booth?scalar("SELECT sum(discrepancy_cents) n FROM shifts WHERE status='closed' AND show_id IS NOT NULL AND local_date BETWEEN ? AND ?"):0;
 const expenses=sum(s.all('SELECT id,amount_cents FROM expenses WHERE local_date BETWEEN ? AND ?',from,to).filter(selected),x=>x.amount_cents);
 const losses=sum(s.all('SELECT id,cost_cents FROM waste WHERE local_date BETWEEN ? AND ?',from,to).filter(selected),x=>x.cost_cents)+
   (booth?scalar('SELECT sum(l.loss) n FROM travel_lines l JOIN travel t ON l.trip=t.id JOIN shows h ON h.id=t.show_id WHERE h.local_date BETWEEN ? AND ?'):0);
 const stock=s.all(`SELECT p.id,p.cost_cents,p.price_cents,sum(m.qty) qty,p.id IN (SELECT product_id FROM pending_cost) pending
 FROM products p JOIN stock_moves m ON p.id=m.product_id WHERE p.id NOT IN (SELECT product_id FROM personal_stock) GROUP BY p.id HAVING sum(m.qty)>0`);
 const account=k=>sum(events.filter(x=>x.account===k),x=>x.amount);
 const due=s.get("SELECT sum(total) n FROM purchase_lots WHERE account='due'").n||0;
 const details=[],byRef=new Map(events.map(e=>[e.ref,e]));
 const sold=new Map();
 for(const sale of sales){
  let left=sale.discount_cents;
  const lines=s.all('SELECT l.*,m.lot FROM sale_lines l LEFT JOIN lot_members m ON m.product_id=l.product_id WHERE sale_id=? ORDER BY l.rowid',sale.id);
  for(const [i,line] of lines.entries()){
   const discountCents=i===lines.length-1?left:Math.min(left,Math.round(sale.discount_cents*line.line_total_cents/(sale.subtotal_cents||1)));
   left-=discountCents;
   const costCents=Math.round(line.qty_base*line.unit_cost_cents);
   sold.set(line.product_id,(sold.get(line.product_id)||0)+line.qty_base);
   details.push({date:sale.local_date,mode:byRef.get(sale.id)?.mode||'legacy',show:sale.show_id,number:sale.number,lot:line.lot,name:line.name,qty:line.qty_base,priceCents:line.line_total_cents,costCents,discountCents,marginCents:line.line_total_cents-discountCents-costCents});
  }
 }
 for(const r of returns){
  const line=s.get('SELECT l.*,m.lot,s.number FROM sale_lines l JOIN sales s ON s.id=l.sale_id LEFT JOIN lot_members m ON m.product_id=l.product_id WHERE l.id=?',r.line_id);
  if(line)details.push({date:r.local_date,mode:byRef.get(r.id)?.mode,show:r.show_id,number:line.number,lot:line.lot,name:line.name,qty:-1,priceCents:-r.value,costCents:-r.cost,discountCents:0,marginCents:r.cost-r.value});
 }
 const reorder=s.all("SELECT p.name,p.id,l.lot,min(m.at) first,sum(m.qty) qty,p.id IN (SELECT product_id FROM pending_cost) pending FROM products p JOIN stock_moves m ON m.product_id=p.id LEFT JOIN lot_members l ON l.product_id=p.id WHERE p.id NOT IN (SELECT product_id FROM personal_stock) GROUP BY p.id ORDER BY first").map(p=>({...p,sold:sold.get(p.id)||0,days:Math.max(0,Math.floor((Date.parse(s.nowIso())-Date.parse(p.first))/86400000))}));
 return {details,reorder,from,to,mode,events,revenue,cogs,fees,expenses,losses,table,difference,net:revenue-cogs-fees-expenses-losses-table+difference,
  cash:account('drawer')+account('cash')+difference,bank:account('bank'),due,units:sum(stock,x=>x.qty),
  pending:sum(stock.filter(x=>x.pending),x=>x.qty),inventory:sum(stock,x=>x.pending?0:Math.round(x.cost_cents*x.qty)),
  potential:sum(stock,x=>x.pending?0:Math.round((x.price_cents-x.cost_cents)*x.qty))};
}
