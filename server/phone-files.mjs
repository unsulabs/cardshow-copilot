import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {destination} from './ledger.mjs';
import {review,settle,recount} from './reconcile.mjs';
import {packet,phones,issue,revoke} from './pocket.mjs';
import {fail} from './errors.mjs';
export function client(){
 const source=name=>readFileSync(new URL('../public/'+name,import.meta.url),'utf8');
 return source('phone.html').replace('<!--bundle-->',()=>'<script>'+source('pocket.js').replaceAll('export ','')+'\n'+source('phone-ui.js')+'</script>');
}
export function phoneAction(s,a,c){
 if(a.role!=='owner'||a.channel!=='ui')throw fail.forbidden('Private assignment');
 if(c.action==='review')return review(s,a,c.file);
 if(c.action==='settle')return settle(s,a,c.file,c.digest);
 if(c.action==='recount')return recount(s,a,c.id,c.note);
 if(c.action==='list')return {...phones(s,a),receipts:s.all('SELECT receipt FROM mobile_receipts ORDER BY rowid DESC LIMIT 30').map(x=>JSON.parse(x.receipt))};
 if(c.action==='revoke')return revoke(s,a,c.id);
 if(c.action==='pair')return issue(s,a,c);
 if(['client','package'].includes(c.action)){
  const html=c.action==='client',data=html?client():JSON.stringify(packet(s,a,c.id));
  const file=join(destination('phone'),html?'CardShow.html':'assignment.cardshow');
  writeFileSync(file,data,{mode:0o600,flag:'wx'});
  return {file};
 }
 throw fail.bad('Unknown phone action');
}
