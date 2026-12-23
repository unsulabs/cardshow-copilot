import test from 'node:test';
import assert from 'node:assert/strict';
import {Shop} from '../server/shop.mjs';
import {loadPreset} from '../server/demo.mjs';
import {readView} from '../server/http.mjs';
test('GL-12 dashboard retains a private draft across activity switches without moving stock',()=>{
 const s=Shop.create(':memory:',loadPreset('kanto-vault-collectibles'));
 const o={...s.staffList().find(x=>x.role==='owner'),channel:'ui'};
 const view=k=>readView({shop:s},o,k,new URLSearchParams());
 const before=s.all('SELECT * FROM stock_moves');
 s.execute(o,{type:'intake.draft',fields:{name:'Pikachu'}});
 s.execute(o,{type:'context.set',mode:'visiting'});
 assert.equal(view('daily-activity').mode,'visiting');
 assert.equal(view('intake-draft').name,'Pikachu');
 assert.deepEqual(before,s.all('SELECT * FROM stock_moves'));
 s.close();
});
