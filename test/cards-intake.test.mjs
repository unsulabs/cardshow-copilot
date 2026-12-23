import test from 'node:test';
import assert from 'node:assert/strict';
import {booth,raw} from './booth.mjs';
import {upload,inventory} from '../server/cards.mjs';
import {readFileSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
test('Original illustration is identified by hash and linked to a single card',()=>{
 const {s,o,add,run}=booth();s.file=mkdtempSync(tmpdir()+'/card-photo-')+'/shop.db';
 const p=upload(s,o,{data:readFileSync('presets/photos/art-1.svg').toString('base64')});
 assert.equal(p.extracted.grader,'PSA');
 const id=add(20000,{photoId:p.id});assert.throws(()=>add(20000,{photoId:p.id}));
 assert.equal(inventory(s,o)[0].photo_path,'/api/photos/'+p.id);
 run('card.reprice',{cardId:id,newPriceCents:12000});
 assert.equal(s.get('SELECT new_price_cents n FROM price_changes').n,12000);
 assert.equal(s.verifyAudit().ok,true);
});
test('Invalid grading, raw grades and spoofed images are rejected',()=>{
 const {s,o,add}=booth();assert.throws(()=>add(500,{grade:'9'}));assert.throws(()=>add(500,{grading:'graded'}));
 assert.throws(()=>upload(s,o,{data:'YWJj'}));assert.equal(inventory(s,o).length,0);
});
test('Booth rules are stored and validated',()=>{
 const {s,run}=booth();run('trade.rules',{...s.profile.trade,tradeCreditPct:80});assert.equal(s.profile.trade.tradeCreditPct,80);
 assert.throws(()=>run('trade.rules',{...s.profile.trade,cashBuyPct:120}));
});
test('Repricing preserves a market citation and manual comp changes remove it',()=>{
 const {s,run,add}=booth(),cardId=add();
 const source='tcgplayer|1|2026-12-18|Illustration rare';
 s.run('UPDATE cards SET comp_source=? WHERE id=?',source,cardId);
 const read=()=>s.get('SELECT comp_source FROM cards WHERE id=?',cardId).comp_source;
 run('card.reprice',{cardId,newPriceCents:14000});assert.equal(read(),source);
 run('card.update',{cardId,marketCompCents:13300});assert.equal(read(),'owner');
 s.close();
});
