import {DatabaseSync,backup} from 'node:sqlite';
import {copyFileSync,constants,existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join,basename} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {Shop} from '../server/shop.mjs';
import {intake,insert} from '../server/cards.mjs';
import {pnl} from '../server/shows.mjs';

const base=join(process.env.CARDSHOW_HOME,'data/demo');
const target=process.argv[2]||'unified';
assert(/^[a-z0-9-]+$/.test(target));
const preset='kanto-vault-collectibles',file=preset+'.db';
const dst=join(base,target,'demo'),src=join(base,'market-2026-12-18/demo');
assert(!existsSync(join(base,target)),'Use a new folder. Existing demo data is preserved.');
const original=new DatabaseSync(join(base,'cardshow/demo',file),{readOnly:true});
const market=new DatabaseSync(join(src,file),{readOnly:true});
assert.equal(market.prepare('SELECT count(*) n FROM sales').get().n,0,'Source sales require reconciliation');
const cards=market.prepare("SELECT * FROM cards WHERE status='in_stock' ORDER BY acquired_at DESC").all();
assert.equal(cards.length,20);
mkdirSync(join(dst,'photos'),{recursive:true,mode:0o700});
await backup(original,join(dst,file));original.close();
const s=Shop.open(join(dst,file));
const actor=role=>({...s.staffList().find(x=>x.role===role),channel:'ui'});
const owner=actor('owner'),start=pnl(s),ids=new Map();
s.tx(()=>{
 for(const [i,c] of cards.entries()){
  const photo=market.prepare('SELECT * FROM card_photos WHERE card_id=?').get(c.id);
  assert.equal(photo.file_path,basename(photo.file_path));
  const input=join(src,'photos',photo.file_path);
  assert.equal(createHash('sha256').update(readFileSync(input)).digest('hex'),photo.sha256);
  copyFileSync(input,join(dst,'photos',photo.file_path),constants.COPYFILE_EXCL);
  insert(s,'card_photos',{...photo,card_id:null,uploaded_by:owner.id});
  const {cardId}=intake(s,owner,{name:c.name,setName:c.set_name,setCode:c.set_code,cardNumber:c.card_number.replace(/\/(\d\d)$/,'/0$1'),
    variant:c.variant,grading:'raw',condition:c.condition,language:c.language,marketCompCents:c.market_comp_cents,buyCostCents:c.buy_cost_cents,
    stickerPriceCents:c.sticker_price_cents,storageKind:c.storage_kind,storageSlot:c.storage_slot.replace('Case A','Case B'),photoId:photo.id},'opening').result;
  ids.set(c.id,cardId);
  s.run('UPDATE cards SET comp_source=?, acquired_at=? WHERE id=?',c.comp_source,c.acquired_at,cardId);
 }
 s.audit(owner,'market.import','Imported 20 reference singles with verified photos',{count:ids.size});
});
for(const t of market.prepare("SELECT * FROM trades WHERE status='pending_owner'").all()){
 const outgoing=market.prepare("SELECT card_id FROM trade_lines WHERE trade_id=? AND side='out'").all(t.id).map(x=>ids.get(x.card_id));
 const r=s.execute(actor('cashier'),{type:'trade.quote',incoming:JSON.parse(t.details),outgoing,incomingCashCents:t.incoming_cash_cents,outgoingCashCents:t.outgoing_cash_cents});
 assert.equal(r.result.status,'pending_owner');
}
const end=pnl(s);
for(const k of ['net','revenue','cogs','expected','inventoryAdded'])assert.equal(start[k],end[k],k);
assert(s.verifyAudit().ok);assert.equal(s.get('PRAGMA integrity_check').integrity_check,'ok');
assert.equal(s.all('PRAGMA foreign_key_check').length,0);
const stats=s.get("SELECT count(*) stock,sum(grading='graded') slabs,sum(comp_source LIKE 'tcgplayer%') refs FROM cards WHERE status='in_stock'");
const pending=s.all("SELECT number,outgoing_sticker_cents cents FROM trades WHERE status='pending_owner'");
assert.equal(stats.stock,34);assert.equal(stats.refs,20);assert.equal(pending.length,2);
console.log(JSON.stringify({target,...stats,pending,revenue:end.revenue,expected:end.expected,net:end.net,audit:'ok',integrity:'ok'}));
s.close();market.close();
writeFileSync(join(dst,'active.json'),JSON.stringify({preset}),{flag:'wx'});
