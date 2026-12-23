import {inventory} from './cards.mjs';
import {sealed} from './sealed.mjs';
import {atTable} from './manifest.mjs';
import {fail} from './errors.mjs';
import {history} from './trades.mjs';

export function buyerTerms(s,a,id){
 const trade=history(s,a).find(x=>x.id===id&&!x.stale);
 if(!trade||a.role!=='owner'&&trade.quoted_by!==a.id)throw fail.forbidden('Review this offer first');
 const names=side=>trade.lines.filter(x=>x.side===side).map(x=>[x.name,x.card_number].filter(Boolean).join(' '));
 return {number:trade.number,give:names('in'),receive:names('out'),buyerPays:trade.incoming_cash_cents-trade.outgoing_cash_cents};
}

export function displayItems(s){
 const guest={role:'cashier'};
 const items=[];
 for(const c of inventory(s,guest,new URLSearchParams({status:'in_stock'}))){
   if(c.availability!=='available'||atTable(s,c.product_id)<1)continue;
   items.push({name:c.name,description:[c.set_name,c.card_number,c.language,c.variant,c.grader,c.grade,c.condition].filter(Boolean).join(' · '),price:c.sticker_price_cents,image:c.photo_path});
 }
 for(const x of sealed(s,guest)){
   if(x.availability==='available'&&atTable(s,x.product_id)>0)
     items.push({name:x.name,description:[x.edition,x.format,x.seal,x.language].join(' · '),price:x.price_cents,image:x.photo_path});
 }
 return items;
}
