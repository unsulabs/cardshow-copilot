import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {guard} from '../scripts/demo-guard.mjs';
import {createAgentServer} from '../server/http.mjs';
test('GL-01 locked demo rejects missing, wrong or stale identities before auth',async t=>{
 const manager={demo:true,rehearsalPreset:preset,preset};
 const srv=createAgentServer({manager});
 await new Promise(resolve=>srv.listen(0,'127.0.0.1',resolve));
 t.after(()=>srv.close());
 const url='http://127.0.0.1:'+srv.address().port+'/api/agent/';
 const check=async (name,route='health')=>(await fetch(url+route,{headers:name?{'X-CardShow-Demo':name}:{}})).status;
 assert.equal(await check(''),409);
 assert.equal(await check('other','owner/me'),409);
 assert.equal(await check(preset),200);
 manager.preset='other';
 assert.equal(await check(preset),409);
});
const preset='kanto-vault-collectibles';
test('GL-01 reject missing or unsafe destination before curl',()=>{
 for(const url of ['', 'http://127.0.0.1:4175','http://other:4189','http://127.0.0.1:4189/path']){
 const r=spawnSync('/bin/sh',['openshell/cardctl','health'],{env:{PATH:'/nonexistent',SHOP_ROLE:'owner',SHOP_URL:url,SHOP_DEMO_PRESET:preset}});
 assert.equal(r.status,2);
 }
});
test('GL-01 dedicated external demo with explicit ports and identity',()=>{
 const run=process.env.RUN;
 const root=mkdtempSync(join(/^\/Volumes\/CardShow\/evidence\/mobile-[A-Za-z0-9]+$/.test(run||'')?run:tmpdir(),'guard-'));
 const config={demo:true,dir:root,app:'4199',agent:'4189',preset};
 assert.equal(guard(config),root);
 const link=join(root,'alias');symlinkSync(root,link);
 for(const bad of [{demo:false},{dir:link},{dir:'/Volumes/CardShow/data/live'},{agent:'4175'},{app:'4174'},{app:'4189'},{preset:'other'},{agent:undefined}])assert.throws(()=>guard({...config,...bad}));
});
