import {randomBytes} from 'node:crypto';
import {existsSync,mkdirSync,writeFileSync,realpathSync} from 'node:fs';
import {spawn,execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {Shop} from '../server/shop.mjs';
import {target,loadBinding} from './binder-target.mjs';
import {checkDisk} from '../server/storage.mjs';
const env=process.env,dir=env.CARDSHOW_COPILOT_PROFILE;
checkDisk(dir);
target(dir);loadBinding(dir);
const db=Shop.open(dir+'/shop.db'), roster=db.staffList(),currency=db.profile.business.currency;db.close();
if(!roster.length||new Set(roster.map(r=>r.role)).size!==roster.length)throw Error('Bind one active account per role');
const root=join(dir,'assistant'),state=join(root,env.BINDER_RECOVERY==='1'?'recovery-4':'clean');
process.umask(0o077);
mkdirSync(state,{recursive:true});
mkdirSync(join(state,'home'),{recursive:true});const file=join(state,'openclaw.json');
const model='opencode-go/deepseek-v4.1-flash';
const list=roster.map(({role,id})=>{
 const workspace=join(state,'work-'+role);
 mkdirSync(workspace,{recursive:true});
 return {id:'binder-'+role,workspace,model,tools:{deny:['*']}};
});
const config={logging:{file:join(root,'runtime.log')},gateway:{mode:'local',bind:'loopback',port:18790,auth:{mode:'token'},http:{endpoints:{chatCompletions:{enabled:true}}},controlUi:{enabled:false}},
 agents:{defaults:{model:{primary:model},skipBootstrap:true,heartbeat:{every:'0m'}},list},tools:{deny:['*']},plugins:{allow:['opencode-go']},discovery:{mdns:{mode:'off'}}};
if(!existsSync(file))writeFileSync(file,JSON.stringify(config),{mode:0o600,flag:'wx'});
if(!env.OPENCODE_API_KEY)throw Error('Model key unavailable');
const token=randomBytes(32).toString('hex');
const proc=spawn(env.BINDER_RUNTIME,['--import',process.cwd()+'/scripts/ground-typebox.mjs','--import',env.NEW+'/packed.mjs',env.PK+'/openclaw.mjs','gateway','run'],{cwd:state,env:{...env,HOME:join(state,'home'),OPENCLAW_HOME:join(state,'home'),OPENCLAW_STATE_DIR:state,OPENCLAW_CONFIG_PATH:file,OPENCLAW_GATEWAY_TOKEN:token,OPENCLAW_SKIP_CHANNELS:'1',OPENCLAW_LOG_DIR:root,NODE_COMPILE_CACHE:join(root,'cache')},stdio:'inherit'});
delete env.OPENCODE_API_KEY;
process.on('SIGTERM',()=>proc.kill('SIGTERM'));
proc.on('exit',code=>process.exit(code??1));
for(let i=0;i<1200;i++){
 const ready=await fetch('http://127.0.0.1:18790/readyz',{signal:AbortSignal.timeout(1500)}).then(r=>r.ok).catch(()=>false);
 if(ready){
  const pid=execFileSync('/usr/sbin/lsof',['-nP','-tiTCP:18790','-sTCP:LISTEN'],{encoding:'utf8'}).trim();
  if(+pid!==proc.pid&&+execFileSync('ps',['-p',pid,'-o','ppid='])!==proc.pid)throw Error('Different listener');
  console.log('Binder gateway ready',model);
  const {serve}=await import('./binder-relay.mjs');
  await serve({root,roster,token,currency});break;
 }
 await wait(1500);
 if(i===1199)proc.kill('SIGTERM');
}
