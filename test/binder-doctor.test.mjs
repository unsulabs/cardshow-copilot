import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
test('GL-40 missing storage stops setup and never installs tools',()=>{
 const result=spawnSync(process.execPath,['scripts/binder-doctor.mjs'],{env:{PATH:'',CARDSHOW_HOME:'/missing'},encoding:'utf8'});
 assert.equal(result.status,1);assert.match(result.stdout,/CHECK External storage/);assert.match(result.stdout,/CHECK Optional Docker/);
});
