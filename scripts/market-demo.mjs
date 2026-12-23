// Build a separate, offline Kanto demo from a user-supplied external market snapshot.
// No network calls, bundled scans or changes to existing booth databases.
import {readFileSync,writeFileSync,existsSync,mkdirSync,readdirSync} from 'node:fs';
import {resolve,join,relative} from 'node:path';
import {seedDemo} from '../server/demo.mjs';
import {upload,intake} from '../server/cards.mjs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
const base=resolve(process.env.CARDSHOW_HOME,'data/demo');
const dir=resolve(process.argv[2]);
assert(relative(base,dir)&&!relative(base,dir).startsWith('..'),'Choose a new demo folder on the external volume');
const file=join(dir,'demo/kanto-vault-collectibles.db');
assert(!existsSync(file),'Use a fresh snapshot folder to preserve the existing booth');
const featured=['swsh7-215','sv03.5-199','sv04.5-232','swsh8-271','swsh7-218','sv08.5-161','sv08-238','sv02-203'];
const rank=x=>featured.indexOf(x.id)<0?100:featured.indexOf(x.id);
const docs=readdirSync(join(dir,'sources')).filter(f=>f.endsWith('.json')).map(f=>JSON.parse(readFileSync(join(dir,'sources',f))))
 .filter(x=>x.image&&x.pricing?.tcgplayer?.holofoil?.marketPrice>0)
 .sort((a,b)=>rank(a)-rank(b)||b.pricing.tcgplayer.holofoil.marketPrice-a.pricing.tcgplayer.holofoil.marketPrice);
assert(docs.length>=8);
const rows=docs.map(x=>{
 const p=x.pricing.tcgplayer,sku=p.holofoil;
 assert(/^[a-z0-9.-]+$/i.test(x.id)&&p.unit==='USD'&&Number.isInteger(sku.productId)&&x.variants.holo);
 const folder=join(dir,'art'),image=readFileSync(join(folder,[x.id+'-retry.png',x.id+'.png'].find(f=>existsSync(join(folder,f)))));
 assert.equal(image.subarray(-8).toString('hex'),'49454e44ae426082');
 const price=Math.round(sku.marketPrice*100);
 return {id:x.id,name:x.name,setName:x.set.name,setCode:x.set.id,cardNumber:x.localId+'/'+x.set.cardCount.official,rarity:x.rarity,
  variant:x.id.startsWith('swsh')?'alt_art':x.rarity.startsWith('Special')?'sir':x.rarity==='Double rare'?'holo':'full_art',
  grading:'raw',condition:'NM',language:'EN',marketCompCents:price,stickerPriceCents:Math.ceil(price/(price>=10000?500:100))*(price>=10000?500:100),
  buyCostCents:Math.round(price*.65),updated:p.updated,productId:sku.productId,source:'https://api.tcgdex.net/v2/en/cards/'+x.id,
  scan:x.image+'/high.png',illustrator:x.illustrator,sha256:createHash('sha256').update(image).digest('hex'),image};
});
assert.equal(new Set(rows.map(c=>c.productId)).size,rows.length);
assert.equal(new Set(rows.map(c=>c.sha256)).size,rows.length);
mkdirSync(join(dir,'demo'),{recursive:true});
function market(s,p){
 const [owner,helper]=p.staff.map(({id,name,role})=>({id,name,role,channel:'ui'}));
 const run=(type,body={},actor=owner)=>s.execute(actor,{type,...body}).result;
 run('show.open',{name:'Kanto Vault · Collector Showcase',venue:'Demo booth · English singles',tableFeeCents:p.tableFeeCents});
 run('shift.open');run('shift.open',{},helper);
 const stock=rows.map((c,i)=>{
  const {image,...info}=c;
  const photoId=upload(s,owner,{data:image.toString('base64')}).id;
  const cardId=s.tx(()=>intake(s,owner,{...info,photoId,age:i+1,storageKind:i<12?'case':'binder',storageSlot:(i<12?'Case A':'Binder B')+' · '+String(i+1).padStart(2,'0')},'opening').result.cardId);
  s.run('UPDATE cards SET comp_source=? WHERE id=?',['tcgplayer',c.productId,c.updated.slice(0,10),c.rarity].join('|'),cardId);
  return cardId;
 });
 const incoming=rows.slice(4,6).map(({name,setName,cardNumber,variant,marketCompCents})=>({name,setName,cardNumber,variant,compCents:marketCompCents,grading:'raw',condition:'NM'}));
 run('trade.quote',{incoming,outgoing:[stock[0]],incomingCashCents:52000},helper);
 assert.equal(s.get('SELECT count(*) n FROM cards WHERE photo_path IS NOT NULL').n,rows.length);
 assert(s.verifyAudit().ok);
}
const {shop}=seedDemo(file,'kanto-vault-collectibles',{seed:market});
shop.close();
writeFileSync(join(dir,'market.json'),JSON.stringify(rows.map(({image,...r})=>r),null,2),{flag:'wx'});
console.log(rows.length+' unique cards · '+rows.reduce((n,c)=>n+c.marketCompCents,0)/100+' USD market · audit verified');
