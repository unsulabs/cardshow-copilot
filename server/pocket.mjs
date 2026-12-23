import {createECDH,createCipheriv,createDecipheriv,randomBytes,createHash} from 'node:crypto';
import {newId,fail} from './errors.mjs';
import {restrict} from './access.mjs';
import {rules} from './trades.mjs';
const owner=a=>{if(a.role!=='owner'||a.channel!=='ui')throw fail.forbidden('Owner app only')};
const fingerprint=key=>createHash('sha256').update(key).digest('hex').slice(0,20);
export function phones(s,a){
 owner(a);
 const items=s.all('SELECT p.id,p.name,p.price_cents price FROM products p JOIN catalog_units u ON u.product_id=p.id WHERE p.active=1 AND p.id NOT IN (SELECT product_id FROM pending_cost) ORDER BY p.name').filter(x=>{
  try{restrict(s,x.id);return s.stockOf(x.id)>0}catch{return false}
 });
 return {items,devices:s.all("SELECT id,label,role,expires,status FROM mobile_grants WHERE status!='closed'")};
}
export function issue(s,a,c){
 owner(a);
 return s.tx(()=>{
  if(!['owner','helper'].includes(c.role)||!Array.isArray(c.ids)||c.ids.length>30||new Set(c.ids).size!==c.ids.length||typeof c.request!=='string'||c.request.length!==88)throw fail.bad('Check pairing and selection');
  const key=Buffer.from(c.request,'base64'),ec=createECDH('prime256v1'),peer=ec.generateKeys('base64');
  if(key.length!==65||key[0]!==4)throw fail.bad('Invalid device');
  let shared;
  try{shared=ec.computeSecret(key)}catch{throw fail.bad('Invalid device')}
  const id=newId('mobile'),label=fingerprint(key),expires=new Date(+s.clock()+43200000).toISOString();
  const available=phones(s,a).items;
  const items=c.ids.map(k=>{
   const x=available.find(i=>i.id===k);
   if(!x)throw fail.conflict('Stock unavailable');
   return {...x,quantity:1};
  });
  const grant={id,label,version:1,role:c.role,expires,items,currency:s.profile.business.currency,cap:c.role==='helper'?rules(s).helperCapCents:null};
  s.run("INSERT INTO mobile_grants VALUES(?,?,?,?,?,'active',?,?,?)",id,label,c.role,expires,JSON.stringify(grant),peer,shared.toString('base64'),s.today());
  for(const x of items)s.run('INSERT INTO mobile_stock VALUES(?,?)',id,x.id);
  s.audit(a,'phone.pair','Assigned '+items.length+' items',{id,label,role:c.role});
  return {id,label,expires};
 });
}
function active(s,a,id){
 owner(a);
 const row=s.get('SELECT * FROM mobile_grants WHERE id=?',id);
 if(row?.status!=='active')throw fail.conflict('Unknown, closed or revoked assignment');
 return row;
}
export function packet(s,a,id){
 const r=active(s,a,id);
 if(s.nowIso()>=r.expires)throw fail.conflict('Expired assignment');
 const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(r.shared,'base64'),iv);
 cipher.setAAD(Buffer.from('grant1'));
 const data=Buffer.concat([cipher.update(r.grant_json),cipher.final(),cipher.getAuthTag()]);
 return {peer:r.peer,iv:iv.toString('base64'),data:data.toString('base64')};
}
export function revoke(s,a,id){
 active(s,a,id);
 return s.tx(()=>{
  s.run("UPDATE mobile_grants SET status='revoked',shared='' WHERE id=?",id);
  s.audit(a,'phone.revoke','Access revoked. Recount before release',{id});
  return {id,status:'revoked'};
 });
}
export function accept(s,a,file){
 const r=active(s,a,file.id);
 try{
  const data=Buffer.from(file.data,'base64'),d=createDecipheriv('aes-256-gcm',Buffer.from(r.shared,'base64'),Buffer.from(file.iv,'base64'));
  d.setAAD(Buffer.from('return1'));d.setAuthTag(data.subarray(-16));
  const x=JSON.parse(Buffer.concat([d.update(data.subarray(0,-16)),d.final()]));
  if(x.id!==r.id||x.version!==1||!Array.isArray(x.queue)||x.queue.length>100)throw Error();
  return x;
 }catch{throw fail.bad('Incomplete or invalid phone return')}
}
