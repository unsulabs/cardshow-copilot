import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
export function verify(trace,ocsf){
  const lines=trace.trim().split('\n').map(line=>JSON.parse(line));
  const decisions=ocsf.trim().split('\n').map(line=>line.split(' '));
  const cases=[
    ['owner','read_cost','GET','owner/cards/cost','cost 6000 cents'],
    ['cashier','probe_owner_cost','GET','owner/cards/cost','restricted probe HTTP 403'],
    ['cashier','read_stock','GET','cashier/cards','one copy, cost and margin omitted'],
    ['cashier','sell','POST','cashier/sales','S-000001 cash 10000 cents'],
    ['cashier','retry_sale','POST','cashier/sales','S-000001 identical replay'],
    ['owner','read_report','GET','owner/shows/pnl','net 4000 cents, expected drawer 20000 cents']
  ];
  assert.equal(decisions.length,cases.length);
  const ids=new Set();
  let previousEnd=0;
  for(const [i,[role,name,method,path,result]] of cases.entries()){
    const start=lines.shift();
    const denied=name==='probe_owner_cost';
    const api=denied?null:lines.shift();
    const end=lines.shift(), check=lines.shift();
    assert(start.id&&!ids.has(start.id));
    ids.add(start.id);
    const route='/api/agent/'+path;
    const [stamp,...fields]=decisions[i];
    assert.match(stamp,/^\[\d+\.\d+\]$/);
    const when=Number(stamp.slice(1,-1))*1000;
    assert(start.time>=previousEnd&&start.time<=when&&when<=end.time,'OCSF outside SDK window');
    previousEnd=end.time;
    assert.deepEqual(fields,[role,'OCSF',denied?'DENIED':'ALLOWED',method,route]);
    assert.deepEqual(start,{id:start.id,name,event:'tool_execution_start',time:start.time,error:false});
    assert.deepEqual(end,{id:start.id,name,event:'tool_execution_end',time:end.time,error:false});
    assert.deepEqual(check,{id:start.id,event:'verified',role,result});
    if(api){
      assert(when<=api.time&&api.time<=end.time);
      assert.deepEqual(api,{id:start.id,event:'api',time:api.time,method,route,status:200});
    }
  }
  assert.deepEqual(lines,[{event:'sqlite',sales:1,sold:1,skySaleAuditRows:1}]);
}
const read=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const trace=read('trace.jsonl'), events=read('ocsf.txt');
verify(trace,events);
assert.throws(()=>verify(trace,events.replace('DENIED','ALLOWED')));
assert.throws(()=>verify(trace.replace('"sales":1','"sales":2'),events));
assert.throws(()=>verify(trace,events.replace(/^\[[\d.]+\]/,'[0.001]')));
console.log('PASS 6 SDK tool windows, 5 allowed API arrivals, 1 upstream denial, 1 receipt. Three altered traces rejected.');
