import {loadPreset} from './demo.mjs';
import {Shop} from './shop.mjs';
import {label} from './cards.mjs';
export function collector(file,{name='My Binder',owner='Collector',currency='USD',timezone=Intl.DateTimeFormat().resolvedOptions().timeZone}={}){
 const p=loadPreset('kanto-vault-collectibles');
 Object.assign(p.business,{name:label(name),type:'Personal binder',currency,timezone});
 p.products=[];p.suppliers=[];p.tableFeeCents=0;
 p.staff=[{id:'collector',name:label(owner),role:'owner'}];
 const s=Shop.create(file,p);
 s.setMeta('binder_mode','personal');
 return s;
}
