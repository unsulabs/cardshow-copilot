// Only the locked local Kanto rehearsal. Never send operational data from another profile.
import {readFileSync,writeFileSync,appendFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as wait} from 'node:timers/promises';
import {identityHistory} from './identity-history.mjs';
import {verifyIdentity} from './verify-identity.mjs';
import {guard} from './demo-guard.mjs';
const e=process.env,role=e.ROLE,task=process.argv[2],run=e.RUN;
const port={setup:18789,owner:18790,cashier:18791}[role];
guard({dir:join(run,'walking'),demo:true,app:'4299',agent:'4289',preset:'kanto-vault-collectibles'});
const root=join(run,'roles-v3/openclaw/shopkeeper-'+role);
if(!port||e.OPENCLAW_STATE_DIR!==root||realpathSync(root)!==root||e.OPENCLAW_CONFIG_PATH!==join(root,'ground.json')||e.SHOP_MODEL!=='opencode-go/deepseek-v4.1-flash')throw Error('Unverified rehearsal profile');
const health=await (await fetch('http://127.0.0.1:4299/api/health',{redirect:'error',signal:AbortSignal.timeout(5000)})).json();
if(health.mode!=='demo'||health.shop!=='Kanto Vault Collectibles')throw Error('Wrong booth');
const door=await (await fetch('http://127.0.0.1:4289/api/agent/health',{headers:{'X-CardShow-Demo':'kanto-vault-collectibles'},signal:AbortSignal.timeout(5000),redirect:'error'})).json();
if(!door.lockedDemo||door.preset!=='kanto-vault-collectibles')throw Error('Wrong agent door');
const agentId='shop-'+role,expected={setup:'onboard-booth',owner:'cardshow-owner',cashier:'cardshow-helper'}[role];
const questions={identity:role==='setup'?'You are the onboarding interviewer. Ask one question about a fictional card booth. Do not use tools or make changes.':'Use exec exactly once with command cardctl get me. Report the business, role and staff name exactly as returned. Do not write anything.'};
if(!['skills',...Object.keys(questions)].includes(task))throw Error('Unknown task');
const file=join(run,'29-'+role+'-'+task+'-'+Date.now()+'.txt'),start=Date.now();
writeFileSync(file,'Kanto demo · '+role+' · '+port+' · '+task+'\n',{flag:'wx',mode:0o600});
function note(line){
 const safe=String(line).replace(/[\r\n]+/g,' ').slice(0,1200);
 const msg=/bearer|password|\bpin\b|token|api.key|secret|credential|[a-z0-9_+-]{36,}/i.test(safe)?'[sensitive output withheld]':safe;
 appendFileSync(file,(Date.now()-start)+'ms '+msg+'\n');
}
try{
 // Import only the SDK's gateway RPC export on the verified distribution.
 const sdk=readFileSync(join(e.PK,'dist/plugin-sdk/gateway-runtime.js'),'utf8');
 const {callGatewayFromCli}=sdk.includes('n as callGatewayFromCli,t as addGatewayClientOptions}from"../gateway-rpc-Dqv1BZwN.mjs"')
   ?{callGatewayFromCli:(await import(e.PK+'/dist/gateway-rpc-Dqv1BZwN.mjs')).n}
   :await import(e.PK+'/dist/plugin-sdk/gateway-runtime.js');
 note('Gateway SDK loaded');
 const rpc=async(name,data)=>{
   const t=Date.now();
   try{return await callGatewayFromCli(name,{json:true,port:String(port)},data,{timeoutMs:240000,progress:false})}
   finally{note(name+' elapsed '+(Date.now()-t)+' ms')}
 };
 const until=Date.now()+2100000;
 let online=false;
 while(Date.now()<until){
   try{const h=await fetch('http://127.0.0.1:'+port+'/readyz',{redirect:'error',signal:AbortSignal.timeout(3000)});if(h.ok){
     const state=await h.json();
     if(state.ready){
       if(state.agentDatabases&&(state.agentDatabases?.length!==1||state.agentDatabases[0].agentId!==agentId))throw Error('Wrong gateway agent');
       online=true;break;
     }
   }}catch(err){if(err.message==='Wrong gateway agent')throw err}
   await wait(5000);
 }
 if(!online)throw Error('Gateway readiness deadline exceeded');
 note('Gateway ready confirmed');
 const roster=await rpc('agents.list',{});
 if(roster.agents?.length!==1||roster.agents[0].id!==agentId)throw Error('Wrong gateway roster');
 note('Verified gateway agent '+agentId);
 const skills=await rpc('skills.status',{agentId,projection:'names'});
 if(!skills.skills?.some(x=>x.name===expected))throw Error('Missing role skill');
 note('Role skill verified '+expected);
 if(task==='skills')process.exit(0);
 const sessionKey='agent:'+agentId+':kanto-'+randomUUID();
 const before=await rpc('chat.history',{sessionKey,agentId,limit:1});
 if(!Array.isArray(before.messages)||before.messages.length)throw Error('New session is not empty');
 note('Empty session verified before dispatch');
 const message=questions[task]+' Reply in English. Use only command for exec, no timeout or cwd. Stop on unexpected errors.';
 const ack=await rpc('chat.send',{agentId,sessionKey,message,timeoutMs:420000,idempotencyKey:randomUUID()});
 note('User '+message);note('Gateway '+ack.status);
 if(['error','failed','aborted'].includes(ack.status))throw Error('Chat send failed');
 const deadline=Date.now()+480000;
 while(Date.now()<deadline){
  await wait(10000);
  const msgs=(await identityHistory(rpc,{sessionKey,agentId},wait,note)).messages||[],i=msgs.findLastIndex(x=>x.role==='user');
  if(i<0)continue;
  const turn=msgs.slice(i+1),last=turn.at(-1);
  if(last?.stopReason==='error')throw Error(last.errorMessage||'Model error');
  if(last?.role!=='assistant'||last.stopReason==='toolUse'||last.content?.some?.(x=>x.type==='toolCall'))continue;
  const answer=last.content?.filter?.(x=>x.type==='text').map(x=>x.text).join(' ')||'';
  note('Model '+last.model);note('Assistant '+answer);
  const tools=turn.filter(x=>x.role==='toolResult');
  note('Tool results '+tools.length);
  if(!answer||!String(last.model).includes('deepseek-v4.1-flash')||tools.some(x=>x.isError))throw Error('Unverified turn');
  verifyIdentity(role,turn);
  note('Verified');process.exit(0);
 }
 throw Error('Response deadline exceeded');
 }catch(err){
 const failure=String(err.message||'');
 note('Failure '+(/SessionMutationFactsUnavailable|Session access facts are unavailable/.test(failure)?'Session access unavailable before dispatch':/worker task timed out/i.test(failure)?'Gateway worker timed out':failure));
 process.exit(1)
}
