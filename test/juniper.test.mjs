import test from 'node:test';
import assert from 'node:assert/strict';
import {replay} from '../scripts/juniper.mjs';
import {deskReads} from '../scripts/desk-reads.mjs';

test('Juniper keeps one store through listing, an open quote, retries and a single sale', async()=>{
  const expected={units:[13,14,13],calls:11,ticket:1,net:12000,cash:40000,quote:'quoted'};
  for(let pass=0;pass<2;pass++) assert.deepEqual(await replay(()=>{}),expected);
});
test('Quote explanations require the owner and a current, matching cash-in counter', async()=>{
  const ask=deskReads('USD');
  const turn={actorId:'lee',role:'owner',message:'Explain T-000001'};
  assert.match(await ask({...turn,role:'cashier',actorId:'sky'},()=>assert.fail()),/owner/);
  const offer={number:'T-000001',decision:'COUNTER',status:'quoted',incoming_credit_cents:52500,
    incoming_cash_cents:7400,suggested_counter_cash_cents:500,outgoing_cash_cents:0};
  for(const patch of [{stale:true},{status:'cancelled'},{decision:'TAKE'},{outgoing_cash_cents:500},{number:'T-000002'}])
    assert.match(await ask(turn,async()=>[{...offer,...patch}]),/Trade desk/);
  assert.match(await ask(turn,async()=>[offer]),/79\.00/);
});

test('Table summary reads three allowed sources only for the owner and handles a closed event',async()=>{
  const ask=deskReads('USD');
  const message='Review my table';
  const helper={actorId:'sky',role:'cashier',message};
  assert.match(await ask(helper,()=>assert.fail('No helper tools')),/owner/);
  const owner={actorId:'lee',role:'owner',message};
  const data={cards:[{status:'in_stock',availability:'personal'},{status:'in_stock',availability:'available'}],
    trades:[{status:'quoted',decision:'COUNTER',stale:true}], 'shows/pnl':null};
  const calls=[];
  const response=await ask(owner,path=>{calls.push(path);return data[path]});
  assert.deepEqual(calls,['cards','trades','shows/pnl']);
  assert.match(response,/1 available single.*0 active counters.*No open show/);
});
