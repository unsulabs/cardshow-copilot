import {context,record} from './activity.mjs';
import {requireTable} from './manifest.mjs';
import {restrict} from './access.mjs';
function sameContext(s,t){
 const active=context(s);
 if(t.show_id)return t.show_id===active.showId;
 return !active.showId && s.get("SELECT mode FROM activity WHERE ref=? AND kind='quote'",t.id)?.mode===active.mode;
}
import {applyReference,requireFresh} from './market.mjs';
import { fail,newId } from './errors.mjs';
import { amount,current,fields,findCard,insert,intake,shift } from './cards.mjs';
import {formats,receiveSealed,quantity} from './sealed.mjs';

function outgoing(s,id,offer=''){
 if(typeof id!=='string')throw fail.bad('Select stock');
 restrict(s,id,true,offer);requireTable(s,id,1);
 const pack=s.get(`SELECT p.id,p.name,p.price_cents sticker_price_cents,p.cost_cents buy_cost_cents,
    l.edition set_name,l.format variant,'sealed' grading
    FROM products p JOIN sealed_lots l ON l.product_id=p.id WHERE p.id=? AND p.active=1`,id);
 if(!pack)return findCard(s,id);
 if(s.stockOf(id)<1||s.get('SELECT 1 FROM pending_cost WHERE product_id=?',id))throw fail.conflict('Package unavailable');
 return pack;
}
function incomingFields(x){
 if(!x.format)return fields(x);
 if(!formats.includes(x.format)||!['intact','damaged'].includes(x.seal)||!x.name?.trim()||!x.setName?.trim()||(x.qty??1)!==1)
   throw fail.bad('Review the package. Use a separate line per unit.');
 quantity(x.units??1);
 return {name:x.name,set_name:x.setName,grading:'sealed',variant:x.format,market_comp_cents:x.compCents};
}
const outgoingLines=(s,id)=>s.all("SELECT l.*,coalesce(p.product_id,l.card_id) product_id FROM trade_lines l LEFT JOIN trade_products p ON l.id=p.line_id WHERE trade_id=? AND side='out' ORDER BY l.rowid",id);

export const rules=s=>s.profile.trade??{tradeCreditPct:75,cashBuyPct:65,targetMarginPct:25,helperCapCents:30000};
function validTerms(s,id){
 const terms=s.get('SELECT q.rules,c.expires FROM quote_terms q JOIN quote_control c ON c.trade_id=q.trade_id WHERE q.trade_id=?',id);
 if(!terms||terms.expires<=s.nowIso()||s.get('SELECT 1 FROM quote_control WHERE prior=?',id))return false;
 const old=JSON.parse(terms.rules);
 return Object.entries(rules(s)).every(([k,v])=>old[k]===v);
}
export function release(s,a,c){
 const t=s.get("SELECT * FROM trades WHERE id=? AND status IN ('quoted','approved')",c.tradeId);
 if(!t||a.role!=='owner'&&a.id!==t.quoted_by)throw fail.forbidden('Cannot release this quote');
 s.run("UPDATE trades SET status='cancelled' WHERE id=?",t.id);
 return {result:{id:t.id},summary:'Released '+t.number};
}
const sum=(rows,key)=>rows.reduce((v,c)=>v+c[key],0);
function view(t,a) {
  const {outgoing_cost_cents,projected_profit_cents,target_pct,details,...safe}=t;
  if (a.role==='owner') Object.assign(safe,{outgoing_cost_cents,target_pct,
    projected_profit_cents:t.incoming_credit_cents+t.incoming_cash_cents-t.outgoing_cash_cents-outgoing_cost_cents,
    resale_potential_cents:t.incoming_comp_cents-t.incoming_credit_cents});
  return safe;
}
export function history(s,a) {
  const hidden=a.role==='owner'?'':' WHERE id NOT IN (SELECT trade_id FROM trade_lines WHERE card_id IN (SELECT product_id FROM personal_stock))';
  return s.all('SELECT * FROM trades'+hidden+' ORDER BY rowid DESC LIMIT 100').map(t=>({...view(t,a),expires:s.get('SELECT expires FROM quote_control WHERE trade_id=?',t.id)?.expires,stale:!validTerms(s,t.id)||!sameContext(s,t)||!!s.get("SELECT l.id FROM trade_lines l JOIN cards c ON c.id=l.card_id WHERE l.trade_id=? AND l.side='out' AND (c.status!='in_stock' OR l.comp_cents!=c.sticker_price_cents)",t.id),
    lines:s.all('SELECT side,name,grading,card_number,comp_cents FROM trade_lines WHERE trade_id=?',t.id)}));
}
export function quote(s,a,c) {
  const priorId=c.counterOf||null,reserve=c.reserve===true;
  const show=current(s),r=rules(s);
  if(!show && (!s.profile.trade||a.role!=='owner')) throw fail.conflict('Open a show first');
  if(c.counterOf){
    if(a.role!=='owner'||a.channel!=='ui'||c.type!=='trade.quote')throw fail.forbidden('Owner review required');
    const prior=s.get("SELECT * FROM trades WHERE id=? AND show_id IS ? AND decision='COUNTER' AND status='quoted' AND quoted_role='owner'",c.counterOf,show?.id??null);
    if(!prior||!sameContext(s,prior)||!validTerms(s,prior.id))throw fail.conflict('Review the original quote');
    const lines=outgoingLines(s,prior.id);
    if(lines.some(x=>x.comp_cents!==outgoing(s,x.product_id,prior.id).sticker_price_cents))throw fail.conflict('Quote changed. Review the outgoing cards.');
    const cash=prior.incoming_cash_cents-prior.outgoing_cash_cents+prior.suggested_counter_cash_cents;
    c={type:c.type,incoming:JSON.parse(prior.details),outgoing:lines.map(x=>x.product_id),incomingCashCents:Math.max(cash,0),outgoingCashCents:Math.max(-cash,0)};
  }
  if(![c.incoming,c.outgoing].every(x=>Array.isArray(x)&&x.length&&x.length<=50)) throw fail.bad('Add 1–50 cards on each side');
  if(new Set(c.outgoing).size!==c.outgoing.length) throw fail.bad('A card can only leave once');
  const out=c.outgoing.map(id=>outgoing(s,id,priorId||''));
  const incoming=c.incoming.map(x=>{
    if(!x || typeof x!=='object') throw fail.bad('Missing incoming card');
    x=requireFresh(s,applyReference(s,x));
    if(x.photoId||x.attachmentId||x.fromDrawer)throw fail.bad('Use the separate photo intake for uploads');
    const row={...x,compCents:amount(x.compCents),marketCompCents:x.compCents};
    if(!row.compCents) throw fail.bad('Enter a positive market value');
    incomingFields(row);
    return row;
  });
  const give=amount(c.outgoingCashCents??0),get=amount(c.incomingCashCents??0);
  if(get&&give) throw fail.bad('Cash can only move in one direction');
  const comp=sum(incoming,'compCents'),credit=Math.round(comp*r.tradeCreditPct/100);
  const sticker=sum(out,'sticker_price_cents'),cost=sum(out,'buy_cost_cents'),valueOut=sticker+give;
  if(!sticker)throw fail.bad('Outgoing cards need a sticker price');
  const delta=credit+get-valueOut,profit=credit+get-give-cost;
  const shortfall=Math.max(-delta,Math.ceil(cost*r.targetMarginPct/100)-profit,0);
  const decision=shortfall===0?'TAKE':shortfall*4<=valueOut?'COUNTER':'PASS';
  const pending=a.role==='cashier'&&(valueOut>r.helperCapCents||c.type==='trade.propose');
  const t={id:newId('tr'),number:'T-'+String(s.get('SELECT COUNT(*) n FROM trades').n+1).padStart(6,'0'),
    show_id:show?.id??null,quoted_by:a.id,quoted_role:a.role,incoming_comp_cents:comp,incoming_credit_cents:credit,
    incoming_cash_cents:get,outgoing_cash_cents:give,outgoing_sticker_cents:sticker,outgoing_cost_cents:cost,
    target_pct:r.targetMarginPct,projected_profit_cents:profit,delta_cents:delta,
    suggested_counter_cash_cents:decision==='COUNTER'?Math.ceil(shortfall/500)*500:0,
    decision,status:pending?'pending_owner':'quoted',created_at:s.nowIso()};
  record(s,a,'quote',t.id,'none',0);
  insert(s,'trades',{...t,details:JSON.stringify(incoming)});
  insert(s,'quote_terms',{trade_id:t.id,rules:JSON.stringify(r)});
  const expires=new Date(+s.clock()+30*60000).toISOString();
  insert(s,'quote_control',{trade_id:t.id,prior:priorId,expires,reason:priorId?'Revised offer':pending?'Approval requested':decision});
  if(reserve)for(const item of out)insert(s,'quote_holds',{trade_id:t.id,product_id:item.id,until:new Date(+s.clock()+5*60000).toISOString()});
  for (const [side,rows] of [['out',out],['in',incoming.map(incomingFields)]]) for (const x of rows){
    const lineId=newId('tl');
    insert(s,'trade_lines',{id:lineId,trade_id:t.id,side,card_id:x.grading==='sealed'?null:x.id??null,name:x.name,set_name:x.set_name,
      card_number:x.card_number??null,variant:x.variant,grading:x.grading,condition:x.condition??null,grader:x.grader??null,grade:x.grade??null,
      comp_cents:x.sticker_price_cents??x.market_comp_cents,cost_cents:x.buy_cost_cents??null});
    if(x.grading==='sealed'&&side==='out')insert(s,'trade_products',{line_id:lineId,product_id:x.id});
  }
  const summary=t.number+' · '+decision+' · '+incoming.map(x=>x.name).join(', ')+' + '+s.money(get)+' for '+out.map(x=>x.name).join(', ')+' + '+s.money(give)+' · outgoing '+s.money(valueOut);
  return {result:view(t,a),summary,review:pending?{kind:'trade_over_cap',reason:'Owner approval requested for '+s.money(valueOut),preview:view(t,{role:'owner'}),payload:{type:'trade.approve',tradeId:t.id}}:null};
}
export function approve(s,a,c,ctx) {
  const t=s.get("SELECT * FROM trades WHERE id=? AND status='pending_owner'",c.tradeId);
  if(!t||!ctx.approved||t.approval_id!==ctx.approved.id||current(s)?.id!==t.show_id)throw fail.conflict('Approval is no longer available');
  if(!validTerms(s,t.id))throw fail.conflict('Quote expired or rules changed');
  for(const line of outgoingLines(s,t.id)){
    const p=outgoing(s,line.product_id,t.id);
    if(p.sticker_price_cents!==line.comp_cents||p.buy_cost_cents!==line.cost_cents)throw fail.conflict('Refresh changed terms');
  }
  s.run("UPDATE trades SET status='approved' WHERE id=?",t.id);
  return {result:{tradeId:t.id},summary:t.number+' approved for checkout'};
}
export function complete(s,a,c) {
  const t=s.get('SELECT * FROM trades WHERE id=?',c.tradeId??'');
  const drawer=shift(s,a);
  if(!t||!['quoted','approved'].includes(t.status)||!sameContext(s,t)) throw fail.conflict('This quote cannot be closed');
  if(!validTerms(s,t.id)||Object.keys(c).some(k=>!['type','commandId','tradeId'].includes(k)))throw fail.conflict('Quote changed or expired. Request a new quote.');
  if(t.show_id?drawer?.show_id!==t.show_id:a.role!=='owner') throw fail.conflict('Open your shift for this show');
  if(a.role!=='owner' && (a.id!==t.quoted_by || (t.status!=='approved'&&(t.outgoing_sticker_cents+t.outgoing_cash_cents>rules(s).helperCapCents||t.decision!=='TAKE'))))
    throw fail.forbidden('This trade needs the owner');
  const out=outgoingLines(s,t.id);
  const ins=s.all("SELECT * FROM trade_lines WHERE trade_id=? AND side='in' ORDER BY rowid",t.id);
  const incoming=JSON.parse(t.details),at=s.nowIso(),saleId=newId('sale');
  for(const x of incoming)requireFresh(s,applyReference(s,x));
  const total=t.incoming_credit_cents+t.incoming_cash_cents-t.outgoing_cash_cents;
  if(total<0) throw fail.bad('Outgoing cash exceeds the incoming value');
  insert(s,'sales',{id:saleId,number:t.number,shift_id:drawer?.id??null,cashier_id:a.id,channel:a.channel,at,local_date:s.today(),
    payment_method:'trade',payment_kind:'trade',subtotal_cents:t.outgoing_sticker_cents,discount_pct:0,discount_cents:0,
    total_cents:total,show_id:t.show_id,trade_id:t.id,trade_credit_in_cents:t.incoming_credit_cents,approval_id:t.approval_id});
  let allocated=0,weight=0;
  for(const x of out) {
    const card=outgoing(s,x.product_id,t.id);
    if(card.buy_cost_cents!==x.cost_cents)throw fail.conflict('Cost changed. Quote again.');
    if(card.sticker_price_cents!==x.comp_cents)throw fail.conflict('Sticker price changed. Quote again.');
    weight+=x.comp_cents;
    const part=Math.round(total*weight/t.outgoing_sticker_cents)-allocated;
    allocated+=part;
    insert(s,'sale_lines',{id:newId('ln'),sale_id:saleId,product_id:x.product_id,name:x.name,qty:1,unit:'piece',qty_base:1,base_unit:'piece',unit_price_cents:x.comp_cents,unit_cost_cents:x.cost_cents,line_total_cents:part});
    insert(s,'stock_moves',{id:newId('mv'),product_id:x.product_id,at,qty:-1,kind:'trade_out',ref_id:t.id,unit_cost_cents:x.cost_cents,by_id:a.id});
    s.run("UPDATE cards SET status='traded_out' WHERE id=?",x.card_id);
  }
  allocated=0;weight=0;
  for(const [i,x] of ins.entries()){
    weight+=x.comp_cents;
    const cost=Math.round(t.incoming_credit_cents*weight/t.incoming_comp_cents)-allocated;
    allocated+=cost;
    if(incoming[i].format){
      const added=receiveSealed(s,a,{...incoming[i],qty:1,buyCostCents:cost,stickerPriceCents:x.comp_cents},t.id,'trade');
      insert(s,'trade_products',{line_id:x.id,product_id:added.result.productId});
      s.run('UPDATE trade_lines SET cost_cents=? WHERE id=?',cost,x.id);
      continue;
    }
    const added=intake(s,a,{...incoming[i],buyCostCents:cost,stickerPriceCents:x.comp_cents},'trade',t.id);
    s.run('UPDATE trade_lines SET card_id=?,cost_cents=? WHERE id=?',added.result.cardId,cost,x.id);
  }
  s.run("UPDATE trades SET status='completed',sale_id=?,shift_id=? WHERE id=?",saleId,drawer?.id??null,t.id);
  record(s,a,'trade',saleId,t.show_id?'drawer':'cash',t.incoming_cash_cents-t.outgoing_cash_cents);
  return {result:{number:t.number,saleId,creditCents:t.incoming_credit_cents,cashIn:t.incoming_cash_cents,cashOut:t.outgoing_cash_cents,
    received:ins.map(x=>x.name),released:out.map(x=>x.name)},summary:t.number+' completed · '+s.money(total)};
}
