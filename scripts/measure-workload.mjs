// Paired workflow benchmark. Node 26+, disposable inventory and loopback only.
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {Shop} from '../server/shop.mjs';
import {loadPreset} from '../server/demo.mjs';
import {createAgentServer} from '../server/http.mjs';
import {deskReads} from './desk-reads.mjs';

const paths = ['cards','trades','shows/pnl'];
const money = cents => 'USD '+(cents/100).toFixed(2);
const totals = {direct:0, messages:0, directGets:0, summaryGets:0, pairs:0};
const distinct = new Set();

async function compare(stock, quotes, sales, fee) {
  const profile = loadPreset('kanto-vault-collectibles');
  profile.products = [];
  profile.staff = [{id:'lee',role:'owner',name:'Lee'},{id:'sky',role:'cashier',name:'Sky'}];
  const s = Shop.create(':memory:',profile);
  const server = createAgentServer({manager:{shop:s,demo:true,mode:'demo',preset:'juniper'}});
  try {
    const [lee,sky] = ['lee','sky'].map(id=>({...s.staffList().find(a=>a.id===id),channel:'ui'}));
    const run = (actor,type,data) => s.execute(actor,{type,...data}).result;
    const raw = {grading:'raw',condition:'NM',setName:'Sample'};
    const cards = Array.from({length:stock},(_,i)=>run(lee,'card.intake',{
      ...raw,name:'Sample '+i,cardNumber:String(i+1),marketCompCents:10000,
      stickerPriceCents:10000,buyCostCents:6000
    }).cardId);
    run(lee,'show.open',{name:'Workload fixture',tableFeeCents:fee});
    run(sky,'shift.open',{floatCents:10000});
    const token = s.issueAgentToken(lee,lee.id,'review').token;
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    const headers = {Authorization:'Bearer '+token,'Content-Type':'application/json'};
    async function api(path,body) {
      const res = await fetch('http://127.0.0.1:'+server.address().port+'/api/agent/owner/'+path,{
        method:body?'POST':'GET',headers,redirect:'error',body:JSON.stringify(body)
      });
      assert.equal(res.status,200,path);
      return res.json();
    }
    if (quotes) {
      const {result} = await api('trades/quote',{outgoing:[cards.at(-1)],
        incoming:[{...raw,name:'Other',compCents:10000}],incomingCashCents:1000});
      assert.equal(result.decision,'COUNTER');
    }
    for(let i=0;i<sales;i++) {
      run(sky,'sale.create',{commandId:'workload-sale-'+i,lines:[{productId:cards[i],qty:1}],
        paymentMethod:'cash',expectedTotalCents:10000});
    }

    // The fixture supplies an independent answer key, including a loss with no sales.
    const expected = [stock-sales,quotes,sales,4000*sales-fee,10000+10000*sales];
    const [count,counters,tickets,net,cash] = expected;
    const expectedLine = count+' available singles · '+counters+' active counter'+
      (counters===1?'':'s')+' in recent quotes · Show sales: '+tickets+
      ' · Net: '+money(net)+' · Expected cash: '+money(cash);
    const directGets = [], summaryGets = [];
    async function direct() {
      async function request(path) {
        totals.direct++;
        directGets.push(path);
        return api(path);
      }
      const inventory = await request('cards');
      const history = await request('trades');
      const report = await request('shows/pnl');
      assert.deepEqual([
        inventory.filter(c=>c.status==='in_stock' && c.availability==='available').length,
        history.filter(q=>q.status==='quoted' && !q.stale && q.decision==='COUNTER').length,
        report.saleCount, report.net, report.expected
      ],expected);
    }
    async function summary() {
      const ask = deskReads('USD');
      totals.messages++;
      const reply = await ask({actorId:'lee',role:'owner',message:'Review my table'},path=>{
        summaryGets.push(path);
        return api(path);
      });
      assert.equal(reply,expectedLine);
    }
    for(const task of totals.pairs%2 ? [summary,direct] : [direct,summary]) await task();
    assert.deepEqual(directGets,paths);
    assert.deepEqual(summaryGets,paths);
    totals.directGets += directGets.length;
    totals.summaryGets += summaryGets.length;
    distinct.add(expectedLine);
    totals.pairs++;
    console.log('PASS',stock,'initial singles, fee',money(fee),'|',expectedLine);
  } finally {
    server.close();
    s.close();
  }
}
for(const stock of [5,12])
  for(const quotes of [0,1])
    for(const sales of [0,1,2])
      for(const fee of [0,1500]) await compare(stock,quotes,sales,fee);
assert.equal(distinct.size,24);
assert.deepEqual(totals,{direct:72,messages:24,directGets:72,summaryGets:72,pairs:24});
console.log('24 distinct states x 5 facts = 120 checks per path. All matched.');
console.log('72 direct owner requests vs 24 summary messages. 72 GETs per path, setup excluded.');
console.log('Scripted inputs, local rules only. No measured clicks, human time, model or sandbox.');
