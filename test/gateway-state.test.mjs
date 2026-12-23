import test from 'node:test';
import assert from 'node:assert/strict';
import {gatewayState} from '../server/gateway-state.mjs';
import {booth} from './booth.mjs';
import {createHumanServer} from '../server/http.mjs';
test('GL-29 gateway check never sends credentials or exposes remote details',async()=>{
 const urls=[];
 const states=await gatewayState(async(url,opts)=>{
   urls.push(url);
   assert.equal(opts.method,'GET');assert.equal(opts.credentials,'omit');assert.equal(opts.redirect,'error');
   if(url.includes('18791'))throw new DOMException('late','TimeoutError');
   const ready=url.includes('18790');
   return Response.json({ready,agentDatabases:[{agentId:ready?'shop-owner':'shop-setup'}],internal:'private'},{status:ready?200:503});
 });
 assert.deepEqual(states,{owner:'online',setup:'starting',helper:'slow'});
 assert.deepEqual(urls,[18789,18790,18791].map(port=>'http://127.0.0.1:'+port+'/readyz'));
 assert.equal((await gatewayState(async()=>Response.json({ready:true,coreReady:true}))).helper,'online');
 assert.equal((await gatewayState(async()=>Response.json({ready:true,agentDatabases:[{agentId:'shop-owner'}]}))).helper,'unknown');
 assert.equal((await gatewayState(async()=>{throw Error()})).owner,'unavailable');
});
test('GL-29 gateway state is unavailable to helpers and visitors',async t=>{
 const {s,a}=booth();
 const app=createHumanServer({manager:{shop:s,mode:'demo',demo:true,generation:1},publicDir:'public'});
 await new Promise(r=>app.listen(0,'127.0.0.1',r));t.after(()=>{app.close();s.close()});
 const url='http://127.0.0.1:'+app.address().port;
 assert.equal((await fetch(url+'/api/gateway-state')).status,401);
 const login=await fetch(url+'/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({demo:true,staffId:a.id})});
 const cookie=login.headers.get('set-cookie').split(';')[0];
 assert.equal((await fetch(url+'/api/gateway-state',{headers:{cookie}})).status,403);
});
