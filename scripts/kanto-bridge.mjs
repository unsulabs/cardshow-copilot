// Dedicated, local-only Kanto operator. No gateway credentials are sent to browsers.
import {readFileSync,writeFileSync,appendFileSync,realpathSync,statSync,chmodSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {setTimeout as pause} from 'node:timers/promises';
import {verifyIdentity} from './verify-identity.mjs';
import {identityHistory} from './identity-history.mjs';
import {completedTurn} from './kanto-result.mjs';
import {guard} from './demo-guard.mjs';
const {U,PK,RUN,SHOP_MODEL,OPENCLAW_STATE_DIR,OPENCLAW_CONFIG_PATH}=process.env;
const cycle=process.env.CARDSHOW_CYCLE||'walking';
if(!['walking','repeat','stage'].includes(cycle))throw Error('Unknown rehearsal');
guard({dir:join(RUN,cycle),demo:true,app:'4299',agent:'4289',preset:'kanto-vault-collectibles'});
if(U!==join(RUN,'unified')||realpathSync(U)!==U||statSync(U).mode&63||U!==OPENCLAW_STATE_DIR||OPENCLAW_CONFIG_PATH!==join(U,'ground.json')||SHOP_MODEL!=='opencode-go/deepseek-v4.1-flash')throw Error('Wrong demo profile');
const socket=join(U,'copilot.sock'),log=join(U,cycle==='walking'?'turns.jsonl':cycle+'-turns.jsonl'),timing=join(U,'latency.log');
const note=s=>appendFileSync(timing,new Date().toISOString()+' '+s+'\n',{mode:0o600});
const profiles={owner:'shop-owner',cashier:'shop-cashier'};
const states=new Map(),seen=new Set(),verified=new Set();
const proofs=new Map();
const recent=new Map();
function remember(item){
 if(item.identity)return;
 recent.set(item.role,[item,...(recent.get(item.role)||[]).filter(x=>x.id!==item.id)].slice(0,5));
}
function record(role,row){
 const item={...row,role,at:new Date().toISOString()};
 appendFileSync(log,JSON.stringify(item)+'\n',{mode:0o600});
 states.set(role,item);seen.add(row.id);
 remember(item);
}
if(existsSync(log))for(const line of readFileSync(log,'utf8').trim().split('\n')){
 const row=JSON.parse(line);seen.add(row.id);states.set(row.role,row);
 remember(row);
 if(row.identity&&row.state==='answered')proofs.set(row.role,row);
}
const sensitive=/bearer\s|password|\bpin\b|token|api.key|secret|credential|[a-z0-9_+-]{40,}/i;
const safe=s=>sensitive.test(s)?'Sensitive text withheld':s.slice(0,2500);
const sdk=readFileSync(join(PK,'dist/plugin-sdk/gateway-runtime.js'),'utf8');
if(!sdk.includes('n as callGatewayFromCli,t as addGatewayClientOptions}from"../gateway-rpc-Dqv1BZwN.mjs"'))throw Error('Unexpected SDK version');
const rpcClient=(await import(PK+'/dist/gateway-rpc-Dqv1BZwN.mjs')).n;
async function rpc(method,data){
 const t=Date.now();
 try{return await rpcClient(method,{json:true,port:'18790'},data,{timeoutMs:240000,progress:false})}
 finally{note(method+' '+(Date.now()-t)+' ms')}
}
async function target(){
 const check=async url=>{
   const r=await fetch(url,{headers:{'X-CardShow-Demo':'kanto-vault-collectibles'},redirect:'error',signal:AbortSignal.timeout(45000)});
   if(!r.ok)throw Error('Target unavailable');
   return r.json();
 };
 const [h,d,g]=await Promise.all([check('http://127.0.0.1:4299/api/health'),check('http://127.0.0.1:4289/api/agent/health'),check('http://127.0.0.1:18790/readyz')]);
 if(!g.ready||h.mode!=='demo'||h.shop!=='Kanto Vault Collectibles'||!d.lockedDemo||d.preset!=='kanto-vault-collectibles')throw Error('Target unavailable');
}
function reason(e){
 const m=String(e.message);
 for(const k of ['Identity mismatch','Unverified identity command','Invalid sandbox response','Unverified provider response','Target unavailable','History pending','Missing skill','Unexpected agents','Role mismatch','Session mismatch','No final text'])if(m===k)return m;
 if(/timed out|timeout/i.test(m))return 'Gateway timeout';
 if(/SessionMutation|session access/i.test(m))return 'Session unavailable';
 if(/limit|too large|size|attachment/i.test(m))return 'Attachment or request limit';
 return 'Gateway request failed';
}
function dispatchFailed(sessionKey){
 const path=join(U,cycle==='walking'?'shared1.log':'shared3.log');
 if(!existsSync(path)||statSync(path).size>4000000)return false;
 return readFileSync(path,'utf8').split('\n').some(line=>
   line.includes('[diagnostic] message dispatch completed:')&&line.includes('sessionKey='+sessionKey+' ')&&
   line.includes('outcome=error')&&line.includes('WorkerTaskError: worker task timed out'));
}
async function turn({role,id,message,photo},identity=false){
 const agentId=profiles[role],sessionKey='agent:'+agentId+':kanto-'+id;
 const base={id,message:safe(message),photo:!!photo,identity};
 const save=(state,extra={})=>record(role,{...base,state,...extra});
 save('checking');
 try{
   await target();
   if(identity){
     const skills=await rpc('skills.status',{agentId,projection:'names'});
     if(!skills.skills?.some(x=>x.name===(role==='owner'?'cardshow-owner':'cardshow-helper')))throw Error('Missing skill');
   }else if(!verified.has(role))throw Error('Role mismatch');
   const before=await identityHistory(rpc,{sessionKey,agentId},pause,note);
   if(!Array.isArray(before.messages)||before.messages.length)throw Error('Session mismatch');
   const payload={sessionKey,agentId,message:message+'\nRespond in concise English. This is an existing booth. Skip introductions, onboarding and unrelated questions. Never print internal identifiers for attachments.',timeoutMs:480000,idempotencyKey:id};
   if(photo){
     const [prefix,content]=photo.split(',');
     const mimeType=prefix.slice(5,-7);
     payload.attachments=[{type:'image',mimeType,fileName:mimeType==='image/png'?'card.png':'card.jpg',content}];
   }
   save('sending');
   const ack=await rpc('chat.send',payload);
   if(!['started','in_flight','ok','accepted'].includes(ack.status))throw Error('Unexpected receipt');
   save('waiting');
   const deadline=Date.now()+600000;
   while(Date.now()<deadline){
     await pause(3000);
     let local;
     try{local=completedTurn(U,role,id)}catch(e){if(!/busy|locked/i.test(e.message))throw e}
     if(!local&&dispatchFailed(sessionKey))throw Error('Session access timed out');
     if(!local&&Date.now()<deadline-30000)continue;
     const history=local?{messages:[{role:'user'},...local]}:await identityHistory(rpc,{sessionKey,agentId},pause,note);
     const items=history.messages||[],i=items.findLastIndex(x=>x.role==='user');
     if(i<0)continue;
     const msgs=items.slice(i+1),last=msgs.at(-1);
     if(last?.stopReason==='error')throw Error(last.errorMessage||'Model failed');
     if(last?.role!=='assistant'||last.stopReason!=='stop')continue;
     if(identity)verifyIdentity(role,msgs);
     if(last.provider!=='opencode-go'||last.model!=='deepseek-v4.1-flash')throw Error('Unverified provider response');
     const answer=(last.content||[]).filter(x=>x.type==='text').map(x=>x.text).join(' ').trim();
     if(!answer)throw Error('No final text');
     const tools=msgs.filter(x=>x.role==='toolResult');
     if(identity)verified.add(role);
     save('answered',{answer:safe(answer),model:last.model,tools:tools.length,errors:tools.filter(x=>x.isError).length});
     note(role+' '+(identity?'identity':'turn')+' verified provider, tools '+tools.length);
     return;
   }
   throw Error('History pending');
 }catch(err){save('review',{error:reason(err)});note(role+' '+reason(err)+' at '+states.get(role).at)}
}
const service=createServer(async(req,res)=>{
 const reply=data=>{res.writeHead(200,{'Content-Type':'application/json'});res.end(JSON.stringify(data))};
 try{
   if(req.method!=='POST'||req.url!=='/turn')throw Error();
   let s='';for await(const part of req){s+=part;if(s.length>1500000)throw Error()}
   const data=JSON.parse(s),{role,id}=data;
   if(!Object.hasOwn(profiles,role))throw Error();
   const item=recent.get(role)?.[0]||states.get(role);
   if(id){
     if(verified.size!==2||!verified.has(role))return reply({error:'Waiting for role verification'});
     if(seen.has(id)&&item?.id!==id)return reply({error:'Request already received. Check the receipt.'});
     if(!seen.has(id)){
       if(['checking','sending','waiting'].includes(item?.state))return reply({error:'A request is still pending.'});
       if(typeof data.message!=='string'||sensitive.test(data.message))return reply({error:'Do not send credentials.'});
       void turn(data);
     }
   }
   const connected=verified.size===2&&verified.has(role);
   const history=connected?recent.get(role)||[]:[];
   return reply({cycle,connected,last:history[0]||states.get(role)||null,previous:history.slice(1)});
 }catch{reply({error:'Invalid local request'})}
});
note('Starting local bridge checks');
await target();
note('Local app, agent door and operational gateway responded');
const roster=await rpc('agents.list',{});
if(roster.agents?.map(x=>x.id).sort().join(',')!=='shop-cashier,shop-owner')throw Error('Unexpected agents');
note('Two operational agents, no onboarding');
const boot=process.env.CARDSHOW_REATTACH;
if(boot){
 if(!/^shared[0-9]+$/.test(boot))throw Error('Check gateway');
 const pid=readFileSync(join(U,boot+'.pid'),'utf8').trim();
 const listener=execFileSync('/usr/sbin/lsof',['-t','-iTCP:18790','-sTCP:LISTEN'],{encoding:'utf8'}).trim();
 const ready=await (await fetch('http://127.0.0.1:18790/readyz')).json();
 if(listener!==pid||!ready.ready||!Number.isFinite(ready.uptimeMs))throw Error('Wrong gateway');
 for(const [role,r] of proofs){
   if(!(Date.parse(r.at)>Date.now()-ready.uptimeMs))continue;
   verifyIdentity(role,completedTurn(U,role,r.id));
   verified.add(role);
   note(role+' reverified original sandbox response on same gateway');
 }
}
service.listen(socket,()=>chmodSync(socket,0o600));
process.on('SIGTERM',()=>service.close(()=>process.exit(0)));
for(const role of ['cashier','owner']){
 if(verified.has(role))continue;
 const identify=()=>turn({role,id:randomUUID(),message:'Run exactly one exec command: cardctl get me. Report only business, role and staff name. Do not write anything. Reply in English.'},true);
 await identify();
 const check=states.get(role);
 if(check?.identity&&check.state==='review'&&dispatchFailed('agent:'+profiles[role]+':kanto-'+check.id)){
   note(role+' previous dispatch failed before confirmation. Retrying read-only identity once.');
   await pause(5000);
   await identify();
 }
}
note('Identity checks completed '+verified.size+'/2');
