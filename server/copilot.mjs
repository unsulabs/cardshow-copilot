import {request} from 'node:http';
import {fail,ShopError} from './errors.mjs';
import {lstatSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {upload} from './cards.mjs';

export function profileSocket(manager){
 if((manager.demo!==false&&!manager.fixture)||manager.rehearsalPreset||!manager.dataDir||!manager.shop?.profile.trade)return;
 const profile=process.env.CARDSHOW_COPILOT_PROFILE;
 if(!profile||profile!==manager.dataDir||!profile.startsWith('/')||realpathSync(profile)!==profile)return;
 return join(profile,'assistant');
}
// The app session is the only selector. Never forward caller-supplied routing or RPC options.
export function shopMessage(manager,actor,input){
 const local=profileSocket(manager);
 if(!local&&(manager.rehearsalPreset!=='kanto-vault-collectibles'||manager.preset!==manager.rehearsalPreset||!manager.demo))
   throw fail.forbidden('Copilot is not configured for this profile');
 if(actor?.channel!=='ui'||!['owner','cashier'].includes(actor.role)||(local?
   !manager.shop.staffList().some(x=>x.role===actor.role&&x.id===actor.id):
   actor.id!==(actor.role==='owner'?'marco':'dana')))
   throw fail.forbidden('Check your shop identity');
 if(input===null)return {role:actor.role};
 if(!input||typeof input!=='object'||Object.keys(input).some(k=>!['message','id','photo'].includes(k)))
   throw fail.forbidden('Routing is managed by the shop');
 if(typeof input.id!=='string'||!/^[a-f0-9-]{36}$/.test(input.id)||typeof input.message!=='string'||!input.message.trim()||input.message.length>1800||/^\s*[/!]/.test(input.message))
   throw fail.bad('Send one short message without slash commands');
 if(input.photo!==undefined){
   if(actor.role!=='owner')throw fail.forbidden('Only the owner can attach photos');
   if(typeof input.photo!=='string'||input.photo.length>1400000||!/^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/.test(input.photo))throw fail.bad('Choose a JPEG or PNG under 1 MB');
 }
 return {role:actor.role,id:input.id,message:input.message.trim(),photo:input.photo};
}
export function photoDraft(manager,actor,input){
 const {photo,id}=shopMessage(manager,actor,input);
 if(!profileSocket(manager)||!photo)throw fail.bad('Choose a private profile photo');
 const s=manager.shop,key='binder_photo_'+actor.id+'_'+id;
 const existing=s.meta(key);
 if(existing)return JSON.parse(existing);
 const {id:photoId,extracted}=upload(s,actor,{data:photo.split(',')[1]});
 const draft={photoId,extracted};
 s.setMeta(key,JSON.stringify(draft));
 return draft;
}
export async function relay(manager,actor,input){
 const body=shopMessage(manager,actor,input),local=profileSocket(manager),dir=local||process.env.CARDSHOW_OWNER_STATE_DIR;
 if(local)body.actorId=actor.id;
 const offline=()=>new ShopError(503,'offline','Assistant unavailable. Check Store activity or Booth POS before retrying.');
 if(!local&&!/^\/Volumes\/CardShow\/evidence\/mobile-[A-Za-z0-9]+\/unified$/.test(dir||''))throw offline();
 const socketPath=join(dir,'copilot.sock');
 try{
   if(realpathSync(dir)!==dir||lstatSync(dir).mode&63||!lstatSync(socketPath).isSocket()||
      lstatSync(dir).uid!==process.getuid()||lstatSync(socketPath).uid!==process.getuid())throw offline();
   return await new Promise((resolve,reject)=>{
     const req=request({socketPath,method:'POST',path:'/turn',signal:AbortSignal.timeout(4500)},res=>{
       let t='';res.setEncoding('utf8');res.on('data',chunk=>{t+=chunk});res.on('error',reject);
       res.on('end',()=>{try{
         const answer=JSON.parse(t);
         if(res.statusCode!==200||local&&(answer.actorId!==actor.id||answer.role!==actor.role||
           answer.last&&(answer.last.role!==actor.role||answer.last.actorId!==actor.id)))throw offline();
         resolve(answer);
       }catch{reject(offline())}});
     });
     req.on('error',reject);req.end(JSON.stringify(body));
   });
 }catch{throw offline()}
}
