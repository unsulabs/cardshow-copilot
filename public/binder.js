import {photoData} from './booth.js';
export function installBinder({S,VIEWS,h,clear,get,cmd,field,money,rerender,toast,call,toCents}){
 VIEWS.binder=async el=>{
  const data=await get('binder');
  const change=async(op,values={})=>{
    const reply=await cmd({type:'binder.change',op,...values});
    if(op==='mode')S.pub.binderMode=values.mode;
    if(['add','import'].includes(op))S.binderPage='Cards';
    rerender();return reply;
  };
  const box=(cls,...kids)=>h('div',{class:cls},...kids);
  const btn=(name,action,cls='')=>h('button',{type:'button',class:'btn '+cls,onclick:async e=>{
   e.currentTarget.disabled=true;try{await action();e.target.disabled=false}catch(err){toast(err.message);e.target.disabled=false}
  }},name);
  const panels=Object.fromEntries(['Cards','Add cards','Goals','Portfolio','Advice'].map(x=>[x,box('binder-pane stack')]));
  const personal=data.mode==='personal';
  clear(el).append(box('row between wrap',h('h1',{},'My Binder'),btn(personal?'Show business tools':'Hide business tools',()=>change('mode',{mode:personal?'business':'personal'}))));
  const input=(placeholder,type='text')=>h('input',{type,placeholder,'aria-label':placeholder});
  const pick=(pairs,value)=>h('select',{},...pairs.map(([v,t])=>h('option',{value:v,selected:v===value},t)));
  const section=(label,...kids)=>h('details',{class:'card stack'},h('summary',{},label),...kids);
  const name=input('Card name'),set=input('Set'),number=input('Card number');
  const variant=pick(['normal','holo','reverse_holo','full_art','alt_art','sir','first_edition'].map(v=>[v,v]),'normal');
  const cost=input('Cost (optional)','number'),value=input('Market (optional)','number');
  const amount=x=>x.value===''?null:toCents(x.value);
  const picker=input('Photo','file'),status=box('muted','Confirm the edition and condition before saving.');
  const condition=pick(['NM','LP','MP','HP','DMG'].map(v=>[v,v]),'NM');
  picker.accept='image/jpeg,image/png';let photoId,loading=false;
  picker.onchange=async()=>{
   photoId=null;if(!picker.files[0])return;
   loading=true;picker.disabled=true;
   try{
    const r=await call('POST','/api/photos',{data:await photoData(picker.files[0],false)});
    photoId=r.id;const x=r.extracted;
    if(x){name.value=x.name;set.value=x.setName;number.value=x.cardNumber||'';variant.value=x.variant||'normal'}
    status.textContent=x?'Suggested match · verify all fields':'No clear match · enter details manually';
   }catch(e){status.textContent=e.message}finally{loading=false;picker.disabled=false}
  };
  const save=()=>{if(loading||picker.files.length&&!photoId)throw Error('Check the photo first');return change('add',{photoId,condition:condition.value,name:name.value,setName:set.value,cardNumber:number.value,variant:variant.value,cost:amount(cost),value:amount(value)})};
  panels['Add cards'].append(section('Add a private card',picker,status,box('formgrid',name,set,number,variant,condition,cost,value),btn('Save to binder',save,'primary')));
  const folderName=input('Binder name');
  if(S.binderDraft?.identity===S.me){
   const draft=S.binderDraft,x=draft.extracted;
   S.binderDraft=null;photoId=draft.photoId;
   if(x){name.value=x.name;set.value=x.setName;number.value=x.cardNumber||'';variant.value=x.variant||'normal'}
   status.textContent=x?'Copilot photo · check the suggested edition and condition':'Copilot photo · no clear match, enter details';
   status.after(h('img',{src:'/api/photos/'+photoId,alt:'Review photo',style:{height:'160px',objectFit:'contain'}}));
   name.closest('details').open=true;
  }
  const folders=data.folders.map(f=>[f.id,f.name]);
  panels['Add cards'].append(section('Binders · '+folders.length,box('row wrap',...folders.map(f=>box('chip',f[1]))),folderName,btn('Create binder',()=>change('folder',{name:folderName.value}))));
  const search=input('Search cards, binders or collections','search');panels['Cards'].append(search);
  search.oninput=()=>{for(const t of grid.children)t.hidden=!t.dataset.find.includes(search.value.trim().toLowerCase())};
  const expansion=input('Expansion'),numbers=input('Checklist numbers, separated by commas');
  panels['Goals'].append(section('Set progress',...data.goals.map(x=>box('card',x.set+' · '+x.have+'/'+x.numbers.length+' · Missing '+(x.missing.join(', ')||'none'))),expansion,numbers,btn('Track checklist',()=>change('set',{set:expansion.value,numbers:numbers.value}))));
  numbers.placeholder='Numbers or variants, e.g. 12, 12:holo, 13:reverse_holo';
  const file=input('CSV file','file');file.accept='.csv';
  panels['Add cards'].append(section('Import collection',box('muted','CSV columns · id,name,set,number,variant,condition,language,cost,market,grader,grade,certificate. Use one stable ID per copy. Up to 500 rows.'),file,btn('Import CSV',async()=>{
   if(!file.files.length)throw Error('Choose a file');
   const r=await change('import',{csv:await file.files[0].text()});toast(r.result.added+' added · '+r.result.skipped+' skipped');
  })));
  const find=input('Find a card by name, number or set','search'),matches=box('stack');
  find.oninput=()=>{clear(matches);if(!find.value.trim())return;
   for(const x of data.catalog.filter(r=>[r.name,r.cardNumber,r.setName].join(' ').toLowerCase().includes(find.value.toLowerCase())).slice(0,12)){
    matches.append(btn(x.name+' · '+x.setName+' '+x.cardNumber,()=>{name.value=x.name;number.value=x.cardNumber;set.value=x.setName;variant.value=x.variant;name.closest('details').open=true;name.focus()}));
   }
  };
  const catalog=input('Reference catalog','file');
  panels['Add cards'].append(section('Search catalog · '+data.catalog.length,find,matches,box('muted','Add CSV reference data · id,name,set,number,variant'),catalog,btn('Load catalog',async()=>change('catalog',{csv:await catalog.files[0].text()}))));
  const p=data.portfolio;
  const metric=(name,value)=>box('card stack',box('muted',name),h('strong',{},value));
  const metrics=box('grid cols-3',metric('Estimated market',p.covered?money(p.value):'Unknown'),metric('Known cost',p.costCount?money(p.cost):'Unknown'),metric('Physical items',String(p.units)));
  panels.Portfolio.append(metrics);
  if(data.sealed.length)panels['Portfolio'].append(section('Sealed inventory',...data.sealed.map(x=>{
   const price=input('Unit value','number'),src=input('Source');
   return box('card stack',x.name+' × '+x.qty,price,src,btn('Value lot',()=>change('sealedPrice',{id:x.product_id,value:amount(price),source:src.value})));
  })));
  if(p.trend.length)panels['Portfolio'].append(section('Price trend · current holdings',...p.trend.map(x=>box('row between',x.date,money(x.total)+' · '+x.count+' priced'))));
  metrics.append(metric('Unrealized · matched costs',money(p.latent)),metric('Business net today',money(p.net)));
  metrics.append(metric('Pricing coverage',p.covered+' / '+p.units+' · '+(p.units-p.covered)+' unknown'));
  const strategy=pick([['collect','Complete my collection'],['trade','Improve through trades'],['sell','Sell for a margin']],data.prefs.strategy||'collect');
  const focus=input('Favorite set or character');focus.value=data.prefs.focus||'';
  panels['Goals'].append(section('My goals',strategy,focus,btn('Save preferences',()=>change('preferences',{strategy:strategy.value,focus:focus.value}))));
  for(const x of data.goals)panels['Goals'].append(box('card stack',x.set+' · '+x.percent+'% complete',h('progress',{value:x.have,max:x.numbers.length,style:{width:'100%'}})));
  const budget=input('Monthly budget','number');budget.value=data.prefs.limit==null?'':data.prefs.limit/100;
  panels['Goals'].append(section('Monthly purchase budget',box('muted','Recorded payments · '+money(data.spent)),budget,btn('Update budget',()=>change('budget',{limit:amount(budget)})),data.remaining==null?'No limit':data.remaining<0?'Over budget by '+money(-data.remaining):money(data.remaining)+' left'));
  panels['Goals'].append(btn('Open want list',()=>{S.view='watch';rerender()}));
  const target=input('Desired set'),num=input('Card number or number:variant'),ask=input('Asking price','number'),market=input('Current reference','number');
  const advice=data.lastAdvice;
  panels['Advice'].append(section('Buying advisor',box('formgrid',target,num,ask,market),btn('Evaluate purchase',()=>change('advise',{set:target.value,number:num.value,ask:amount(ask),market:amount(market)}))));
  if(advice)panels['Advice'].append(box('card',advice.set+' '+advice.number+' · '+advice.decision+' · '+advice.reason+' · Max '+money(advice.cap)));
  const give=pick(data.cards.filter(x=>!x.favorite).map(x=>[x.id,x.name+' · '+(x.storage_slot||x.id.slice(-6))]));
  const receive=input('Incoming set'),incoming=input('Incoming number'),comp=input('Incoming value','number'),cashIn=input('Cash received','number');
  panels['Advice'].append(section('Personal trade desk',box('muted','Advice only · no cards will move'),give,box('formgrid',receive,incoming,comp,cashIn),btn('Compare trade',()=>change('swap',{id:give.value,set:receive.value,number:incoming.value,market:amount(comp),cash:amount(cashIn)??0}))));
  const trade=data.tradeAdvice;
  if(trade)panels['Advice'].append(box('card',trade.decision+' · '+trade.out+' for '+trade.set+' '+trade.number+' · '+trade.reason+(trade.decision==='COUNTER'?' · Request '+money(trade.gap)+' more':'')));
  panels['Advice'].append(section('Trade candidates · '+data.spares.length,...data.spares.map(x=>box('small',x.name+' · '+x.set_name+' · '+(x.storage_slot||x.id.slice(-6))))));
  panels['Goals'].append(section('Alerts · '+data.alerts.length,...data.alerts.map(x=>box('card',x)),btn(data.prefs.alerts?'Disable alerts':'Enable alerts',()=>change('alerts',{enabled:!data.prefs.alerts}))));
  if(!personal&&S.pub.mode!=='demo'){
   const helper=input('Helper name');
   panels['Add cards'].append(section('Add a helper',helper,box('muted','Activate sign-in in Settings → Team.'),btn('Add team member',()=>change('helper',{name:helper.value}))));
  }
  metrics.append(metric('Personal · priced',money(p.personal)),metric('Business · priced',money(p.business)));
  const grid=box('binder-grid');
  for(const card of data.cards){
   const id=card.id;
   const edition=card.grader?card.grader+' '+card.grade:card.variant==='sir'?'SIR':card.variant.replaceAll('_',' ');
   const tile=box('card stack',card.photo_path?h('img',{src:card.photo_path,alt:card.name}):null,h('h2',{},card.name),
     box('small muted',card.set_name+' · '+(card.card_number||'—')+' · '+edition),
     box('small',card.favorite?'★ Protected · Personal':card.availability==='available'?'For sale':card.availability));
   if(folders.length){
    const dest=pick(folders,card.folder),page=input('Page','number'),slot=input('Slot','number');
    page.value=card.page||1;slot.value=card.slot||1;
    tile.append(box('small',card.storage_slot||'Unfiled'),section('Move card',dest,field('Page',page),field('Slot',slot),btn('Move',()=>change('move',{id,folder:dest.value,page:+page.value,slot:+slot.value}))));
   }
   tile.dataset.find=[card.name,card.set_name,card.storage_slot,card.card_number,...(card.tags||[])].join(' ').toLowerCase();
   const tags=input('Collections, separated by commas');tags.value=(card.tags||[]).join(', ');
   if(tags.value)tile.append(box('small',tags.value));
   tile.append(section('Organize',tags,btn('Save collections',()=>change('tags',{id,tags:tags.value}))));
   tile.append(btn(card.favorite?'★ Remove favorite':'☆ Protect favorite',()=>change('favorite',{id,on:!card.favorite})));
   if(card.copies>1)tile.append(box('chip',card.copies+' copies · '+(card.cost==null?'Cost unknown':money(card.cost))));
   const source=input('Price source'),date=input('Date','date'),reference=input('Value','number');date.value=data.today;
   tile.append(section('Market reference · '+data.currency,source,date,reference,btn('Record value',()=>change('price',{id,source:source.value,value:amount(reference),currency:data.currency,date:date.value,variant:card.variant}))));
   if(card.reference)tile.append(box('small muted',card.reference.source+' · ',h('time',{dateTime:card.reference.date},card.reference.date)));
   const history=data.prices.filter(x=>x.id===id);
   if(history.length)tile.append(section('Value history',...history.map(x=>box('small',x.date+' · '+x.source+' · '+money(x.value)))));
   if(!personal&&card.availability==='personal'&&!card.favorite){
    const price=input('Selling price','number'),basis=input('Confirm purchase cost','number');
    tile.append(section('Move to sale inventory',card.cost==null?basis:'Cost · '+money(card.cost),price,btn('List for sale',()=>change('list',{id,price:amount(price),cost:amount(basis)}))));
   }else if(card.availability==='available')tile.append(btn('Move to personal',async()=>{await cmd({type:'stock.access',productId:id,state:'personal',reason:'Return to binder'});rerender()}));
   const val=Object.hasOwn(card,'value')?card.value:card.market_comp_cents||null;
   tile.classList.add('binder-copy');
   const controls=section('Manage copy',...[...tile.children].filter(x=>x.matches('details,button')));
   tile.append(box('row between',box('muted','Market'),h('strong',{},val==null?'Not priced':money(val))),controls);
   tile.dataset.favorite=String(!!card.favorite);tile.dataset.duplicates=String(card.copies>1);tile.dataset.scope=card.availability;
   grid.append(tile);
  }
  const scope=pick([['all','All copies'],['personal','Personal'],['available','For sale'],['favorite','Favorites'],['duplicates','Duplicates']],'all');
  const filter=()=>{for(const t of grid.children)t.hidden=!t.dataset.find.includes(search.value.trim().toLowerCase())||!(scope.value==='all'||t.dataset.scope===scope.value||t.dataset[scope.value]==='true')};
  scope.onchange=search.oninput=filter;
  const tabs=box('binder-tabs');
  function show(which){
   S.binderPage=which;
   for(const [key,panel] of Object.entries(panels))panel.hidden=key!==which;
   for(const x of tabs.children)x.setAttribute('aria-pressed',String(x.textContent===which));
  }
  for(const key of Object.keys(panels))tabs.append(h('button',{type:'button',onclick:()=>show(key)},key));
  const add=panels['Add cards'];
  add.firstElementChild.open=true;
  const toolbar=box('binder-toolbar',search,scope);
  panels.Cards.append(toolbar,grid);
  if(!data.cards.length)panels.Cards.append(box('card stack',h('h2',{},'Start with one card'),box('muted','Add a photo or bring a CSV. Your collection stays private until you choose to sell.'),h('button',{class:'btn primary',onclick:()=>show('Add cards')},'Add your first card')));
  el.append(box('binder-home',box('binder-overview',metric('Physical items',String(p.units)),metric('Estimated market',p.covered?money(p.value):'Unknown'),metric('Priced',p.covered+' / '+p.units)),tabs,...Object.values(panels)));
  show(photoId?'Add cards':S.binderPage||'Cards');
 };
}
