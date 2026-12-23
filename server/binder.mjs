import {fail,newId} from './errors.mjs';
import {inventory,intake,label,amount} from './cards.mjs';
import {setAccess} from './access.mjs';
import {sealed} from './sealed.mjs';
import {ledger} from './ledger.mjs';
import {profileHash,validateProfile} from './profile.mjs';
import {renderOperatingRules} from './rules.mjs';
function readList(text){
 if(typeof text!=='string'||text.length>500000)throw fail.bad('Select a CSV file');
 const rows=[];let row=[],value='',quoted=false;
 for(let i=0;i<=text.length;i++){
  const ch=text[i]??'\n';
  if(ch==='"'){if(quoted&&text[i+1]==='"'){value+='"';i++}else quoted=!quoted}
  else if(!quoted&&(ch===','||ch==='\n')){
   row.push(value.trim());value='';
   if(ch==='\n'){if(row.some(Boolean))rows.push(row);row=[]}
  }else value+=ch;
 }
 const keys=rows.shift()?.map(k=>k.toLowerCase());
 if(quoted||!rows.length||rows.length>500||!['name','set','id'].every(k=>keys.includes(k))||new Set(keys).size!==keys.length)throw fail.bad('Check ID, name, set and row count');
 return rows.map((values,i)=>{
  if(values.length!==keys.length)throw fail.bad('Column mismatch on row '+(i+2));
  const r=Object.fromEntries(keys.map((k,j)=>[k,values[j]]));label(r.id);
  for(const v of [r.cost,r.market])if(v&&!/^\d+(\.\d{1,2})?$/.test(v))throw fail.bad('Invalid price on row '+(i+2));
  return r;
 });
}
function state(s){
 return JSON.parse(s.meta('binder_v1')||'null')??{folders:[],items:{},prefs:{},prices:[],catalog:[],imports:[],goals:[]};
}
export function binderView(s,a){
 if(a.role!=='owner')throw fail.forbidden('Private binder');
 const b=state(s);
 const cards=inventory(s,a).filter(c=>c.status==='in_stock').map(c=>({...c,...b.items[c.id]}));
 const key=c=>JSON.stringify([c.set_name,c.card_number||c.name,c.variant,c.language,c.grading,c.grader,c.grade].map(v=>String(v||'').toLowerCase().trim()));
 const counts=new Map();for(const c of cards)counts.set(key(c),(counts.get(key(c))||0)+1);
 for(const c of cards){c.copies=counts.get(key(c));if(!Object.hasOwn(c,'cost'))c.cost=c.buy_cost_cents;}
 for(const goal of b.goals){
  goal.missing=goal.numbers.filter(num=>!cards.some(c=>c.set_name===goal.set&&(c.card_number===num||c.card_number+':'+c.variant===num)));goal.have=goal.numbers.length-goal.missing.length;
 }
 b.today=s.today();b.currency=s.profile.business.currency;
 b.sealed=sealed(s,a);
 const holdings=[...cards.map(c=>({id:c.id,qty:1,cost:c.cost,value:Object.hasOwn(c,'value')?c.value:c.market_comp_cents||null,availability:c.availability})),...b.sealed.map(x=>({id:x.product_id,qty:x.qty,cost:x.cost_cents,value:b.items[x.product_id]?.reference?.value??null,availability:x.availability}))];
 const p=b.portfolio={units:0,value:0,cost:0,costCount:0,covered:0,latent:0};
 for(const x of holdings){
  p.units+=x.qty;
  if(x.value!=null){p.covered+=x.qty;p.value+=x.qty*x.value}
  if(x.cost!=null){p.costCount+=x.qty;p.cost+=x.qty*x.cost;if(x.value!=null)p.latent+=x.qty*(x.value-x.cost)}
 }
 const byId=new Map(holdings.map(x=>[x.id,x.qty])),latest=new Map(),days=new Map();
 let total=0,count=0;
 for(const x of [...b.prices].sort((x,y)=>x.date.localeCompare(y.date))){
  const qty=byId.get(x.id);if(!qty)continue;
  if(!latest.has(x.id))count+=qty;
  total+=(x.value-(latest.get(x.id)??0))*qty;latest.set(x.id,x.value);
  days.set(x.date,{date:x.date,total,count});
 }
 p.trend=[...days.values()];
 p.net=ledger(s,new URLSearchParams()).net;
 for(const goal of b.goals)goal.percent=Math.round(goal.have/goal.numbers.length*100);
 b.spent=s.get("SELECT COALESCE(-sum(amount),0) n FROM activity WHERE kind IN ('lot','buy','payment') AND amount<0 AND substr(local_date,1,7)=?",s.today().slice(0,7)).n;
 b.remaining=b.prefs.limit==null?null:b.prefs.limit-b.spent;
 const keep=new Set();b.spares=[];
 for(const c of [...cards].sort((x,y)=>Number(!!y.favorite)-Number(!!x.favorite))){
  const k=key(c);
  if(keep.has(k)&&!c.favorite&&['personal','trade','available'].includes(c.availability))b.spares.push({id:c.id,name:c.name,set_name:c.set_name,storage_slot:c.storage_slot});
  keep.add(k);
 }
 b.alerts=[];
 if(b.prefs.alerts){
  if(b.remaining<0)b.alerts.push('Monthly budget exceeded');
  if(p.units>p.covered)b.alerts.push((p.units-p.covered)+' unpriced items');
  for(const card of cards)if(card.reference&&Date.parse(b.today)-Date.parse(card.reference.date)>86400000*Number(s.meta('reference_days')||7))b.alerts.push(card.name+' · review stale price');
  for(const goal of b.goals)if(goal.have===goal.numbers.length)b.alerts.push(goal.set+' · checklist complete');
 }
 p.personal=holdings.filter(x=>x.availability==='personal').reduce((n,x)=>n+x.qty*(x.value??0),0);
 p.business=p.value-p.personal;
 // Raw import rows and per-copy movement logs are not needed by the model.
 const {imports,items,...visible}=b;
 return {mode:s.meta('binder_mode')||'business',...visible,cards};
}
export function binderChange(s,a,c){
 const b=state(s);
 const item=()=>{if(!s.get("SELECT id FROM cards WHERE id=? AND status='in_stock'",c.id))throw fail.bad('Choose a current card');return b.items[c.id]??={}};
 let result={};
 switch(c.op){
 case 'mode':
   if(!['business','personal'].includes(c.mode))throw fail.bad('Select a mode');
   s.setMeta('binder_mode',c.mode);result.mode=c.mode;break;
 case 'add':{
   const id=intake(s,a,{name:c.name,setName:c.setName,cardNumber:c.cardNumber,condition:c.condition||'NM',grading:'raw',variant:c.variant,language:c.language||'EN',storageKind:'binder',buyCostCents:c.cost??0,marketCompCents:c.value??0,stickerPriceCents:0,photoId:c.photoId},'opening').result.cardId;
   s.run("UPDATE cards SET comp_source='owner' WHERE id=?",id);
   setAccess(s,a,{productId:id,state:'personal',reason:'Private binder'});
   b.items[id]={cost:c.cost??null,value:c.value??null};
   result={id};break;
 }
 case 'folder':{
   const name=label(c.name);
   if(b.folders.some(f=>f.name.toLowerCase()===name.toLowerCase()))throw fail.conflict('Binder already exists');
   result={id:newId('folder'),name};b.folders.push(result);break;
 }
 case 'move':{
   const x=item(),folder=b.folders.find(f=>f.id===c.folder);
   if(!folder||![c.page,c.slot].every(v=>Number.isInteger(v)&&v>0&&v<=999))throw fail.bad('Choose binder, page and slot');
   const next={folder:c.folder,page:c.page,slot:c.slot};
   if(Object.entries(b.items).some(([id,v])=>id!==c.id&&v.folder===c.folder&&v.page===c.page&&v.slot===c.slot&&s.stockOf(id)>0))throw fail.conflict('Slot occupied');
   (x.moves??=[]).push({...next,at:s.nowIso()});Object.assign(x,next);
   s.run("UPDATE cards SET storage_kind='binder',storage_slot=? WHERE id=?",folder.name+' / '+c.page+' / '+c.slot,c.id);break;
 }
 case 'tags':item().tags=[...new Set(label(c.tags).split(',').map(t=>t.trim()).filter(Boolean))];break;
 case 'favorite':{
  const x=item();
  if(c.on===true){setAccess(s,a,{productId:c.id,state:'personal',reason:'Favorite'});s.setMeta('favorite_'+c.id,'1')}
  else if(c.on===false)s.setMeta('favorite_'+c.id,'0');
  else throw fail.bad('Choose favorite state');
  x.favorite=c.on;break;
 }
 case 'set':{
  if(typeof c.numbers!=='string'||c.numbers.length>32000)throw fail.bad('Check the list');
  const set=label(c.set),numbers=[...new Set(c.numbers.split(',').map(x=>x.trim()).filter(Boolean).map(label))];
  if(!numbers.length)throw fail.bad('List card numbers');
  b.goals=b.goals.filter(x=>x.set!==set);b.goals.push({set,numbers});break;
 }
 case 'import':{
   const rows=readList(c.csv);let added=0;
   for(const row of rows){
    const previous=b.imports.find(x=>x.key===row.id);
    const canonical=JSON.stringify(row);
    if(previous){if(previous.raw!==canonical)throw fail.conflict('Changed row '+row.id);continue}
    const cost=row.cost?amount(Math.round(Number(row.cost)*100)):null;
    const value=row.market?amount(Math.round(Number(row.market)*100)):null;
    const graded=Boolean(row.grader);
    if(!graded&&(row.grade||row.certificate))throw fail.bad('Include grading company');
    const id=intake(s,a,{name:row.name,setName:row.set,cardNumber:row.number,condition:graded?null:row.condition||'NM',grading:graded?'graded':'raw',grader:row.grader||null,grade:row.grade||null,certNumber:row.certificate||null,variant:row.variant||'normal',language:row.language||'EN',storageKind:'binder',buyCostCents:cost??0,marketCompCents:value??0,stickerPriceCents:0},'opening').result.cardId;
    s.run("UPDATE cards SET comp_source='owner' WHERE id=?",id);
    setAccess(s,a,{productId:id,state:'personal',reason:'Collection import'});
    b.items[id]={cost,value};b.imports.push({key:row.id,raw:canonical,id});added++;
   }
   result={added,skipped:rows.length-added};break;
 }
 case 'catalog':{
   const rows=readList(c.csv);
   for(const r of rows){
    const x={id:label(r.id),name:label(r.name),setName:label(r.set),cardNumber:label(r.number),variant:label(r.variant||'normal')};
    const existing=b.catalog.find(e=>e.id===x.id);
    if(existing&&JSON.stringify(existing)!==JSON.stringify(x))throw fail.conflict('Conflicting catalog ID');
    if(!existing)b.catalog.push(x);
   }
   result.count=b.catalog.length;break;
 }
 case 'price':{
  const x=item(),card=s.get('SELECT * FROM cards WHERE id=?',c.id);
  if(c.variant!==card.variant||c.currency!==s.profile.business.currency||!/^\d{4}-\d\d-\d\d$/.test(c.date)||!Number.isFinite(Date.parse(c.date))||new Date(c.date).toISOString().slice(0,10)!==c.date||c.date>s.today())throw fail.bad('Check date, currency or variant');
  const row={id:c.id,source:label(c.source),value:amount(c.value),date:c.date,variant:c.variant,currency:c.currency};
  if(x.reference?.date>row.date)throw fail.conflict('Use a current reference');
  b.prices.push(row);x.reference=row;x.value=row.value;
  s.run("UPDATE cards SET market_comp_cents=?,comp_source='owner' WHERE id=?",row.value,c.id);break;
 }
 case 'sealedPrice':{
   if(!sealed(s,a).some(x=>x.product_id===c.id))throw fail.bad('Choose sealed stock');
   const ref={id:c.id,value:amount(c.value),date:s.today(),currency:s.profile.business.currency,source:label(c.source)};
   (b.items[c.id]??={}).reference=ref;b.prices.push(ref);break;
 }
 case 'preferences':
   if(!['collect','trade','sell'].includes(c.strategy))throw fail.bad('Choose a strategy');
   b.prefs.strategy=c.strategy;b.prefs.focus=c.focus?label(c.focus):'';break;
 case 'budget':b.prefs.limit=c.limit===null?null:amount(c.limit);break;
 case 'advise':{
   const view=binderView(s,a),ask=amount(c.ask),market=amount(c.market);
   if(!market)throw fail.bad('Enter a market reference');
   const missing=view.goals.some(g=>g.set===c.set&&g.missing.includes(c.number));
   const limit=b.prefs.strategy==='sell'?Math.floor(market*s.profile.trade.cashBuyPct/100):market;
   const cap=Math.min(limit,Math.max(0,view.remaining??limit));
   const reason=ask>cap?(view.remaining!=null&&ask>view.remaining?'Over budget':'Above price limit'):missing?'Fills a gap':'Within price limit';
   result={decision:ask>cap?'WAIT':missing?'PRIORITIZE':'CONSIDER',reason,cap};
   b.lastAdvice={...result,set:label(c.set),number:label(c.number),at:s.nowIso()};break;
 }
 case 'swap':{
   const view=binderView(s,a),out=view.cards.find(x=>x.id===c.id);
   if(!out||out.favorite||!['personal','trade','available'].includes(out.availability))throw fail.bad('Choose an unprotected copy');
   const give=out.value??out.market_comp_cents;
   if(!give)throw fail.bad('Price the outgoing card first');
   const market=amount(c.market),cash=amount(c.cash);
   const goal=view.goals.some(g=>g.set===c.set&&g.missing.includes(c.number));
   const sell=b.prefs.strategy==='sell';
   const credit=sell?Math.round(market*s.profile.trade.tradeCreditPct/100):market;
   const targetValue=sell?Math.max(give,out.sticker_price_cents,Math.ceil((out.cost||0)*(100+s.profile.trade.targetMarginPct)/100)):give;
   const gap=Math.max(0,targetValue-credit-cash);
   const protect=!sell&&out.copies<2&&view.goals.some(g=>g.set===out.set_name&&g.numbers.some(n=>n===out.card_number||n===out.card_number+':'+out.variant));
   result={decision:protect||gap>targetValue/4?'PASS':gap?'COUNTER':'TAKE',gap,reason:protect?'Keep your only set copy':sell?'Business credit and margin':goal?'Fills a gap':'Market comparison'};
   b.tradeAdvice={...result,out:out.name,set:label(c.set),number:label(c.number)};break;
 }
 case 'alerts':if(typeof c.enabled!=='boolean')throw fail.bad('Select alert preference');b.prefs.alerts=c.enabled;break;
 case 'list':{
   const x=item(),current=s.get('SELECT buy_cost_cents FROM cards WHERE id=?',c.id);
   const cost=x.cost===null?amount(c.cost):current.buy_cost_cents,price=amount(c.price);
   if(!price||x.favorite)throw fail.bad('Choose a positive price and unprotected copy');
   if(x.cost===null){
    x.cost=cost;s.setMeta('basis_'+c.id,'confirmed');
    s.run('UPDATE cards SET buy_cost_cents=? WHERE id=?',cost,c.id);
    s.run('UPDATE products SET cost_cents=? WHERE id=?',cost,c.id);
   }
   s.run('UPDATE cards SET sticker_price_cents=? WHERE id=?',price,c.id);
   s.run('UPDATE products SET price_cents=? WHERE id=?',price,c.id);
   setAccess(s,a,{productId:c.id,state:'available',reason:'Released from binder'});
   (x.transfers??=[]).push({at:s.nowIso(),price,cost});result={price,cost};break;
 }
 case 'helper':{
   if(s.meta('binder_mode')!=='business')throw fail.conflict('Enable business tools first');
   const name=label(c.name),id=newId('helper').replaceAll('_','-').slice(0,30);
   const profile={...s.profile,staff:[...s.profile.staff,{id,role:'cashier',name}]};
   if(s.staffList().some(x=>x.name.toLowerCase()===name.toLowerCase())||!validateProfile(profile).ok)throw fail.bad('Choose a unique team name');
   s.run("INSERT INTO staff(id,name,role,pin_salt,pin_hash,active,created_at) VALUES(?,?,'cashier','','',1,?)",id,name,s.nowIso());
   s.setMeta('profile',JSON.stringify(profile));s.setMeta('profile_sha256',profileHash(profile));s.setMeta('operating_rules',renderOperatingRules(profile));result={id};break;
 }
 default:throw fail.bad('Unknown binder action');
 }
 s.setMeta('binder_v1',JSON.stringify(b));
 const summary=c.op==='folder'?'Create binder · '+result.name:c.op==='move'?'Move '+c.id+' · '+c.folder+' / '+c.page+' / '+c.slot:c.op==='tags'?'Update collections · '+c.id+' · '+c.tags:'Binder · '+c.op;
 return {result,summary};
}
