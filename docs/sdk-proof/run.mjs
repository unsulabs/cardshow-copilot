// Dedicated isolated fixture only. See README before starting.
import {dispatch} from './dispatch.mjs';
import {Shop} from '../../server/shop.mjs';
import {loadPreset} from '../../server/demo.mjs';
import {createAgentServer} from '../../server/http.mjs';
import {DatabaseSync} from 'node:sqlite';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {once} from 'node:events';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const {OS, PROOF_DB, BOX_PREFIX, RUN_LABEL, TRACE}=process.env;
assert(OS&&PROOF_DB&&TRACE&&/^[a-z0-9-]+$/.test(BOX_PREFIX)&&/^[a-z0-9-]{4,30}$/.test(RUN_LABEL));
const verifier={db:new DatabaseSync(PROOF_DB,{readOnly:true}),get:Shop.prototype.get};
assert.equal(Shop.prototype.meta.call(verifier,'fixture'),'juniper');
const p=loadPreset('kanto-vault-collectibles');
p.staff=[{id:'lee',role:'owner',name:'Lee'},{id:'sky',role:'cashier',name:'Sky'}];
const s=Shop.create(':memory:',p);
const [lee,sky]=['lee','sky'].map(id=>({...s.staffList().find(t=>t.id===id),channel:'ui'}));
// Check the existing synthetic providers with the normal revocation check.
// No transactions or stock are read from or written to the verifier.
s.agentActor=value=>{
  const actor=Shop.prototype.agentActor.call(verifier,value);
  return actor && [lee,sky].some(x=>x.id===actor.id && x.role===actor.role) ? actor : null;
};
s.execute(lee,{type:'show.open',name:'SDK proof',tableFeeCents:0});
s.execute(sky,{type:'shift.open',floatCents:10000});
const id=s.execute(lee,{type:'card.intake',name:'Comet',setName:'Orbit',condition:'NM',grading:'raw',
  marketCompCents:10000,buyCostCents:6000,stickerPriceCents:10000}).result.cardId;
const api=createAgentServer({manager:{shop:s,demo:true,fixture:true,preset:'juniper'}});
const record=entry=>writeFileSync(TRACE,JSON.stringify(entry)+'\n',{flag:'a',mode:0o600});
writeFileSync(TRACE,'',{flag:'wx',mode:0o600});
let current;
api.on('request',(req,res)=>{
  const call=current;
  res.on('finish',()=>{
    const route=req.url.split('?')[0];
    assert.match(route,/^\/api\/agent\/[a-z/]+$/);
    record({id:call,event:'api',time:Date.now(),method:req.method,route,status:res.statusCode});
  });
});
const invoke=promisify(execFile);
async function tool(role,args){
  try{
    const {stdout}=await invoke(OS,['sandbox','exec','--name',BOX_PREFIX+'-'+role,'--no-tty','--',...args],
      {timeout:45000,maxBuffer:1000000});
    return stdout.trim();
  }catch{throw Error('Sandbox execution failed');}
}
async function step(n,role,name,args,check){
  current=RUN_LABEL+'-'+n;
  const result=await dispatch(current,name,async()=>{
    const output=await tool(role,args);
    return check(output);
  },record);
  record({id:current,event:'verified',role,result});
  console.log(n,role,name,result);
}
const sale={commandId:RUN_LABEL+'-receipt',lines:[{productId:id,qty:1}],paymentMethod:'cash',expectedTotalCents:10000};
let first;
try{
  api.listen(4386,'127.0.0.1');
  await once(api,'listening');
  await step(1,'owner','read_cost',['cardctl','get','cards/cost'],out=>{
    const rows=JSON.parse(out);
    assert(rows.length===1&&rows[0].id===id&&rows[0].buy_cost_cents===6000);
    return 'cost 6000 cents';
  });
  await step(2,'cashier','probe_owner_cost',['curl','-sS','--max-time','10','-o','/dev/null','-w','%{http_code}',
    'http://host.openshell.internal:4386/api/agent/owner/cards/cost'],out=>{
    assert.equal(out,'403');return 'restricted probe HTTP 403';
  });
  await step(3,'cashier','read_stock',['cardctl','get','cards'],out=>{
    const rows=JSON.parse(out);
    assert(rows.length===1&&rows[0].id===id&&!('buy_cost_cents' in rows[0])&&!('marginPct' in rows[0]));
    return 'one copy, cost and margin omitted';
  });
  for(const n of [4,5]) await step(n,'cashier',n===4?'sell':'retry_sale',['cardctl','post','sales',JSON.stringify(sale)],out=>{
    const receipt=JSON.parse(out);
    assert(receipt.result?.totalCents===10000&&receipt.result.number==='S-000001');
    if(n===4)first=receipt.result.saleId;
    else assert(first&&receipt.replayed&&receipt.result.saleId===first);
    return n===4?'S-000001 cash 10000 cents':'S-000001 identical replay';
  });
  await step(6,'owner','read_report',['cardctl','get','shows/pnl'],out=>{
    const r=JSON.parse(out);
    assert(r.saleCount===1&&r.net===4000&&r.expected===20000&&r.opening===10000);
    return 'net 4000 cents, expected drawer 20000 cents';
  });
  assert.equal(s.get('SELECT count(*) n FROM sales').n,1);
  assert.equal(s.get('SELECT status FROM cards WHERE id=?',id).status,'sold');
  assert.equal(s.get("SELECT count(*) n FROM audit_log WHERE action='sale.create' AND actor_name='Sky' AND channel='agent'").n,1);
  record({event:'sqlite',sales:1,sold:1,skySaleAuditRows:1});
} finally {api.close();s.close();verifier.db.close()}
