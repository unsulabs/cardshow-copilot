import {newId,fail} from './errors.mjs';
import {amount,label,insert} from './cards.mjs';
import {record} from './activity.mjs';
import {availability} from './access.mjs';

export const formats=['ETB','Pokémon Center ETB','Booster box','Booster pack','Collection','Case','Tin','Bundle'];
export function quantity(n){
 if(!Number.isSafeInteger(n)||n<1||n>10000)throw fail.bad('Enter a whole quantity from 1 to 10,000');
 return n;
}
export function receiveSealed(s,a,c,lot=null,via='purchase'){
 if(!s.profile.trade||a.role!=='owner'&&via!=='trade')throw fail.forbidden('Owner only');
 const id=newId('sealed'),at=s.nowIso(),qty=quantity(c.qty),units=quantity(c.units??1);
 const cost=amount(c.buyCostCents),price=amount(c.stickerPriceCents);
 const total=amount(qty*cost);
 if(!formats.includes(c.format)||!['intact','damaged'].includes(c.seal))throw fail.bad('Review packaging and seal');
 const sku=label(c.sku||id),name=label(c.name);
 s.run("INSERT OR IGNORE INTO categories VALUES('sealed','Sealed','piece',0,0,90,1)");
 insert(s,'products',{id,sku,name,category_id:'sealed',unit:'piece',price_cents:price,cost_cents:cost,min_stock:0,created_at:at,updated_at:at});
 insert(s,'catalog_units',{product_id:id,kind:'sealed'});
 if(c.photoId){
   if(!s.get('SELECT id FROM card_photos WHERE id=? AND uploaded_by=? AND card_id IS NULL AND id NOT IN (SELECT photo_id FROM sealed_photos)',c.photoId,a.id))
     throw fail.conflict('Choose a new photo for this lot');
   insert(s,'sealed_photos',{product_id:id,photo_id:c.photoId});
 }
 insert(s,'sealed_lots',{product_id:id,lot:lot||id,format:c.format,units,seal:c.seal,edition:label(c.setName),
   language:label(c.language||'EN'),storage_slot:label(c.storageSlot||'Unassigned')});
 insert(s,'stock_moves',{id:newId('mv'),product_id:id,at,qty,kind:via==='trade'?'trade_in':'purchase',ref_id:lot||id,unit_cost_cents:cost,by_id:a.id});
 if(!lot)record(s,a,'buy',id,c.account==='bank'?'bank':'cash',-total);
 return {result:{productId:id,qty},summary:'Added '+qty+' × '+name+' · '+c.format};
}
export const buySealed=(s,a,c)=>receiveSealed(s,a,c);
export function sealed(s,a){
 return s.all(`SELECT l.*,p.name,p.sku,p.price_cents,${a.role==='owner'?'CASE WHEN p.id NOT IN (SELECT product_id FROM pending_cost) THEN p.cost_cents END cost_cents,':''}
   (SELECT '/api/photos/'||photo_id FROM sealed_photos WHERE product_id=p.id) photo_path,
   (SELECT count(*)+1 FROM package_openings WHERE parent=p.id) next_unit,
   (SELECT SUM(qty) FROM stock_moves WHERE product_id=p.id) qty
   FROM sealed_lots l JOIN products p ON p.id=l.product_id WHERE p.active=1 ORDER BY p.created_at`)
   .map(x=>({...x,availability:availability(s,x.product_id)})).filter(x=>x.qty>0&&(a.role==='owner'||x.availability!=='personal'));
}
