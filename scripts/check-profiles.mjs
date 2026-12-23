import {readFileSync,statSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const root=process.env.SHOP_OPENCLAW_HOME;
assert(root.startsWith('/Volumes/CardShow/evidence/mobile-')&&realpathSync(root)===root);
for(const [role,port] of [['setup',18789],['owner',18790],['cashier',18791]]){
 const dir=join(root,'openclaw','shopkeeper-'+role);
 assert.equal(statSync(dir).mode&63,0);
 const source=readFileSync(join(dir,'openclaw.json'),'utf8');
 const names=Array.from(source.matchAll(/^\s*"(shop-[\w-]+)":\s*\{/gm),x=>x[1]);
 assert.deepEqual(names,['shop-'+role]);
 assert(source.includes('port: '+port)&&source.includes('primary: "opencode-go/deepseek-v4.1-flash"'));
 if(role!=='setup'){
  const policy=join(root,'openshell',role==='owner'?'owner-policy.yaml':'helper-policy.yaml');
  const yaml=readFileSync(policy,'utf8');
  assert(source.includes(policy)&&source.includes('backend: "openshell"')&&source.includes('mode: "all"'));
  assert(source.includes('SHOP_ROLE: "'+role+'"')&&source.includes('SHOP_DEMO_PRESET: "kanto-vault-collectibles"'));
  assert(source.includes('host.openshell.internal:4289'));
  assert.deepEqual([...yaml.matchAll(/\bport: (\d+)/g)].map(m=>m[1]),['4289']);
 }else assert(!source.includes('SHOP_URL'));
 console.log('Static role and model check',role,port);
}
