export function installBooth({S,VIEWS,h,clear,call,get,cmd,field,select,kpi,pageHead,money,signed,toCents,toast,modal,rerender,refreshBadge}) {
 const owner=()=>S.me.role==='owner';
 const go=view=>{S.view=view;rerender()};
 const box=(cls,...children)=>h('div',{class:cls},...children);
 const panel=(...parts)=>box('card stack',...parts);
 const row=(...parts)=>box('row between wrap',...parts);
 const hint=t=>box('small muted',t);
 const title=t=>h('h2',{},t);
 const badge=(t,c='')=>h('span',{class:'chip '+c},t);
 const input=(name,value='',props={})=>h('input',{name,value,...props});
 const cash=(name,value='')=>input(name,value,{type:'number',inputmode:'decimal',min:0,step:0.01,required:true,placeholder:'0.00'});
 const pick=(name,values,value)=>select(values.map(v=>[v,v.replaceAll('_',' ')]),value,{name});
 const btn=(text,action,cls='',attrs={})=>h('button',{type:'button',class:'btn '+cls,...attrs,onclick:async e=>{
   const b=e.currentTarget;b.disabled=true;
   try{await action()}catch(x){toast(x.message,'error')}finally{b.disabled=false}
 }},text);
 const val=x=>x===null?'—':money(x);
 function accessButton(x){
   if(!owner()||x.status&&x.status!=='in_stock')return null;
   const states=[['available','For sale'],['personal','Personal'],['trade','Trade only'],['reserved','Reserved'],['transit','In transit']];
   return btn(states.find(([k])=>k===x.availability)?.[1]||'Availability',()=>{
     const state=select(states,x.availability),location=input('location',x.storage_slot||''),reason=input('reason');
     const minutes=input('minutes',15,{type:'number',min:1,max:10080}),duration=field('Minutes',minutes);
     state.onchange=()=>duration.hidden=state.value!=='reserved';state.onchange();
     const close=modal(x.name,panel(hint('Applies to this copy or the entire selected lot. Transfers do not create revenue.'),
       field('Availability',state),duration,field('Binder, page, row or box',location),field('Reason',reason),
       btn('Save availability',async()=>{
         await cmd({type:'stock.access',productId:x.product_id,state:state.value,minutes:Number(minutes.value),location:location.value,reason:reason.value});
         close();rerender();
       },'primary')));
   },'ghost');
 }
 const pairs=items=>h('dl',{class:'numbers'},items.map(([k,v])=>[h('dt',{},k),h('dd',{},v)]));
 const artwork=(c,eager=false)=>h('img',{class:'art',alt:c.name,src:c.photo_path||'/icon.svg',loading:eager?'eager':'lazy'});
 const grade=c=>c.grader?c.grader+' '+c.grade:c.condition;
 const line=c=>c.name+' · '+(c.card_number||c.set_name)+' · '+grade(c)+' · '+c.storage_slot+' · '+money(c.sticker_price_cents);
 const variants=['normal','holo','reverse_holo','full_art','alt_art','sir','first_edition'];
 function details(c={}) {
   const f={name:input('name',c.name),setName:input('setName',c.set_name),cardNumber:input('cardNumber',c.card_number),variant:pick('variant',variants,c.variant),
     grading:pick('grading',['raw','graded'],c.grading),condition:pick('condition',['NM','LP','MP','HP','DMG'],c.condition),
     grader:pick('grader',['PSA','BGS','CGC','SGC'],c.grader),grade:input('grade',c.grade||'10'),certNumber:input('certNumber',c.cert_number)};
   const raw=field('Condition',f.condition),graded=box('formgrid graded',field('Grader',f.grader),field('Grade',f.grade),field('Certificate',f.certNumber));
   function toggle(){raw.hidden=f.grading.value!=='raw';graded.hidden=!raw.hidden}
   f.grading.onchange=toggle;toggle();
   return {f,toggle,el:box('formgrid',field('Card name',f.name),field('Set',f.setName),field('Number',f.cardNumber),field('Variant',f.variant),field('Format',f.grading),raw,graded),
    read(){const obj=Object.fromEntries(Object.entries(f).map(([k,x])=>[k,x.value]));
      return obj.grading==='raw'?{...obj,grader:null,grade:null,certNumber:null}:{...obj,condition:null}}};
 }
 VIEWS.showcase=async el=>{
   const [all,packages,refs]=await Promise.all([get('cards'),get('sealed'),S.pub.lockedDemo?get('market'):[]]),grid=box('showcase'),count=hint('');
   // A photographed demo copy may have been seeded before its dated catalog was imported.
   for(const c of all){
     if(c.comp_source!=='demo'||c.grading!=='raw'||c.language!=='EN')continue;
     const matches=refs.filter(r=>r.grading===c.grading&&r.name===c.name&&r.setName===c.set_name&&
       r.condition===c.condition&&r.variant===c.variant&&r.marketCompCents===c.market_comp_cents&&
       r.cardNumber?.replace('/0','/')===c.card_number?.replace('/0','/')&&r.photo===c.photo_path);
     if(matches.length===1)c.comp_source=matches[0].source;
   }
   const sealedPanel=panel(row(title('Sealed products'),owner()?btn('+ Buy sealed',()=>go('sealedBuy')):null),
     packages.length?box('grid cols-2',packages.map(x=>panel(row(title(x.name),badge(x.qty+' available','brand')),
       x.photo_path?h('img',{src:x.photo_path,alt:x.name,width:100}):null,
       owner()&&x.availability==='available'&&x.cost_cents!=null?btn('Open package',()=>{S.openPackage=x;go('lot')}):null,
       hint([x.format,x.edition,x.language,x.seal].join(' · ')),hint(x.sku+' · '+x.storage_slot+' · '+x.units+' per package'),
       row(owner()?hint(x.cost_cents===null?'Cost pending':'Unit cost '+money(x.cost_cents)):null,accessButton(x),h('strong',{},money(x.price_cents)))))):hint('No sealed products in stock.'));
   const marketInfo=c=>/^(?:tcgplayer\|\d+|pricecharting\|[a-z0-9%/-]+)\|\d{4}-\d{2}-\d{2}\|/.test(c.comp_source)?c.comp_source.split('|'):null;
   const printed=c=>marketInfo(c)?c.card_number?.replace(/\/(\d\d)$/,'/0$1'):c.card_number;
   const snapshot=all.map(marketInfo).find(Boolean);
   const sourceFilter=select([['','All sources'],['tcgplayer','TCGplayer'],['pricecharting','PriceCharting'],['manual','Manual & demo']],'',{name:'sourceFilter'});
   const sort=select([['featured','Featured'],['high','Highest market'],['low','Lowest market'],['name','Name A–Z']],'featured',{name:'order'});
   const tiers=select([['all','All prices'],['entry','Under $25'],['mid','$25 – $99'],['premium','$100 – $499'],['top','$500 and up']],'all',{name:'tier'});
   const tier=c=>c.market_comp_cents<2500?'entry':c.market_comp_cents<10000?'mid':c.market_comp_cents<50000?'premium':'top';
   const state=S.caseView??={query:'',compact:false,filters:{},scroll:0};
   const search=input('search',state.query,{type:'search',placeholder:'Name, number, set, location, certificate or SKU'});
   const filters={grading:['raw','graded'],grader:['PSA','BGS','CGC','SGC'],set_name:[...new Set(all.map(c=>c.set_name))],storage_kind:['case','binder','box'],status:['in_stock','sold','traded_out','damaged']};
   const selects=Object.entries(filters).map(([k,choices],i)=>select([['',['All formats','All graders','All sets','All locations','All statuses'][i]],...choices.map(x=>[x,x.replaceAll('_',' ')])],k==='status'?'in_stock':'',{name:k}));
   const age=input('days','',{type:'number',min:0,placeholder:'Min. days'});
   const inputs=[...selects,age,sort,tiers,sourceFilter];
   for(const x of inputs)if(state.filters[x.name]!=null)x.value=state.filters[x.name];
   const compact=btn(state.compact?'Grid':'Compact list',()=>{
     state.compact=!state.compact;compact.textContent=state.compact?'Grid':'Compact list';draw();
   });
   const showBuyer=btn('Customer display',async()=>{
     if(!confirm('Leave your session and show only public items and prices? You will need to sign in again.'))return;
     await call('POST','/api/customer',{});location.replace(location.href);
   });
   function draw(){
     state.query=search.value;state.filters=Object.fromEntries(inputs.map(x=>[x.name,x.value]));
     const matches=parts=>parts.filter(Boolean).join(' ').toLowerCase().includes(search.value.trim().toLowerCase());
     const found=all.filter(c=>(!sourceFilter.value||sourceFilter.value===(marketInfo(c)?.[0]||'manual'))&&(tiers.value==='all'||tier(c)===tiers.value)&&selects.every(x=>!x.value||c[x.name]===x.value)&&c.days>=+age.value&&matches([c.name,c.card_number,c.set_name,c.set_code,c.storage_slot,c.cert_number,c.language,c.variant]));
     let n=0;
     [...sealedPanel.querySelectorAll('.grid > .card')].forEach((node,i)=>{
       const x=packages[i];node.hidden=!matches([x.name,x.sku,x.format,x.storage_slot,x.edition]);if(!node.hidden)n++;
     });
     sealedShelf.hidden=!!search.value&&!n;
     sealedLabel.textContent='Sealed products · '+n+' listings';
     sealedShelf.open=!!(state.sealedOpen||(search.value.trim()&&n));
     if(sort.value!=='featured')found.sort((a,b)=>sort.value==='name'?a.name.localeCompare(b.name):(sort.value==='high'?-1:1)*(a.market_comp_cents-b.market_comp_cents));
     count.textContent=found.length+(found.length===1?' card · ':' cards · ')+money(found.reduce((a,c)=>a+c.sticker_price_cents,0))+' sticker value';
     if(snapshot){
       const sourced=found.filter(marketInfo);
       if(sourced.length)count.textContent+=' · '+money(sourced.reduce((a,c)=>a+c.market_comp_cents,0))+' market value for '+sourced.length+(sourced.length===1?' sourced copy':' sourced copies');
     }
     grid.className=state.compact?'stack':'showcase';
     if(state.compact){
       const groups=new Map();
       for(const c of found){
         const key=[c.name,c.set_name,c.card_number,c.variant,c.language,grade(c)].join(' · ');
         if(!groups.has(key))groups.set(key,[]);
         groups.get(key).push(c);
       }
       clear(grid).append([...groups].map(([key,copies])=>h('details',{class:'card'},
         h('summary',{},copies.length+' × '+key),
         copies.map(c=>row(hint([c.storage_slot,c.cert_number,c.status].filter(Boolean).join(' · ')),money(c.sticker_price_cents),accessButton(c))))));
       if(!found.length)grid.append(hint('No matching cards.'));
       return;
     }
     clear(grid).append(...found.slice(0,state.limit||48).map((c,index)=>{
       const price=money(c.sticker_price_cents),can=owner()&&c.status==='in_stock';
       const info=marketInfo(c);
       const frame=box('artframe',artwork(c,index<6),badge(grade(c),c.grader||'raw'));
       if(info){
         frame.tabIndex=0;frame.setAttribute('role','button');frame.setAttribute('aria-label','Inspect '+c.name);
         frame.onclick=()=>modal(c.name,box('inspect',artwork(c),title(c.set_name+' · '+printed(c)),hint(info[3]+' · English · Holofoil reference'),
           row(info[0]==='pricecharting'?'PriceCharting · '+grade(c):'TCGplayer Market',money(c.market_comp_cents)),hint(info[2]+' · USD · '+(c.grader?'Simulated slab · '+c.cert_number:'Ungraded · via TCGdex')),
           hint('Reference scan. Grade, condition and booth sticker are simulated.'),
           h('a',{href:info[0]==='pricecharting'?'https://www.pricecharting.com/game/pokemon-'+info[1]:'https://www.tcgplayer.com/product/'+info[1],target:'_blank',rel:'noopener noreferrer'},'View price source ↗')));
         frame.onkeydown=e=>{if(['Enter',' '].includes(e.key)){e.preventDefault();frame.click()}};
       }
       const sticker=can?btn(price,()=>{
          const x=cash('sticker',c.sticker_price_cents/100);
          const close=modal('Reprice '+c.name,panel(field('New sticker price',x),btn('Save price',async()=>{await cmd({type:'card.reprice',cardId:c.id,newPriceCents:toCents(x.value)});close();rerender()},'primary')));
        },'sticker'):h('b',{},price);
       return box('showpiece',frame,
        info?[title(c.name),box('pricepair',box('marketvalue',hint('Market'),h('b',{},val(c.market_comp_cents))),box('boothvalue',hint('Sticker'),sticker)),
         hint(c.set_name+' · '+printed(c)),hint((c.variant==='alt_art'?'Alternate art':info[3])+' · '+c.days+' days · '+c.status.replaceAll('_',' '))]
        :[row(title(c.name),sticker),hint(c.set_name+' · '+(c.card_number||'—')),hint(c.variant.replaceAll('_',' ')+' · '+c.language+' · '+c.status.replaceAll('_',' ')),
        row(hint('Manual comp '+val(c.market_comp_cents)),hint(c.days+' days'))],
        owner()?c.buy_cost_cents===null?badge('Cost pending · margin unavailable','warn'):row(hint('Cost '+money(c.buy_cost_cents)),badge((c.marginPct??0)+'% margin','good')):null,
        row(hint(c.storage_slot||c.storage_kind),accessButton(c),can?btn('Edit',()=>{S.editCard=c;go('intake')},'ghost'):null));
     }));
     if(found.length>(state.limit||48))grid.append(btn('Show more',()=>{state.limit=(state.limit||48)+48;draw()}));
     if(!found.length)grid.append(panel('No matching cards.'));
   }
   const more=box('casefilters',...selects,age,sourceFilter);more.hidden=true;
   const controls=snapshot?box ('casefilters',search,tiers,sort,btn('Filters',()=>{more.hidden=!more.hidden})):box('casefilters',search,...selects,age);
   controls.oninput=more.oninput=draw;
   const sealedLabel=h('summary',{style:'cursor:pointer;padding:10px 0;font-weight:600'});
   const sealedShelf=h('details',{},sealedLabel,sealedPanel);
   if(S.sealedFocus)state.sealedOpen=true;
   sealedShelf.ontoggle=()=>{if(!search.value.trim())state.sealedOpen=sealedShelf.open};
   const sources=[...new Set(all.map(marketInfo).filter(Boolean).map(x=>x[0]==='tcgplayer'?'TCGplayer':'PriceCharting'))];
   clear(el).append(pageHead('Show Case',snapshot?'USD · Price snapshot '+snapshot[2]+' · '+sources.join(' & ')+' · Simulated grades and stickers':'Find a specific copy by grade, set or location.',owner()?btn('+ Add card',()=>go('intake'),'primary'):null),row(compact,showBuyer),controls,...(snapshot?[more]:[]),sealedShelf,count,grid);draw();
   const focusSealed=S.sealedFocus;S.sealedFocus=false;
   requestAnimationFrame(()=>{if(!grid.isConnected)return;if(focusSealed)sealedPanel.scrollIntoView({block:'center'});else window.scrollTo(0,state.scroll)});
   const remember=()=>{if(grid.isConnected)state.scroll=window.scrollY;else window.removeEventListener('scroll',remember)};
   window.addEventListener('scroll',remember,{passive:true});
 };
 const formats=['ETB','Pokémon Center ETB','Booster box','Booster pack','Collection','Case','Tin','Bundle'];
 VIEWS.lot=async el=>{
   if(!owner())throw Error('Owner only');
   const parent=S.openPackage;S.openPackage=null;
   const [lots,day]=await Promise.all([get('purchase-lots'),get('daily-activity')]);
   const source=input('source'),date=input('date',day.date,{type:'date'}),total=cash('total'),shipping=cash('shipping',0);
   const method=pick('method',['cash','bank','due'],'cash'),allocation=pick('allocation',['weighted','manual','unknown'],'weighted');
   const rows=box('stack'),items=new Map(),due=box('stack');
   const addRow=sealed=>{
     const qty=input('qty',1,{type:'number',min:1}),price=cash('price'),weight=cash('weight',1);
     const d=details(),format=pick('format',formats,'ETB'),seal=pick('seal',['intact','damaged'],'intact');
     const slot=input('slot'),language=input('language','EN'),sku=input('sku'),units=input('units',1,{type:'number',min:1});
     const line=panel(row(title(sealed?'Sealed':'Card'),btn('Remove row',()=>{items.delete(line);line.remove()})),
       sealed?box('formgrid',field('Product',d.f.name),field('Set',d.f.setName),field('Packaging',format),field('Seal',seal),field('SKU',sku),field('Units per package',units)):d.el,
       box('formgrid',field('Language',language),field('Location',slot),field('Quantity',qty),field('Sticker each',price),field('Weight or manual cost each',weight)));
     items.set(line,()=>{
       if(!price.value||!weight.value)throw Error('Enter sticker and allocation values.');
       return {...(sealed?{name:d.f.name.value,setName:d.f.setName.value,format:format.value,seal:seal.value,sku:sku.value,units:Number(units.value)}:d.read()),
         language:language.value,storageSlot:slot.value,qty:Number(qty.value),stickerPriceCents:toCents(price.value),weight:toCents(weight.value),unitCostCents:toCents(weight.value)};
     });
     rows.append(line);
   };
   for(const l of lots.filter(l=>l.account==='due')){
     const amount=cash('amount'),account=pick('pay',['bank','cash'],'bank');
     due.append(panel(title(l.source||'Purchase '+l.local_date),hint(l.id),
       l.total===null?row(field('Confirm total cost',amount),btn('Set cost',async()=>{
         if(!amount.value)throw Error('Enter a total');await cmd({type:'lot.resolve',lotId:l.id,totalCents:toCents(amount.value)});rerender();
       })):row(title(money(l.total)),field('Paid from',account),btn('Mark paid',async()=>{
         await cmd({type:'lot.pay',lotId:l.id,account:account.value});rerender();
       }))));
   }
   allocation.onchange=()=>{
     const pending=allocation.value==='unknown';
     if(pending){method.value='due';shipping.value=0}
     total.disabled=shipping.disabled=method.disabled=pending;
   };
   if(parent){
     total.value=parent.cost_cents/100;
     for(const field of [source,date,total,shipping,method])field.disabled=true;
     allocation.querySelector('option[value="unknown"]').disabled=true;
     allocation.onchange=null;
   }
   addRow(Boolean(parent));
   const commandId='lot-'+crypto.randomUUID();
   clear(el).append(pageHead(parent?'Open '+parent.name:'Mixed lot',parent?'Enter everything inside this package. Its cost will be redistributed without another purchase.':'Buy cards and sealed products together.'),
     !parent&&due.children.length?[title('Unpaid purchases'),due]:null,
     panel(box('formgrid',field('Source (optional)',source),field('Date',date),field('Purchase total',total),field('Shipping',shipping),field('Paid from',method),field('Allocation',allocation)),
     hint('Weighted uses relative values per unit. Manual costs must add up to the total including shipping. Unknown costs must be confirmed before sale.')),
     rows,row(btn('+ Card',()=>addRow(false)),btn('+ Sealed',()=>addRow(true)),btn(parent?'Confirm contents':'Receive lot',async()=>{
       if(allocation.value!=='unknown'&&!total.value)throw Error('Enter a total or select unknown.');
       const {result}=await cmd({type:parent?'sealed.open':'lot.buy',productId:parent?.product_id,unit:parent?.next_unit,commandId,source:source.value,date:date.value,totalCents:allocation.value==='unknown'?null:toCents(total.value),
         shippingCents:toCents(shipping.value||0),account:method.value,manual:allocation.value==='manual',items:[...items.values()].map(read=>read())});
       toast(result.units+' units received');go('showcase');
     },'primary')));
 };
 VIEWS.sealedBuy=async el=>{
   if(!owner())throw Error('Owner only');
   const image=input('packagePhoto','',{type:'file',accept:'image/png,image/jpeg'});
   const commandId='sealed-'+crypto.randomUUID();
   let photoId;
   image.onchange=()=>{photoId=undefined};
   const fields={name:input('name'),setName:input('set'),format:pick('format',formats,'ETB'),
     language:input('language','EN'),sku:input('sku'),seal:pick('seal',['intact','damaged'],'intact'),
     storageSlot:input('slot'),qty:input('qty',1,{type:'number',min:1}),units:input('units',1,{type:'number',min:1}),
     account:pick('account',['cash','bank'],'cash'),cost:cash('cost'),price:cash('price')};
   const labels=['Product name','Set / edition','Packaging','Language','SKU (optional)','Seal','Shelf / box','Quantity','Units per package','Paid from','Cost per package','Sticker per package'];
   const total=title('');
   const refresh=()=>total.textContent='Purchase total  '+money(toCents(fields.cost.value||0)*Number(fields.qty.value));
   fields.qty.oninput=fields.cost.oninput=refresh;refresh();
   clear(el).append(pageHead('Buy sealed','Record unopened products by lot.',btn('Single card',()=>go('intake'))),
     panel(field('Package photo (optional)',image),box('formgrid',Object.values(fields).map((input,i)=>field(labels[i],input))),row(total,btn('Save purchase',async()=>{
       const data=Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value]));
       if(!data.cost||!data.price)throw Error('Enter cost and sticker price.');
       if(image.files[0]&&!photoId)photoId=(await call('POST','/api/photos',{data:await photoData(image.files[0],false)})).id;
       await cmd({type:'sealed.buy',commandId,photoId,...data,qty:Number(data.qty),units:Number(data.units),buyCostCents:toCents(data.cost),stickerPriceCents:toCents(data.price)});
       go('showcase');toast('Purchase saved');
     },'primary'))));
 };
 VIEWS.intake=async el=>{
   const c=S.editCard||{};S.editCard=null;
   const d=details(c),cost=cash('cost'),price=cash('price',c.id?c.sticker_price_cents/100:''),comp=cash('comp',c.id?c.market_comp_cents/100:'');
   const storage=pick('storage',['case','binder','box'],c.storage_kind),slot=input('slot',c.storage_slot),lang=input('language',c.language||'EN'),drawer=input('drawer','',{type:'checkbox'});
   const img=artwork({...c,name:'Card preview'}),status=hint('JPEG or PNG, up to 8 MB. Confirm each field before saving.');
   const picker=input('photo','',{type:'file',accept:'image/png,image/jpeg,.svg'});
   const r=await get('booth-rules'),offer=hint('');
   comp.oninput=()=>offer.textContent='Cash buy at '+r.cashBuyPct+'% · '+money(Math.round(toCents(comp.value)*r.cashBuyPct/100));
   let photoId;
   const controls={...d.f,cost,price,comp,storage,slot,lang};
   const draft=c.id?null:S.phonePhoto||await get('intake-draft');S.phonePhoto=null;
   if(draft){
     for(const [key,x] of Object.entries(controls))if(draft[key]!=null)x.value=draft[key];
     d.toggle();photoId=draft.photoId;
     if(photoId)img.src='/api/photos/'+photoId;
     status.textContent='Draft restored. Check the card and payment details.';
   }
   const saveDraft=btn('Save draft',async()=>{
     const fields=Object.fromEntries(Object.entries(controls).map(([k,x])=>[k,x.value]));
     await cmd({type:'intake.draft',fields:{...fields,photoId}});toast('Draft saved on this computer');
   });
   const crop=input('crop','',{type:'checkbox'});
   picker.onchange=async()=>{
     const file=picker.files[0];if(!file)return;
     save.disabled=saveDraft.disabled=picker.disabled=crop.disabled=true;
     try{
       const data=await photoData(file,crop.checked);
       const p=await call('POST','/api/photos',{data});photoId=p.id;img.src='/api/photos/'+p.id;
       if(p.extracted){for(const [k,x] of Object.entries(d.f))if(p.extracted[k]!=null)x.value=p.extracted[k];d.toggle()}
       status.textContent='Photo ID '+p.id+' · '+(p.extracted?.referenceId
         ?'Catalog match · '+p.extracted.name+' · '+p.extracted.setName+' · '+p.extracted.cardNumber+' · '+p.extracted.referenceId+'. Confirm edition and condition.'
         :p.extracted?'Demo image matched. Check the details below.':'Photo saved. Enter the details from the card.');
     }catch(e){status.textContent='Photo not applied. '+e.message+' You can continue manually.'}
     finally{save.disabled=saveDraft.disabled=picker.disabled=crop.disabled=false;}
   };
   crop.onchange=picker.onchange;
   const save=btn(c.id?'Save changes':'Add to Show Case',async()=>{
     if(!price.value||!comp.value||(!c.id&&!cost.value))throw Error('Enter cost, sticker and market values.');
     await cmd({type:c.id?'card.update':'card.intake',cardId:c.id,...d.read(),photoId,language:lang.value,storageKind:storage.value,storageSlot:slot.value,fromDrawer:drawer.checked,
       buyCostCents:toCents(cost.value),stickerPriceCents:toCents(price.value),marketCompCents:toCents(comp.value)});
     go('showcase');toast('Card saved');
   },'primary');
   clear(el).append(pageHead(c.id?'Edit card':'Add card (photo)','One record per physical copy.',!c.id&&owner()?btn('Buy sealed',()=>go('sealedBuy')):null,!c.id&&owner()?btn('Mixed lot',()=>go('lot')):null),box('intakegrid',
     panel(img,c.id?null:[picker,h('label',{},crop,' Center crop to card'),status,saveDraft]),panel(d.el,box('formgrid',field('Language',lang),field('Location',storage),field('Slot',slot),field('Market reference',comp),c.id?null:field('Buy cost',cost),field('Sticker price',price)),offer,c.id?null:h('label',{},drawer,' Paid from this show’s cash drawer'),save)));
 };
 function tradeReceipt(t) {
   return panel(row(title(t.number),badge(t.status.replaceAll('_',' '))),hint(t.lines.map(l=>(l.side==='in'?'+ ':'− ')+l.name).join('  ·  ')),
     pairs([['Credit',money(t.incoming_credit_cents)],['Cash from customer',money(t.incoming_cash_cents)],['Cash to customer',money(t.outgoing_cash_cents)]]));
 }
 VIEWS.trade=async el=>{
   const table=await get('table-stock');
   const [cards,r,history,refs]=await Promise.all([get('cards',{status:'in_stock'}),get('booth-rules'),get('trades'),get('market')]);
   const sealed=await get('sealed');
   cards.unshift(...sealed.map(x=>({...x,id:x.product_id,condition:x.seal,set_name:x.format+' · '+x.sku,sticker_price_cents:x.price_cents})));
   for(let i=cards.length-1;i>=0;i--)if(!['available','trade'].includes(cards[i].availability)||table&&!table[cards[i].product_id])cards.splice(i,1);
   const rows=box('stack'),ins=new Set(),out=new Set(),cashIn=cash('cashIn',0),cashOut=cash('cashOut',0),result=box('stack');
   const addPackage=()=>{
     const name=input('package'),set=input('edition'),format=pick('format',formats,'ETB'),seal=pick('seal',['intact','damaged'],'intact');
     const units=input('units',1,{type:'number',min:1}),price=cash('value'),language=input('language','EN');
     const item=()=>({name:name.value,setName:set.value,format:format.value,seal:seal.value,units:Number(units.value),language:language.value,compCents:toCents(price.value)});
     const block=box('tradecard',box('formgrid',field('Product',name),field('Edition',set),field('Package',format),field('Seal',seal),field('Units inside',units),field('Language',language),field('Market reference',price)),
       btn('Remove',()=>{ins.delete(item);block.remove();clear(result);update()}));
     ins.add(item);rows.append(block);clear(result);
   };
   const add=()=>{const d=details(),price=cash('value');
     const source=select([['','Enter manually'],...refs.map(x=>[x.id,[x.name,x.cardNumber,x.grader?x.grader+' '+x.grade:'Raw NM',money(x.marketCompCents)].join(' · ')])],'',{name:'referenceId'});
     const preview=box('reference-preview');
     const block=box('tradecard',refs.length?field('Market lookup',source):null,preview,d.el,row(field('Market reference',price),btn('Remove',()=>{ins.delete(item);block.remove();clear(result)})));
     source.onchange=()=>{
       const x=refs.find(y=>y.id===source.value);clear(preview);clear(result);
       for(const [k,v] of Object.entries(d.f))if(k!=='certNumber')v.disabled=!!x;
       price.readOnly=!!x;d.f.certNumber.value='';
       if(!x){price.value='';return}
       for(const [k,v] of Object.entries(d.f))if(x[k]!=null)v.value=x[k];
       d.toggle();price.value=(x.marketCompCents/100).toFixed(2);
       preview.append(artwork({photo_path:x.photo,name:x.name}),box('stack',title(x.name),hint(x.setName+' · '+x.cardNumber),hint((x.grader?'PriceCharting · '+x.grader+' '+x.grade:'TCGplayer · Raw NM')+' · '+x.date)));
     };
     const item=()=>({...d.read(),referenceId:source.value||undefined,compCents:toCents(price.value),storageKind:'box',storageSlot:'Intake tray'});ins.add(item);rows.append(block);clear(result)};
   add();
   const choices=box('offerlist',cards.map(c=>h('label',{class:'offer'},h('input',{type:'checkbox',name:'outgoing',value:c.id,onchange:e=>e.target.checked?out.add(c.id):out.delete(c.id)}),artwork(c),line(c))));
   const filter=input('find','',{placeholder:'Find a card or slot'});filter.oninput=()=>[...choices.children].forEach(x=>x.hidden=!x.textContent.toLowerCase().includes(filter.value.toLowerCase()));
   const reserve=input('reserve','',{type:'checkbox'});
   const quote=async(parent=null)=>{
     const {result:t}=await cmd({type:'trade.quote',reserve:reserve.checked,counterOf:parent||undefined,incoming:[...ins].map(fn=>fn()),outgoing:[...out],incomingCashCents:toCents(cashIn.value),outgoingCashCents:toCents(cashOut.value)});
     clear(result).append(box('verdict '+t.decision,row(h('strong',{},t.decision),title(t.suggested_counter_cash_cents?'Ask for +'+money(t.suggested_counter_cash_cents):signed(t.delta_cents))),
       hint(t.decision==='TAKE'?'Meets value and return rules.':t.decision==='PASS'?'Shortfall exceeds the allowed range.':'Additional cash needed to meet booth rules.'),
       pairs([['Trade credit',money(t.incoming_credit_cents)],['Outgoing sticker',money(t.outgoing_sticker_cents)],['Difference',signed(t.delta_cents)],...(owner()?[['Cost basis',money(t.outgoing_cost_cents)],['Profit if closed now',money(t.projected_profit_cents)],['Potential on later resale',money(t.resale_potential_cents)]]:[])]),
       t.status==='pending_owner'?badge('Waiting for owner approval'):t.decision==='COUNTER'?btn('Apply counter & requote',()=>{
         const net=toCents(cashIn.value)-toCents(cashOut.value)+t.suggested_counter_cash_cents;
         cashIn.value=Math.max(0,net)/100;cashOut.value=Math.max(0,-net)/100;return quote(owner()?t.id:null)
       }):t.decision==='TAKE'?btn('Review in Booth POS',()=>{S.selectedTrade=t.id;go('pos')},'primary'):null));
     result.append(btn('Show buyer terms',async()=>{
       if(!confirm('Show this offer and leave your private session?'))return;
       await call('POST','/api/customer?trade='+encodeURIComponent(t.id),{});location.replace(location.href);
     }));
     result.scrollIntoView({block:'nearest'});refreshBadge();
   };
   const net=box('deal-total'),sides=box('deal-sides');
   const update=()=>{
     const receive=toCents(cashIn.value),pay=toCents(cashOut.value);
     clear(net).append(h('strong',{},receive&&pay?'Choose one payer':receive?'Customer pays '+money(receive):pay?'You pay '+money(pay):'No cash'));
     const them=[...ins].map(f=>f()).filter(x=>x.name),us=cards.filter(x=>out.has(x.id));
     const side=(label,items)=>box('stack',hint(label+' · '+items.length),items.map(x=>row(h('img',{width:32,alt:'',src:x.photo_path||refs.find(y=>y.id===x.referenceId)?.photo||'/icon.svg'}),x.name)));
     clear(sides).append(side('You get',them),side('You give',us));
   };
   const bar=box('deal-bar',net,btn('Evaluate trade',()=>quote(),'primary'));
   const form=box('grid cols-2',panel(title('They give'),rows,btn('+ Add incoming card',add),btn('+ Add sealed product',addPackage),field('Cash from customer',cashIn)),panel(title('You give'),filter,choices,field('Cash to customer',cashOut),h('label',{},reserve,' Reserve for 5 minutes · quote valid for 30 minutes'),sides,bar,result));
   form.oninput=e=>{if(e.target!==filter){clear(result);queueMicrotask(update)}};
   form.onchange=update;form.onclick=()=>queueMicrotask(update);update();
   const recent=history.slice(0,3).map(t=>{
     const canReview=owner()&&!t.stale&&t.quoted_role==='owner'&&t.status==='quoted'&&t.decision==='COUNTER';
     return panel(row(title(t.number),badge(t.decision)),hint(t.status.replaceAll('_',' ')+' · '+signed(t.delta_cents)),
       hint(t.lines.map(x=>(x.side==='in'?'+ ':'− ')+x.name).join(' · ')),
       ['quoted','approved'].includes(t.status)?row(hint(t.stale?'Review required':t.expires?'Expires '+new Date(t.expires).toLocaleTimeString('en-US'):'New quote needed'),
        (owner()||t.quoted_by===S.me.id)?btn('Release offer',async()=>{await cmd({type:'trade.release',tradeId:t.id});rerender()}):null):null,
       t.suggested_counter_cash_cents?hint('Counter +'+money(t.suggested_counter_cash_cents)):null,
       canReview?btn('Review counter '+t.number,async()=>{
         const {result:next}=await cmd({type:'trade.quote',counterOf:t.id});
         if(next.decision==='TAKE'){S.selectedTrade=next.id;go('pos')}else rerender();
       }):null);
   });
   clear(el).append(pageHead('Trade desk', r.tradeCreditPct+'% market credit · Helper limit '+money(r.helperCapCents)),title('Recent quotes'),box('grid cols-3',recent),form);

 };
 VIEWS.pos=async el=>{
   const table=await get('table-stock');
   const [cards,trades,packages]=await Promise.all([get('cards',{status:'in_stock'}),get('trades'),get('sealed')]);
   cards.unshift(...packages.map(x=>({...x,id:x.product_id,condition:x.seal,set_name:x.format+' · '+x.sku,sticker_price_cents:x.price_cents})));
   for(let i=cards.length-1;i>=0;i--){
     const x=cards[i];
     if(x.availability!=='available'||table&&!table[x.product_id])cards.splice(i,1);
     else if(table&&x.format)x.qty=table[x.product_id];
   }
   const target=trades.find(x=>x.id===S.selectedTrade);S.selectedTrade=null;
   const mixed=t=>t.incoming_cash_cents||t.outgoing_cash_cents?'Mixed':'Trade';
   const mode=pick('mode',['Sale','Trade','Mixed'],target?mixed(target):'Sale'),body=box('stack');
   function receipt(r,t,cart=[]){
     clear(body).append(panel(title('Receipt · '+r.number),t?hint(t.lines.map(x=>(x.side==='in'?'+ ':'− ')+x.name).join(' · ')):hint([...cart].map(c=>(c.orderQty??1)+' × '+c.name+' '+money(c.sticker_price_cents*(c.orderQty??1))).join(' · ')),r.totalCents!=null?pairs([['Total',money(r.totalCents)],['Change',money(r.changeCents)]]):pairs([['Trade credit',money(r.creditCents)],['Cash received',money(r.cashIn)],['Cash paid',money(r.cashOut)]]),r.customerReceipt?pairs([['Cash',money(r.customerReceipt.cashCents)],['External payment',money(r.customerReceipt.externalCents)]]):null,btn('Next customer',rerender,'primary')));
   }
   function draw(){
     clear(body);
     if(mode.value!=='Sale'){
       const list=trades.filter(t=>!t.stale&&mixed(t)===mode.value&&(t.status==='approved'||t.status==='quoted'&&t.decision==='TAKE')&&(owner()||t.quoted_by===S.me.id));
       const choice=select(list.map(t=>[t.id,t.number+' · '+t.lines.map(x=>x.name).join(' / ')]),target?.id);
       const review=box('stack');
       choice.onchange=()=>{const t=list.find(x=>x.id===choice.value);
         if(t)clear(review).append(tradeReceipt(t),btn(mode.value==='Mixed'?'Complete mixed trade':'Complete trade',async()=>receipt((await cmd({type:'trade.complete',tradeId:t.id})).result,t),'primary'))};
       body.append(panel(row(title(mode.value==='Mixed'?'Cards + cash':'Cards only'),btn('New quote',()=>go('trade'))),list.length?choice:hint('No accepted quotes available. Evaluate a trade first.'),review));choice.onchange();return;
     }
     const discount=cash('discount',0),cart=new Set(),subtotal=()=>[...cart].reduce((v,c)=>v+c.sticker_price_cents*(c.orderQty??1),0),summary=box('stack');
     discount.max=100;
     const total=()=>subtotal()-Math.round(subtotal()*Number(discount.value)/100);
     const methods=S.opts.paymentMethods.filter(x=>['cash','card','transfer'].includes(x.kind)),pay=select(methods.map(x=>[x.id,x.label]),methods[0].id),received=cash('received');
     const part=cash('part',0),fee=cash('fee',0),confirmed=input('confirmed','',{type:'checkbox'});
     const electronic=box('stack',field('Cash portion',part),field('Processing fee',fee),h('label',{},confirmed,' External payment confirmed'));
     const isCash=()=>methods.find(m=>m.id===pay.value).kind==='cash';
     const refresh=()=>{clear(summary).append([...cart].map(x=>row((x.orderQty??1)+' × '+x.name,money(x.sticker_price_cents*(x.orderQty??1)))),row(title('Total'),title(money(total()))),isCash()?null:hint('External amount '+money(total()-toCents(part.value))),received.value?hint('Change '+money(Math.max(0,toCents(received.value)-(isCash()?total():toCents(part.value))))):null);electronic.hidden=isCash();received.parentElement.hidden=!isCash()&&!Number(part.value);confirmed.checked=false};
     const choices=box('offerlist',cards.map(c=>c.format?
       h('div',{class:'offer'},field('Qty',input('quantity',0,{type:'number',min:0,max:c.qty,oninput:e=>{
         c.orderQty=Number(e.target.value);if(c.orderQty)cart.add(c);else cart.delete(c);refresh();
       }})),line(c)+' · '+c.qty+' left'):
       h('label',{class:'offer'},h('input',{type:'checkbox',onchange:e=>{if(e.target.checked)cart.add(c);else cart.delete(c);refresh()}}),artwork(c),line(c))));
     const search=input('search','',{placeholder:'Find a card or slot'});search.oninput=()=>[...choices.children].forEach(x=>x.hidden=!x.textContent.toLowerCase().includes(search.value.toLowerCase()));
     body.append(box('grid cols-2',panel(title('Available inventory'),search,choices),panel(title('Order'),field('Discount %',discount),field('Payment',pay),electronic,field('Cash received · blank for exact',received),summary,btn('Complete sale',async()=>{
       if(!cart.size)throw Error('Select at least one item');
       if(!isCash()&&!confirmed.checked)throw Error('Confirm the external payment before recording this order.');
       if(!discount.checkValidity())throw Error('Check the discount');
       const order=await cmd({type:'sale.create',lines:[...cart].map(c=>({productId:c.id,qty:c.orderQty??1})),paymentMethod:pay.value,
         discountPct:Number(discount.value),expectedTotalCents:total(),cashPartCents:isCash()?0:toCents(part.value),feeCents:isCash()?0:toCents(fee.value),confirmed:isCash()||confirmed.checked,
         cashReceivedCents:(isCash()||Number(part.value))&&received.value?toCents(received.value):undefined});
       if(order.status==='pending_approval'){
         clear(body).append(panel(title('Awaiting owner approval'),hint('Do not collect payment yet.'),hint(order.reason),btn('Next order',rerender)));
         return;
       }
       receipt(order.result,null,cart);
     },'primary'))));pay.onchange=received.oninput=discount.oninput=part.oninput=fee.oninput=refresh;refresh()
   }
   mode.onchange=draw;clear(el).append(pageHead('Booth POS','Sell cards or settle an accepted quote.',btn('My shift',()=>go('shift'))),field('Transaction',mode),body,title('Completed trades'),box('grid cols-3',trades.filter(t=>t.status==='completed').slice(0,3).map(tradeReceipt)));draw();
 };
 VIEWS.shows=async el=>{
   const list=await get('shows'),choice=select(list.map(x=>[x.id,x.name+' · '+x.status]),list[0]?.id),report=box('stack');
   clear(el).append(pageHead('Show P&L','Realized results by event.',btn('My shift',()=>go('shift'))),list.length?choice:null,report);
   if(!list.some(x=>x.status==='open')){
     const name=input('show'),venue=input('venue'),fee=cash('fee',0);
     el.append(panel(title('Open a show'),box('formgrid',field('Name',name),field('Venue',venue),field('Table fee',fee)),btn('Open show',async()=>{await cmd({type:'show.open',name:name.value,venue:venue.value,tableFeeCents:toCents(fee.value)});go('shift')},'primary')));
   }
   choice.onchange=async()=>{
     const p=await get('show-pnl',{show:choice.value});
     clear(report).append(box('kpis',kpi('Net profit',money(p.net),p.show.status==='open'?'In progress':'Final'),kpi('Expected cash',money(p.expected)),kpi('Inventory added',money(p.inventoryAdded)),kpi('Drawer difference',val(p.difference))),
       box('grid cols-2',panel(title('Cash drawer'),pairs([['Opening float',money(p.opening)],['Cash sales',money(p.cashSales)],['Trade cash in',money(p.cashTradeIn)],['Trade cash out',money(-p.cashTradeOut)],['Cash purchases',money(-p.cashBuys)],['Cash expenses',money(-p.cashExpenses)],['Supplier payments',money(-p.supplierCash)],['Collections',money(p.collectedCash)],['Expected',money(p.expected)],['Counted',val(p.counted)]])),
       panel(title('Earnings'),pairs([['Sales & trade value',money(p.revenue)],['Cost of cards sold',money(-p.cogs)],['Expenses',money(-p.expenses)],['Losses',money(-p.losses)],['Table fee',money(-p.fee)],['Drawer difference',val(p.difference)]]))),
       panel(title('Leaks'),p.leaks.length?p.leaks.map(hint):hint('No leaks detected.')),
       p.show.status==='open'?btn('Close show',async()=>{if(confirm('Finalize the result for this event?')){await cmd({type:'show.close',showId:p.show.id});rerender()}}):null);
   };if(list.length)await choice.onchange()
 };
 VIEWS.ledger=async el=>{
   const today=(await get('daily-activity')).date;
   const from=input('from',today,{type:'date'}),to=input('to',today,{type:'date'}),mode=pick('mode',['all','everyday','visiting','booth'],'all'),report=box('stack');
   const refresh=async()=>{
     const guide=await get('close-guide');
     const x=await get('ledger',{from:from.value,to:to.value,mode:mode.value});
     clear(report).append(box('kpis',kpi('Realized result',money(x.net)),kpi('Cash flow',signed(x.cash)),kpi('Bank flow',signed(x.bank)),kpi('Unpaid lots now',money(x.due))),
       box('grid cols-2',panel(title('Period result'),pairs([['Revenue after returns',money(x.revenue)],['Cost of goods',money(x.cogs)],['Payment fees',money(x.fees)],['Expenses',money(x.expenses)],['Table fees',money(x.table)],['Losses',money(x.losses)],['Cash difference',signed(x.difference)]])),
       panel(title('Inventory now'),pairs([['Business units',x.units],['Known cost',money(x.inventory)],['Potential at sticker',money(x.potential)],['Units missing cost',x.pending]]),hint('Potential is excluded from realized results. Flows exclude opening balances.'))),
       panel(title('Receipt lines · before fees'),btn('Export private CSV',async()=>{const {result}=await cmd({type:'report.export',range:{from:x.from,to:x.to,mode:x.mode}});alert(result.file)}),
        ...x.details.map(r=>btn(r.number+' · '+r.name+' · '+signed(r.marginCents),()=>modal(r.number,pairs([['Date',r.date],['Channel',r.mode],['Show',r.show||'—'],['Lot',r.lot||'—'],['Quantity',r.qty],['Gross',money(r.priceCents)],['Discount',money(r.discountCents)],['Cost',money(r.costCents)]]))))),
       panel(title('Replenishment'),hint('Days since first intake · units sold in period · units left now'),
         ...x.reorder.map(r=>row(r.name,hint((r.lot||'')+(r.pending?' · Cost unknown':'')),r.days+'d · '+r.sold+' sold · '+r.qty+' left'))),
       panel(title('Recovery'),hint('Includes private business data and originals. A second folder on this drive cannot protect against drive loss.'),
        btn('Create and verify backup',async()=>{const r=await call('POST','/api/archive',{});alert('Verified '+r.photos+' photos · '+r.dir+' · Restored separately at '+r.restored)})),
       panel(title('Day close'),hint('Check travel expenses and returned stock. Count drawers before review. Save an immutable snapshot as of now.'),
        guide.blockers.length?hint('Resolve first · '+guide.blockers.join(', ')):guide.reports.some(r=>r.day===today)?hint('Snapshot saved today'):btn('Close today',async()=>{if(confirm('Save today’s closing totals?')){await cmd({type:'day.close'});await refresh()}}),
        ...guide.reports.map(r=>row(r.day,r.at,signed(r.snapshot.net)))),
       panel(title('Activity'),x.events.length?x.events.map(e=>row(hint(e.local_date+' · '+e.mode),e.kind+' · '+e.account,signed(e.amount))):hint('No transactions for this period.')));
   };
   clear(el).append(pageHead('Business results','One currency · movement by account',btn('Dashboard',()=>go('dashboard'))),
     row(field('From',from),field('To',to),field('Activity',mode),btn('Refresh',refresh,'primary')),report);
   await refresh();
 };
 VIEWS.returns=async el=>{
   const sales=await get('returns');
   clear(el).append(pageHead('Returns','Post a correction today. Original receipts stay unchanged.',btn('Dashboard',()=>go('dashboard'))));
   if(!sales.length){el.append(hint('No eligible receipts.'));return;}
   const pickSale=select(sales.map(x=>[x.id,x.number+' · '+money(x.total_cents)]),sales[0].id),detail=box('stack');
   pickSale.onchange=()=>{
     const sale=sales.find(x=>x.id===pickSale.value),items=[];
     if(sale.trade_id&&!sale.returns.length)items.push(['all','Reverse the entire trade']);
     if(!sale.trade_id)for(const line of sale.lines)for(let i=1;i<=line.qty_base;i++)
       if(!sale.returns.some(r=>r.line_id===line.id&&r.unit===i))items.push([line.id+':'+i,line.name+' · unit '+i]);
     const reason=input('reason'),account=pick('account',['cash','bank'],'cash'),choice=select(items,items[0]?.[0]);
     clear(detail).append(sale.returns.map(x=>hint('Recorded correction · '+money(x.refund))));
     if(!items.length){detail.append(hint('All units have been returned.'));return}
     detail.append(field('Return',choice),field('Payment account',account),field('Reason',reason),
       btn('Record return',async()=>{
         const [lineId,unit]=choice.value.split(':');
         const command={type:'sale.return',saleId:sale.id,account:account.value,lineId,unit:Number(unit||0),reason:reason.value};
         const review=await call('POST','/api/preview',command);
         if(!confirm((review.wouldDo||sale.number)+' · Record only. No bank payment will be sent.'))return;
         const out=await cmd(command);toast(out.summary);rerender();
       },'primary'));
   };
   el.append(panel(field('Receipt',pickSale),detail));pickSale.onchange();
 };
 VIEWS.watch=async el=>{
   const list=await get('watch'),d=details(),language=input('language','EN'),limit=cash('maximum'),floor=cash('minimum');
   const days=input('days',list.days,{type:'number',min:1,max:365}),quantity=input('quantity',1,{type:'number',min:1});
   clear(el).append(pageHead('Want list','Private · '+list.currency+' · Manual values work offline.',btn('Dashboard',()=>go('dashboard'))),
     box('grid cols-2',list.items.map(x=>panel(row(title(x.spec.name),badge(x.owned+' owned · '+x.quantity+' wanted')),
       hint([x.spec.set_name,x.spec.card_number,x.spec.variant,x.spec.language,x.spec.condition||x.spec.grader+' '+x.spec.grade].join(' · ')),
       pairs([['Maximum buy',money(x.max)],['Minimum sell',money(x.floor)]]),
       btn('Stop watching',async()=>{await cmd({type:'watch.stop',id:x.id});rerender()})))),
     panel(title('Track a variant'),d.el,box('formgrid',field('Language',language),field('Quantity wanted',quantity),
       field('Maximum buy',limit),field('Minimum sell',floor),field('Reference age limit for all trades (days)',days)),
       btn('Add to want list',async()=>{
         if(!limit.value||!floor.value)throw Error('Enter both private limits.');
         await cmd({type:'watch.add',...d.read(),language:language.value,days:Number(days.value),quantity:Number(quantity.value),maxCents:toCents(limit.value),floorCents:toCents(floor.value)});
         rerender();
       },'primary')));
 };
 VIEWS.packing=async el=>{
   const trip=await get('manifest');
   clear(el).append(pageHead('Packing list',trip?trip.destination+' · '+trip.status:'Select what travels with you.',btn('Dashboard',()=>go('dashboard'))));
   const send=async data=>{await cmd(data);rerender()};
   if(!trip){
     const products=[...await get('cards',{status:'in_stock'}),...await get('sealed')].filter(x=>['available','trade'].includes(x.availability));
     const destination=input('destination'),entries=products.map(x=>({x,qty:input('qty',0,{type:'number',min:0,max:x.qty??1})}));
     el.append(panel(field('Destination',destination),hint('Until arrival, checkout will be paused.'),
       entries.map(({x,qty})=>row(x.name+' · '+(x.storage_slot||x.set_name)+' · '+(x.qty??1)+' available',field('Pack',qty))),
       btn('Confirm packing list',()=>send({type:'manifest.pack',destination:destination.value,lines:entries.map(({x,qty})=>({productId:x.product_id,qty:Number(qty.value)})).filter(x=>x.qty)}),'primary')));
   }else if(trip.status==='packed'){
     el.append(panel(trip.lines.map(x=>row(x.name,'× '+x.qty)),btn('Arrived at destination',()=>send({type:'manifest.arrive',manifestId:trip.id}),'primary')));
   }else{
     const counts=trip.lines.map(x=>({x,qty:input('qty','',{type:'number',min:0}),reason:pick('reason',['matched','missing','damaged','found'],'matched')}));
     el.append(panel(title('Return count'),counts.map(({x,qty,reason})=>row(x.name+' · '+x.expected+' expected',field('Actual',qty),field('Difference',reason))),
       btn('Review and return',async()=>{
         if(counts.some(x=>!x.qty.value))throw Error('Count every item first.');
         if(confirm('Approve these counts and record any losses?'))await send({type:'manifest.return',manifestId:trip.id,counts:counts.map(({x,qty,reason})=>({productId:x.product_id,qty:Number(qty.value),reason:reason.value}))});
       },'primary')));
   }
 };
 VIEWS.phone=async el=>{
   const post=(action,c={})=>call('POST','/api/phone',{action,...c});
   const {items,devices,receipts}=await post('list');
   const back=input('return','',{type:'file'}),preview=box('stack');
   const line=r=>row(r.kind+' · '+r.name,hint(r.state+' · '+r.id.slice(0,8)),
    r.price!==undefined?'Phone '+money(r.price)+' / Mac '+money(r.current):r.total?r.qty+' × ETB · '+money(r.total):r.credit!==undefined?'Credit '+money(r.credit):'',
    r.photoId?btn('Review photo',()=>{S.phonePhoto={photoId:r.photoId,name:r.name};go('intake')}):null,
    r.result?.number||r.result?.lotId||'');
   const check=async()=>{
    clear(preview);
    const file=JSON.parse(await back.files[0].text());
    const x=await post('review',{file});
    if(x.replayed){preview.append(hint('Already reconciled'),...x.results.map(line));return}
    preview.append(hint(x.label+' · '+x.role+(x.expired?' · Expired. Confirm times manually.':'')),...x.rows.map(line),
      x.rows.some(r=>r.state==='conflict')?hint('Check stock and restore the agreed price before importing.'):
      btn('Accept return and release stock',async()=>{
       if(!confirm('Verify last file and physical count. Post cash to the current owner context today? ETBs are recorded intact at cost. Quotes and unallocated sales stay drafts.'))return;
       await post('settle',{file,digest:x.digest});rerender();
      },'primary'));
   };
   const file=input('pair','',{type:'file'}),role=pick('role',['helper','owner'],'helper');
   const rows=items.map(x=>({x,check:input(x.id,'',{type:'checkbox'})}));
   const exportFile=async(action,id)=>alert('Saved on CardShow · '+(await post(action,{id})).file);
   clear(el).append(pageHead('Pocket inventory','Offline · 12 hours · Keep files off cloud drives',btn('Dashboard',()=>go('dashboard'))),
    panel(title('1 · Prepare a device'),hint('Transfer the HTML privately. Open it in a browser with Web Crypto, create a device and return the public pairing file.'),btn('Save offline client',()=>exportFile('client'))),
    panel(title('2 · Assign up to 30 items'),hint('One unit each. The entire product stays on hold until reconciliation.'),field('Public request',file),field('Access',role),
     ...rows.map(({x,check})=>field(x.name+' · '+money(x.price)+' · '+x.id,check)),
     btn('Pair and reserve',async()=>{
      const {request}=JSON.parse(await file.files[0].text());
      const hash=await crypto.subtle.digest('SHA-256',Uint8Array.from(atob(request),c=>c.charCodeAt(0)));
      const label=Array.from(new Uint8Array(hash).slice(0,10),b=>b.toString(16).padStart(2,'0')).join('');
      if(!confirm('Does this match the device? '+label))return;
      await post('pair',{request,role:role.value,ids:rows.filter(r=>r.check.checked).map(r=>r.x.id)});rerender();
     },'primary')),
     panel(title('3 · Transfer and reconcile'),...devices.map(d=>row(d.label+' · '+d.role+' · '+d.status,hint(d.expires),
      d.status==='active'?btn('Save assignment',()=>exportFile('package',d.id)):null,
      d.status==='active'?btn('Revoke',async()=>{if(confirm('Block imports? Stock stays reserved.')){await post('revoke',{id:d.id});rerender()}}):btn('Confirm physical recount',async()=>{
       const note=prompt('Reconcile sales and stock manually first. Enter count and receipt references to release the hold.');
       if(note){await post('recount',{id:d.id,note});rerender()}
      })))),panel(title('4 · Import latest return'),field('Encrypted return',back),btn('Review file',check),preview),
      ...receipts.map(r=>panel(title(r.id),...r.results.map(line))));
 };
 const channels={agent:'OpenClaw',ui:'Shop app'};
 function activityRows(entries){
   if(!entries.length)return hint('No matching activity. Completed actions and requests appear here.');
   return entries.map(x=>{
     const when=new Date(x.at).toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
     return box('store-event',box('row wrap',badge(channels[x.channel],x.channel==='agent'?'brand':'info'),h('strong',{},x.actor_name),hint(when)),
       h('div',{},x.summary));
   });
 }
 function gatewayPanel(){
   const local=Boolean(S.pub.copilot);
   const states=row(hint(local?'Checking Copilot…':'Checking local gateways…'));
   const actor=S.me;
   const labels={online:'Online',starting:'Starting',slow:'Slow response',unavailable:'Unavailable',unknown:'Unverified'};
   async function refresh(){
     if(!states.isConnected)return;
     try{
       const r=await fetch(local?'/api/copilot':'/api/gateway-state',{cache:'no-store',signal:AbortSignal.timeout(5500)});
       if(!r.ok)throw Error();
       const info=await r.json();
       if(local){
         if(actor!==S.me||info.actorId!==actor.id||info.role!==actor.role||!info.connected)throw Error();
         clear(states).append(badge('Connected · '+actor.name,'brand'));
       }else clear(states).append(...Object.keys(info).map(k=>badge(({owner:'Owner',helper:'Helper',setup:'Onboarding',operations:'Owner & helper'})[k]+' · '+(info[k]==='on demand'?'On demand':labels[info[k]]||labels.unknown),info[k]==='online'?'brand':'warn')));
     }catch{clear(states).append(hint(local?'Copilot offline':'Gateway status unavailable'))}
     if(states.isConnected)setTimeout(refresh,15000);
   }
   setTimeout(refresh,0);
   return panel(title(local?'Local Copilot connection':'OpenClaw gateways'),states,hint('Local connection only. Before retrying a sale, check the receipt in Booth POS.'));
 }
 VIEWS.copilot=async el=>{
   const identity=S.me;
   const reply=answer=>h('div',{style:{whiteSpace:'pre-wrap',overflowWrap:'anywhere',lineHeight:'1.55'}},
     ...answer.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/g).map((part,i)=>i%2===0?part:
       part.startsWith('**')?h('strong',{},part.slice(2,-2)):h('code',{},part.slice(1,-1))));
   const text=h('textarea',{rows:4,placeholder:'Ask about a card, a trade or a sale…',maxlength:1800,'aria-label':'Message'});
   const inputPhoto=input('attachment','',{type:'file',accept:'image/jpeg,image/png'});
   const status=badge('Connecting…'),thread=box('stack'),preview=hint(''),tips=box('row wrap');
   const active=()=>S.me===identity&&thread.isConnected;
   let busy=false,attempt=null,displayed='';
   const read=async()=>{
     if(!active()||busy)return;
     try{
       const r=await fetch('/api/copilot',{cache:'no-store',signal:AbortSignal.timeout(6000)});
       if(r.status===401&&active()){location.reload();return}
       if(!r.ok)throw Error();
       const data=await r.json();if(!active()||busy)return;
       if(data.last&&data.last.role!==identity.role){location.reload();return}
       const last=data.last, pending=['checking','sending','waiting'].includes(last?.state);
       if(attempt&&last?.id===attempt.id){
         if(text.value.trim()===attempt.message&&inputPhoto.files?.[0]===attempt.file){
           text.value='';inputPhoto.value='';preview.textContent='';
         }
         attempt=null;
       }
       send.disabled=!data.connected||pending;
       status.textContent=pending?'Waiting for OpenClaw':data.connected?'Connected · '+identity.name:'Verifying role';
       status.className='chip '+(send.disabled?'warn':'brand');
       const stamp=[data.connected,last?.id,last?.state,last?.at].join('/');
       if(stamp===displayed)return;
       displayed=stamp;
       clear(thread);
       if(last&&!last.identity){
         const answer=last.answer||last.error||'Checking the latest request. Do not send it again.';
         const body=reply(answer);
         const question=last.message.length>220?h('details',{},
           h('summary',{},last.message.includes('?')&&last.message.indexOf('?')<110?last.message.split('?')[0]+'?':'View full request'),
           h('div',{style:{overflowWrap:'anywhere'}},last.message)):h('strong',{},last.message);
         thread.append(panel(hint('You'+(last.photo?' · Photo':'')),question,hint(last.model||'OpenClaw'),body));
         if(last.state==='review'||last.errors)thread.append(hint('Check the receipt or inventory before trying again.'));
       }else if(last?.error)thread.append(hint(last.error));
       for(const item of data.previous||[]){
         const summary=h('summary',{},item.message.slice(0,100));
         thread.append(h('details',{class:'card'},summary,reply(item.answer||item.error||'Check Store activity.')));
       }
     }catch{status.textContent='Offline · Manual checkout available';status.className='chip warn';send.disabled=true}
   };
   const send=h('button',{class:'btn primary',type:'button',onclick:async()=>{
     if(!text.value.trim()||busy||!active())return;
     busy=true;send.disabled=true;status.textContent='Sending…';
     try{
       const file=inputPhoto.files?.[0];
       const message=text.value.trim();
       if(!attempt||attempt.message!==message||attempt.file!==file)attempt={message,file,id:crypto.randomUUID()};
       const payload={message,id:attempt.id};
       if(file){
         if(file.size>1048576||!['image/png','image/jpeg'].includes(file.type))throw Error('Choose a JPEG or PNG up to 1 MB.');
         payload.photo=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(file)});
       }
       if(!active())return;
       const result=await call('POST','/api/copilot',payload);
       if(result.draft&&active()){
         S.binderDraft={identity,...result.draft};go('binder');return;
       }
       if(result.error)throw Error(result.error);
       if(text.value.trim()===message&&inputPhoto.files?.[0]===file){
         text.value='';inputPhoto.value='';preview.textContent='';
       }
       attempt=null;
     }catch(e){preview.textContent=e.message||'Check the last request before sending again.'}
     finally{busy=false;if(active())await read()}
   }},'Send');
   send.disabled=true;
   const examples=S.pub.copilot?(owner()?[['My binder','Which cards do I have in my binder?'],['My goals','Which cards am I still missing for my goals?'],['New binder','Create a binder called ']]:[['Find stock','What inventory can I show a customer?']]):[['Find stock','How many Aurora Booster Packs are available?'],['Check a trade','Evaluate this trade without settling it: '],['Last sale','What was the last sale? Do not make any changes.']];
   for(const [label,value] of examples)
     tips.append(btn(label,()=>{text.value=value;text.focus()}));
   clear(el).append(pageHead('Copilot',(owner()?'Owner':'Helper')+' · '+S.pub.business.name,status),thread,
     panel(title('Ask OpenClaw'),hint(S.pub.copilot?'DeepSeek receives your question and a snapshot of up to 50 items. Photos open a local draft for review.': 'Each request starts a new chat. DeepSeek may receive messages, photos and tool results. Use demo data only.'),tips,text,
       owner()?field('Card photo · JPEG or PNG up to 1 MB',inputPhoto):null,
       preview,row(S.pub.copilot&&owner()?btn('My Binder',()=>go('binder')):btn('Open Booth POS',()=>go('pos')),send)));
   const poll=async()=>{if(!active())return;await read();if(active())setTimeout(poll,4500)};
   poll();
 };
 VIEWS.storeActivity=async el=>{
   const data=await get('store-review');
   const filter=select([['all','All channels'],['agent','OpenClaw'],['ui','Shop app']],S.sourceChannel||'all',{name:'origin'});
   const list=box('stack');
   const draw=()=>{
     S.sourceChannel=filter.value;
     clear(list).append(...activityRows(data.entries.filter(x=>filter.value==='all'||x.channel===filter.value)));
   };
   filter.onchange=draw;
   clear(el).append(pageHead('Store activity','Last 30 shop actions · Includes requests that still need owner review',
     btn('Refresh',rerender),btn('Approvals',()=>go('approvals'),'primary')),
     gatewayPanel(),row(field('Source',filter),btn('Full audit log',()=>go('audit'))),panel(list));
   draw();
 };
 function featured(c,...children){
   const item=box('showpiece',...children);
   const open=()=>{S.caseView={query:c.name,compact:false,filters:{},scroll:0};go('showcase')};
   item.tabIndex=0;item.setAttribute('role','button');item.style.cursor='pointer';
   item.onclick=open;item.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();open()}};
   return item;
 }
 function storeShelf(data){
   const openCase=()=>{S.caseView=null;go('showcase')};
   return box('store-summary',
     btn('Cards · '+data.cards,openCase,'ghost'),
     btn('Sealed · '+data.sealed,()=>{S.caseView=null;S.sealedFocus=true;go('showcase')},'ghost'),
     hint('Cards & sealed at sticker'),h('strong',{},money(data.sticker)),
     btn('Store activity →',()=>go('storeActivity'),'ghost'));
 }
 VIEWS.dashboard=async el=>{
   const [p,cards,a,day,draft,lots,review]=await Promise.all([get('show-pnl'),get('cards',{status:'in_stock'}),get('approvals'),get('daily-activity'),get('intake-draft'),get('purchase-lots'),get('store-review')]);
   const away=day.mode!=='booth',visiting=day.mode==='visiting';
   const actions=box('daily-actions',...[['Buy','intake'],['Sell','pos'],['Trade','trade'],['Find','showcase']].map(([label,view])=>btn(label,()=>go(view),label==='Buy'?'primary':'')));
   const shortcuts=box('row wrap',btn('Packing list',()=>go('packing')),btn('Want list',()=>go('watch')),btn('Returns',()=>go('returns')));
   shortcuts.append(btn('Pocket',()=>go('phone')),btn('Business results',()=>go('ledger')));
   if(!away&&p?.fee)shortcuts.append(btn('Pay table fee from drawer',async()=>{
     if(!confirm('Record '+money(p.fee)+' paid from this drawer?'))return;
     await cmd({type:'fee.pay'});toast('Table fee recorded');rerender();
   }));
   if(draft)shortcuts.append(btn('Resume entry · '+(draft.name||'Draft'),()=>go('intake')));
   if(lots.some(x=>x.account==='due'))shortcuts.append(btn('Review unpaid lots',()=>go('lot')));
   const connection=badge('Local database connected','brand');
   const ping=async()=>{
     if(!connection.isConnected)return;
     try{
       const res=await fetch('/api/health',{cache:'no-store',signal:AbortSignal.timeout(3500)});
       const info=await res.json();
       if(!res.ok||info.mode!==S.pub.mode||info.shop!==S.pub.business.name)throw Error();
       if(!document.hidden&&connection.isConnected&&!document.querySelector('.modal')&&!S.cart?.length){
         const latest=await get('store-review');
         if(connection.isConnected&&S.view==='dashboard'&&latest.revision!==review.revision&&!document.querySelector('.modal')){
           rerender();return;
         }
       }
       connection.textContent='Local database connected';connection.className='chip brand';
     }catch{connection.textContent='Connection lost · Check before retrying';connection.className='chip warn'}
     if(connection.isConnected)setTimeout(ping,10000);
   };
   shortcuts.append(connection);setTimeout(ping,0);
   const home=box('stack',actions,shortcuts,storeShelf(review));
   const recent=panel(row(title('Latest store activity'),btn('View all activity',()=>go('storeActivity'))),...activityRows(review.entries.slice(0,5)));
   if(away){
     const net=key=>day.entries.filter(x=>x.account===key).reduce((n,x)=>n+x.amount,0);
     clear(el).append(pageHead(visiting?'Visiting':'Everyday',day.date+' · Private inventory',
       btn(visiting?'Switch to Everyday':'Switch to Visiting',async()=>{await cmd({type:'context.set',mode:visiting?'everyday':'visiting'});rerender()}),
       btn('Open booth',()=>go('shows'))),home,
       box('kpis',kpi('Cash flow',money(net('cash'))),kpi('Bank flow',money(net('bank'))),kpi('Cards on hand',cards.length),kpi('Awaiting review',a.length)),
       panel(title('Today’s activity'),day.entries.length?day.entries.map(x=>row(h('strong',{},x.kind),hint(x.account),x.account==='none'?'Quote only':money(x.amount))):hint('No activity in this mode yet. Buy, sell or trade without opening a show.')),
       row(title('Inventory'),btn('View all',()=>go('showcase'))),
       box('showcase',cards.slice(0,8).map(c=>featured(c,box('artframe',artwork(c)),title(c.name),money(c.sticker_price_cents)))),recent);
     return;
   }
   clear(el).append(pageHead(p?.show.name||'Booth overview',p?.show.venue||'Booth',btn('My shift',()=>go('shift'))),home,
     box('kpis',kpi('Net profit',money(p?.net)),kpi('Sales & trades',money(p?.revenue),(p?.saleCount??0)+' sales · '+(p?.tradeCount??0)+' trades'),kpi('Expected cash',money(p?.expected)),kpi('Cards on hand',cards.length),kpi('Awaiting review',a.length)),
     row(title('Featured cards'),btn('Show Case →',()=>go('showcase'))),box('showcase',[...cards].sort((a,b)=>Number(b.comp_source?.startsWith('pricecharting|'))-Number(a.comp_source?.startsWith('pricecharting|'))||b.sticker_price_cents-a.sticker_price_cents).slice(0,4).map(c=>featured(c,box('artframe',artwork(c),badge(grade(c),c.grader||'raw')),title(c.name),row(hint(c.set_name+' · '+c.card_number),h('b',{class:'case-price'},money(c.sticker_price_cents)))))),
     box('grid cols-2',panel(row(title('Owner review'),btn('Approvals',()=>go('approvals'))),a.length?a.map(x=>hint(x.reason)):hint('All caught up.')),panel(row(title('Show leaks'),btn('Show P&L',()=>go('shows'))),p?.leaks.length?p.leaks.map(hint):hint('No leaks detected.'))),recent);
 };
 const legacyInsights=VIEWS.insights;
 VIEWS.insights=async el=>{
   const [p,cards]=await Promise.all([get('show-pnl'),get('cards',{status:'in_stock'})]);
   if(!p)return legacyInsights(el);
   const basis=cards.reduce((a,c)=>a+c.buy_cost_cents,0);
   const sticker=cards.reduce((a,c)=>a+c.sticker_price_cents,0);
   const grouped=['raw','graded'].map(kind=>{
     const group=cards.filter(c=>c.grading===kind);
     const total=k=>group.reduce((n,c)=>n+c[k],0);
     return panel(title((kind==='raw'?'Raw singles':'Graded slabs')+' · '+group.length),pairs([['Cost basis',money(total('buy_cost_cents'))],['Sticker value',money(total('sticker_price_cents'))],['Below cost',String(group.filter(c=>c.buy_cost_cents>c.sticker_price_cents).length)]]));
   });
   clear(el).append(pageHead('Margins & leaks',p.show.name+' · Current inventory and realized show results',btn('Show P&L',()=>go('shows'))),
    box('kpis',kpi('Show gross profit',money(p.revenue-p.cogs)),kpi('Realized margin',p.revenue?((1-p.cogs/p.revenue)*100).toFixed(1)+'%':'—'),kpi('Inventory at cost',money(basis)),kpi('Potential gross profit',money(sticker-basis),'At sticker prices')),
    box('grid cols-2',grouped),panel(title('Show leaks'),p.leaks.length?p.leaks.map(x=>box('leak',x)):hint('No leaks detected.')));
 };
 const settings=VIEWS.settings;
 VIEWS.settings=async el=>{
   await settings(el);const r=await get('booth-rules');
   const fields=['tradeCreditPct','cashBuyPct','targetMarginPct','helperCapCents'].map(k=>cash(k,k==='helperCapCents'?r[k]/100:r[k]));
   el.prepend(panel(title('Booth rules'),box('formgrid',fields.map((f,i)=>field(['Trade credit %','Cash buy %','Target margin %','Helper limit ($)'][i],f))),btn('Save rules',async()=>{
     await cmd({type:'trade.rules',...Object.fromEntries(fields.map((f,i)=>[f.name,i===3?toCents(f.value):Number(f.value)]))});toast('Rules saved')
   },'primary')));
 };
 VIEWS.rules=async el=>{const r=await get('booth-rules');clear(el).append(pageHead('Booth rules'),panel(pairs([['Trade credit',r.tradeCreditPct+'%'],['Owner review above',money(r.helperCapCents)]]),hint('Ask the owner to approve exceptions before checkout.')))};
}
// Re-encode pixels locally so camera location and other EXIF fields never leave the browser.
export async function photoData(file,crop){
 if(file.size>8*1024*1024)throw Error('Choose an image up to 8 MB.');
 if(file.type==='image/svg+xml')return new Promise((resolve,reject)=>{
   const r=new FileReader();r.onload=()=>resolve(r.result.split(',')[1]);r.onerror=reject;r.readAsDataURL(file);
 });
 if(!['image/png','image/jpeg'].includes(file.type))throw Error('Choose PNG or JPEG.');
 const img=await createImageBitmap(file);
 try{
   const w=img.width,h=img.height;
   if(!w||!h||w*h>50000000)throw Error('Check image dimensions.');
   const width=crop?Math.min(w,h*63/88):w,height=crop?width*88/63:h;
   const scale=Math.min(1,2200/Math.max(width,height)),canvas=document.createElement('canvas');
   canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
   canvas.getContext('2d').drawImage(img,(w-width)/2,(h-height)/2,width,height,0,0,canvas.width,canvas.height);
   return canvas.toDataURL('image/jpeg',0.94).split(',')[1];
 }finally{img.close()}
}
