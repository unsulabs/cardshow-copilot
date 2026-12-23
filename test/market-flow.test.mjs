import assert from 'node:assert/strict';
import test from 'node:test';
import {booth,raw} from './booth.mjs';
import {inventory} from '../server/cards.mjs';
import {readView} from '../server/http.mjs';
const ref=(id,marketCompCents)=>({...raw,id,name:'Pikachu '+id,cardNumber:id,variant:'sir',language:'EN',marketCompCents,source:'tcgplayer|123|2026-12-18|IR',photo:'/cards/art-3.svg'});
test('Real reference pair quotes $45, settles once and retains snapshots on new cards',()=>{
 const {s,add,quote,run,a,o}=booth();
 s.clock=()=>new Date('2026-12-19T18:00:00Z');
 s.setMeta('market_reference_v1',JSON.stringify([ref('173',5154),ref('238',20925)]));
 const id=add(26000),incoming=[{referenceId:'173'},{referenceId:'238'}];
 const {result:t}=quote(id,{incoming,incomingCashCents:2000});
 assert.equal(t.incoming_credit_cents,19559);assert.equal(t.suggested_counter_cash_cents,4500);
 assert.equal(t.decision,'COUNTER');assert.equal(t.delta_cents,-4441);
 const take=quote(id,{incoming,incomingCashCents:6500}).result;
 assert.equal(take.decision,'TAKE');run('trade.complete',{tradeId:take.id});
 assert.equal(inventory(s,o).filter(x=>x.acquired_via==='trade'&&x.photo_path&&x.comp_source.startsWith('tcgplayer')).length,2);
 assert.doesNotMatch(JSON.stringify(readView({shop:s},a,'market',new URLSearchParams())),/cost|margin|profit/i);
 assert.throws(()=>run('trade.complete',{tradeId:take.id}));s.close();
});
test('A market quote cannot swap grade, substitute price or use an unknown reference',()=>{
 const {s,add,quote}=booth();const id=add();
 s.setMeta('market_reference_v1',JSON.stringify([ref('173',5154)]));
 for(const change of [{compCents:1},{grading:'graded'},{referenceId:'other'},{condition:'LP'}])
  assert.throws(()=>quote(id,{incoming:[{referenceId:'173',...change}]}));
 assert.equal(s.get('select count(*) n from trades').n,0);s.close();
});
