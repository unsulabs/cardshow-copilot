import {artwork,intake} from './cards.mjs';
export const booths={
 'kanto-vault-collectibles':{icon:'◆',tagline:'Singles & graded cards'},
 'binder-boosters-weekend':{icon:'◈',tagline:'Weekend binder trades'},
 'midwest-slab-exchange':{icon:'◇',tagline:'High-value slabs'}
};
export function seedBooth(s,p,id){
 const [owner,helper]=p.staff.map(({id,name,role})=>({id,name,role,channel:'ui'}));
 const small=id.startsWith('binder'),big=id.startsWith('midwest');
 const run=(type,body={},a=owner)=>s.execute(a,{type,...body}).result;
 run('show.open',{name:small?'Riverwalk Market':big?'Midwest Collector Expo':'Kanto Card Show · Saturday',venue:'Hall B',tableFeeCents:p.tableFeeCents});
 run('shift.open');run('shift.open',{},helper);
 const cards=Object.values(artwork).map((c,i)=>{
   const price=(small?12+i*2:big?450+50*i:[260,600,45,185,86,140,12,77,128,215,72,20,95,51,64,116][i])*100;
   const stockCert=c.certNumber?.replace('DEMO-4','DEMO-3');
   const spec=small?{grading:'raw',condition:'NM',grade:null,grader:null,certNumber:null}:big?{grading:'graded',grader:'PSA',grade:'10',condition:null,certNumber:'EX-'+(900+i)}:{certNumber:stockCert};
   return s.tx(()=>intake(s,owner,{...c,...spec,demoVariant:small?'binder':big?'slab':null,age:i*8+1,stickerPriceCents:price,marketCompCents:price+1500,buyCostCents:Math.round(price*(big?0.53:0.68)),storageKind:small||i===6||i===11?'binder':'case',storageSlot:i===6?'Binder 2 · slot 7':(small?'Binder 1':'Case A')+' · slot '+(i+4)},'opening').result.cardId);
 });
 const sale=(i,paymentMethod,a)=>run('sale.create',{lines:[{productId:cards[i],qty:1}],paymentMethod},a);
 sale(12,'cash',helper);sale(14,'card',owner);
 const deal=(i,price,a)=>run('trade.quote',{outgoing:[cards[i]],incoming:[{...artwork['art-3'],storageKind:'box',storageSlot:'Intake tray',compCents:price}],incomingCashCents:500},a);
 const t=deal(15,small?5000:big?140000:15000,owner);
 run('trade.complete',{tradeId:t.id});
 deal(big?8:1,small?4000:big?110000:80000,helper);
}
