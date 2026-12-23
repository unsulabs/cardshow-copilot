import {pathToFileURL} from 'node:url';
const ports={setup:18789,owner:18790,cashier:18791};
export async function probe(role,checks,timeout=3500){
 if(!Object.hasOwn(ports,role))throw Error('Unknown profile');
 const order=role==='setup'?['gateway','session','provider','identity']:['app','door','gateway','session','provider','sandbox','identity'];
 const result={role,port:ports[role],steps:[],ready:false,operational:false,manual:true};
 for(const stage of order){
  const start=performance.now(),c=new AbortController();
  let reason='mismatch',timer;
  try{
   if(!checks[stage]){reason='unverified';throw Error()}
   const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>{reason='timeout';c.abort();reject(Error())},timeout)});
   const ok=await Promise.race([Promise.resolve().then(()=>checks[stage](c.signal,role)),deadline]);
   if(ok===true)reason='ok';
  }catch{if(reason==='mismatch')reason='unavailable'}finally{clearTimeout(timer)}
  result.steps.push({stage,reason,ms:Math.round(performance.now()-start)});
  if(reason!=='ok')return {...result,failed:stage};
 }
 return {...result,ready:true,operational:role!=='setup',manual:false};
}
async function read(port,path,signal,headers={}){
 const response=await fetch('http://127.0.0.1:'+port+path,{signal,redirect:'error',headers});
 if(!response.ok)throw Error();
 return response.json();
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const roles=Object.keys(ports);
 const results=await Promise.all(roles.map(role=>probe(role,{
  app:async signal=>{
   const x=await read(4299,'/api/health',signal);
   return x.ok&&x.mode==='demo'&&x.shop==='Kanto Vault Collectibles'&&x.app==='cardshow-copilot';
  },
  door:async signal=>{
   const x=await read(4289,'/api/agent/health',signal,{'X-CardShow-Demo':'kanto-vault-collectibles'});
   return x.ok&&x.door==='agent'&&x.lockedDemo===true&&x.preset==='kanto-vault-collectibles';
  },
  gateway:async signal=>(await read(ports[role],'/healthz',signal)).ok===true
 })));
 console.log(JSON.stringify(results,null,2));
 if(results.some(x=>!x.ready))process.exitCode=2;
}
