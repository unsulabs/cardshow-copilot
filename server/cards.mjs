import {applyReference,sourceFor} from './market.mjs';
import {visualMatch} from './visual-match.mjs';
import { fail, newId } from './errors.mjs';
import { createHash } from 'node:crypto';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import {record} from './activity.mjs';
import {availability} from './access.mjs';

export const artwork = JSON.parse(readFileSync(new URL('../presets/photos/manifest.json', import.meta.url)));
export const current = s => s.get("SELECT * FROM shows WHERE status='open'");
export const shift = (s,a) => s.get("SELECT * FROM shifts WHERE cashier_id=? AND status='open'",a.id);
export function amount(n) {
  if (!Number.isSafeInteger(n) || n < 0 || n > 100000000) throw fail.bad('Enter a non-negative amount in cents');
  return n;
}
export function label(v) {
  if (typeof v!=='string'||!v.trim()||v.length>140) throw fail.bad('Enter a name or set (up to 140 characters)');
  return v.trim();
}
export function saveDraft(s,a,c) {
  const allowed=new Set('photoId name setName cardNumber variant grading condition grader grade certNumber cost price comp storage slot lang'.split(' '));
  if(!c.fields||typeof c.fields!=='object'||Array.isArray(c.fields))throw fail.bad('Missing draft fields');
  for(const [k,v] of Object.entries(c.fields)){
    if(!allowed.has(k)||typeof v!=='string'||v.length>180)throw fail.bad('Invalid draft field');
  }
  const id=c.fields.photoId;
  if(id&&!s.get('SELECT id FROM card_photos WHERE id=? AND uploaded_by=? AND card_id IS NULL',id,a.id))throw fail.bad('Photo unavailable');
  s.setMeta('intake_draft_'+a.id,JSON.stringify(c.fields));
  return {result:{saved:true},summary:'Intake draft saved'};
}
export function insert(s,table,values) {
  const keys=Object.keys(values);
  s.run('INSERT INTO '+table+' ('+keys.join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')',...Object.values(values));
}
export function fields(c) {
  const graded=c.grading==='graded';
  if (!graded && c.grading!=='raw') throw fail.bad('Select raw or graded');
  if (graded && (!['PSA','BGS','CGC','SGC'].includes(c.grader)||!Number.isInteger(+c.grade*2)||+c.grade<1||+c.grade>10||c.condition))
    throw fail.bad('Graded cards require a grader and grade from 1 to 10, without a raw condition');
  if (!graded && (!['NM','LP','MP','HP','DMG'].includes(c.condition)||c.grade||c.grader||c.certNumber))
    throw fail.bad('Raw cards require a condition and no grading details');
  if (!['case','binder','box'].includes(c.storageKind||'case')) throw fail.bad('Choose case, binder or box');
  if (!['normal','holo','reverse_holo','full_art','alt_art','sir','first_edition'].includes(c.variant||'normal')) throw fail.bad('Unknown variant');
  return {name:label(c.name),set_name:label(c.setName),set_code:c.setCode||null,card_number:c.cardNumber||null,
    variant:c.variant||'normal',language:c.language||'EN',grading:c.grading,condition:graded?null:c.condition,
    grader:graded?c.grader:null,grade:graded?String(c.grade):null,cert_number:c.certNumber||null,
    market_comp_cents:amount(c.marketCompCents??c.compCents??c.stickerPriceCents),
    storage_kind:c.storageKind||'case',storage_slot:c.storageSlot||''};
}
export function findCard(s,id) {
  if(s.get('SELECT 1 FROM pending_cost WHERE product_id=?',id??''))throw fail.conflict('Resolve lot cost first');
  const card=typeof id==='string' && s.get('SELECT * FROM cards WHERE id=?',id);
  if (!card || card.status!=='in_stock'||s.stockOf(card.product_id)!==1) throw fail.conflict('Card unavailable. Refresh the showcase.');
  return card;
}
export function inventory(s,a,q=new URLSearchParams()) {
  const pending=new Set(s.all('SELECT product_id FROM pending_cost').map(x=>x.product_id));
  return s.all('SELECT * FROM cards ORDER BY acquired_at DESC,rowid DESC').map(c=>{
    c.availability=availability(s,c.product_id);
    c.days=Math.max(0,Math.floor((s.clock()-Date.parse(c.acquired_at))/86400000));
    if(a.role==='owner') c.marginPct=c.sticker_price_cents?Math.round(1000*(1-c.buy_cost_cents/c.sticker_price_cents))/10:null;
    else delete c.buy_cost_cents;
    if(a.role==='owner'&&pending.has(c.product_id)){c.buy_cost_cents=null;c.marginPct=null;}
    return c;
  }).filter(c=>(a.role==='owner'||c.availability!=='personal')&&['grading','grader','set_name','storage_kind','status'].every(k=>!q.get(k)||c[k]===q.get(k))
    && c.days>=Number(q.get('days')||0) && (c.name+' '+c.card_number).toLowerCase().includes((q.get('q')||'').toLowerCase()));
}
export function intake(s,a,c,via='buy',ref=null) {
  c=applyReference(s,c);
  const refInfo=sourceFor(s,c);
  const values=fields(c),cost=amount(c.buyCostCents),price=amount(c.stickerPriceCents);
  const id=newId('card'),now=s.nowIso(),show=current(s);
  const category=s.get('SELECT id FROM categories WHERE active=1 ORDER BY (id=?) DESC,sort LIMIT 1',c.grading);
  if (!category) throw fail.bad('Add an inventory category first');
  if (values.cert_number && s.get("SELECT id FROM cards WHERE grader=? AND cert_number=? AND status='in_stock'",values.grader,values.cert_number)) throw fail.conflict('This certificate is already in stock');
  const variant=via==='opening'&&['binder','slab'].includes(c.demoVariant)?c.demoVariant+'/':'';
  let photo=Object.hasOwn(artwork,c.art)?'/cards/'+variant+c.art+'.svg':null;
  if(refInfo)photo=refInfo.photo;
  if(c.photoId) {
    if(!s.get('SELECT id FROM card_photos WHERE id=? AND card_id IS NULL AND id NOT IN (SELECT photo_id FROM sealed_photos)',c.photoId)) throw fail.bad('Upload a new photo');
    photo='/api/photos/'+c.photoId;
  }
  insert(s,'products',{id,name:values.name,category_id:category.id,unit:'piece',price_cents:price,cost_cents:cost,min_stock:0,created_at:now,updated_at:now});
  insert(s,'cards',{id,product_id:id,...values,buy_cost_cents:cost,sticker_price_cents:price,comp_source:refInfo?.source??(via==='opening'?'demo':'owner'),
    photo_path:photo,acquired_at:via==='opening'&&c.age?s.addDays(s.today(),-c.age):now,acquired_via:via,status:'in_stock',show_id:show?.id??null});
  if(c.photoId) s.run('UPDATE card_photos SET card_id=? WHERE id=?',id,c.photoId);
  if(via==='buy'&&!ref&&a.channel==='ui'){
    const draft=JSON.parse(s.meta('intake_draft_'+a.id)||'null');
    if(draft&&(draft.photoId?draft.photoId===c.photoId:draft.name===values.name))s.setMeta('intake_draft_'+a.id,'null');
  }
  insert(s,'stock_moves',{id:newId('mv'),product_id:id,at:now,qty:1,kind:via==='trade'?'trade_in':via==='buy'?'purchase':'opening',ref_id:ref||id,unit_cost_cents:cost,by_id:a.id});
  if(via==='buy'&&!ref)record(s,a,'buy',id,c.fromDrawer?'drawer':c.account==='bank'?'bank':'cash',-cost);
  if(via==='buy' && c.fromDrawer) {
    const drawer=shift(s,a);
    if(!show||drawer?.show_id!==show.id) throw fail.conflict('Open your show shift before buying with drawer cash');
    insert(s,'show_buys',{card_id:id,shift_id:drawer.id,show_id:show.id,amount:cost});
  }
  return {result:{cardId:id,photo},summary:'Added '+values.name+' at '+s.money(price)};
}

export function update(s,a,c,ctx) {
  const x=findCard(s,c.cardId);
  const price=amount(c.stickerPriceCents??c.newPriceCents??x.sticker_price_cents);
  if(price!==x.sticker_price_cents) insert(s,'price_changes',{id:newId('pc'),product_id:x.id,at:s.nowIso(),old_price_cents:x.sticker_price_cents,new_price_cents:price,reason:'Showcase reprice',by_id:a.id,approval_id:ctx.approved?.id??null});
  const data=fields({name:x.name,setName:x.set_name,cardNumber:x.card_number,setCode:x.set_code,grading:x.grading,grader:x.grader,grade:x.grade,condition:x.condition,certNumber:x.cert_number,language:x.language,variant:x.variant,storageSlot:x.storage_slot,storageKind:x.storage_kind,marketCompCents:x.market_comp_cents,...c});
  if(data.cert_number && s.get("SELECT id FROM cards WHERE grader=? AND cert_number=? AND status='in_stock' AND id<>?",data.grader,data.cert_number,x.id))throw fail.conflict('This certificate is already in stock');
  if(/^(tcgplayer|pricecharting)\|/.test(x.comp_source)&&['name','set_name','card_number','variant','grading','grader','grade','condition','language','market_comp_cents'].some(k=>x[k]!==data[k]))
    s.run("UPDATE cards SET comp_source='owner' WHERE id=?",x.id);
  s.run('UPDATE cards SET '+Object.keys(data).map(k=>k+'=?').join(',')+',sticker_price_cents=? WHERE id=?',...Object.values(data),price,x.id);
  s.run('UPDATE products SET name=?,price_cents=?,updated_at=? WHERE id=?',data.name,price,s.nowIso(),x.id);
  return {result:{cardId:x.id,stickerPriceCents:price},summary:data.name+' · '+s.money(price)};
}

const sha=b=>createHash('sha256').update(b).digest('hex');
export function upload(s,a,body) {
  const bytes=Buffer.from(String(body.data||''),'base64'),digest=sha(bytes);
  if(!bytes.length||bytes.length>8*1024*1024) throw fail.bad('Photo must be 8 MB or less');
  const demo=['art-1','art-3','art-7'].find(id=>sha(readFileSync(new URL('../presets/photos/'+id+'.svg',import.meta.url)))===digest);
  const ext=demo?'svg':bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'?'png':bytes[0]===255&&bytes[1]===216&&bytes[2]===255?'jpeg':null;
  if(!ext) throw fail.bad('Upload a JPEG, PNG or one of the original demo illustrations');
  const dir=join(dirname(s.file),'photos'),id=newId('photo'),path=join(dir,id+'.'+ext);
  mkdirSync(dir,{recursive:true,mode:0o700});
  writeFileSync(path,bytes,{flag:'wx',mode:0o600});
  let thumb=bytes,mime=demo?'image/svg+xml':'image/'+ext;
  if(!demo && process.platform==='darwin') {
    const out=join(dir,id+'-thumb.jpg');
    const r=spawnSync('/usr/bin/sips',['-Z','480','-s','format','jpeg',path,'--out',out],{timeout:10000});
    if(r.status!==0)throw fail.bad('Could not decode photo');
    thumb=readFileSync(out);mime='image/jpeg';
  }
  const match=!demo&&a.role==='owner'&&a.channel==='ui'
    ?visualMatch(s,{path,attachmentId:digest}).visualCandidate:null;
  const extracted=artwork[demo]||match||null;
  insert(s,'card_photos',{id,card_id:null,file_path:id+'.'+ext,mime,bytes:bytes.length,sha256:digest,uploaded_by:a.id,image_data:thumb.toString('base64'),extracted_json:JSON.stringify(extracted),created_at:s.nowIso()});
  s.audit(a,'photo.upload','Photo received',{id,bytes:bytes.length});
  return {id,extracted};
}
