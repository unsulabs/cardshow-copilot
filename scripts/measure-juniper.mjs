// Two ways to read the same post-sale state. Times cover local HTTP + JS only.
import assert from 'node:assert/strict';
import {replay} from './juniper.mjs';
import {deskReads} from './desk-reads.mjs';

const samples={separate:[],combined:[]};
for(let i=0;i<10;i++) {
  const result=await replay(()=>{},async read=>{
    let requests=0;
    const get=path=>{requests++;return read(path)};
    async function separate(){
      const stock=await get('cards');
      const history=await get('trades');
      const report=await get('shows/pnl');
      assert.equal(stock.filter(c=>c.availability==='available' && c.status==='in_stock').length,8);
      assert.equal(history.length,1);
      assert.equal(history[0].decision,'COUNTER');
      assert.equal(history[0].stale,false);
      assert.equal(history[0].status,'quoted');
      assert.deepEqual([report.saleCount,report.net,report.expected],[1,12000,40000]);
    }
    async function combined(){
      const lookup=deskReads('USD');
      const line=await lookup({actorId:'lee',role:'owner',message:'Review my table'},get);
      assert.equal(line,'8 available singles · 1 active counter in recent quotes · Show sales: 1 · Net: USD 120.00 · Expected cash: USD 400.00');
    }
    for(const task of (i%2?[combined,separate]:[separate,combined])){
      const prior=requests, start=performance.now();
      await task();
      samples[task.name].push(performance.now()-start);
      assert.equal(requests-prior,3);
    }
  });
  assert.equal(result.calls,17);
  assert.equal(result.ticket,1);
}
console.log('10 matched Juniper stores | 10 sales | 10 exact retries | 10 changed retries rejected');
console.log('10/10 matched: 8 available singles, 1 recent counter, 1 sale, $120 net, $400 expected cash.');
for(const [name,times] of Object.entries(samples)){
  const sorted=times.slice().sort((a,b)=>a-b);
  console.log(name,'ms:',times.map(n=>n.toFixed(2)).join(' '),'median',((sorted[4]+sorted[5])/2).toFixed(2));
}
console.log('Each review used three sequential API reads. Machine timings exclude rendering, people, inference and sandbox transport.');
