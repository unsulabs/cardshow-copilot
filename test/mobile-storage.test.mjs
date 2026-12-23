import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,existsSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {Shop} from '../server/shop.mjs';
import {checkDisk} from '../server/storage.mjs';
test('GL-24 full, absent, alias and wrong user fail closed',()=>{
 const dir=mkdtempSync(join(tmpdir(),'disk-'));
 assert.equal(checkDisk(dir).ok,true);
 const missing=join(dir,'absent');
 assert.throws(()=>checkDisk(missing));assert(!existsSync(missing));
 symlinkSync(dir,join(dir,'link'));assert.throws(()=>checkDisk(join(dir,'link')));
 assert.throws(()=>checkDisk(dir,{free:0}),/space/);
 assert.throws(()=>checkDisk(dir,{uid:-1}));
});
test('GL-24 offline commit then abrupt exit and retry',()=>{
 const file=join(mkdtempSync(join(tmpdir(),'offline-')),'offline.db');
 const proc=spawnSync(process.execPath,['--input-type=module','-e',`
 import {Shop} from './server/shop.mjs';
 import {loadPreset} from './server/demo.mjs';
 globalThis.fetch=()=>{throw Error('Offline')};
 const s=Shop.create(process.argv[1],loadPreset('kanto-vault-collectibles'));
 const o={...s.staffList().find(x=>x.role==='owner'),channel:'ui'};
 s.execute(o,{type:'show.open',name:'Offline',commandId:'offline-001'});
 process.exit(41);`,file]);
 assert.equal(proc.status,41);
 const s=Shop.open(file),o={...s.staffList().find(x=>x.role==='owner'),channel:'ui'};
 assert.ok(s.execute(o,{type:'show.open',name:'Offline',commandId:'offline-001'}).replayed);
 assert.equal(s.get('select count(*) n from shows').n,1);
 s.close();
});
