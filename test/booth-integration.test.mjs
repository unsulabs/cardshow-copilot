import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Shop} from '../server/shop.mjs';
import {ShopManager} from '../server/manager.mjs';
import {migrate,SCHEMA_TABLES} from '../server/db.mjs';
import {createHumanServer,readView} from '../server/http.mjs';
import {inventory,upload} from '../server/cards.mjs';
import {booth,raw} from './booth.mjs';
const dir=()=>mkdtempSync(join(tmpdir(),'booth-'));

test('Migration preserves original movement rows, is idempotent and accepts trades',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(SCHEMA_TABLES.replace(",'trade_in','trade_out'",''));
 db.exec("INSERT INTO categories VALUES('raw','Raw','piece',0,0,0,1)");
 db.exec("INSERT INTO products(id,name,category_id,unit,price_cents,cost_cents,min_stock,created_at,updated_at) VALUES('p','Example','raw','piece',700,500,0,'today','today')");
 db.exec("INSERT INTO stock_moves VALUES('a','p','today',1,'opening',NULL,500,NULL)");
 migrate(db);migrate(db);
 assert.equal(db.prepare('SELECT qty FROM stock_moves').get().qty,1);
 db.exec("INSERT INTO stock_moves VALUES('b','p','today',-1,'trade_out','t',500,NULL)");
 assert.equal(db.prepare('SELECT sum(qty) n FROM stock_moves').get().n,0);
 assert.equal(db.prepare('PRAGMA user_version').get().user_version,4);
 db.close();
});

test('Owner supplies purchase details for a helper draft and rejects duplicate certificates',()=>{
 const {s,o,a,run,add}=booth();
 const suggestion=run('card.suggest',raw,{...a,channel:'agent'});
 assert.doesNotMatch(JSON.stringify(suggestion),/cost|margin|profit/i);
 assert.throws(()=>s.decideApproval(o,suggestion.approvalId,'approve'));
 s.decideApproval(o,suggestion.approvalId,'approve',null,{buyCostCents:500,stickerPriceCents:1000});
 assert.equal(inventory(s,o)[0].buy_cost_cents,500);
 const graded={grading:'graded',condition:null,grade:'9',grader:'BGS',certNumber:'FOIL-A'};
 add(1400,graded);
 const cardId=add(1700,{...graded,certNumber:'FOIL-B'});
 assert.throws(()=>run('card.update',{cardId,certNumber:'FOIL-A'}));
 for(const view of ['rules','options','sales','my-shift','catalog','cards','trades','booth-rules'])
  assert.doesNotMatch(JSON.stringify(readView({shop:s},a,view,new URLSearchParams())),/cost|margin|profit/i,view);
 s.close();
});

test('Photo, sale, approvals and movement history survive backup restore',()=>{
 const {s,o,add,quote,run,a}=booth();s.file=join(dir(),'db');
 const photo=upload(s,o,{data:readFileSync('presets/photos/art-7.svg').toString('base64')});
 const id=add(7500,{photoId:photo.id});run('trade.complete',{tradeId:quote(id).result.id});
 quote(add(60000),{},a);
 const copy=Shop.restoreInto(join(dir(),'copy.db'),s.backup(o));
 assert.equal(copy.get('SELECT card_id FROM card_photos').card_id,id);
 assert.equal(copy.stockOf(id),0);assert.equal(copy.approvals().length,1);
 assert.equal(copy.verifyAudit().ok,true);copy.close();s.close();
});

test('Uploaded PNG produces a JPEG thumbnail on macOS', {skip:process.platform!=='darwin'},()=>{
 const {s,o}=booth();s.file=join(dir(),'shop.db');
 const photo=upload(s,o,{data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='});
 const row=s.get('SELECT mime,image_data FROM card_photos WHERE id=?',photo.id);
 assert.equal(row.mime,'image/jpeg');assert.equal(Buffer.from(row.image_data,'base64').readUInt16BE(0),0xffd8);
 assert.equal(photo.extracted,null);s.close();
});

test('Demo shortcut cannot sign in to a live booth or expose private photos',async t=>{
 const {s,o}=booth();
 const manager={shop:s,demo:false,generation:0,credentials:()=>null};
 const server=createHumanServer({manager,publicDir:'public'});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>{server.close();s.close()});
 const url='http://127.0.0.1:'+server.address().port;
 const signIn=()=>fetch(url+'/api/session',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({staffId:o.id,demo:true})});
 assert.equal((await signIn()).ok,false);
 assert.equal((await fetch(url+'/api/photos/unknown')).status,401);
 manager.demo=true;assert.equal((await signIn()).status,200);
});

test('All three demo booths keep distinct rules, stock and show history on reopening',()=>{
 const dataDir=dir(),manager=new ShopManager({dataDir,demo:true});
 const caps=[];
 for(const {id} of manager.presets()){
   manager.switchDemo(id);const s=manager.shop;
   caps.push(s.profile.trade.helperCapCents);
   assert.ok(s.get('SELECT count(*) n FROM cards').n>=16);
   assert.equal(s.get("SELECT count(*) n FROM trades WHERE status='completed'").n,1);
   assert.equal(s.verifyAudit().ok,true);
   s.setMeta('demo_seeded_on','2000-01-01');
   assert.equal(manager.switchDemo(id).reseeded,false);
 }
 assert.deepEqual(caps,[30000,8000,80000]);
 assert.throws(()=>manager.switchDemo('prime-cut-butcher'));
 manager.close();
});
