import test from 'node:test';
import assert from 'node:assert/strict';
import {booth} from './booth.mjs';
import {createHumanServer} from '../server/http.mjs';
test('GL-13 buyer session only sees public fields after refresh, 1000 copies',async t=>{
 const {s,o,run,add}=booth();
 const hidden=add(50000,{name:'Personal secret'});
 run('stock.access',{productId:hidden,state:'personal',reason:'Collection'});
 for(let n=0;n<1000;n++)add(1500,{name:'Orbit '+n,storageSlot:'Private binder'});
 const manager={shop:s,mode:'demo',demo:true,generation:1};
 const app=createHumanServer({manager,publicDir:'public'});
 await new Promise(r=>app.listen(0,'127.0.0.1',r));t.after(()=>{app.close();s.close()});
 const url='http://127.0.0.1:'+app.address().port;
 const login=await fetch(url+'/api/session',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({demo:true,staffId:o.id})});
 const cookie=login.headers.get('set-cookie').split(';')[0];
 const req=(path,method='GET')=>fetch(url+'/api/'+path,{method,headers:{cookie}});
 assert.equal((await req('customer','POST')).status,200);
 for(let i=0;i<2;i++){
   const start=performance.now(),body=await (await req('public')).json();
   assert.equal(body.items.length,1000);assert.doesNotMatch(JSON.stringify(body),/cost|private|personal|staff|margin|profit/i);
   assert(body.items.find(x=>x.name==='Orbit 994'));console.log('1000 search and load ms',Math.round(performance.now()-start));
   assert.equal((await req('data/cards')).status,403);
   assert.equal((await req('command','POST')).status,403);
 }
 assert.equal((await req('session','DELETE')).status,200);
 assert.equal((await req('data/cards')).status,401);
});
