import {Shop,SYSTEM} from '../server/shop.mjs';
import {target,bind} from './binder-target.mjs';
import {execFileSync} from 'node:child_process';
import {realpathSync,writeFileSync} from 'node:fs';
import {readFileSync} from 'node:fs';
const [dir,port,group]=process.argv.slice(2);
const s=Shop.open(target(dir));
if(s.meta('fixture')!=='juniper'&&s.pinSetupState().needed)throw Error('Complete browser sign-in setup first');
bind(dir,s,group,port);
function os(args,env={}){
 try{return execFileSync(process.env.OS,args,{encoding:'utf8',stdio:['ignore','pipe','pipe'],env:{...process.env,...env},timeout:180000})}
 catch(e){console.error(args.slice(0,2).join(' '),e.status,e.signal,String(e.stderr).match(/already exists|not found|timeout|unavailable|invalid|connection refused|permission denied|unknown argument/i)?.[0]||'failed');process.exit(1)}
}
for(const person of s.staffList()){
 const role=person.role,name=group+'-'+role,provider=name+'-access';
 const file=dir+'/'+name+'.yaml';
 let policy=readFileSync('openshell/'+(role==='owner'?'owner':'helper')+'-policy.yaml','utf8').replace('port: 4175','port: '+port).replace('provider: shop-'+role+'-token','provider: '+provider);
 if(!policy.includes('provider: '+provider)||policy.includes('port: 4175'))throw Error('Policy mismatch');
 writeFileSync(file,policy,{flag:'wx',mode:0o600});
 os(['provider','create','--name',provider,'--type','shopkeeper-assistant','--credential','SHOP_AGENT_TOKEN'],{SHOP_AGENT_TOKEN:s.issueAgentToken(SYSTEM,person.id,name).token});
 console.log(name,'provider created');
 os(['sandbox','create','--name',name,'--from','cardshow-binder:gl39','--policy',file,'--provider',provider,'--no-auto-providers','--env','SHOP_ROLE='+role,'--env','SHOP_URL=http://host.openshell.internal:'+port,'--no-tty','--detach','--','sleep','infinity']);
 console.log(name,'created');
}
s.close();
