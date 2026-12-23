const enc=new TextEncoder(),dec=new TextDecoder(),curve={name:'ECDH',namedCurve:'P-256'};
const b64=b=>(()=>{const a=new Uint8Array(b),chunks=[];for(let i=0;i<a.length;i+=16384)chunks.push(String.fromCharCode(...a.subarray(i,i+16384)));return chunks.join('')})();
const pack=b=>btoa(b64(b)),unpack=t=>Uint8Array.from(atob(t),c=>c.charCodeAt(0));
export async function device(){
 const pair=await crypto.subtle.generateKey(curve,true,['deriveKey']);
 const request=pack(await crypto.subtle.exportKey('raw',pair.publicKey));
 return {request,privateKey:await crypto.subtle.exportKey('jwk',pair.privateKey),queue:[]};
}
async function passwordKey(secret,salt){
 if(secret.length<16)throw Error('Use a separate passphrase of at least 16 characters');
 const base=await crypto.subtle.importKey('raw',enc.encode(secret),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function seal(key,obj,label){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(label)},key,enc.encode(JSON.stringify(obj)));
 return {iv:pack(iv),data:pack(data)};
}
export async function lock(phone,secret){
 const salt=crypto.getRandomValues(new Uint8Array(16));
 return {salt:pack(salt),...await seal(await passwordKey(secret,salt),phone,'vault1')};
}
async function openBox(key,file,label){
 return JSON.parse(dec.decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:unpack(file.iv),additionalData:enc.encode(label)},key,unpack(file.data))));
}
export async function unlock(file,secret){
 return openBox(await passwordKey(secret,unpack(file.salt)),file,'vault1');
}
async function session(phone,peer){
 const key=await crypto.subtle.importKey('jwk',phone.privateKey,curve,false,['deriveKey']);
 const pub=await crypto.subtle.importKey('raw',unpack(peer),curve,false,[]);
 return crypto.subtle.deriveKey({name:'ECDH',public:pub},key,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function receive(phone,file,now=Date.now()){
 if(phone.grant)throw Error('Return the existing assignment first');
 const grant=await openBox(await session(phone,file.peer),file,'grant1');
 if(grant.version!==1||now>=Date.parse(grant.expires))throw Error('Assignment expired');
 phone.peer=file.peer;phone.grant=grant;
}
export function enqueue(phone,entry,now=Date.now()){
 const {grant:g,queue}=phone;
 if(!g||now>=Date.parse(g.expires)||queue.length>=100)throw Error('Return this assignment to the owner');
 const item=g.items.find(x=>x.id===entry.product);
 const row={id:crypto.randomUUID(),at:new Date(now).toISOString(),kind:entry.kind,state:'draft'};
 const amount=n=>Number.isSafeInteger(n)&&n>=0&&n<=100000000;
 if(entry.kind==='cash'){
  row.product=entry.product;row.price=item?.price;
  if(item&&item.price>0&&(g.role==='owner'||item.price<=g.cap)&&!queue.some(x=>x.product===row.product&&x.state==='allocated'))row.state='allocated';
  if(!item)delete row.price;
 }else if(entry.kind==='quote'&&item&&amount(entry.credit)){
  Object.assign(row,{product:item.id,credit:entry.credit,difference:item.price-entry.credit});
 }else if(entry.kind==='buy'&&Number.isInteger(entry.qty)&&entry.qty>0&&entry.qty<=100&&amount(entry.total)&&entry.total>0&&entry.name?.trim()){
  Object.assign(row,{name:entry.name.trim().slice(0,80),qty:entry.qty,total:entry.total});
 }else if(entry.kind==='photo'&&entry.data?.length&&entry.data.length<=2000000){
  Object.assign(row,{name:entry.name?.trim().slice(0,80)||'Unidentified',data:entry.data});
 }else throw Error('Check item, amount and quantity');
 if(JSON.stringify([...queue,row]).length>12000000)throw Error('Return this queue before adding more');
 queue.push(row);return row;
}
export async function outbound(phone){
 const id=phone.grant.id;
 return {id,...await seal(await session(phone,phone.peer),{id,version:1,queue:phone.queue},'return1')};
}
