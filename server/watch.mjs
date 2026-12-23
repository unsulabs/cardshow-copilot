import {fields,amount} from './cards.mjs';
import {newId,fail} from './errors.mjs';
import {quantity} from './sealed.mjs';
const items=s=>JSON.parse(s.meta('watch')||'[]');
export function addWatch(s,a,c){
 if(!Number.isInteger(c.days)||c.days<1||c.days>365)throw fail.bad('Choose 1–365 days');
 const {name,set_name,card_number,variant,language,grading,condition,grade,grader}=fields({...c,stickerPriceCents:0});
 const spec={name,set_name,card_number,variant,language,grading,condition,grade,grader};
 const row={id:newId('watch'),spec,quantity:quantity(c.quantity),max:amount(c.maxCents),floor:amount(c.floorCents)};
 s.setMeta('watch',JSON.stringify([...items(s),row]));s.setMeta('reference_days',String(c.days));
 return {result:row,summary:'Watching '+name+' · '+set_name};
}
export function stopWatch(s,a,c){
 const next=items(s).filter(x=>x.id!==c.id);
 if(next.length===items(s).length)throw fail.bad('Unknown watch');
 s.setMeta('watch',JSON.stringify(next));
 return {result:{stopped:true},summary:'Stopped watching a variant'};
}
export function watch(s){
 const cards=s.all("SELECT * FROM cards WHERE status='in_stock'");
 const norm=v=>String(v??'').trim().toLowerCase();
 return {days:Number(s.meta('reference_days')||7),currency:s.profile.business.currency,items:items(s).map(x=>({...x,
   owned:cards.filter(c=>Object.entries(x.spec).every(([k,v])=>norm(c[k])===norm(v))).length}))};
}
