import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {relay,shopMessage} from '../server/copilot.mjs';
const owner={id:'lee',role:'owner',channel:'ui'};
const assistant={id:'sky',role:'cashier',channel:'ui'};
const dir=mkdtempSync(tmpdir()+'/bc-');
const m={dataDir:dir,demo:false,shop:{profile:{trade:{}},staffList:()=>[owner,assistant]}};
process.env.CARDSHOW_COPILOT_PROFILE=dir;
test('GL-37 private profile socket outside the rehearsal',async t=>{
 mkdirSync(dir+'/assistant',{mode:0o700});
 const server=createServer(async(req,res)=>{
  let text='';for await(const data of req)text+=data;
  res.end(text);
 });
 await new Promise(resolve=>server.listen(dir+'/assistant/copilot.sock',resolve));
 t.after(()=>server.close());
 assert.deepEqual(await relay(m,owner,null),{role:'owner',actorId:'lee'});
 assert.throws(()=>shopMessage({...m,dataDir:dir+'/other'},owner,null));
});
test('GL-38 two active identities, no caller routing, no stale cross-user response',async t=>{
 const input={id:crypto.randomUUID(),message:'My binder'};
 for(const user of [owner,assistant]){
  assert.equal(shopMessage(m,user,input).role,user.role);
  assert.throws(()=>shopMessage(m,{...user,id:'disabled'},input));
  assert.throws(()=>shopMessage(m,user,{...input,actorId:'other'}));
 }
 assert.throws(()=>shopMessage(m,{...assistant,role:'owner'},input));
 const server=createServer((req,res)=>res.end(JSON.stringify({actorId:'lee',role:'owner'})));
 await new Promise(resolve=>server.listen(dir+'/assistant/copilot.sock',resolve));
 t.after(()=>server.close());
 await assert.rejects(relay(m,assistant,null),{status:503});
});
import {photoDraft} from '../server/copilot.mjs';
import {collector} from '../server/collector.mjs';
import {readFileSync} from 'node:fs';
test('GL-71 isolated photo request, confirmation, no duplicate',()=>{
 const shop=collector(dir+'/shop.db');
 const manager={...m,shop},a={...shop.staffList()[0],channel:'ui'};
 const photo='data:image/png;base64,'+Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=','base64').toString('base64');
 const input={photo,id:crypto.randomUUID(),message:'Save privately'};
 const first=photoDraft(manager,a,input);
 assert.deepEqual(photoDraft(manager,a,input),first);
 assert.equal(shop.all('SELECT * FROM cards').length,0);
 const id=shop.execute(a,{type:'binder.change',op:'add',name:'Sky',setName:'Sun',photoId:first.photoId}).result.id;
 assert.equal(shop.get('SELECT card_id FROM card_photos').card_id,id);
 assert.throws(()=>photoDraft(manager,assistant,input));shop.close();
});
