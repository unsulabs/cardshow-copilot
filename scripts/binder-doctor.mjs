import {existsSync,accessSync,constants} from 'node:fs';
import {join} from 'node:path';
import {checkDisk} from '../server/storage.mjs';
import {spawnSync} from 'node:child_process';
const home=process.env.CARDSHOW_HOME;
const tasks={
 'Node 26+':()=>+process.versions.node.split('.')[0]>=26,
 'External storage':()=>checkDisk(home+'/tmp').ok,
 'SQLite':()=>!!process.getBuiltinModule('node:sqlite')?.DatabaseSync,
 'Application':()=>['server/index.mjs','public/app.js','server/shop.mjs'].every(p=>existsSync(p)),
 'Optional OpenClaw':()=>{accessSync(join(home,'tools/openclaw/bin/openclaw'),constants.X_OK);return true},
 'Optional OpenShell':()=>{accessSync(join(home,'state/openshell/openshell'),constants.X_OK);return true},
 'Optional Docker':()=>spawnSync('docker',['info','--format','{{.ServerVersion}}'],{timeout:30000}).status===0
};
for(const [name,check] of Object.entries(tasks)){
 let ok=false;try{ok=check()}catch{}
 console.log(ok?'OK':'CHECK',name);
 if(!ok&&!name.startsWith('Optional'))process.exitCode=1;
}
