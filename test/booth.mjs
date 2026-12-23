import {Shop} from '../server/shop.mjs';
import {loadPreset} from '../server/demo.mjs';
export const raw={name:'Comet',setName:'Orbit',condition:'NM',grading:'raw',compCents:10000};
export function booth(){
 const s=Shop.create(':memory:',loadPreset('kanto-vault-collectibles'));
 const [o,a]=['owner','cashier'].map(role=>({...s.staffList().find(x=>x.role===role),channel:'ui'}));
 const run=(type,c={},actor=o)=>s.execute(actor,{type,...c});
 const show=run('show.open',{name:'Market',tableFeeCents:200}).result.showId;
 run('shift.open',{},o);run('shift.open',{},a);
 const add=(price=10000,extra={})=>run('card.intake',{...raw,buyCostCents:6000,stickerPriceCents:price,...extra}).result.cardId;
 const quote=(id,c={},actor=o)=>run('trade.quote',{outgoing:[id],incoming:[raw],...c},actor);
 return {s,o,a,run,quote,add,show};
}
