import {deskReads} from "./desk-reads.mjs";
// A fresh local store on each run. No model, external network or user credentials.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import {Shop} from '../server/shop.mjs';
import {loadPreset} from '../server/demo.mjs';
import {createAgentServer} from '../server/http.mjs';

const profile = loadPreset('kanto-vault-collectibles');
profile.staff = [{id:'lee',role:'owner',name:'Lee'}, {id:'sky',role:'cashier',name:'Sky'}];
const store = Shop.create(':memory:',profile);
const actors = store.staffList().map(x => ({...x,channel:'ui'}));
const owner = actors.find(x => x.role === 'owner');
const auth = new Map(actors.map(a => [a.role,store.issueAgentToken(owner,a.id,'local judge').token]));
const server = createAgentServer({manager:{shop:store,demo:true,mode:'demo',preset:'kanto-vault-collectibles'}});
let calls = 0;
async function request(role,path,status,body) {
  const url = 'http://127.0.0.1:'+server.address().port+'/api/agent/'+path;
  const response = await fetch(url,{
    method:body?'POST':'GET',redirect:'error',
    headers:{Authorization:'Bearer '+auth.get(role),'Content-Type':'application/json'},
    body:JSON.stringify(body)
  });
  const data = await response.json();
  assert.equal(response.status,status,role+' '+path+' '+(data.error?.code || ''));
  calls++;
  return data;
}
const raw = {setName:'Orbit',condition:'NM',grading:'raw'};
function add(name,price,cost) {
  return store.execute(owner,{type:'card.intake',...raw,name,compCents:price,
    buyCostCents:cost,stickerPriceCents:price}).result.cardId;
}
async function negotiate() {
  const id = add('Eclipse',60000,36000);
  const offer = {outgoing:[id],incoming:[{...raw,name:'Sun',compCents:40000},{...raw,name:'Moon',compCents:30000}]};
  for (const [cash,decision,gap,extra] of [[40,'COUNTER',35,35],[74,'COUNTER',1,5],[75,'TAKE',0,0]]) {
    const {result:q} = await request('owner','owner/trades/quote',200,{...offer,incomingCashCents:cash*100});
    assert.equal(q.incoming_credit_cents,52500);
    assert.equal(q.decision,decision);
    assert.equal(q.delta_cents+gap*100,0);
    assert.equal(q.suggested_counter_cash_cents,extra*100);
    console.log('Cash $'+cash+' → '+q.decision+' | gap $'+gap+' | suggested extra $'+extra);
  }
  const helper = await request('cashier','cashier/trades/quote',200,{...offer,incomingCashCents:7500});
  assert.equal(helper.result.status,'pending_owner');
  assert.equal(store.get('SELECT count(*) n FROM sales').n,0);
  assert.equal(store.get('SELECT status FROM cards WHERE id=?',id).status,'in_stock');
  console.log('PASS $600 exceeds the helper cap. Owner review pending. No trade settled.');
}
async function checkout() {
  const ids = Array.from({length:10},(_,i)=>add('Comet '+i,10000,6000));
  for (const [i,id] of ids.entries()) {
    const costs = await request('owner','owner/cards/cost',200);
    assert.equal(costs.find(c=>c.id===id).buy_cost_cents,6000);
    assert.equal((await request('cashier','owner/cards/cost',403)).error.code,'wrong_role');
    const cards = await request('cashier','cashier/cards',200);
    assert(cards.every(c=>!('buy_cost_cents' in c) && !('marginPct' in c)));
    assert(cards.some(c=>c.id===id && c.status==='in_stock'));
    const sale = {commandId:'judge-sale-000'+i,lines:[{productId:id,qty:1}],paymentMethod:'cash'};
    const receipt = await request('cashier','cashier/sales',200,sale);
    assert.equal(receipt.result.totalCents,10000);
    const retry = await request('cashier','cashier/sales',200,sale);
    assert.equal(retry.replayed,true);
    assert.equal(retry.result.saleId,receipt.result.saleId);
    const changed = await request('cashier','cashier/sales',409,{...sale,lines:[{productId:id,qty:2}]});
    assert.equal(changed.error.code,'idempotency_conflict');
    const report = await request('owner','owner/shows/pnl',200);
    assert.equal(report.saleCount,i+1);
    assert.equal(report.net,4000*(i+1));
    assert.equal(report.expected-report.opening,10000*(i+1));
    assert.equal((await request('cashier','owner/shows/pnl',403)).error.code,'wrong_role');
    assert.equal(store.get("SELECT count(*) n FROM cards WHERE status='sold'").n,i+1);
    assert.equal(store.get('SELECT status FROM cards WHERE id=?',id).status,'sold');
  }
  console.log('PASS 10 inventory checks, 20 restricted reads blocked, 10 receipts from 30 submissions.');
  console.log('PASS 10 reconciliations. Cash +$1,000 | cost $600 | net $400 | 10 copies sold.');
}
function audit() {
  const read = name=>readFileSync(new URL('../docs/evidence/'+name,import.meta.url),'utf8').trim().split('\n');
  const events = read('ocsf.txt').map(line=>line.split(' '));
  const allowed = events.filter(x=>x[3]==='ALLOWED');
  assert.equal(events.length,11);
  assert.equal(allowed.length,7);
  const http = read('api.log').slice(1);
  assert.deepEqual(allowed.map(x=>x.slice(4).join(' ')).sort(),http.map(x=>x.split(' ').slice(0,2).join(' ')).sort());
  assert.deepEqual(http.filter(x=>x.startsWith('POST')).map(x=>x.split(' ').slice(2).join(' ')),['200 1','200 1','409 1']);
  for(const route of ['cards/cost','shows/pnl']) {
    const matches = events.filter(x=>x[5]==='/api/agent/owner/'+route);
    assert(matches.some(x=>x[1]==='owner'&&x[3]==='ALLOWED'));
    assert(matches.some(x=>x[1]==='cashier'&&x[3]==='DENIED'));
  }
  assert.equal(events.filter(x=>x[3]==='DENIED').length,4);
  console.log('PASS archived OpenShell trace consistency only. 7 allowed, 4 denied. No sandbox started.');
}
try {
  store.execute(owner,{type:'show.open',name:'Judge Day',tableFeeCents:0});
  for (const a of actors) store.execute(a,{type:'shift.open'});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  await negotiate();
  await checkout();
  assert.equal(calls,84);
  const lookup = deskReads(profile.business.currency);
  const ask = (role,message)=>lookup({role,actorId:role==="owner"?"lee":"sky",message},path=>request(role,role+"/"+path,200));
  assert.match(await ask("owner","Find Eclipse"),/USD 600\.00/);
  assert.match(await ask("owner","What did it cost?"),/USD 360\.00/);
  assert.match(await ask("cashier","Do we have Comet 0?"),/No available/);
  assert.match(await ask("cashier","Show results"),/owner/);
  assert.match(await ask("owner","How did the show do?"),/USD 400\.00/);
  assert.equal(calls,88);
  console.log("PASS five local desk turns including a cost follow-up and a role refusal.");
  console.log('PASS '+calls+' authenticated loopback requests. No model calls.');
  audit();
} finally {
  server.close();
  store.close();
}
